/** What both uploading and account management do to runs and their files, and what others can see of them. */
import { sendReplay, type StoredReplay } from './account'
import { json, Refused } from './http'

/** The best few of each player on each board, so there is another to show if one is hidden. */
export const KEPT = 3

/** Point `best` at the player's highest run that is still allowed, on one board or on all of them. Statements for a batch. */
export const pickBest = (env: Env, player: number, board = '') => [
    env.DB.prepare(`UPDATE runs SET best = 0 WHERE player = ?1 AND (?2 = '' OR board = ?2) AND best = 1`).bind(player, board),
    env.DB.prepare(`UPDATE runs SET best = 1 WHERE player = ?1 AND (?2 = '' OR board = ?2)
        AND id = (SELECT id FROM runs other WHERE other.player = runs.player AND other.board = runs.board AND other.hidden = 0 ORDER BY other.score DESC, other.created LIMIT 1)
        AND EXISTS (SELECT 1 FROM players WHERE id = ?1 AND banned = 0 AND leaderboards IS NOT 0)`).bind(player, board),
]

/**
 * Whether others can see run `r` of player `p`. Everything that shows a run to anyone but its player has to ask this, every time, so
 * that hiding a run, banning a player or leaving the leaderboards also ends the links that are out there.
 */
const VISIBLE = 'r.hidden = 0 AND p.banned = 0 AND p.leaderboards IS NOT 0'
/** Who a run is by, as others see it. */
const SHOWN_AS = `CASE WHEN p.anonymous THEN 'Player ' || p.id ELSE p.name END`
/** It doesn't say which, because that is between the player and the moderators. */
const GONE = 'This replay isn’t available. Its player or a moderator may have taken it down'

/** Drop what is `beyond` the runs to keep, and remember where links to it should lead. `values` are for `beyond`. Statements for a batch. */
export const dropRuns = (env: Env, beyond: string, ...values: unknown[]) => [
    env.DB.prepare(`INSERT OR REPLACE INTO trash (key, after) SELECT replay_key, 0 FROM runs WHERE ${beyond} AND replay_key IS NOT NULL`).bind(...values),
    env.DB.prepare(`INSERT OR REPLACE INTO replaced_runs (id, player, board) SELECT id, player, board FROM runs WHERE ${beyond}`).bind(...values),
    env.DB.prepare(`DELETE FROM runs WHERE ${beyond}`).bind(...values),
]

export async function replay(id: string, env: Env) {
    const row = await env.DB.prepare(`SELECT r.replay_key, r.replay FROM runs r JOIN players p ON p.id = r.player WHERE r.id = ? AND ${VISIBLE}`).bind(id).first<StoredReplay>()
    if (!row) throw new Refused(404, GONE)
    return sendReplay(env, id, row)
}

export interface Best { run: string, score: number, rank: number }
export interface About {
    run: string, board: string, scenario: string, unit: 'percent' | 'points', duration_ms: number, player: string, score: number, at: number
    /** Its place on the leaderboard, or null if the player has a better run. `best` is that one. */
    rank: number | null, best: Best | null
}

const RANK = '(SELECT count(*) + 1 FROM runs o WHERE o.board = r.board AND o.best = 1 AND o.score > r.score) AS rank'

const bestOf = (env: Env, player: number, board: string) => env.DB.prepare(`SELECT r.id AS run, r.score, ${RANK} FROM runs r WHERE r.player = ? AND r.board = ? AND r.best = 1`).bind(player, board).first<Best>()

/** What others can know about a run, or null if they can't see it. */
export async function aboutRun(id: string, env: Env): Promise<About | null> {
    const row = await env.DB.prepare(`SELECT r.id AS run, r.board, b.name AS scenario, b.unit, b.duration AS duration_ms, ${SHOWN_AS} AS player, r.score, r.created AS at, r.best AS listed, ${RANK}, p.id
        FROM runs r JOIN players p ON p.id = r.player JOIN boards b ON b.id = r.board WHERE r.id = ? AND ${VISIBLE}`).bind(id).first<About & { rank: number, listed: number, id: number }>()
    if (!row) return null
    const { listed, id: player, ...about } = row
    return listed ? { ...about, best: null } : { ...about, rank: null, best: await bestOf(env, player, row.board) }
}

/** The same for a page or a program. For a run that was replaced, the refusal says what replaced it. */
export async function runDetails(id: string, env: Env) {
    const about = await aboutRun(id, env)
    if (about) return json(about)
    // Only as long as the player has something to show there. Otherwise this is like any other run that is gone.
    const old = await env.DB.prepare(`SELECT r.player AS id, r.board, b.name AS scenario, b.unit, ${SHOWN_AS} AS player FROM replaced_runs r JOIN players p ON p.id = r.player JOIN boards b ON b.id = r.board
        WHERE r.id = ? AND p.banned = 0 AND p.leaderboards IS NOT 0`).bind(id).first<{ id: number, board: string, scenario: string, unit: string, player: string }>()
    const best = old && await bestOf(env, old.id, old.board)
    if (!best) throw new Refused(404, GONE)
    const { id: _, ...known } = old
    return json({ error: `${old.player} has beaten this run, and only each player’s best few are kept`, replaced: { ...known, best } }, {}, 404)
}

/** Delete the files that nothing needs any more. One that can't be deleted now stays listed for the next time, so this never fails a request. */
export async function emptyTrash(env: Env) {
    try {
        for (;;) {
            const { results } = await env.DB.prepare('SELECT key FROM trash WHERE after <= ? LIMIT 100').bind(Date.now()).all<{ key: string }>()
            if (!results.length) return
            const keys = results.map(row => row.key)
            await env.REPLAYS.delete(keys)
            await env.DB.prepare(`DELETE FROM trash WHERE key IN (${keys.map(() => '?').join()})`).bind(...keys).run()
        }
    } catch (error) { console.error('Replay cleanup failed', error) }
}
