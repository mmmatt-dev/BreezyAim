/**
 * Several logins for one account. Adding one takes the game that is logged in, and the player's own login with the other provider in
 * the browser. If that login already has an account, the player is asked before the two become one.
 */
import { me } from './account'
import { json, readJson, Refused } from './http'
import { hash, isHash, loginHash, MINUTES, rename, whoSent } from './login'
import { isProvider, PROVIDERS, type ProviderName } from './providers'
import { emptyTrash, KEPT, pickBest } from './runs'

const label = (provider: string) => isProvider(provider) ? PROVIDERS[provider].label : provider

/** Say who asks before the browser opens, so that the page can name the account and nobody else can redeem the login. */
export async function beginLink(request: Request, env: Env) {
    const player = await whoSent(request, env)
    const { code, provider } = await readJson(request)
    if (!isHash(code) || !isProvider(provider)) throw new Refused(400, 'Expected a code and a provider')
    if (player.logins.some(login => login.provider === provider)) throw new Refused(409, `Your account already has a ${label(provider)} login`)
    if (!PROVIDERS[provider].ready(env)) throw new Refused(503, `${label(provider)} login is not set up on this server`)
    const now = Date.now()
    await env.DB.batch([
        env.DB.prepare('DELETE FROM logins WHERE expires < ? OR player = ? AND link = 1').bind(now, player.id),
        env.DB.prepare(`INSERT INTO logins (code, ticket, player, expires, link, provider) VALUES (?, '', ?, ?, 1, ?)`).bind(code, player.id, now + MINUTES, provider),
    ])
    return json({ waiting: true })
}

/** The game has the browser's ticket, or the player confirmed the code. `merge` is the other account that the player agreed to take in. */
export async function finishLink(request: Request, env: Env) {
    const player = await whoSent(request, env)
    const { secret, ticket, merge = null } = await readJson(request)
    if (!isHash(secret) || ticket !== undefined && !isHash(ticket)) throw new Refused(400, 'Expected a secret of 64 hex digits')
    const code = await hash(secret), digest = ticket ? 'desktop:' + await hash(ticket) : ''
    const row = await env.DB.prepare('SELECT provider, account, name FROM logins WHERE code = ? AND player = ? AND link = 1 AND account IS NOT NULL AND (confirmed = 1 OR ticket = ?) AND expires > ?')
        .bind(code, player.id, digest, Date.now()).first<{ provider: ProviderName, account: string, name: string }>()
    if (!row) return json({ waiting: true })
    // Whoever takes the row away may use it.
    const used = async () => {
        const { meta } = await env.DB.prepare('DELETE FROM logins WHERE code = ? AND player = ?').bind(code, player.id).run()
        if (!meta.changes) throw new Refused(409, 'This login was already used')
    }
    if (player.logins.some(login => login.provider === row.provider)) throw new Refused(409, `Your account already has a ${label(row.provider)} login`)
    const other = await env.DB.prepare('SELECT p.id, p.name, p.banned, (SELECT count(DISTINCT board) FROM runs WHERE player = p.id) AS scores FROM identities i JOIN players p ON p.id = i.player WHERE i.provider = ? AND i.account = ?')
        .bind(row.provider, row.account).first<{ id: number, name: string, banned: number, scores: number }>()
    if (!other) {
        const banned = await loginHash(row.provider, row.account)
        await used()
        const done = await env.DB.prepare(`INSERT INTO identities (provider, account, player, name) SELECT ?, ?, id, ? FROM players WHERE id = ? AND banned = 0
            AND NOT EXISTS (SELECT 1 FROM banned_logins WHERE hash = ?) ON CONFLICT DO NOTHING`).bind(row.provider, row.account, row.name, player.id, banned).run()
        if (!done.meta.changes) throw new Refused(409, `This ${label(row.provider)} login can’t be added`)
        return me(request, env)
    }
    if (other.banned) throw new Refused(403, `This ${label(row.provider)} login belongs to a banned account`)
    const theirs = await env.DB.prepare('SELECT provider FROM identities WHERE player = ?').bind(other.id).all<{ provider: string }>()
    const twice = theirs.results.find(login => player.logins.some(mine => mine.provider === login.provider))
    if (twice) throw new Refused(409, `Both accounts have a ${label(twice.provider)} login. Remove one of them first`)
    if (merge !== other.id) return json({ merge: { player_id: other.id, player: other.name, scores: other.scores } })
    await used()
    await takeIn(env, player.id, other.id)
    await env.DB.batch(rename(env.DB, player.id, row.provider, row.name))
    await emptyTrash(env)
    return me(request, env)
}

