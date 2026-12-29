/**
 * BreezyAim's leaderboards. The server never simulates a run: anyone can watch a replay, and the game works out its score again
 * when they do. It only stores finished replays of scenarios that an admin has published, and scenario groups that a player made a
 * link to, which is what keeps it from being used as storage for anything else.
 */
import { groupFile, groupPage, hideGroup, isGroup, share, unshare } from './groups'
import { json, readBody, readJson, Refused } from './http'
import { login, logout, whoSent, type Player } from './login'
import { MOST_BYTES, readReplay } from './replay'

const MOST_SCENE = 512 * 1024
const UPLOADS_AN_HOUR = 60
/** The best few of each player on each board, so there is another to show if one is hidden. */
const KEPT = 3
const HOUR = 3_600_000

async function boards(env: Env) {
    // A new version of a scenario keeps its name. The website shows the newest first.
    const { results } = await env.DB.prepare('SELECT id, name, unit, duration AS duration_ms FROM boards ORDER BY name, created DESC').all()
    return json(results, { 'cache-control': 'public, max-age=60' })
}

async function board(id: string, env: Env) {
    const [about, entries] = await env.DB.batch([
        env.DB.prepare('SELECT id, name, unit, duration AS duration_ms FROM boards WHERE id = ?').bind(id),
        env.DB.prepare(`SELECT r.id AS run, p.id AS player_id, p.name AS player, r.score, r.created AS at FROM runs r JOIN players p ON p.id = r.player
            WHERE r.board = ? AND r.best = 1 ORDER BY r.score DESC, r.created LIMIT 100`).bind(id),
    ])
    if (!about?.results[0]) throw new Refused(404, 'There is no leaderboard for this scenario')
    const runs = entries!.results as { score: number }[]
    // Equal scores share a rank.
    let rank = 0
    return json({ ...about.results[0], entries: runs.map((r, i) => ({ rank: rank = i && runs[i - 1]!.score === r.score ? rank : i + 1, ...r })) }, { 'cache-control': 'public, max-age=15' })
}

