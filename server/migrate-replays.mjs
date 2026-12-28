// Run from server/ after deploying the R2-aware Worker. Safe to restart.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

const args = process.argv.slice(2)
if (!['--local', '--remote'].includes(args[0]) || ![1, 3].includes(args.length) || (args.length === 3 && args[1] !== '--config')) throw new Error('Pass --local or --remote, and --config FILE if it is not wrangler.jsonc')
const wrangler = (command, input) => execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...command, ...args],
    { input, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, CI: '1', WRANGLER_HIDE_BANNER: 'true' } })
const sql = command => JSON.parse(wrangler(['d1', 'execute', 'DB', '--command', command, '--json']).toString())[0].results

for (;;) {
    const [row] = sql('SELECT id, hex(replay) AS bytes FROM runs WHERE replay_key IS NULL LIMIT 1')
    if (!row) break
    if (!/^[a-f0-9]{32}$/.test(row.id) || !row.bytes) throw new Error('Invalid legacy run')
    const bytes = Buffer.from(row.bytes, 'hex')
    const key = `${row.id}/${randomUUID()}.aat`
    const object = `breezyaim-replays/${key}`
    wrangler(['r2', 'object', 'put', object, '--pipe'], bytes)
    const copy = wrangler(['r2', 'object', 'get', object, '--pipe'])
    if (!bytes.equals(copy)) throw new Error(`Verification failed for ${object}`)
    const changed = sql(`UPDATE runs SET replay_key = '${key}', replay = X'' WHERE id = '${row.id}' AND replay_key IS NULL RETURNING id`)
    if (!changed.length) wrangler(['r2', 'object', 'delete', object])
    else console.log(`Verified and moved ${row.id} (${bytes.length} bytes)`)
}