/** Make `other` part of `player`. Nothing that either of them kept private becomes public by it. */
async function takeIn(env: Env, player: number, other: number) {
    const now = Date.now()
    const beyond = `id IN (SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY board ORDER BY score DESC, created) AS place FROM runs WHERE player = ?1 AND hidden = 0) WHERE place > ${KEPT})`
    await env.DB.batch([
        env.DB.prepare(`UPDATE players SET banned = max(players.banned, them.banned), anonymous = max(players.anonymous, them.anonymous),
            profile = CASE WHEN them.unlisted THEN 0 ELSE profile END, leaderboards = CASE WHEN them.hides THEN 0 ELSE leaderboards END, chosen = CASE WHEN them.hides AND leaderboards IS NOT 0 THEN ?3 ELSE chosen END
            FROM (SELECT banned, anonymous, leaderboards IS 0 AND EXISTS (SELECT 1 FROM runs WHERE player = ?2) AS hides,
                profile = 0 AND EXISTS (SELECT 1 FROM runs WHERE player = ?2) AS unlisted FROM players WHERE id = ?2) AS them WHERE players.id = ?1`).bind(player, other, now),
        env.DB.prepare('UPDATE identities SET player = ?1, name = coalesce(name, (SELECT name FROM players WHERE id = ?2)) WHERE player = ?2').bind(player, other),
        // Every link keeps working. If both have one to the same group, the game goes on updating the one that `player` had.
        env.DB.prepare(`UPDATE shared_groups SET player = ?1, source = CASE WHEN EXISTS (SELECT 1 FROM shared_groups mine WHERE mine.player = ?1 AND mine.source = shared_groups.source)
            THEN source || '-' || id ELSE source END WHERE player = ?2`).bind(player, other),
        env.DB.prepare('UPDATE runs SET player = ?1, best = 0 WHERE player = ?2').bind(player, other),
        env.DB.prepare(`INSERT INTO deleted_scores (player, board, score, deleted) SELECT ?1, board, score, deleted FROM deleted_scores WHERE player = ?2
            ON CONFLICT (player, board) DO UPDATE SET score = max(score, excluded.score), deleted = max(deleted, excluded.deleted)`).bind(player, other),
        ...['deleted_scores', 'tokens', 'logins'].map(table => env.DB.prepare(`DELETE FROM ${table} WHERE player = ?`).bind(other)),
        env.DB.prepare(`INSERT OR REPLACE INTO trash (key, after) SELECT replay_key, 0 FROM runs WHERE ${beyond} AND replay_key IS NOT NULL`).bind(player),
        env.DB.prepare(`DELETE FROM runs WHERE ${beyond}`).bind(player),
        env.DB.prepare('DELETE FROM players WHERE id = ?').bind(other),
        ...pickBest(env, player),
    ])
}

/** Take a login off the account. The last one stays, because nobody could get back in. */
export async function unlink(request: Request, env: Env) {
    // Otherwise a banned player could take a login off and start again with it.
    const player = await whoSent(request, env)
    const { provider } = await readJson(request)
    if (!player.logins.some(login => login.provider === provider)) throw new Refused(404, 'You have no such login')
    const [gone] = await env.DB.batch([
        env.DB.prepare(`DELETE FROM identities WHERE player = ?1 AND provider = ?2 AND (SELECT count(*) FROM identities WHERE player = ?1) > 1
            AND EXISTS (SELECT 1 FROM players WHERE id = ?1 AND banned = 0)`).bind(player.id, provider),
        env.DB.prepare(`UPDATE players SET name_from = i.provider, name = coalesce(i.name, players.name) FROM identities i
            WHERE players.id = ?1 AND i.player = ?1 AND NOT EXISTS (SELECT 1 FROM identities WHERE player = ?1 AND provider = players.name_from)`).bind(player.id),
    ])
    if (!gone!.meta.changes) throw new Refused(409, 'This is your only login. Add another one first, or delete the account')
    return me(request, env)
}
