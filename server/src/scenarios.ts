/**
 * Pages of single scenarios. `/s/snapglide?speed=80&seed=42` is one that comes with the game: the link says everything, so nothing is
 * stored and nobody has to log in. `/s/0123456789abcdef?seed=42` is one that a player made, whose file is kept like a group's (groups.ts).
 * Tuning and seeds are in the address for both, so every variant of a scenario uses the same file.
 *
 * What comes with the game is in builtin.json, which a test of the game keeps up to date. Nothing that a player wrote ever gets in there.
 */
import BUILTIN from './builtin.json'
import { find, isGroup, isObject, plain, shareScenario, some } from './groups'
import { readBody, Refused } from './http'
import type { Player } from './login'
import { COUNTED, escape, page, social } from './page'

/** An adjusted scenario takes about 5 KB. */
const MOST_SCENARIO = 64 * 1024
/** Built-in scenarios in a link to a group. The game has the same limit. */
const MOST_LISTED = 24

interface About { description?: string, moves?: string, technique?: string, tags?: string }
interface Setup { [name: string]: unknown }
interface Scenario { name: string, about: About, seconds: number, setup: Setup }

const builtin = new Map<string, Scenario>(BUILTIN.map(({ id, ...scenario }) => [id, scenario]))

/** The limits are the game's own, which checks them again. */
const between = (least: number, most: number, unit = '', whole = false) => (text: string) => {
    const value = Number(text)
    return /^-?\d+(\.\d+)?(e-?\d+)?$/.test(text) && value >= least && value <= most && (!whole || Number.isInteger(value)) ? `${value}${unit}` : null
}
const oneOf = (names: Record<string, string>) => (text: string) => Object.hasOwn(names, text) ? names[text]! : null
const switched = oneOf({ true: 'On', false: 'Off' })
/** What a link can say, in the words of the CLI and in the order that the page shows it. */
const FIELDS: Record<string, [string, (text: string) => string | null]> = {
    speed: ['Speed', between(0.0001, 1000, '%')], size: ['Target size', between(0.0001, 1000, '%')], distance: ['Distance', between(0.0001, 1000, '%')],
    acceleration: ['Acceleration', between(0.0001, 10000, '%')], shape: ['Shape', oneOf({ sphere: 'Sphere', pill: 'Pill', horizontal: 'Wide pill', box: 'Box' })],
    duration: ['Duration', between(1, 600, ' s')], elevation: ['Elevation', between(-30, 30, '°')], racing_line: ['Racing line', switched],
    targets: ['Targets', between(1, 12, '', true)], hits: ['Hits to kill', between(1, 100, '', true)], mode: ['Mode', oneOf({ clicking: 'Clicking', switching: 'Target switching' })], wobble: ['Wobble', switched],
    seed: ['Seed', text => /^\d{1,20}$/.test(text) && BigInt(text) < 1n << 64n ? text : null],
}

/** The tuning and seed in an address, and that part of the address again without anything else. */
function readTuning(url: URL) {
    const rows: [string, string][] = [], query: string[] = []
    for (const [key, [label, read]] of Object.entries(FIELDS)) {
        const text = url.searchParams.get(key)
        if (text === null) continue
        const shown = read(text)
        if (shown === null) throw new Refused(400, 'This link is damaged. Ask for it again')
        rows.push([label, shown])
        query.push(`${key}=${text}`)
    }
    return { rows, query: query.length ? `?${query.join('&')}` : '' }
}

function readScenario(raw: Uint8Array): Scenario {
    let file: unknown
    try { file = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) } catch { throw new Refused(400, 'This is not a BreezyAim scenario') }
    if (!isObject(file) || !plain(file.name, 200) || !plain(file.id, 240)) throw new Refused(400, 'The scenario has no valid name or ID')
    if (!Array.isArray(file.pattern) && !isObject(file.targets) && !isObject(file.setup)) throw new Refused(400, 'This is not a BreezyAim scenario')
    const about = isObject(file.about) ? file.about : {}, seconds = file.seconds ?? 60
    for (const text of Object.values(about)) if (typeof text !== 'string' || text.length > 4000) throw new Refused(400, 'The scenario’s description is too long')
    if (typeof seconds !== 'number') throw new Refused(400, 'This is not a BreezyAim scenario')
    return { name: file.name, about: about as About, seconds, setup: isObject(file.setup) ? file.setup : {} }
}

export async function postScenario(request: Request, player: Player, env: Env) {
    const raw = new Uint8Array(await readBody(request, MOST_SCENARIO))
    return shareScenario(raw, readScenario(raw).name, player, env)
}

