/**
 * What players can see, change and delete about themselves. An account only says who someone is. Whether they take part in the
 * leaderboards is a choice of its own, and so are the features that may come after it.
 *
 * Banned players can use all of this too. It's still their data.
 */
import { json, readJson, Refused } from './http'
import { loginHash, whoSent, type Player } from './login'
import { emptyTrash, pickBest } from './runs'

const about = (player: Player) => ({
    player_id: player.id, player: player.name, admin: player.admin, banned: player.banned, providers: player.logins.map(login => login.provider),
    logins: player.logins.map(({ provider, name }) => ({ provider, name })), name_from: player.nameFrom,
    leaderboards: player.leaderboards, chosen: player.chosen, anonymous: player.anonymous, shown_as: player.anonymous ? `Player ${player.id}` : player.name, profile: player.profile,
})

export const me = async (request: Request, env: Env) => json(about(await whoSent(request, env, true)))

export async function change(request: Request, env: Env) {
    const player = await whoSent(request, env, true)
    const { leaderboards = null, anonymous = null, profile = null, name_from = null, ...rest } = await readJson(request)
    const fits = (value: unknown) => value === null || typeof value === 'boolean'
    if (!fits(leaderboards) || !fits(anonymous) || !fits(profile) || Object.keys(rest).length || leaderboards === null && anonymous === null && profile === null && name_from === null)
        throw new Refused(400, 'leaderboards, anonymous and profile must be true or false')
    const named = player.logins.find(login => login.provider === name_from)
    if (name_from !== null && !named) throw new Refused(400, 'You have no such login')
    // `chosen` tells the player's other computers that this is a new choice, so only a real change moves it.
    await env.DB.batch([
        env.DB.prepare(`UPDATE players SET anonymous = coalesce(?2, anonymous), profile = coalesce(?5, profile), chosen = CASE WHEN ?3 IS NULL OR leaderboards IS ?3 THEN chosen ELSE ?4 END,
            leaderboards = coalesce(?3, leaderboards) WHERE id = ?1`).bind(player.id, anonymous === null ? null : +anonymous!, leaderboards === null ? null : +leaderboards!, Date.now(), profile === null ? null : +profile!),
        ...named ? [env.DB.prepare('UPDATE players SET name_from = ?, name = ? WHERE id = ?').bind(named.provider, named.name, player.id)] : [],
        ...pickBest(env, player.id),
    ])
    return me(new Request(request.url, { headers: request.headers }), env)
}

export async function scores(request: Request, env: Env) {
    const { id } = await whoSent(request, env, true)
    const [kept, deleted] = await env.DB.batch([
        env.DB.prepare(`SELECT r.board, b.name AS scenario, b.unit, r.id AS run, r.score, r.created AS at, r.best, r.hidden FROM runs r JOIN boards b ON b.id = r.board
            WHERE r.player = ? ORDER BY b.name, b.created DESC, r.score DESC, r.created`).bind(id),
        env.DB.prepare(`SELECT d.board, b.name AS scenario, b.unit, d.score, d.deleted AS at FROM deleted_scores d JOIN boards b ON b.id = d.board
            WHERE d.player = ? ORDER BY b.name, b.created DESC`).bind(id),
    ])
    // `listed` is the one that the leaderboard shows. `hidden` is an admin's doing.
    const runs = (kept!.results as { best: number, hidden: number }[]).map(({ best, hidden, ...run }) => ({ ...run, listed: !!best, hidden: !!hidden }))
    return json({ scores: runs, deleted: deleted!.results })
}

/** Everything this player has on one board, or on all of them. Otherwise an older score would take the place of the deleted one. */
export async function deleteScores(request: Request, env: Env, board = '') {
    const { id } = await whoSent(request, env, true)
    const now = Date.now(), mine = `player = ?1 AND (?2 = '' OR board = ?2)`
    const done = await env.DB.batch([
        env.DB.prepare(`INSERT INTO deleted_scores (player, board, score, deleted) SELECT player, board, max(score), ?3 FROM runs WHERE ${mine} AND hidden = 0 GROUP BY board
            ON CONFLICT (player, board) DO UPDATE SET score = max(score, excluded.score), deleted = excluded.deleted`).bind(id, board, now),
        env.DB.prepare(`INSERT OR IGNORE INTO refused_runs (id) SELECT id FROM runs WHERE ${mine} AND hidden = 1`).bind(id, board),
        env.DB.prepare(`INSERT OR REPLACE INTO trash (key, after) SELECT replay_key, ?3 FROM runs WHERE ${mine} AND replay_key IS NOT NULL`).bind(id, board, now),
        env.DB.prepare(`DELETE FROM replaced_runs WHERE ${mine}`).bind(id, board),
        env.DB.prepare(`DELETE FROM runs WHERE ${mine} RETURNING board`).bind(id, board),
    ])
    const gone = (done.at(-1)!.results as { board: string }[]).map(row => row.board)
    if (board && !gone.length) throw new Refused(404, 'You have no score on this leaderboard')
    await emptyTrash(env)
    return json({ deleted: new Set(gone).size, replays: gone.length })
}

/** Accept the player's saved best again after they deleted it. */
export async function restoreScore(request: Request, env: Env, board: string) {
    const { id } = await whoSent(request, env, true)
    const done = await env.DB.prepare('DELETE FROM deleted_scores WHERE player = ? AND board = ?').bind(id, board).run()
    if (!done.meta.changes) throw new Refused(404, 'You haven’t deleted a score on this leaderboard')
    return json({ board, restored: true })
}

