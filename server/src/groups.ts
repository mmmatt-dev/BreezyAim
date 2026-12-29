/**
 * Links to what players made: scenario groups and single scenarios. A link is a copy of the file that the game exports, byte for byte,
 * because `32` and `32.0` give a scenario different leaderboards. The game checks every scenario in it before it saves anything, so this
 * only checks what the page shows and that the file is what it says. docs/scenario-groups.md has the format, and scenarios.ts the pages of
 * scenarios. Built-in ones need none of this, because their links say it all.
 *
 * Both are rows of `shared_groups`. A scenario's `source` is `scenario:` and the hash of its file, which no group's ID can be.
 */
import { json, readBody, Refused } from './http'
import { whoSent, type Player } from './login'
import { COUNTED, escape, page, social } from './page'
import { hex } from './replay'
import { emptyTrash } from './runs'
import { builtinGroup } from './scenarios'

/** About a hundred adjusted scenarios. Reading one has to fit in the 10 ms that a free Worker gets. */
const MOST_GROUP = 512 * 1024
const MOST_MEMBERS = 200
/** Links of each kind that one player can have at a time. */
const MOST_LINKS = 50

export type Kind = 'group' | 'scenario'
const SCENARIO = 'scenario:'
/** In SQL, whether a row is a scenario. */
const IS_SCENARIO = `substr(source, 1, ${SCENARIO.length}) = '${SCENARIO}'`
const kindOf = (source: string): Kind => source.startsWith(SCENARIO) ? 'scenario' : 'group'

export const isGroup = (id: string) => /^[0-9a-f]{16}$/.test(id)

interface Group { id: string, name: string, scenarios: string[] }

export const plain = (text: unknown, most: number): text is string => typeof text === 'string' && text.trim() !== '' && new TextEncoder().encode(text).length <= most
    && !/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/.test(text)
export const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

function readGroup(raw: Uint8Array): Group {
    let file: unknown
    try { file = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) } catch { throw new Refused(400, 'This is not a BreezyAim group') }
    if (!isObject(file) || file.breezy !== 'group') throw new Refused(400, 'This is not a BreezyAim group')
    if (file.version !== 1) throw new Refused(400, 'This group format is not supported')
    const { id, name, members } = file
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,240}$/.test(id) || !plain(name, 32)) throw new Refused(400, 'The group has no valid name or ID')
    if (!Array.isArray(members) || !members.length || members.length > MOST_MEMBERS) throw new Refused(400, `A group has 1 to ${MOST_MEMBERS} scenarios`)
    const scenarios = members.map((member: unknown) => {
        const named = isObject(member) ? 'builtin' in member ? member : member.scenario : null
        if (!isObject(named) || !plain(named.name, 200)) throw new Refused(400, 'A scenario in the group has no valid name')
        return named.name
    })
    return { id, name, scenarios }
}

/** Make a link to a group, or put a newer version of the group behind the link that this player has for it. */
export async function share(request: Request, player: Player, env: Env) {
    const raw = await readBody(request, MOST_GROUP)
    const group = readGroup(raw)
    return json({ group: await keep('group', group.id, group.name, raw, player, env), name: group.name, scenarios: group.scenarios.length })
}

/**
 * Make a link to a scenario. What is behind it never changes, so that a link with a seed or tuning keeps meaning the same run. The same
 * scenario again gives the link from before and stores nothing.
 */
export async function shareScenario(raw: Uint8Array<ArrayBuffer>, name: string, player: Player, env: Env) {
    const source = SCENARIO + hex(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)))
    const known = await env.DB.prepare('SELECT id FROM shared_groups WHERE player = ? AND source = ? AND hidden = 0').bind(player.id, source).first<string>('id')
    return json({ scenario: known ?? await keep('scenario', source, name, raw, player, env), name })
}

/** Store a file behind this player's link for `source`. Returns the link's ID. */
async function keep(kind: Kind, source: string, name: string, raw: Uint8Array, player: Player, env: Env) {
    const mine = await env.DB.prepare(`SELECT sum(${IS_SCENARIO} = ?3) AS links, max(source = ?1) AS known, max(source = ?1 AND hidden) AS hidden FROM shared_groups WHERE player = ?2`)
        .bind(source, player.id, +(kind === 'scenario')).first<{ links: number | null, known: number | null, hidden: number | null }>()
    if (mine!.hidden) throw new Refused(403, `An admin has hidden this ${kind}`)
    if (!mine!.known && (mine!.links ?? 0) >= MOST_LINKS) throw new Refused(409, `You can have ${MOST_LINKS} links to ${kind}s. Stop sharing one first`)
    const now = Date.now(), id = hex(crypto.getRandomValues(new Uint8Array(8)))
    const key = kind === 'group' ? `groups/${crypto.randomUUID()}.breezy` : `scenarios/${crypto.randomUUID()}.json`
    // If this stops halfway, the file is deleted later.
    await env.DB.prepare('INSERT INTO trash (key, after) VALUES (?, ?)').bind(key, now + 3_600_000).run()
    await env.REPLAYS.put(key, raw)
    // In one transaction, so the file that this replaces is the one that gets deleted. The player may have deleted their account by now.
    const [, saved] = await env.DB.batch<{ id: string }>([
        env.DB.prepare('INSERT OR REPLACE INTO trash (key, after) SELECT file_key, 0 FROM shared_groups WHERE player = ? AND source = ? AND hidden = 0').bind(player.id, source),
        env.DB.prepare(`INSERT INTO shared_groups (id, player, source, name, file_key, created, updated) SELECT ?1, id, ?3, ?4, ?5, ?6, ?6 FROM players WHERE id = ?2 AND banned = 0
            ON CONFLICT (player, source) DO UPDATE SET name = excluded.name, file_key = excluded.file_key, updated = excluded.updated WHERE hidden = 0 RETURNING id`)
            .bind(id, player.id, source, name, key, now),
        env.DB.prepare('DELETE FROM trash WHERE key = ?1 AND EXISTS (SELECT 1 FROM shared_groups WHERE player = ?2 AND source = ?3 AND file_key = ?1)').bind(key, player.id, source),
        env.DB.prepare('UPDATE trash SET after = 0 WHERE key = ?').bind(key),
    ])
    await emptyTrash(env)
    const link = saved!.results[0]
    if (!link) throw new Refused(409, `This ${kind} can’t be shared any more`)
    return link.id
}

