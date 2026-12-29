// Runs the real Worker and database locally, with a stand-in for Discord.
import { getPlatformProxy } from 'wrangler'
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'

const here = path.join(import.meta.dirname, '..')
const sample = fs.readFileSync(path.join(here, '../tests/runs/20261227T170028146720Z-8596c2.aat'))
const boardId = sample.toString('hex', 4, 14)
const scene = fs.readFileSync(path.join(here, `../tests/runs/scenarios/${boardId}.json`))
const sha = (data: string | Buffer) => createHash('sha256').update(data).digest()
/** Players choose their own names. */
const AWKWARD = '"><script>x</script>&'
let discord: Server, worker: ChildProcess, base = '', folder = ''

/** The sample as another play of the same scenario, with its own seed. */
function run(percent: number, seed: number, change: (raw: Buffer) => void = () => {}) {
    const raw = Buffer.from(sample)
    raw.writeBigUInt64LE(BigInt(seed), 14)
    raw.writeDoubleLE(percent, 47)
    change(raw)
    sha(raw.subarray(0, -8)).copy(raw, raw.length - 8, 0, 8)
    return raw
}

const listen = (server: Server) => new Promise<number>(done => server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port)))
async function call(method: string, where: string, token = '', body?: Buffer | object) {
    const answer = await fetch(base + where, { method, headers: token ? { authorization: `Bearer ${token}` } : {},
        body: body === undefined ? undefined : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body) })
    return { status: answer.status, body: await answer.json() as any }
}

/** What a browser and the game do between them. The account's name is its ID. */
async function logIn(account: string) {
    const secret = randomBytes(32).toString('hex'), code = sha(secret).toString('hex')
    const begun = await fetch(`${base}/login?code=${code}`, { redirect: 'manual' })
    const cookie = begun.headers.get('set-cookie')!.split(';')[0]!
    const state = new URL(begun.headers.get('location')!).searchParams.get('state')!
    const page = await (await fetch(`${base}/login/discord?code=${account}&state=${state}`, { headers: { cookie } })).text()
    assert.ok(page.includes(`${code.slice(0, 4)}-${code.slice(4, 8)}`.toUpperCase()), page)
    assert.match(page, /existing and future personal bests.*will be public/, 'says what logging in makes public')
    assert.deepEqual((await call('POST', '/login/token', '', { secret })).body, { waiting: true })
    const ticket = page.match(/name="ticket" value="([0-9a-f]+)"/)![1]!
    const confirmed = await fetch(`${base}/login/confirm`, { method: 'POST', body: new URLSearchParams({ code, ticket }) })
    assert.equal(confirmed.status, 200)
    const { body } = await call('POST', '/login/token', '', { secret })
    assert.equal(body.player, `Player ${account}`)
    assert.deepEqual((await call('POST', '/login/token', '', { secret })).body, { waiting: true }, 'a login gives one token')
    return body.token as string
}

