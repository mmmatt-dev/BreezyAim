/**
 * BreezyAim's leaderboards. The server never simulates a run: anyone can watch a replay, and the game works out its score again
 * when they do. It only stores finished replays of scenarios that an admin has published, and scenarios and groups that a player
 * made a link to, which is what keeps it from being used as storage for anything else.
 */
import { change, deleteAccount, deleteScores, exportAccount, logoutEverywhere, me, ownReplay, restoreScore, scores } from './account'
import { groupPage, hideGroup, isGroup, ownFile, share, shared, sharedFile, unshare } from './groups'
import { json, readBody, readJson, Refused } from './http'
import { login, logout, whoSent, type Player } from './login'
import { beginLink, finishLink, unlink } from './links'
import { profile, profilePage } from './profile'
import { MOST_BYTES, readReplay } from './replay'
import { aboutRun, dropRuns, emptyTrash, KEPT, pickBest, replay, runDetails } from './runs'
import { postScenario, scenarioPage } from './scenarios'
import { endSession, keepSession } from './sessions'
import { stats } from './stats'
import { report, visit } from './usage'

const MOST_SCENE = 512 * 1024
const UPLOADS_AN_HOUR = 60
const HOUR = 3_600_000

/** The page of a run, for people to share. */
const replayLink = (url: URL, run: string) => `${url.origin}/replay/${run}`

async function boards(env: Env) {
    // A new version of a scenario keeps its name. The website shows the newest first.
    const { results } = await env.DB.prepare('SELECT id, name, unit, duration AS duration_ms FROM boards ORDER BY name, created DESC').all()
    return json(results, { 'cache-control': 'public, max-age=60' })
}

async function board(id: string, url: URL, env: Env) {
    const [about, entries] = await env.DB.batch([
        env.DB.prepare('SELECT id, name, unit, duration AS duration_ms FROM boards WHERE id = ?').bind(id),
        env.DB.prepare(`SELECT r.id AS run, p.id AS player_id, CASE WHEN p.anonymous THEN 'Player ' || p.id ELSE p.name END AS player, p.profile, r.score, r.created AS at FROM runs r JOIN players p ON p.id = r.player
            WHERE r.board = ? AND r.best = 1 ORDER BY r.score DESC, r.created LIMIT 100`).bind(id),
    ])
    if (!about?.results[0]) throw new Refused(404, 'There is no leaderboard for this scenario')
    const runs = entries!.results as { run: string, score: number, profile: number }[]
    // Equal scores share a rank.
    let rank = 0
    return json({ ...about.results[0], entries: runs.map((r, i) => ({ rank: rank = i && runs[i - 1]!.score === r.score ? rank : i + 1, ...r, profile: !!r.profile, url: replayLink(url, r.run) })) }, { 'cache-control': 'public, max-age=15' })
}