/** Everything the server knows about the player. The game fetches the replays one at a time with `ownReplay`. */
export async function exportAccount(request: Request, env: Env) {
    const { id } = await whoSent(request, env, true)
    const [player, identities, tokens, logins, runs, deleted, groups, replaced] = await env.DB.batch([
        env.DB.prepare('SELECT id, name, name_from, created, leaderboards, chosen, anonymous, profile, banned, hour AS upload_hour, uploads AS uploads_in_hour FROM players WHERE id = ?').bind(id),
        env.DB.prepare('SELECT provider, account, name FROM identities WHERE player = ?').bind(id),
        env.DB.prepare('SELECT created, expires FROM tokens WHERE player = ? ORDER BY created').bind(id),
        env.DB.prepare('SELECT expires, provider, account, name FROM logins WHERE player = ?').bind(id),
        env.DB.prepare(`SELECT r.id AS run, r.board, b.name AS scenario, b.unit, r.score, r.format, r.created, r.best AS listed, r.hidden FROM runs r JOIN boards b ON b.id = r.board
            WHERE r.player = ? ORDER BY r.created`).bind(id),
        env.DB.prepare('SELECT board, score, deleted FROM deleted_scores WHERE player = ?').bind(id),
        env.DB.prepare('SELECT id AS "group", source, name, created, updated, hidden FROM shared_groups WHERE player = ? ORDER BY created').bind(id),
        env.DB.prepare('SELECT id AS run, board FROM replaced_runs WHERE player = ? ORDER BY board, id').bind(id),
    ])
    // Games from before scenarios had links only know about groups.
    const links = groups!.results as { group: string, source: string }[], isScenario = (link: { source: string }) => link.source.startsWith('scenario:')
    return json({
        exported: Date.now(), about: 'Everything the BreezyAim server has about you. Times are in milliseconds since 1970. Each run has its replay in the replays folder, and each shared group and scenario its file in the groups and scenarios folders.',
        player: player!.results[0], login_accounts: identities!.results, logged_in_since: tokens!.results, unfinished_logins: logins!.results,
        runs: runs!.results, deleted_scores: deleted!.results, replaced_runs: replaced!.results,
        shared_groups: links.filter(link => !isScenario(link)), shared_scenarios: links.filter(isScenario).map(({ group, ...link }) => ({ scenario: group, ...link })),
    })
}

/** One of the player's own replays, even while nobody else can see it. */
export async function ownReplay(request: Request, env: Env, run: string) {
    const { id } = await whoSent(request, env, true)
    const row = await env.DB.prepare('SELECT replay_key, replay FROM runs WHERE id = ? AND player = ?').bind(run, id).first<StoredReplay>()
    if (!row) throw new Refused(404, 'There is no such run')
    return sendReplay(env, run, row)
}

export interface StoredReplay { replay_key: string | null, replay: number[] }

export async function sendReplay(env: Env, run: string, row: StoredReplay) {
    // Rows written before the R2 rollout still have their file in D1.
    const body = row.replay_key ? (await env.REPLAYS.get(row.replay_key))?.body : new Uint8Array(row.replay)
    if (!body) throw new Error(`Missing replay for ${run}`)
    return new Response(body, { headers: {
        'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${run}.aat"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    } })
}

/** Naming the player keeps a game that has since logged in as someone else from deleting the wrong account. */
export async function deleteAccount(request: Request, env: Env) {
    const { id } = await whoSent(request, env, true)
    if ((await readJson(request)).player_id !== id) throw new Refused(409, 'You’re logged in as someone else now. Nothing was deleted')
    const { results } = await env.DB.prepare('SELECT provider, account FROM identities WHERE player = ?').bind(id).all<{ provider: string, account: string }>()
    const hashes = await Promise.all(results.map(row => loginHash(row.provider, row.account)))
    const now = Date.now()
    await env.DB.batch([
        ...hashes.map(hash => env.DB.prepare('INSERT OR IGNORE INTO banned_logins (hash) SELECT ? FROM players WHERE id = ? AND banned = 1').bind(hash, id)),
        env.DB.prepare('INSERT OR IGNORE INTO refused_runs (id) SELECT id FROM runs WHERE player = ? AND hidden = 1').bind(id),
        env.DB.prepare('INSERT OR REPLACE INTO trash (key, after) SELECT replay_key, ? FROM runs WHERE player = ? AND replay_key IS NOT NULL').bind(now, id),
        env.DB.prepare('INSERT OR REPLACE INTO trash (key, after) SELECT file_key, ? FROM shared_groups WHERE player = ?').bind(now, id),
        ...['runs', 'replaced_runs', 'shared_groups', 'deleted_scores', 'tokens', 'logins', 'identities'].map(table => env.DB.prepare(`DELETE FROM ${table} WHERE player = ?`).bind(id)),
        env.DB.prepare('DELETE FROM players WHERE id = ?').bind(id),
    ])
    await emptyTrash(env)
    return json({ deleted: true })
}

export async function logoutEverywhere(request: Request, env: Env) {
    const { id } = await whoSent(request, env, true)
    await env.DB.batch(['tokens', 'logins'].map(table => env.DB.prepare(`DELETE FROM ${table} WHERE player = ?`).bind(id)))
    return json({ logged_in: false })
}