before(async () => {
    discord = createServer(async (request, answer) => {
        let body = ''
        for await (const part of request) body += part
        const form = new URLSearchParams(body)
        const send = (status: number, value: object) => answer.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
        if (request.url === '/api/v10/oauth2/token') {
            const right = request.headers.authorization === `Basic ${Buffer.from('app:hush').toString('base64')}` && form.get('redirect_uri') === `${base}/login/discord`
            return send(right && form.get('code') !== 'bad' ? 200 : 400, { access_token: form.get('code') })
        }
        const id = request.headers.authorization!.slice('Bearer '.length)
        send(200, { id, username: `user${id}`, global_name: id === '77' ? AWKWARD : `Player ${id}` })
    })
    const fake = `http://127.0.0.1:${await listen(discord)}`
    const spare = createServer(), port = await listen(spare)
    await new Promise(done => spare.close(done))
    base = `http://127.0.0.1:${port}`
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'breezyaim-server-'))
    const secrets = path.join(folder, 'env')
    fs.writeFileSync(secrets, `DISCORD_CLIENT_SECRET=hush\nDISCORD_CLIENT_ID=app\nADMINS=1\nDISCORD_URL=${fake}\n`)
    const wrangler = path.join(here, 'node_modules/wrangler/bin/wrangler.js')
    const options = { cwd: here, env: { ...process.env, CI: '1' } }
    const said: string[] = []
    const migrate = spawn(process.execPath, [wrangler, 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', folder], options)
    for (const stream of [migrate.stdout, migrate.stderr]) stream.on('data', d => said.push(String(d)))
    assert.equal(await new Promise(done => migrate.on('close', done)), 0, said.join(''))
    const game = path.join(folder, 'game')
    fs.writeFileSync(game, 'MZ pretend')
    const viewer = path.join(here, '../replay/index.html')
    for (const name of ['windows.json', 'linux.json', 'BreezyAim-1.2.3.exe', 'BreezyAim-1.2.3-linux-x64.tar.gz', 'BreezyAim-1.2.3.dmg', 'BreezyAim-Setup-1.2.3.exe', 'windows-setup.json', 'notes.txt', 'play/index.html', 'play/aim.wasm', 'play/notes.md', 'replay/index.html', 'replay/replay.wasm']) {
        const put = spawn(process.execPath, [wrangler, 'r2', 'object', 'put', `breezyaim-releases/${name}`, '--local', '--persist-to', folder, '--file', name === 'replay/index.html' ? viewer : game], options)
        for (const stream of [put.stdout, put.stderr]) stream.on('data', d => said.push(String(d)))
        assert.equal(await new Promise(done => put.on('close', done)), 0, said.join(''))
    }
    worker = spawn(process.execPath, [wrangler, 'dev', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', folder, '--env-file', secrets, '--show-interactive-dev-session=false'], options)
    for (const stream of [worker.stdout!, worker.stderr!]) stream.on('data', d => said.push(String(d)))
    for (let i = 0; ; i++) {
        if ((await fetch(`${base}/api/boards`).catch(() => null))?.ok) break
        if (i > 200 || worker.exitCode !== null) throw new Error(said.join(''))
        await new Promise(done => setTimeout(done, 100))
    }
})

after(async () => {
    discord?.close()
    if (worker && worker.exitCode === null) { worker.kill('SIGINT'); await new Promise(done => worker.on('close', done)) }
    if (folder) fs.rmSync(folder, { recursive: true, force: true })
})

test('from login to a moderated leaderboard', async () => {
    const [admin, ann, bob] = [await logIn('1'), await logIn('2'), await logIn('3')]
    assert.deepEqual((await call('GET', '/api/me', admin)).body, { player_id: 1, player: 'Player 1', admin: true })
    assert.equal((await call('GET', '/api/me', await logIn('2'))).body.player_id, 2, 'logging in again is the same player')

    // Nothing is stored until an admin publishes a scenario.
    assert.equal((await call('POST', '/api/runs', ann, run(50, 1))).status, 404)
    assert.equal((await call('PUT', `/api/boards/${boardId}?unit=percent`, ann, scene)).status, 403)
    assert.equal((await call('PUT', `/api/boards/${boardId}?unit=percent`, admin, scene)).status, 200)
    assert.equal((await call('GET', '/api/boards')).body[0].name, 'Snapglide')
    assert.deepEqual(Buffer.from(await (await fetch(`${base}/api/boards/${boardId}/scene`)).arrayBuffer()), scene)

    const first = await call('POST', '/api/runs', ann, run(50, 1))
    assert.equal(first.body.accepted, true)
    assert.equal(first.body.rank, 1)
    const other = (await call('POST', '/api/runs', bob, run(60, 2))).body
    assert.equal(other.rank, 1)
    assert.equal((await call('GET', '/api/bests')).status, 401)
    assert.deepEqual((await call('GET', '/api/bests', ann)).body, [{ id: boardId, score: 50 }])
    assert.deepEqual((await call('GET', '/api/bests', admin)).body, [{ id: boardId, score: null }])
    assert.deepEqual((await call('POST', '/api/runs', ann, run(40, 3))).body.accepted, false)
    assert.equal((await call('POST', '/api/runs', ann, run(65, 2))).status, 409, 'someone else’s run with a changed score')
    assert.deepEqual(Buffer.from(await (await fetch(`${base}/api/runs/${other.run}`)).arrayBuffer()), run(60, 2))
    const second = (await call('POST', '/api/runs', ann, run(70, 4))).body
    assert.equal(second.rank, 1)

    const shown = async () => (await call('GET', `/api/boards/${boardId}`)).body.entries.map((e: any) => [e.rank, e.player, e.score])
    assert.deepEqual(await shown(), [[1, 'Player 2', 70], [2, 'Player 3', 60]])
    assert.deepEqual(Buffer.from(await (await fetch(`${base}/api/runs/${second.run}`)).arrayBuffer()), run(70, 4))

    // Hiding a run brings back the one before it.
    assert.equal((await call('POST', `/api/runs/${second.run}/hide`, bob, { hidden: true })).status, 403)
    assert.equal((await call('POST', `/api/runs/${second.run}/hide`, admin, { hidden: true })).status, 200)
    assert.deepEqual(await shown(), [[1, 'Player 3', 60], [2, 'Player 2', 50]])
    assert.equal((await fetch(`${base}/api/runs/${second.run}`)).status, 404)
    await call('POST', `/api/runs/${second.run}/hide`, admin, { hidden: false })
    assert.deepEqual(await shown(), [[1, 'Player 2', 70], [2, 'Player 3', 60]])

    await call('POST', '/api/players/2/ban', admin, { banned: true })
    assert.deepEqual(await shown(), [[1, 'Player 3', 60]])
    assert.equal((await call('POST', '/api/runs', ann, run(80, 5))).status, 403)
    await call('POST', '/api/players/2/ban', admin, { banned: false })
    assert.deepEqual(await shown(), [[1, 'Player 2', 70], [2, 'Player 3', 60]])

    // Only the best three replays stay.
    for (const [score, seed] of [[80, 5], [90, 6]] as const) assert.equal((await call('POST', '/api/runs', ann, run(score, seed))).body.accepted, true)
    assert.equal((await fetch(`${base}/api/runs/${first.body.run}`)).status, 404)
    assert.equal((await fetch(`${base}/api/runs/${second.run}`)).status, 200)

    const proxy = await getPlatformProxy<Env>({ persist: { path: path.join(folder, 'v3') } })
    try {
        const { results } = await proxy.env.DB.prepare('SELECT replay_key, length(replay) AS bytes FROM runs').all<{ replay_key: string, bytes: number }>()
        assert.equal(results.length, 4)
        assert.ok(results.every(row => row.bytes === 0))
        const files = await proxy.env.REPLAYS.list()
        assert.deepEqual(files.objects.map(file => file.key).sort(), results.map(row => row.replay_key).sort())
    } finally { await proxy.dispose() }

    await call('DELETE', '/api/me', bob)
    assert.equal((await call('GET', '/api/me', bob)).status, 401)
})

const group = (more: object = {}) => ({ breezy: 'group', version: 1, id: 'warm-up-1', name: 'Warm <b>up</b>', members: [{ builtin: 'snapglide', name: 'Snapglide' }, { scenario: { name: 'Dots & "lines"', id: 'dots-1', radius: 32 } }], ...more })

test('a link to a group gives the exact file, and its player can update or remove it', async () => {
    const [admin, ann, bob] = [await logIn('1'), await logIn('31'), await logIn('32')]
    // Another JSON library would write 32.0 as 32, which has other leaderboards.
    const file = Buffer.from(JSON.stringify(group(), null, 2).replace('32', '32.0'))
    assert.equal((await call('POST', '/api/groups', '', file)).status, 401)
    const { group: id } = (await call('POST', '/api/groups', ann, file)).body
    assert.match(id, /^[0-9a-f]{16}$/)
    const get = async () => { const answer = await fetch(`${base}/api/groups/${id}`); return { status: answer.status, file: Buffer.from(await answer.arrayBuffer()) } }
    assert.deepEqual((await get()).file, file)
    const shown = await fetch(`${base}/g/${id}`), text = await shown.text()
    assert.equal(shown.status, 200)
    for (const part of ['Warm &#60;b&#62;up&#60;/b&#62;', 'Dots &#38; &#34;lines&#34;', 'from Player 31', `breezyaim://group/${id}`, `/play/?group=${id}`]) assert.ok(text.includes(part), part)
    assert.ok(!text.includes('<b>'))

    // The same group again keeps its link. Someone else's copy gets its own.
    const newer = Buffer.from(JSON.stringify(group({ name: 'Newer' })))
    assert.equal((await call('POST', '/api/groups', ann, newer)).body.group, id)
    assert.deepEqual((await get()).file, newer)
    const other = (await call('POST', '/api/groups', bob, newer)).body.group
    assert.notEqual(other, id)
    const proxy = await getPlatformProxy<Env>({ persist: { path: path.join(folder, 'v3') } })
    try { assert.equal((await proxy.env.REPLAYS.list({ prefix: 'groups/' })).objects.length, 2, 'the replaced file is gone') } finally { await proxy.dispose() }

    assert.equal((await call('POST', `/api/groups/${id}/hide`, bob, { hidden: true })).status, 403)
    assert.equal((await call('POST', `/api/groups/${id}/hide`, admin, { hidden: true })).status, 200)
    assert.deepEqual([(await get()).status, (await fetch(`${base}/g/${id}`)).status], [404, 404])
    assert.equal((await call('POST', '/api/groups', ann, newer)).status, 403, 'sharing it again does not bring it back')
    assert.equal((await call('DELETE', `/api/groups/${id}`, ann)).status, 200)
    await call('POST', `/api/groups/${id}/hide`, admin, { hidden: false })
    assert.equal((await get()).status, 200)

    const { player_id } = (await call('GET', '/api/me', bob)).body
    await call('POST', `/api/players/${player_id}/ban`, admin, { banned: true })
    assert.equal((await fetch(`${base}/g/${other}`)).status, 404)
    await call('POST', `/api/players/${player_id}/ban`, admin, { banned: false })

    assert.equal((await call('DELETE', `/api/groups/${id}`, bob)).status, 403)
    for (let i = 0; i < 2; i++) assert.equal((await call('DELETE', `/api/groups/${id}`, ann)).status, 200)
    assert.equal((await get()).status, 404)
    for (const where of ['/g/', '/g/zz', '/g/../api/me', '/api/groups/12']) assert.notEqual((await fetch(base + where)).status, 200, where)
})

test('only groups get in, and only so many', async () => {
    const token = await logIn('33')
    const refused: [string, unknown][] = [
        ['a list', []], ['another file', { breezy: 'replay' }], ['a newer format', group({ version: 2 })], ['no ID', group({ id: '' })], ['a path', group({ id: '../x' })],
        ['no name', group({ name: ' ' })], ['a long name', group({ name: 'é'.repeat(17) })], ['a turned name', group({ name: 'a\u202eb' })], ['empty', group({ members: [] })],
        ['too many', group({ members: Array(201).fill({ builtin: 'a', name: 'A' }) })], ['nameless', group({ members: [{ scenario: {} }] })], ['nothing', group({ members: [null] })],
    ]
    for (const [name, file] of refused) assert.equal((await call('POST', '/api/groups', token, file as object)).status, 400, name)
    assert.equal((await call('POST', '/api/groups', token, Buffer.from('{'))).status, 400)
    assert.equal((await call('POST', '/api/groups', token, Buffer.alloc(513 * 1024, 32))).status, 413)
    // Refused files count towards the hour's limit, so this takes another player.
    const eager = await logIn('34')
    for (let i = 0; i < 50; i++) assert.equal((await call('POST', '/api/groups', eager, group({ id: `g-${i}` }))).status, 200)
    assert.equal((await call('POST', '/api/groups', eager, group({ id: 'one-more' }))).status, 409)
    assert.equal((await call('POST', '/api/groups', eager, group({ id: 'g-7' }))).status, 200, 'one that has a link already')
})

test('a link to a run says what it is, and old links lead to it', async () => {
    await call('PUT', `/api/boards/${boardId}?unit=percent`, await logIn('1'), scene)
    const secret = randomBytes(32).toString('hex'), code = sha(secret).toString('hex')
    const begun = await fetch(`${base}/login?code=${code}`, { redirect: 'manual' })
    const page = await (await fetch(`${base}/login/discord?code=77&state=${new URL(begun.headers.get('location')!).searchParams.get('state')}`, { headers: { cookie: begun.headers.get('set-cookie')!.split(';')[0]! } })).text()
    await fetch(`${base}/login/confirm`, { method: 'POST', body: new URLSearchParams({ code, ticket: page.match(/name="ticket" value="([0-9a-f]+)"/)![1]! }) })
    const { body: { token } } = await call('POST', '/login/token', '', { secret })
    const { run: id } = (await call('POST', '/api/runs', token, run(99.5, 770))).body
    const get = async (query: string) => { const answer = await fetch(`${base}/replay/${query}`); assert.equal(answer.status, 200); return answer.text() }
    const said = (html: string, name: string) => html.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`))![1]!.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
    const plain = await get(''), linked = await get(`?run=${id}&t=3`)
    assert.equal(said(linked, 'og:title'), `${AWKWARD}: 99.50% on Snapglide`)
    assert.equal(said(linked, 'og:description'), '#1 on the leaderboard. Watch the replay in your browser.')
    assert.ok(!linked.replaceAll(/content="[^"]*"/g, '').includes('<script>x'), 'a name is only text')
    // The small kind of preview.
    assert.equal(said(linked, 'twitter:card'), 'summary')
    // Everything else gets the page as it is, and never anything from the other site.
    const admin = await logIn('1')
    await call('POST', `/api/runs/${id}/hide`, admin, { hidden: true })
    for (const query of [`?run=${id}`, `?run=${'0'.repeat(32)}`, '?run=x', '?src=https%3A%2F%2Ffiles.example%2Fa.breezy']) assert.equal(await get(query), plain, query)

    for (const where of ['/play/?replay=', '/play/index.html?replay=']) {
        const old = await fetch(`${base}${where}${id}`, { redirect: 'manual' })
        assert.deepEqual([old.status, old.headers.get('location')], [301, `${base}/replay/?run=${id}`])
    }
    assert.equal((await fetch(`${base}/play/?replay=a%26b%0d%0a`, { redirect: 'manual' })).headers.get('location'), `${base}/replay/?run=a%26b%0D%0A`)
    assert.equal((await fetch(`${base}/play/?group=0123456789abcdef`, { redirect: 'manual' })).status, 200)
})

test('only finished replays get in', async () => {
    const token = await logIn('4')
    await call('PUT', `/api/boards/${boardId}?unit=percent`, await logIn('1'), scene)
    const damaged = run(50, 9)
    damaged[200]! ^= 1
    const refused: [string, Buffer][] = [
        ['someone’s holiday photo', randomBytes(5000)], ['empty', Buffer.alloc(0)], ['damaged', damaged], ['cut short', run(50, 9).subarray(0, 4000)],
        ['another format', run(50, 9, r => { r[3] = 9 })], ['aimbot', run(50, 9, r => { r[46] = 1 })], ['unfinished', run(50, 9, r => { r[46] = 2 })],
        ['too short a run', run(50, 9, r => { r.writeUInt32LE(500, 38) })], ['no inputs', run(50, 9, r => { r.writeUInt32LE(0xffffffff, 55) })],
        ['over 100%', run(101, 9)], ['not a number', run(NaN, 9)],
    ]
    for (const [name, raw] of refused) assert.equal((await call('POST', '/api/runs', token, raw)).status, 400, name)
    assert.equal((await call('POST', '/api/runs', token, Buffer.alloc(300 * 1024))).status, 413)
    assert.equal((await call('POST', '/api/runs', '', run(50, 9))).status, 401)
    let last = 0
    for (let i = 0; i < 60 && last !== 429; i++) last = (await call('POST', '/api/runs', token, Buffer.alloc(9))).status
    assert.equal(last, 429)
})

test('a login needs the browser and the game that started it', async () => {
    const secret = randomBytes(32).toString('hex'), code = sha(secret).toString('hex')
    assert.equal((await fetch(`${base}/login?code=nope`)).status, 400)
    const begin = async () => {
        const begun = await fetch(`${base}/login?code=${code}`, { redirect: 'manual' })
        return { cookie: begun.headers.get('set-cookie')!.split(';')[0]!, state: new URL(begun.headers.get('location')!).searchParams.get('state')! }
    }
    const { cookie, state } = await begin()
    assert.equal((await fetch(`${base}/login/discord?code=5&state=${state}`)).status, 400, 'no cookie')
    assert.equal((await fetch(`${base}/login/discord?code=5&state=${'0'.repeat(64)}`, { headers: { cookie } })).status, 400, 'wrong state')
    assert.equal((await fetch(`${base}/login/discord?code=bad&state=${state}`, { headers: { cookie } })).status, 502, 'Discord refuses')
    assert.equal((await fetch(`${base}/login/discord?code=5&state=${state}`, { headers: { cookie } })).status, 200)
    assert.equal((await fetch(`${base}/login/confirm`, { method: 'POST', body: new URLSearchParams({ code, ticket: '0'.repeat(64) }) })).status, 400)
    assert.deepEqual((await call('POST', '/login/token', '', { secret })).body, { waiting: true })
})

test('versions of the game can be downloaded, and nothing else in the bucket', async () => {
    for (const [name, saved] of [['BreezyAim-1.2.3.exe', 'BreezyAim.exe'], ['BreezyAim-1.2.3-linux-x64.tar.gz', 'BreezyAim-linux-x64.tar.gz'], ['BreezyAim-1.2.3.dmg', 'BreezyAim.dmg'], ['BreezyAim-Setup-1.2.3.exe', 'BreezyAim-Setup.exe']]) {
        const game = await fetch(`${base}/releases/${name}`)
        assert.equal(await game.text(), 'MZ pretend')
        assert.equal(game.headers.get('content-disposition'), `attachment; filename="${saved}"`)
    }
    for (const name of ['windows.json', 'windows-setup.json', 'linux.json']) assert.equal((await fetch(`${base}/releases/${name}`)).headers.get('content-type'), 'application/json')
    for (const name of ['BreezyAim-1.2.4.exe', 'BreezyAim-Setup-1.2.4.exe', 'BreezyAim-Setup.exe', 'mac.json', 'notes.txt', '', '..%2fwindows.json']) assert.equal((await fetch(`${base}/releases/${name}`)).status, 404, name)
    assert.equal((await fetch(`${base}/releases/windows.json`, { method: 'PUT', body: '{}' })).status, 404)
})

test('the browser version is served with the headers it needs', async () => {
    for (const [name, type] of [['', 'text/html; charset=utf-8'], ['aim.wasm', 'application/wasm']]) {
        const file = await fetch(`${base}/play/${name}`)
        assert.equal(await file.text(), 'MZ pretend')
        assert.equal(file.headers.get('content-type'), type)
        assert.equal(file.headers.get('cross-origin-opener-policy'), 'same-origin')
        assert.equal(file.headers.get('cross-origin-embedder-policy'), 'require-corp')
        assert.equal((await fetch(`${base}/play/${name}`, { headers: { 'if-none-match': file.headers.get('etag')! } })).status, 304)
    }
    const bare = await fetch(`${base}/play`, { redirect: 'manual' })
    assert.deepEqual([bare.status, bare.headers.get('location')], [301, `${base}/play/`])
    for (const name of ['main.js', 'notes.md', '..%2fnotes.txt', '../releases/notes.txt']) assert.equal((await fetch(`${base}/play/${name}`)).status, 404, name)
})

test('the replay viewer is served too, without the headers of the game', async () => {
    for (const [name, type] of [['', 'text/html; charset=utf-8'], ['replay.wasm', 'application/wasm']]) {
        const file = await fetch(`${base}/replay/${name}`)
        assert.equal(await file.text(), name ? 'MZ pretend' : fs.readFileSync(path.join(here, '../replay/index.html'), 'utf8'))
        assert.equal(file.headers.get('content-type'), type)
        assert.equal(file.headers.get('cross-origin-opener-policy'), null)
        assert.equal(file.headers.get('cross-origin-embedder-policy'), null)
    }
    const bare = await fetch(`${base}/replay?run=12&t=3`, { redirect: 'manual' })
    assert.deepEqual([bare.status, bare.headers.get('location')], [301, `${base}/replay/?run=12&t=3`])
    // Each folder only has its own.
    for (const name of ['aim.wasm', 'viewer.js', '..%2fplay%2faim.wasm']) assert.equal((await fetch(`${base}/replay/${name}`)).status, 404, name)
})

test('the pages share a nav, and unknown paths are not served', async () => {
    const nav = async (where: string) => (await (await fetch(base + where)).text()).match(/<nav.*<\/nav>/)?.[0]
    const plain = await nav('/login')
    assert.ok(plain)
    assert.equal(await nav('/'), plain, '/')
    for (const where of ['/leaderboards', '/download']) {
        const link = `<a href="${where}"`
        assert.equal(await nav(where), plain.replace(link, `${link} aria-current="page"`), where)
    }
    for (const where of ['/api/nope', '/api/boards/zz', '/api/runs/12', '/api/players/0/ban']) assert.equal((await fetch(base + where)).status, 404, where)
})

test('desktop login redirects to loopback and requires both halves exactly once', async () => {
    const secret = randomBytes(32).toString('hex'), code = sha(secret).toString('hex')
    const url = `${base}/login/desktop?code=${code}&port=`
    for (const bad of ['', '80', '65536', '1234@other.org', '1234/other']) {
        assert.equal((await fetch(url + bad, { redirect: 'manual' })).status, 400)
    }
    const begun = await fetch(url + '49152', { redirect: 'manual' })
    const cookie = begun.headers.get('set-cookie')!.split(';')[0]!
    const state = new URL(begun.headers.get('location')!).searchParams.get('state')!
    const back = await fetch(`${base}/login/discord?code=27&state=${state}`, { headers: { cookie }, redirect: 'manual' })
    assert.equal(back.status, 302)
    const location = back.headers.get('location')!
    const ticket = location.split('/').at(-1)!
    assert.match(ticket, /^[a-f0-9]{64}$/)
    assert.equal(location, `http://127.0.0.1:49152/login/${code}/${ticket}`)
    const redeem = async (body: object) => (await call('POST', '/login/token', '', body)).body
    assert.deepEqual(await redeem({ secret }), { waiting: true })
    assert.deepEqual(await redeem({ secret, ticket: '0'.repeat(64) }), { waiting: true })
    assert.deepEqual(await redeem({ secret: '0'.repeat(64), ticket }), { waiting: true })
    assert.equal((await fetch(base + '/login/confirm', { method: 'POST', body: new URLSearchParams({ code, ticket }) })).status, 400)
    assert.match((await redeem({ secret, ticket })).token, /^[a-f0-9]{64}$/)
    assert.deepEqual(await redeem({ secret, ticket }), { waiting: true })
})