async function scene(id: string, env: Env) {
    const text = await env.DB.prepare('SELECT scene FROM boards WHERE id = ?').bind(id).first<string>('scene')
    if (text === null) throw new Refused(404, 'There is no leaderboard for this scenario')
    return new Response(text, { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff' } })
}

/** The game shows the first sentence. Versions from before this choice existed get these too. */
function needToTakePart(player: Pick<Player, 'leaderboards'>) {
    if (player.leaderboards === null) throw new Refused(403, 'Not sent. Choose Account in BreezyAim to join the leaderboards, or update the game if it has no Account button')
    if (!player.leaderboards) throw new Refused(403, 'Leaderboards are off. Choose Account in BreezyAim to join them')
}

/** Replays, groups and scenarios count towards the same limit. Past it, a request only reads. */
async function countUpload(player: Player, env: Env) {
    const hour = Math.floor(Date.now() / HOUR)
    const uploads = await env.DB.prepare('UPDATE players SET uploads = CASE WHEN hour = ?1 THEN uploads + 1 ELSE 1 END, hour = ?1 WHERE id = ?2 AND (hour <> ?1 OR uploads < ?3) RETURNING uploads').bind(hour, player.id, UPLOADS_AN_HOUR).first<number>('uploads')
    if (uploads === null) throw new Refused(429, 'Too many uploads. Try again in an hour')
}

async function submit(request: Request, url: URL, env: Env) {
    const player = await whoSent(request, env)
    needToTakePart(player)
    await countUpload(player, env)
    const raw = await readBody(request, MOST_BYTES)
    const read = await readReplay(raw)
    if (typeof read === 'string') throw new Refused(400, read)
    const [found, mine, deleted, known] = await env.DB.batch([
        env.DB.prepare('SELECT name, unit, duration FROM boards WHERE id = ?').bind(read.board),
        env.DB.prepare('SELECT score FROM runs WHERE player = ? AND board = ? AND best = 1').bind(player.id, read.board),
        env.DB.prepare('SELECT score FROM deleted_scores WHERE player = ? AND board = ?').bind(player.id, read.board),
        env.DB.prepare('SELECT 1 FROM runs WHERE id = ?1 UNION ALL SELECT 1 FROM refused_runs WHERE id = ?1').bind(read.id),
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
    const floor = (deleted!.results[0] as { score: number } | undefined)?.score
    if (floor !== undefined && score <= floor) return json({ ...answer, accepted: false, best: floor, deleted: true })
    // Before the file costs a write to the bucket. The insert below still decides if two arrive at once.
    if (known!.results.length) throw new Refused(409, 'This run was already submitted')
    // A run ID covers inputs, not the whole file. Give each upload its own
    // key so duplicates and delayed deletes can never change another upload.
    const key = `${read.id}/${crypto.randomUUID()}.aat`, now = Date.now()
    // If this stops halfway, the file is deleted later.
    await env.DB.prepare('INSERT INTO trash (key, after) VALUES (?, ?)').bind(key, now + HOUR).run()
    await env.REPLAYS.put(key, raw)
    const beyond = `player = ?1 AND board = ?2 AND hidden = 0 AND id NOT IN (SELECT id FROM runs WHERE player = ?1 AND board = ?2 AND hidden = 0 ORDER BY score DESC, created LIMIT ${KEPT})`
    const done = await env.DB.batch([
        // The player may have left, deleted this score or deleted their account while the file was on its way.
        env.DB.prepare(`INSERT INTO runs (id, board, player, score, format, created, replay, replay_key) SELECT ?1, ?2, p.id, ?4, ?5, ?6, X'', ?7 FROM players p
            WHERE p.id = ?3 AND p.banned = 0 AND p.leaderboards = 1 AND NOT EXISTS (SELECT 1 FROM deleted_scores WHERE player = ?3 AND board = ?2 AND score >= ?4)
            AND NOT EXISTS (SELECT 1 FROM refused_runs WHERE id = ?1) ON CONFLICT (id) DO NOTHING`).bind(read.id, read.board, player.id, score, read.format, now, key),
        env.DB.prepare('DELETE FROM deleted_scores WHERE player = ?1 AND board = ?2 AND EXISTS (SELECT 1 FROM runs WHERE id = ?3 AND replay_key = ?4)').bind(player.id, read.board, read.id, key),
        env.DB.prepare('DELETE FROM trash WHERE key = ?2 AND EXISTS (SELECT 1 FROM runs WHERE id = ?1 AND replay_key = ?2)').bind(read.id, key),
        env.DB.prepare('UPDATE trash SET after = 0 WHERE key = ?').bind(key),
        ...pickBest(env, player.id, read.board),
        ...dropRuns(env, beyond, player.id, read.board),
        env.DB.prepare('SELECT count(*) + 1 AS rank FROM runs WHERE board = ? AND best = 1 AND score > ?').bind(read.board, score),
    ])
    await emptyTrash(env)
    if (!done[0]!.meta.changes) {
        needToTakePart(await whoSent(request, env))
        const floor = await env.DB.prepare('SELECT score FROM deleted_scores WHERE player = ? AND board = ?').bind(player.id, read.board).first<number>('score')
        if (floor !== null && score <= floor) return json({ ...answer, accepted: false, best: floor, deleted: true })
        throw new Refused(409, 'This run was already submitted')
    }
    return json({ ...answer, accepted: true, run: read.id, url: replayLink(url, read.id), rank: (done.at(-1)!.results[0] as { rank: number }).rank })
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
    await env.DB.batch(pickBest(env, id))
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

const shown = (score: number, unit: string) => unit === 'percent' ? `${score.toFixed(2)}%` : `${score.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} points`

/** Seconds from `83.5`, `83.5s`, `1m23s` or `1:23.5`, as in replay/viewer.js. */
function seconds(text: string | null) {
    const m = /^(?:(\d{1,4})(?:m|:))?(\d{1,6}(?:\.\d+)?)?s?$/.exec(text?.trim() ?? '')
    return m ? Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0) : 0
}

/** The replay viewer's page for one run. What it says about the run is for chats, such as Discord, which don't run the page's code. */
async function watchPage(run: string, url: URL, env: Env) {
    // The preview is only an extra, so the page works without it.
    const [file, about] = await Promise.all([env.RELEASES.get('replay/index.html'), /^[0-9a-f]{32}$/.test(run) ? aboutRun(run, env).catch(error => { console.error('No preview', run, error); return undefined }) : null])
    if (!file) throw new Refused(404, 'Not found')
    // Asked for again every time, and kept out of searches, so that a run taken down is gone from here at once.
    const page = new Response(file.body, { status: about === null ? 404 : 200, headers: { 'content-type': TYPES.html!, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' } })
    const from = seconds(url.searchParams.get('t')), start = Math.floor(from)
    const title = about ? `${about.player}: ${shown(about.score, about.unit)} on ${about.scenario}` : about === null ? 'Replay not available' : ''
    if (!title) return page
    const text = !about ? 'It may have been taken down, or replaced by a better run.' : [about.rank ? `#${about.rank} on the leaderboard.` : 'Since beaten by the same player.',
        start > 0 && start * 1000 < about.duration_ms ? `Watch from ${Math.floor(start / 60)}:${String(start % 60).padStart(2, '0')} in your browser.` : 'Watch the replay in your browser.'].join(' ')
    // Players choose their names. The rewriter escapes what goes in here.
    const say = (content: string) => ({ element(meta: Element) { meta.setAttribute('content', content) } })
    return new HTMLRewriter().on('title', { element(element) { element.setInnerContent(`${title} | BreezyAim`) } })
        .on('meta[property="og:title"]', say(title)).on('meta[property="og:description"]', say(text)).on('meta[name="description"]', say(text))
        .on('meta[property="og:url"]', say(`${replayLink(url, run)}${about && start > 0 && start * 1000 < about.duration_ms ? `?t=${from}` : ''}`)).transform(page)
}

async function route(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (request.method === 'GET' && url.pathname.startsWith('/releases/')) return release(url.pathname.slice('/releases/'.length), env)
    const [, folder, slash, file] = request.method === 'GET' && url.pathname.match(/^\/(play|replay)(\/(.*))?$/) || []
    // The page finds its files beside it, so its address has to end in a slash.
    if (folder && !slash) return Response.redirect(`${url.origin}/${folder}/${url.search}`, 301)
    if (folder && (!file || file === 'index.html')) {
        // Runs had these addresses before each got a page of its own.
        const old = url.searchParams.get(folder === 'play' ? 'replay' : 'run'), start = url.searchParams.get('t')
        if (old !== null) return Response.redirect(`${replayLink(url, encodeURIComponent(old) || 'none')}${start ? `?t=${encodeURIComponent(start)}` : ''}`, 301)
    }
    // Anything that isn't a file. A link that was cut short gets the page too, which says so.
    if (folder === 'replay' && file && !file.includes('.')) {
        if (file.endsWith('/')) return Response.redirect(`${replayLink(url, file.replace(/\/.*$/, ''))}${url.search}`, 301)
        if (!file.includes('/')) return watchPage(file, url, env)
    }
    if (folder) return built(folder, file || 'index.html', request, env)
    if (request.method === 'GET' && url.pathname.startsWith('/g/')) return groupPage(url.pathname.slice('/g/'.length), url, env)
    if (request.method === 'GET' && url.pathname.startsWith('/s/')) return scenarioPage(url.pathname.slice('/s/'.length), url, env)
    if (request.method === 'GET' && url.pathname.startsWith('/players/')) return profilePage(url, env)
    const answered = await login(request, url, env) ?? await stats(request, url, env)
    if (answered) return answered
    const [, kind, id = '', what = ''] = url.pathname.match(/^\/api\/([a-z]+)(?:\/([0-9a-f]+)(?:\/([a-z]+))?)?$/) ?? []
    const isBoard = /^[0-9a-f]{20}$/.test(id), isRun = /^[0-9a-f]{32}$/.test(id), isPlayer = /^[1-9][0-9]{0,14}$/.test(id)
    switch (`${request.method} ${kind}${id && '/id'}${what && `/${what}`}`) {
        // The score to beat on each board: the player's best, or the one they deleted. Every version of the game uploads what beats these.
        case 'GET bests': {
            const player = await whoSent(request, env)
            if (!player.leaderboards) return json([])
            const { results } = await env.DB.prepare(`SELECT b.id, CASE WHEN d.score IS NULL OR r.score > d.score THEN r.score ELSE d.score END AS score, d.score IS NOT NULL AND (r.score IS NULL OR r.score <= d.score) AS deleted FROM boards b
                LEFT JOIN runs r ON r.board = b.id AND r.player = ?1 AND r.best = 1
                LEFT JOIN deleted_scores d ON d.board = b.id AND d.player = ?1`).bind(player.id).all<{ id: string, score: number | null, deleted: number }>()
            return json(results.map(({ deleted, ...best }) => deleted ? { ...best, deleted: true } : best), { 'cache-control': 'private, no-store' })
        }
        case 'GET me': return keepSession(request, await me(request, env), env)
        case 'PATCH me': return change(request, env)
        // Games from before accounts could be deleted log out with this, so it can never mean more.
        case 'DELETE me': return endSession(request, logout(request, env))
        case 'DELETE logins': return endSession(request, logoutEverywhere(request, env))
        case 'POST link': return beginLink(request, env)
        case 'POST links': return finishLink(request, env)
        case 'DELETE links': return unlink(request, env)
        case 'GET scores': return scores(request, env)
        case 'DELETE scores': return deleteScores(request, env)
        case 'DELETE scores/id': if (isBoard) return deleteScores(request, env, id); break
        case 'POST scores/id/restore': if (isBoard) return restoreScore(request, env, id); break
        case 'GET account': return exportAccount(request, env)
        case 'GET account/id': if (isRun) return ownReplay(request, env, id); if (isGroup(id)) return ownFile(request, env, id); break
        case 'DELETE account': return endSession(request, deleteAccount(request, env))
        case 'GET boards': return boards(env)
        case 'GET boards/id': if (isBoard) return board(id, url, env); break
        case 'GET boards/id/scene': if (isBoard) return scene(id, env); break
        case 'PUT boards/id': if (isBoard) return publish(id, request, url, env); break
        case 'POST usage': case 'POST visits':
            if (!(await env.COUNTS.limit({ key: sender(request) })).success) throw new Refused(429, 'Too many requests. Try again in a minute')
            return kind === 'usage' ? report(request, env) : visit(request, env)
        case 'POST runs': return submit(request, url, env)
        case 'GET runs/id': if (isRun) return replay(id, env); break
        case 'GET runs/id/about': if (isRun) return runDetails(id, env); break
        case 'POST runs/id/hide': if (isRun) return hide(id, request, env); break
        case 'POST groups': {
            const player = await whoSent(request, env)
            await countUpload(player, env)
            return share(request, player, env)
        }
        case 'POST scenarios': {
            const player = await whoSent(request, env)
            await countUpload(player, env)
            return postScenario(request, player, env)
        }
        case 'GET shared': return shared(request, env)
        case 'GET groups/id': return sharedFile(id, 'group', env)
        case 'GET scenarios/id': return sharedFile(id, 'scenario', env)
        // Both kinds share their IDs, so these two work for scenarios too.
        case 'DELETE groups/id': if (isGroup(id)) return unshare(id, await whoSent(request, env, true), env); break
        case 'POST groups/id/hide': if (isGroup(id)) return hide(id, request, env, true); break
        case 'GET players/id': return profile(id, url, env)
        case 'POST players/id/ban': if (isPlayer) return ban(Number(id), request, env); break
    }
    throw new Refused(404, 'Not found')
}

/** Whose requests to count together. One home has a whole /64 of IPv6 addresses. */
function sender(request: Request) {
    const ip = request.headers.get('cf-connecting-ip') ?? ''
    if (!ip.includes(':')) return ip
    const [start = '', end = ''] = ip.split('::'), first = start.split(':'), last = end ? end.split(':') : []
    return [...first, ...Array(Math.max(0, 8 - first.length - last.length)).fill('0'), ...last].slice(0, 4).join(':')
}

export default {
    async fetch(request, env) {
        try {
            // Before anything that costs a database or bucket operation.
            if (!(await env.REQUESTS.limit({ key: sender(request) })).success) throw new Refused(429, 'Too many requests. Try again in a minute')
            return await route(request, env)
        } catch (error) {
            const known = error instanceof Refused
            if (!known) console.error(error)
            return Response.json({ error: known ? error.message : 'Something went wrong' }, { status: known ? error.status : 500, headers: { 'cache-control': 'no-store' } })
        }
    },
} satisfies ExportedHandler<Env>
