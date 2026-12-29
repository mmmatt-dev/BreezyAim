/**
 * Links to scenario groups. A link is a copy of the file that the game exports, byte for byte, because `32` and `32.0` give a scenario
 * different leaderboards. The game checks every scenario in it before it saves anything, so this only checks what the page shows and
 * that the file is a group at all. The format is in docs/scenario-groups.md.
 */
import { json, readBody, Refused } from './http'
import { whoSent, type Player } from './login'
import { escape, page } from './page'
import { hex } from './replay'
import { emptyTrash } from './runs'

/** About a hundred adjusted scenarios. Reading one has to fit in the 10 ms that a free Worker gets. */
const MOST_GROUP = 512 * 1024
const MOST_MEMBERS = 200
/** Links that one player can have at a time. */
const MOST_LINKS = 50

export const isGroup = (id: string) => /^[0-9a-f]{16}$/.test(id)

interface Group { id: string, name: string, scenarios: string[] }

const plain = (text: unknown, most: number): text is string => typeof text === 'string' && text.trim() !== '' && new TextEncoder().encode(text).length <= most
    && !/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/.test(text)
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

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
    const mine = await env.DB.prepare('SELECT count(*) AS links, max(source = ?1) AS known, max(source = ?1 AND hidden) AS hidden FROM shared_groups WHERE player = ?2')
        .bind(group.id, player.id).first<{ links: number, known: number | null, hidden: number | null }>()
    if (mine!.hidden) throw new Refused(403, 'An admin has hidden this group')
    if (!mine!.known && mine!.links >= MOST_LINKS) throw new Refused(409, `You can have ${MOST_LINKS} links. Stop sharing a group first`)
    const now = Date.now(), id = hex(crypto.getRandomValues(new Uint8Array(8)))
    const key = `groups/${crypto.randomUUID()}.breezy`
    // If this stops halfway, the file is deleted later.
    await env.DB.prepare('INSERT INTO trash (key, after) VALUES (?, ?)').bind(key, now + 3_600_000).run()
    await env.REPLAYS.put(key, raw)
    // In one transaction, so the file that this replaces is the one that gets deleted. The player may have deleted their account by now.
    const [, saved] = await env.DB.batch<{ id: string }>([
        env.DB.prepare('INSERT OR REPLACE INTO trash (key, after) SELECT file_key, 0 FROM shared_groups WHERE player = ? AND source = ? AND hidden = 0').bind(player.id, group.id),
        env.DB.prepare(`INSERT INTO shared_groups (id, player, source, name, file_key, created, updated) SELECT ?1, id, ?3, ?4, ?5, ?6, ?6 FROM players WHERE id = ?2 AND banned = 0
            ON CONFLICT (player, source) DO UPDATE SET name = excluded.name, file_key = excluded.file_key, updated = excluded.updated WHERE hidden = 0 RETURNING id`)
            .bind(id, player.id, group.id, group.name, key, now),
        env.DB.prepare('DELETE FROM trash WHERE key = ?1 AND EXISTS (SELECT 1 FROM shared_groups WHERE player = ?2 AND source = ?3 AND file_key = ?1)').bind(key, player.id, group.id),
        env.DB.prepare('UPDATE trash SET after = 0 WHERE key = ?').bind(key),
    ])
    await emptyTrash(env)
    const link = saved!.results[0]
    if (!link) throw new Refused(409, 'This group can’t be shared any more')
    return json({ group: link.id, name: group.name, scenarios: group.scenarios.length })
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
    if (player === null) throw new Refused(404, 'There is no such group')
    return json({ group: id, hidden, player_id: player })
}

async function find(id: string, env: Env) {
    const row = isGroup(id) ? await env.DB.prepare(`SELECT g.name, g.file_key, g.updated, CASE WHEN p.anonymous THEN 'Player ' || p.id ELSE p.name END AS player FROM shared_groups g JOIN players p ON p.id = g.player
        WHERE g.id = ? AND g.hidden = 0 AND p.banned = 0`).bind(id).first<{ name: string, file_key: string, updated: number, player: string }>() : null
    if (!row) throw new Refused(404, 'This link doesn’t lead to a group. The player may have stopped sharing it')
    const file = await env.REPLAYS.get(row.file_key)
    if (!file) throw new Error(`Missing file for group ${id}`)
    return { ...row, file }
}

/** The file, for the game. */
export const groupFile = async (id: string, env: Env) => sendGroup(id, (await find(id, env)).file)

/** A player's own, for their export. Also one that nobody else can open now. */
export async function ownGroup(request: Request, env: Env, id: string) {
    const player = await whoSent(request, env, true)
    const key = await env.DB.prepare('SELECT file_key FROM shared_groups WHERE id = ? AND player = ?').bind(id, player.id).first<string>('file_key')
    const file = key === null ? null : await env.REPLAYS.get(key)
    if (!file) throw new Refused(404, 'There is no such group')
    return sendGroup(id, file)
}

function sendGroup(id: string, file: R2ObjectBody) {
    return new Response(file.body, { headers: {
        'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${id}.breezy"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    } })
}

/** Where a link leads in a browser. Everything a player wrote is escaped here. */
export async function groupPage(id: string, env: Env) {
    try {
        const { name, player, updated, file } = await find(id, env)
        const { scenarios } = readGroup(new Uint8Array(await file.arrayBuffer()))
        const count = `${scenarios.length} scenario${scenarios.length === 1 ? '' : 's'}`
        const about = `A group of ${count} from ${escape(player)}`
        return page(escape(name), `<p>${about}. Updated ${new Date(updated).toISOString().slice(0, 10)}.</p>
<p><a class="button" href="breezyaim://group/${id}">Open in app</a><a class="button" href="/play/?group=${id}">Play in browser</a><a class="button" href="/api/groups/${id}">Save the file</a></p>
<p>The game shows what is new to you and asks before it adds anything. <strong>Open in app</strong> needs <a href="/download">the desktop game</a>.</p>
<h2>Scenarios</h2><ul>${scenarios.map(s => `<li>${escape(s)}</li>`).join('')}</ul>`, 200, {},
            `<meta name="robots" content="noindex"><meta property="og:title" content="${escape(name)}"><meta property="og:description" content="${about}"><meta property="og:site_name" content="BreezyAim">`)
    } catch (error) {
        if (error instanceof Refused) return page('Group not found', `<p>${escape(error.message)}.</p>`, error.status)
        throw error
    }
}
