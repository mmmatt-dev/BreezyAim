// Runs Wrangler for the official server: `npm run live -- deploy`. Its IDs stay out of the repository, in ~/.config/breezyaim/server.json
// or where BREEZYAIM_SERVER_CONFIG says: { "name", "database_name", "database_id", "vars": { "DISCORD_CLIENT_ID", "ADMINS" } }
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const here = import.meta.dirname
const from = process.env.BREEZYAIM_SERVER_CONFIG || path.join(os.homedir(), '.config/breezyaim/server.json')
const live = JSON.parse(fs.readFileSync(from, 'utf8'))
for (const value of [live.name, live.database_name, live.database_id, live.vars?.DISCORD_CLIENT_ID, live.vars?.ADMINS])
    if (!value) throw new Error(`${from} is incomplete`)
// Comments in wrangler.jsonc have lines of their own.
const config = JSON.parse(fs.readFileSync(path.join(here, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''))
config.name = live.name
// The custom domain is attached in Cloudflare. Older games still log in and update via workers.dev.
config.workers_dev = true
Object.assign(config.d1_databases[0], { database_name: live.database_name, database_id: live.database_id })
Object.assign(config.vars, live.vars)
// Beside wrangler.jsonc, because its paths start there. Git ignores it.
fs.writeFileSync(path.join(here, 'wrangler.live.json'), JSON.stringify(config, null, 2))
const words = process.argv.slice(2)
if (words.length) process.exitCode = spawnSync('npx', ['wrangler', ...words, '--config', 'wrangler.live.json'], { cwd: here, stdio: 'inherit' }).status ?? 1