async function scene(id: string, env: Env) {
    const text = await env.DB.prepare('SELECT scene FROM boards WHERE id = ?').bind(id).first<string>('scene')
    if (text === null) throw new Refused(404, 'There is no leaderboard for this scenario')
    return new Response(text, { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff' } })
}

async function replay(id: string, env: Env) {
    const row = await env.DB.prepare('SELECT replay_key, replay FROM runs WHERE id = ? AND hidden = 0').bind(id).first<{ replay_key: string | null, replay: number[] }>()
    if (!row) throw new Refused(404, 'There is no such run')
    // Rows written before the R2 rollout still have their file in D1.
    const body = row.replay_key ? (await env.REPLAYS.get(row.replay_key))?.body : new Uint8Array(row.replay)
    if (!body) throw new Error(`Missing replay for ${id}`)
    return new Response(body, { headers: {
        'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${id}.aat"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    } })
}

/** Point `best` at the player's highest run that is still allowed. Statements for a batch. */
const pickBest = (env: Env, player: number, board: string) => [
    env.DB.prepare('UPDATE runs SET best = 0 WHERE player = ? AND board = ? AND best = 1').bind(player, board),
    env.DB.prepare(`UPDATE runs SET best = 1 WHERE id = (SELECT id FROM runs WHERE player = ?1 AND board = ?2 AND hidden = 0
        AND (SELECT banned FROM players WHERE id = ?1) = 0 ORDER BY score DESC, created LIMIT 1)`).bind(player, board),
]

/** Replays and groups count towards the same limit. */
async function countUpload(player: Player, env: Env) {
    const hour = Math.floor(Date.now() / HOUR)
    const uploads = await env.DB.prepare('UPDATE players SET uploads = CASE WHEN hour = ?1 THEN uploads + 1 ELSE 1 END, hour = ?1 WHERE id = ?2 RETURNING uploads').bind(hour, player.id).first<number>('uploads')
    if (uploads! > UPLOADS_AN_HOUR) throw new Refused(429, 'Too many uploads. Try again in an hour')
}

async function submit(request: Request, url: URL, env: Env) {
    const player = await whoSent(request, env)
    await countUpload(player, env)
    const raw = await readBody(request, MOST_BYTES)
    const read = await readReplay(raw)
    if (typeof read === 'string') throw new Refused(400, read)
    const [found, mine] = await env.DB.batch([
        env.DB.prepare('SELECT name, unit, duration FROM boards WHERE id = ?').bind(read.board),
        env.DB.prepare('SELECT score FROM runs WHERE player = ? AND board = ? AND best = 1').bind(player.id, read.board),
    ])
    const on = found!.results[0] as { name: string, unit: string, duration: number } | undefined
    if (!on) throw new Refused(404, 'There is no leaderboard for this scenario with these settings')
    if (read.elapsed !== on.duration) throw new Refused(400, 'Only finished runs count')
    // Points are among the notes, which only the game can unpack.
    const score = on.unit === 'percent' ? read.percent : Number(url.searchParams.get('points') ?? NaN)
    if (!Number.isFinite(score) || Math.abs(score) > 1e9 || on.unit === 'percent' && (score < 0 || score > 100)) throw new Refused(400, 'Impossible score')
    const best = (mine!.results[0] as { score: number } | undefined)?.score
    const answer = { board: read.board, scenario: on.name, score, unit: on.unit }
    if (best !== undefined && score <= best) return json({ ...answer, accepted: false, best })
    // A run ID covers inputs, not the whole file. Give each upload its own
    // key so duplicates and delayed deletes can never change another upload.
    const key = `${read.id}/${crypto.randomUUID()}.aat`
    await env.REPLAYS.put(key, raw)
    const added = await env.DB.prepare(`INSERT INTO runs (id, board, player, score, format, created, replay, replay_key)
        VALUES (?, ?, ?, ?, ?, ?, X'', ?) ON CONFLICT (id) DO NOTHING`)
        .bind(read.id, read.board, player.id, score, read.format, Date.now(), key).run()
    if (!added.meta.changes) {
        await removeFiles(env, [key])
        throw new Refused(409, 'This run was already submitted')
    }
    const done = await env.DB.batch([
        ...pickBest(env, player.id, read.board),
        env.DB.prepare(`DELETE FROM runs WHERE player = ?1 AND board = ?2 AND hidden = 0 AND id NOT IN
            (SELECT id FROM runs WHERE player = ?1 AND board = ?2 AND hidden = 0 ORDER BY score DESC, created LIMIT ${KEPT}) RETURNING replay_key`).bind(player.id, read.board),
        env.DB.prepare('SELECT count(*) + 1 AS rank FROM runs WHERE board = ? AND best = 1 AND score > ?').bind(read.board, score),
    ])
    const pruned = done[2]!.results as { replay_key: string | null }[]
    await removeFiles(env, pruned.flatMap(row => row.replay_key ? [row.replay_key] : []))
    return json({ ...answer, accepted: true, run: read.id, rank: (done.at(-1)!.results[0] as { rank: number }).rank })
}

// Cleanup failures must not make a committed score look like a failed upload.
async function removeFiles(env: Env, keys: string[]) {
    if (keys.length) await env.REPLAYS.delete(keys).catch(error => console.error('Replay cleanup failed', keys, error))
}

const needAdmin = (player: Player) => { if (!player.admin) throw new Refused(403, 'Only an admin can do this') }

async function publish(id: string, request: Request, url: URL, env: Env) {
    needAdmin(await whoSent(request, env))
    const unit = url.searchParams.get('unit')
    if (unit !== 'percent' && unit !== 'points') throw new Refused(400, 'unit must be percent or points')
    const text = new TextDecoder().decode(await readBody(request, MOST_SCENE))
    let scene: { duration?: unknown, base?: { name?: unknown } }
    try { scene = JSON.parse(text) } catch { throw new Refused(400, 'Expected a scenario') }
    const name = scene?.base?.name
    if (typeof name !== 'string' || !Number.isInteger(scene.duration)) throw new Refused(400, 'Expected a scenario')
    await env.DB.prepare(`INSERT INTO boards (id, name, unit, scene, duration, created) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, scene = excluded.scene`).bind(id, name, unit, text, scene.duration, Date.now()).run()
    return json({ board: id, scenario: name, unit })
}

async function hide(id: string, request: Request, env: Env, group = false) {
    needAdmin(await whoSent(request, env))
    const { hidden } = await readJson(request)
    if (typeof hidden !== 'boolean') throw new Refused(400, 'hidden must be true or false')
    if (group) return hideGroup(id, hidden, env)
    const run = await env.DB.prepare('UPDATE runs SET hidden = ? WHERE id = ? RETURNING player, board').bind(+hidden, id).first<{ player: number, board: string }>()
    if (!run) throw new Refused(404, 'There is no such run')
    await env.DB.batch(pickBest(env, run.player, run.board))
    return json({ run: id, hidden, player_id: run.player })
}

async function ban(id: number, request: Request, env: Env) {
    needAdmin(await whoSent(request, env))
    const { banned } = await readJson(request)
    if (typeof banned !== 'boolean') throw new Refused(400, 'banned must be true or false')
    const name = await env.DB.prepare('UPDATE players SET banned = ? WHERE id = ? RETURNING name').bind(+banned, id).first<string>('name')
    if (name === null) throw new Refused(404, 'There is no such player')
    const { results } = await env.DB.prepare('SELECT DISTINCT board FROM runs WHERE player = ?').bind(id).all<{ board: string }>()
    if (results.length) await env.DB.batch(results.flatMap(r => pickBest(env, id, r.board)))
    return json({ player_id: id, player: name, banned })
}

/** What `tools/release.py` calls the builds, their types, and the names that players get them under. */
const BUILDS: [RegExp, string, string][] = [
    [/^BreezyAim-\d+\.\d+\.\d+\.exe$/, 'application/vnd.microsoft.portable-executable', 'BreezyAim.exe'],
    [/^BreezyAim-Setup-\d+\.\d+\.\d+\.exe$/, 'application/vnd.microsoft.portable-executable', 'BreezyAim-Setup.exe'],
    [/^BreezyAim-\d+\.\d+\.\d+-linux-x64\.tar\.gz$/, 'application/gzip', 'BreezyAim-linux-x64.tar.gz'],
    [/^BreezyAim-\d+\.\d+\.\d+\.dmg$/, 'application/x-apple-diskimage', 'BreezyAim.dmg'],
]

/**
 * A version of the game, or the signed note that says which is newest for a system. Only `tools/release.py` puts files there, and the game checks
 * the signature itself, so nothing here has to be trusted.
 */
async function release(name: string, env: Env) {
    const note = /^(windows|windows-setup|linux|mac)\.json$/.test(name)
    const [, type, saved] = BUILDS.find(([pattern]) => pattern.test(name)) ?? []
    if (!note && !type) throw new Refused(404, 'Not found')
    const file = await env.RELEASES.get(name)
    if (!file) throw new Refused(404, 'There is no such version')
    return new Response(file.body, { headers: {
        'content-type': type ?? 'application/json', 'content-length': String(file.size), 'x-content-type-options': 'nosniff',
        'cache-control': note ? 'public, max-age=60' : 'public, max-age=86400', ...saved && { 'content-disposition': `attachment; filename="${saved}"` },
    } })
}

const TYPES: Record<string, string> = {
    html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', txt: 'text/plain; charset=utf-8', vert: 'text/plain; charset=utf-8',
    frag: 'text/plain; charset=utf-8', wasm: 'application/wasm', png: 'image/png', ttf: 'font/ttf',
}

/** A file of the browser version or the replay viewer, which `tools/release.py web` keeps up to date with the other versions. */
async function built(folder: string, name: string, request: Request, env: Env) {
    const type = /^[\w-]+\.[a-z]+$/.test(name) ? TYPES[name.split('.')[1]!] : undefined
    const file = type && await env.RELEASES.get(`${folder}/${name}`, { onlyIf: request.headers })
    if (!file) throw new Refused(404, 'Not found')
    // The names stay the same between versions, so browsers ask each time whether theirs is still the newest.
    const headers = {
        'content-type': type, etag: file.httpEtag, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff',
        // These two make the browser's clock finer for the game.
        ...folder === 'play' && { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' },
    }
    return 'body' in file ? new Response(file.body, { headers }) : new Response(null, { status: 304, headers })
}

/** What a link to a run says about it in a chat, such as Discord. */
async function describe(run: string, env: Env) {
    const row = await env.DB.prepare(`SELECT p.name AS player, b.name AS scenario, b.unit, r.score, r.best,
        (SELECT count(*) + 1 FROM runs o WHERE o.board = r.board AND o.best = 1 AND o.score > r.score) AS rank
        FROM runs r JOIN players p ON p.id = r.player JOIN boards b ON b.id = r.board WHERE r.id = ? AND r.hidden = 0 AND p.banned = 0`)
        .bind(run).first<{ player: string, scenario: string, unit: string, score: number, best: number, rank: number }>()
    if (!row) return null
    const score = row.unit === 'percent' ? `${row.score.toFixed(2)}%` : `${row.score.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} points`
    return { title: `${row.player}: ${score} on ${row.scenario}`, text: `${row.best ? `#${row.rank} on the leaderboard. ` : ''}Watch the replay in your browser.` }
}

/** The replay viewer's page for one run. */
async function watchPage(run: string, env: Env) {
    // The preview is only an extra, so the page works without it.
    const [file, about] = await Promise.all([env.RELEASES.get('replay/index.html'), describe(run, env).catch(error => { console.error('No preview', run, error); return null })])
    if (!file) throw new Refused(404, 'Not found')
    const page = new Response(file.body, { headers: { 'content-type': TYPES.html!, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' } })
    if (!about) return page
    // Players choose their names. The rewriter escapes what goes in here.
    const say = (content: string) => ({ element(meta: Element) { meta.setAttribute('content', content) } })
    return new HTMLRewriter().on('title', { element(title) { title.setInnerContent(`${about.title} | BreezyAim`) } })
        .on('meta[property="og:title"]', say(about.title)).on('meta[property="og:description"]', say(about.text)).on('meta[name="description"]', say(about.text)).transform(page)
}

async function route(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (request.method === 'GET' && url.pathname.startsWith('/releases/')) return release(url.pathname.slice('/releases/'.length), env)
    const [, folder, slash, file] = request.method === 'GET' && url.pathname.match(/^\/(play|replay)(\/(.*))?$/) || []
    // The page finds its files beside it, so its address has to end in a slash.
    if (folder && !slash) return Response.redirect(`${url.origin}/${folder}/${url.search}`, 301)
    if (folder && (!file || file === 'index.html')) {
        // The game used to show these itself.
        const old = folder === 'play' ? url.searchParams.get('replay') : null, run = url.searchParams.get('run') ?? ''
        if (old !== null) return Response.redirect(`${url.origin}/replay/?run=${encodeURIComponent(old)}`, 301)
        if (folder === 'replay' && /^[0-9a-f]{32}$/.test(run)) return watchPage(run, env)
    }
    if (folder) return built(folder, file || 'index.html', request, env)
    if (request.method === 'GET' && url.pathname.startsWith('/g/')) return groupPage(url.pathname.slice('/g/'.length), env)
    const answered = await login(request, url, env)
    if (answered) return answered
    const [, kind, id = '', what = ''] = url.pathname.match(/^\/api\/([a-z]+)(?:\/([0-9a-f]+)(?:\/([a-z]+))?)?$/) ?? []
    const isBoard = /^[0-9a-f]{20}$/.test(id), isRun = /^[0-9a-f]{32}$/.test(id), isPlayer = /^[1-9][0-9]{0,14}$/.test(id)
    switch (`${request.method} ${kind}${id && '/id'}${what && `/${what}`}`) {
        case 'GET bests': {
            const player = await whoSent(request, env)
            const { results } = await env.DB.prepare(`SELECT b.id, r.score FROM boards b
                LEFT JOIN runs r ON r.board = b.id AND r.player = ? AND r.best = 1`).bind(player.id).all()
            return json(results, { 'cache-control': 'private, no-store' })
        }
        case 'GET me': { const { id, name, admin } = await whoSent(request, env); return json({ player_id: id, player: name, admin }) }
        case 'DELETE me': return logout(request, env)
        case 'GET boards': return boards(env)
        case 'GET boards/id': if (isBoard) return board(id, env); break
        case 'GET boards/id/scene': if (isBoard) return scene(id, env); break
        case 'PUT boards/id': if (isBoard) return publish(id, request, url, env); break
        case 'POST runs': return submit(request, url, env)
        case 'GET runs/id': if (isRun) return replay(id, env); break
        case 'POST runs/id/hide': if (isRun) return hide(id, request, env); break
        case 'POST groups': {
            const player = await whoSent(request, env)
            await countUpload(player, env)
            return share(request, player, env)
        }
        case 'GET groups/id': return groupFile(id, env)
        case 'DELETE groups/id': if (isGroup(id)) return unshare(id, await whoSent(request, env), env); break
        case 'POST groups/id/hide': if (isGroup(id)) return hide(id, request, env, true); break
        case 'POST players/id/ban': if (isPlayer) return ban(Number(id), request, env); break
    }
    throw new Refused(404, 'Not found')
}

export default {
    async fetch(request, env) {
        try { return await route(request, env) } catch (error) {
            const known = error instanceof Refused
            if (!known) console.error(error)
            return Response.json({ error: known ? error.message : 'Something went wrong' }, { status: known ? error.status : 500, headers: { 'cache-control': 'no-store' } })
        }
    },
} satisfies ExportedHandler<Env>
