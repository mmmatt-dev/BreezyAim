/**
 * Anonymous usage totals. A report from the game has no ID in it. The game works out by itself whether it is its first of the day, week,
 * month or ever, so adding those up counts players without telling them apart. Only the totals are stored: not the report, when it came or
 * from which address.
 */
import BUILTIN from './builtin.json'
import { json, readBody, readJson, Refused } from './http'

/** What the game can report and what /stats calls it. `src/usage.blood` has the same names. */
export const FEATURES: Record<string, string> = {
    settings: 'Settings', tuning: 'Played with own tuning', 'racing-line': 'Racing line', 'same-seed': 'Same seed again', preview: 'Aimbot preview', guide: 'Scenario guide',
    'save-scenario': 'Save as', groups: 'Scenario groups', search: 'Search', 'old-run': 'Opened an earlier run', technique: 'Technique', 'watch-replay': 'Watched a replay', 'replay-graph': 'Replay graph',
    'mouse-path': 'Mouse path', 'slow-motion': 'Slow motion', 'replay-zoom': 'Replay zoom', leaderboard: 'Leaderboards', 'watch-online': 'Watched a leaderboard run', account: 'Account',
    'share-replay': 'Shared a replay', 'share-scenario': 'Shared a scenario', 'share-group': 'Shared a group', import: 'Opened a file or link', 'performance-lab': 'Performance Lab', data: 'Your data and backups',
    cli: 'Command line', agent: 'Agent (MCP)',
}
export const SCENARIOS: Record<string, string> = { ...Object.fromEntries(BUILTIN.map(scenario => [scenario.id, scenario.name])), own: 'Players’ own scenarios' }
export const SYSTEMS: Record<string, string> = { windows: 'Windows', mac: 'Mac', linux: 'Linux', browser: 'Browser' }
/** By the first part of the address, so what comes after it, such as a run, never gets here. */
export const PAGES: Record<string, string> = {
    home: 'Home', download: 'Download', leaderboards: 'Leaderboards', play: 'Play in browser', replay: 'Replay viewer', players: 'Player profiles', g: 'Shared groups', s: 'Shared scenarios', privacy: 'Privacy',
    'get-windows': 'Clicked Download for Windows', 'get-mac': 'Clicked Download for Mac', 'get-linux': 'Clicked Download for Linux',
}
const FIRSTS = ['day', 'week', 'month', 'new']
/** Far more than anyone does between two reports. It limits what a made-up one can do. */
const MOST_USES = 1000
/** Anyone can make up versions, so a day only has room for this many. */
const MOST_VERSIONS = 40

type Row = [kind: string, name: string, people: number, uses: number]

export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)

const add = (env: Env, rows: Row[]) => env.DB.prepare(`INSERT INTO usage (day, kind, name, people, uses)
    SELECT ?1, value ->> 0, value ->> 1, value ->> 2, value ->> 3 FROM json_each(?2) WHERE value ->> 0 <> 'version'
        OR EXISTS (SELECT 1 FROM usage WHERE day = ?1 AND kind = 'version' AND name = value ->> 1) OR (SELECT count(*) FROM usage WHERE day = ?1 AND kind = 'version') < ${MOST_VERSIONS}
    ON CONFLICT (day, kind, name) DO UPDATE SET people = people + excluded.people, uses = uses + excluded.uses`).bind(dayOf(Date.now()), JSON.stringify(rows)).run()

/** `{ "settings": [times, 1 if it is the first mention today] }`. Names that this server doesn't know, such as those of a newer game, are left out. */
function* counts(kind: string, known: Record<string, string>, given: unknown): Generator<Row> {
    if (given === undefined) return
    if (!given || typeof given !== 'object' || Array.isArray(given)) throw new Refused(400, 'Expected counts')
    for (const [name, value] of Object.entries(given)) {
        const [uses, first] = Array.isArray(value) ? value : []
        if (!Number.isInteger(uses) || uses < 1 || first !== 0 && first !== 1) throw new Refused(400, 'Expected counts')
        if (Object.hasOwn(known, name)) yield [kind, name, first, Math.min(uses, MOST_USES)]
    }
}

export async function report(request: Request, env: Env) {
    const { version, system, first, features, scenarios } = await readJson(request, 8192)
    if (typeof version !== 'string' || !/^\d{1,3}\.\d{1,3}\.\d{1,4}$/.test(version) || typeof system !== 'string' || !Object.hasOwn(SYSTEMS, system)) throw new Refused(400, 'Expected a version and a system')
    if (!Array.isArray(first) || new Set(first).size !== first.length || first.some(name => !FIRSTS.includes(name)) || first.length && !first.includes('day')) throw new Refused(400, 'Expected what this is the first report of')
    const rows: Row[] = [...first.map((name): Row => ['active', name, 1, 1]), ...counts('feature', FEATURES, features), ...counts('scenario', SCENARIOS, scenarios)]
    if (first.length) rows.push(['system', system, 1, 1], ['version', version, 1, 1])
    if (rows.length) await add(env, rows)
    return json({ counted: true })
}

/** A page of the website was opened. */
export async function visit(request: Request, env: Env) {
    // Browsers say this themselves, so no other site can count for us.
    if (request.headers.get('sec-fetch-site') !== 'same-origin') throw new Refused(403, 'Only for our own pages')
    const name = new TextDecoder().decode(await readBody(request, 64))
    if (!Object.hasOwn(PAGES, name)) throw new Refused(400, 'There is no such page')
    await add(env, [['page', name, 0, 1]])
    return json({ counted: true })
}
