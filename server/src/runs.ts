/** What both uploading and account management do to runs and their files. */

/** The best few of each player on each board, so there is another to show if one is hidden. */
export const KEPT = 3

/** Point `best` at the player's highest run that is still allowed, on one board or on all of them. Statements for a batch. */
export const pickBest = (env: Env, player: number, board = '') => [
    env.DB.prepare(`UPDATE runs SET best = 0 WHERE player = ?1 AND (?2 = '' OR board = ?2) AND best = 1`).bind(player, board),
    env.DB.prepare(`UPDATE runs SET best = 1 WHERE player = ?1 AND (?2 = '' OR board = ?2)
        AND id = (SELECT id FROM runs other WHERE other.player = runs.player AND other.board = runs.board AND other.hidden = 0 ORDER BY other.score DESC, other.created LIMIT 1)
        AND EXISTS (SELECT 1 FROM players WHERE id = ?1 AND banned = 0 AND leaderboards IS NOT 0)`).bind(player, board),
]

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