/** Everything that this player has a link to. */
export async function shared(request: Request, env: Env) {
    const player = await whoSent(request, env, true)
    const { results } = await env.DB.prepare(`SELECT id, CASE WHEN ${IS_SCENARIO} THEN 'scenario' ELSE 'group' END AS kind, name, created, updated, hidden FROM shared_groups WHERE player = ? ORDER BY updated DESC`)
        .bind(player.id).all<{ hidden: number }>()
    return json(results.map(row => ({ ...row, hidden: !!row.hidden })))
}

export async function unshare(id: string, player: Player, env: Env) {
    const owner = await env.DB.prepare('SELECT player FROM shared_groups WHERE id = ?').bind(id).first<number>('player')
    if (owner !== null && owner !== player.id) throw new Refused(403, 'Another account made this link')
    // A hidden one stays, or sharing it again would bring it back. One that is gone already is fine.
    await env.DB.batch([
        env.DB.prepare('INSERT OR REPLACE INTO trash (key, after) SELECT file_key, 0 FROM shared_groups WHERE id = ? AND player = ? AND hidden = 0').bind(id, player.id),
        env.DB.prepare('DELETE FROM shared_groups WHERE id = ? AND player = ? AND hidden = 0').bind(id, player.id),
    ])
    await emptyTrash(env)
    return json({ group: id, shared: false })
}

export async function hideGroup(id: string, hidden: boolean, env: Env) {
    const player = await env.DB.prepare('UPDATE shared_groups SET hidden = ? WHERE id = ? RETURNING player').bind(+hidden, id).first<number>('player')
    if (player === null) throw new Refused(404, 'There is no such link')
    return json({ group: id, hidden, player_id: player })
}

export async function find(id: string, kind: Kind, env: Env) {
    const row = isGroup(id) ? await env.DB.prepare(`SELECT g.name, g.source, g.file_key, g.updated, CASE WHEN p.anonymous THEN 'Player ' || p.id ELSE p.name END AS player FROM shared_groups g JOIN players p ON p.id = g.player
        WHERE g.id = ? AND g.hidden = 0 AND p.banned = 0`).bind(id).first<{ name: string, source: string, file_key: string, updated: number, player: string }>() : null
    if (!row || kindOf(row.source) !== kind) throw new Refused(404, `This link doesn’t lead to a ${kind}. The player may have stopped sharing it`)
    const file = await env.REPLAYS.get(row.file_key)
    if (!file) throw new Error(`Missing file for ${kind} ${id}`)
    return { ...row, file }
}

/** The file, for the game. */
export const sharedFile = async (id: string, kind: Kind, env: Env) => sendFile(id, kind, (await find(id, kind, env)).file)

/** A player's own, for their export. Also one that nobody else can open now. */
export async function ownFile(request: Request, env: Env, id: string) {
    const player = await whoSent(request, env, true)
    const row = await env.DB.prepare('SELECT source, file_key FROM shared_groups WHERE id = ? AND player = ?').bind(id, player.id).first<{ source: string, file_key: string }>()
    const file = row && await env.REPLAYS.get(row.file_key)
    if (!file) throw new Refused(404, 'There is no such link')
    return sendFile(id, kindOf(row.source), file)
}

function sendFile(id: string, kind: Kind, file: R2ObjectBody) {
    return new Response(file.body, { headers: {
        'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${id}.${kind === 'group' ? 'breezy' : 'json'}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    } })
}

/** The first few names, for a preview in a chat. */
export const some = (names: string[]) => names.slice(0, 5).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '')

/** Where a link leads in a browser. Everything a player wrote is escaped here. */
export async function groupPage(id: string, url: URL, env: Env) {
    try {
        if (!isGroup(id)) return builtinGroup(id, url)
        const { name, player, updated, file } = await find(id, 'group', env)
        const { scenarios } = readGroup(new Uint8Array(await file.arrayBuffer()))
        const count = `${scenarios.length} scenario${scenarios.length === 1 ? '' : 's'}`
        const about = `A group of ${count} from ${escape(player)}`
        return page(escape(name), `<p>${about}. Updated ${new Date(updated).toISOString().slice(0, 10)}.</p>
<p><a class="button" href="breezyaim://group/${id}">Open in BreezyAim</a><a class="button" href="/play/?group=${id}">Play in browser</a><a class="button" href="/api/groups/${id}">Save the file</a></p>
<p>The game shows what is new to you and asks before it adds anything. <strong>Open in BreezyAim</strong> needs <a href="/download">the desktop game</a>.</p>
<h2>Scenarios</h2><ul>${scenarios.map(s => `<li>${escape(s)}</li>`).join('')}</ul>`, 200, {},
            '<meta name="robots" content="noindex">' + social(url.origin, `/g/${id}`, escape(name), `${about}: ${escape(some(scenarios))}`) + COUNTED)
    } catch (error) {
        if (error instanceof Refused) return page('Group not found', `<p>${escape(error.message)}.</p>`, error.status)
        throw error
    }
}