const NEEDS = '<strong>Open in BreezyAim</strong> needs <a href="/download">the desktop game</a>.'
const actions = (what: string, id: string, query: string) => {
    const more = escape(query.slice(1))
    return `<a class="button" href="breezyaim://${what}/${id}${more && `?${more}`}">Open in BreezyAim</a><a class="button" href="/play/?${what}=${id}${more && `&amp;${more}`}">Play in browser</a>`
}

/** Everything that a player wrote is escaped here. */
export async function scenarioPage(id: string, url: URL, env: Env) {
    try {
        const { rows, query } = readTuning(url)
        const ours = builtin.get(id)
        if (!ours && !isGroup(id)) throw new Refused(404, 'This link doesn’t lead to a scenario. Check that all of it was copied')
        const theirs = ours ? null : await find(id, 'scenario', env)
        const { name, about, seconds, setup } = ours ?? readScenario(new Uint8Array(await theirs!.file.arrayBuffer()))
        const from = ours ? 'A Breezy scenario, which comes with the game' : `Made by a player and shared by ${escape(theirs!.player)}`
        const seeded = url.searchParams.has('seed'), tuned = rows.length > +seeded
        // What it lasts without this link's own duration.
        if (!url.searchParams.has('duration')) rows.unshift(['Duration', `${typeof setup.duration === 'number' ? setup.duration : seconds} s`])
        const short = rows.filter(([label]) => label !== 'Duration' || url.searchParams.has('duration')).map(([label, value]) => `${label} ${value}`).join(' · ')
        const text = (about.description ?? '').trim()
        const preview = [short, text.length > 200 ? `${text.slice(0, 200)}…` : text, ours ? 'Play it in your browser or in BreezyAim.' : `Shared by ${theirs!.player}.`].filter(Boolean).join('\n')
        const title = escape(name) + (tuned ? ' (tuned)' : '')
        return page(title, `<p>${from}.</p>${text && `<p>${escape(text)}</p>`}
<p>${actions('scenario', id, query)}${ours ? '' : `<a class="button" href="/api/scenarios/${id}">Save the file</a>`}</p>
<p>The game shows what this is and asks before it adds or changes anything. ${NEEDS}</p>
<h2>${tuned ? 'This variant' : 'Setup'}</h2><table>${[...rows, ...about.moves ? [['Moves', about.moves]] : [], ...about.technique ? [['Practises', about.technique]] : [], ...about.tags ? [['Tags', about.tags]] : []]
            .map(([label, value]) => `<tr><th scope="row">${label}</th><td>${escape(value!)}</td></tr>`).join('')}</table>
${tuned ? '<p>Percentages are of the original. Each variant keeps its own scores.</p>' : ''}${seeded ? '<p>With the same seed, the targets move the same way for everyone.</p>' : ''}`, 200,
            ours ? { 'cache-control': 'public, max-age=300' } : {}, (ours && !query ? '' : '<meta name="robots" content="noindex">') + social(url.origin, `/s/${id}${query}`, title, escape(preview)) + COUNTED)
    } catch (error) {
        if (error instanceof Refused) return page('Scenario not found', `<p>${escape(error.message)}.</p>`, error.status)
        throw error
    }
}

/** `/g/snapglide,swiftglide?name=Warm%20up`, a group of nothing but built-in scenarios. Whoever makes one can write any name, and no admin could hide it, so only the game shows it. */
export function builtinGroup(ids: string, url: URL) {
    const list = ids.split(','), scenarios = list.map(id => builtin.get(id))
    if (list.length > MOST_LISTED || new Set(list).size !== list.length || scenarios.some(scenario => !scenario)) throw new Refused(404, 'This link doesn’t lead to a group. Check that all of it was copied')
    const name = url.searchParams.get('name')
    if (name !== null && !plain(name, 32)) throw new Refused(400, 'This link is damaged. Ask for it again')
    const query = name === null ? '' : `?name=${encodeURIComponent(name)}`
    const title = `${list.length} Breezy scenario${list.length === 1 ? '' : 's'}`
    return page(title, `<p>A group of scenarios that come with the game.</p>
<p>${actions('group', ids, query)}</p>
<p>The game shows what is new to you and asks before it adds anything. ${NEEDS}</p>
<h2>Scenarios</h2><ul>${list.map((id, i) => `<li><a href="/s/${id}">${escape(scenarios[i]!.name)}</a>. ${escape(scenarios[i]!.about.description ?? '')}</li>`).join('')}</ul>`, 200,
        { 'cache-control': 'public, max-age=300' }, '<meta name="robots" content="noindex">' + social(url.origin, `/g/${ids}${query}`, title, escape(some(scenarios.map(scenario => scenario!.name)))) + COUNTED)
}
