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
import { after, before, beforeEach, test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'

const here = path.join(import.meta.dirname, '..')
const sample = fs.readFileSync(path.join(here, '../tests/runs/20261227T170028146720Z-8596c2.aat'))
const boardId = sample.toString('hex', 4, 14)
const scene = fs.readFileSync(path.join(here, `../tests/runs/scenarios/${boardId}.json`))
const sha = (data: string | Buffer) => createHash('sha256').update(data).digest()
/** Players choose their own names. */
const AWKWARD = '"><script>x</script>&'
let nameless = false, discord: Server, steam: Server, worker: ChildProcess, base = '', steamBase = '', folder = ''

/** The tests send more than one address may. Each gets its own, as Cloudflare would say it. */
const realFetch = globalThis.fetch
let address = '192.0.2.1'
globalThis.fetch = (where, init) => realFetch(where, { ...init, headers: { 'cf-connecting-ip': address, ...init?.headers as Record<string, string> } })
beforeEach(() => { address = `192.0.2.${1 + Number(address.split('.')[3])}` })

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

const steamSignature = (answer: URLSearchParams) => sha(answer.get('openid.signed')!.split(',').map(key => `${key}:${answer.get(`openid.${key}`)}`).join('\n')).toString('base64')
/** Where Steam sends the browser after a login. */
function steamAnswer(away: URL, account: string) {
    const back = new URL(away.searchParams.get('openid.return_to')!), id = `${steamBase}/openid/id/${account}`
    assert.equal(back.origin, away.searchParams.get('openid.realm'))
    const answer: Record<string, string> = {
        ns: 'http://specs.openid.net/auth/2.0', mode: 'id_res', op_endpoint: `${steamBase}/openid/login`, claimed_id: id, identity: id, return_to: back.href,
        response_nonce: `${new Date().toISOString().slice(0, 19)}Z${randomBytes(6).toString('hex')}`, assoc_handle: '1234567890', signed: 'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
    }
    for (const [key, value] of Object.entries(answer)) back.searchParams.set(`openid.${key}`, value)
    back.searchParams.set('openid.sig', steamSignature(back.searchParams))
    return back.href
}

/** Log in with a provider in a browser. Returns the page it ends on. */
async function inBrowser(provider: string, account: string, code: string, more = '') {
    // Games from before Steam don't say which one.
    const begun = await fetch(`${base}/login?code=${code}${provider === 'discord' ? '' : `&with=${provider}`}${more}`, { redirect: 'manual' })
    const cookie = begun.headers.get('set-cookie')!.split(';')[0]!, away = new URL(begun.headers.get('location')!)
    const back = provider === 'steam' ? steamAnswer(away, account) : `${base}/login/discord?code=${account}&state=${away.searchParams.get('state')}`
    return (await fetch(back, { headers: { cookie } })).text()
}

/** What a browser and the game do between them. The account's name is its ID. */
async function logIn(account: string, provider = 'discord') {
    const secret = randomBytes(32).toString('hex'), code = sha(secret).toString('hex')
    const page = await inBrowser(provider, account, code)
    assert.ok(page.includes(`${code.slice(0, 4)}-${code.slice(4, 8)}`.toUpperCase()), page)
    assert.match(page, /Logging in makes nothing public.*separate choice/, 'says what logging in does')
    assert.deepEqual((await call('POST', '/login/token', '', { secret })).body, { waiting: true })
    const ticket = page.match(/name="ticket" value="([0-9a-f]+)"/)![1]!
    const confirmed = await fetch(`${base}/login/confirm`, { method: 'POST', body: new URLSearchParams({ code, ticket }) })
    assert.equal(confirmed.status, 200)
    const { body } = await call('POST', '/login/token', '', { secret })
    assert.ok(body.player)
    assert.deepEqual((await call('POST', '/login/token', '', { secret })).body, { waiting: true }, 'a login gives one token')
    return body.token as string
}

/** Log in and join the leaderboards. */
async function join(account: string) {
    const token = await logIn(account)
    assert.equal((await call('PATCH', '/api/me', token, { leaderboards: true })).body.leaderboards, true)
    return token
}
const idOf = async (token: string) => (await call('GET', '/api/me', token)).body.player_id as number
const shown = async () => (await call('GET', `/api/boards/${boardId}`)).body.entries.map((e: any) => [e.player, e.score])
const publish = async () => assert.equal((await call('PUT', `/api/boards/${boardId}?unit=percent`, await logIn('1'), scene)).status, 200)
const watch = async (id: string) => (await fetch(`${base}/api/runs/${id}`)).status

/** Everything counted so far, but not by day. */
const counted = () => stored(async env => Object.fromEntries((await env.DB.prepare('SELECT kind, name, sum(people) AS people, sum(uses) AS uses FROM usage GROUP BY kind, name').all<any>()).results.map(row => [`${row.kind} ${row.name}`, [row.people, row.uses]])))

/** Look at or change what the server has stored. */
async function stored<T>(look: (env: Env) => Promise<T>) {
    const proxy = await getPlatformProxy<Env>({ persist: { path: path.join(folder, 'v3') } })
    try { return await look(proxy.env) } finally { await proxy.dispose() }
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
    steam = createServer(async (request, answer) => {
        let body = ''
        for await (const part of request) body += part
        const url = new URL(request.url!, steamBase)
        if (url.pathname === '/openid/login') {
            const said = new URLSearchParams(body)
            const right = request.method === 'POST' && said.get('openid.mode') === 'check_authentication'
            // Steam signs the mode it answered with.
            said.set('openid.mode', 'id_res')
            return answer.end(`ns:http://specs.openid.net/auth/2.0\nis_valid:${right && steamSignature(said) === said.get('openid.sig')}\n`)
        }
        const id = url.searchParams.get('steamids')!
        if (url.pathname !== '/ISteamUser/GetPlayerSummaries/v2/' || url.searchParams.get('key') !== 'steamkey') return answer.writeHead(403).end()
        answer.setHeader('content-type', 'application/json')
        answer.end(JSON.stringify({ response: { players: nameless ? [] : [{ steamid: id, personaname: `Gamer ${Number(id.slice(-6))}` }] } }))
    })
    steamBase = `http://127.0.0.1:${await listen(steam)}`
    const spare = createServer(), port = await listen(spare)
    await new Promise(done => spare.close(done))
    base = `http://127.0.0.1:${port}`
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'breezyaim-server-'))
    const secrets = path.join(folder, 'env')
    fs.writeFileSync(secrets, `DISCORD_CLIENT_SECRET=hush\nDISCORD_CLIENT_ID=app\nADMINS=1\nDISCORD_URL=${fake}\nSTEAM_URL=${steamBase}\nSTEAM_API_URL=${steamBase}\nSTEAM_API_KEY=steamkey\n`)
    const wrangler = path.join(here, 'node_modules/wrangler/bin/wrangler.js')
    const options = { cwd: here, env: { ...process.env, CI: '1' } }
    const said: string[] = []
    const migrate = spawn(process.execPath, [wrangler, 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', folder], options)
    for (const stream of [migrate.stdout, migrate.stderr]) stream.on('data', d => said.push(String(d)))
    assert.equal(await new Promise(done => migrate.on('close', done)), 0, said.join(''))
    const viewer = fs.readFileSync(path.join(here, '../replay/index.html'), 'utf8')
    await stored(env => Promise.all(['windows.json', 'linux.json', 'BreezyAim-1.2.3.exe', 'BreezyAim-1.2.3-linux-x64.tar.gz', 'BreezyAim-1.2.3.dmg', 'BreezyAim-Setup-1.2.3.exe', 'windows-setup.json',
        'notes.txt', 'play/index.html', 'play/aim.wasm', 'play/notes.md', 'replay/index.html', 'replay/replay.wasm'].map(name => env.RELEASES.put(name, name === 'replay/index.html' ? viewer : 'MZ pretend'))))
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
    steam?.close()
    if (worker && worker.exitCode === null) { worker.kill('SIGINT'); await new Promise(done => worker.on('close', done)) }
    if (folder) fs.rmSync(folder, { recursive: true, force: true })
})

test('from login to a moderated leaderboard', async () => {
    const [admin, ann, bob] = [await logIn('1'), await join('2'), await join('3')]
    const annId = await idOf(ann)
    const { player_id, ...me } = (await call('GET', '/api/me', admin)).body
    assert.deepEqual(me, { player: 'Player 1', admin: true, banned: false, providers: ['discord'], logins: [{ provider: 'discord', name: 'Player 1' }], name_from: 'discord', leaderboards: null, chosen: null, anonymous: false, shown_as: 'Player 1', profile: false })
    assert.ok(player_id >= 1e9)
    assert.equal(await idOf(await logIn('2')), annId, 'logging in again is the same player')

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
    assert.deepEqual((await call('GET', '/api/bests', admin)).body, [], 'an account that has not joined has nothing to upload')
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

    await call('POST', `/api/players/${annId}/ban`, admin, { banned: true })
    assert.deepEqual(await shown(), [[1, 'Player 3', 60]])
    assert.equal((await call('POST', '/api/runs', ann, run(80, 5))).status, 403)
    await call('POST', `/api/players/${annId}/ban`, admin, { banned: false })
    assert.deepEqual(await shown(), [[1, 'Player 2', 70], [2, 'Player 3', 60]])

    // Only the best three replays stay.
    for (const [score, seed] of [[80, 5], [90, 6]] as const) assert.equal((await call('POST', '/api/runs', ann, run(score, seed))).body.accepted, true)
    assert.equal((await fetch(`${base}/api/runs/${first.body.run}`)).status, 404)
    assert.equal((await fetch(`${base}/api/runs/${second.run}`)).status, 200)

    await stored(async env => {
        const { results } = await env.DB.prepare('SELECT replay_key, length(replay) AS bytes FROM runs').all<{ replay_key: string, bytes: number }>()
        assert.equal(results.length, 4)
        assert.ok(results.every(row => row.bytes === 0))
        const files = await env.REPLAYS.list()
        assert.deepEqual(files.objects.map(file => file.key).sort(), results.map(row => row.replay_key).sort())
        assert.equal(await env.DB.prepare('SELECT count(*) AS n FROM trash').first('n'), 0)
    })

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

/** A player's scenario, as the game writes it. */
const scenario = (more: object = {}) => ({ id: 'dots-1', name: 'Dots & "lines"', seconds: 45, pattern: [], about: { description: 'One <i>dot</i>.', moves: 'Up', technique: 'Clicking' }, setup: { speed: 100 }, ...more })
const pageOf = async (where: string) => { const answer = await fetch(base + where); return { status: answer.status, text: await answer.text(), headers: answer.headers } }
const metaOf = (text: string, name: string) => text.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)">`))?.[1]

test('links to built-in scenarios need no account and store nothing', async () => {
    const before = await stored(async env => (await env.REPLAYS.list()).objects.length)
    const tuned = await pageOf('/s/snapglide?seed=42&speed=80&racing_line=true&utm_source=%22%3E%3Cscript%3E')
    assert.equal(tuned.status, 200)
    for (const part of ['<h1>Snapglide (tuned)</h1>', '<td>80%</td>', '<td>42</td>', '<td>60 s</td>', 'breezyaim://scenario/snapglide?speed=80&#38;racing_line=true&#38;seed=42"', '/play/?scenario=snapglide&amp;speed=80&#38;racing_line=true&#38;seed=42"']) assert.ok(tuned.text.includes(part), part)
    assert.ok(!/<script|%3Cscript|utm_/.test(tuned.text.replace('<script type="module" src="/visit.js"></script>', '')), 'only what a link can say gets onto the page')
    assert.equal(metaOf(tuned.text, 'og:title'), 'Snapglide (tuned)')
    assert.equal(metaOf(tuned.text, 'og:url'), `${base}/s/snapglide?speed=80&#38;racing_line=true&#38;seed=42`)
    assert.match(metaOf(tuned.text, 'og:description')!, /^Speed 80% · Racing line On · Seed 42\n/)
    assert.equal(metaOf(tuned.text, 'og:image'), `${base}/img/share.jpg`)
    assert.equal(metaOf(tuned.text, 'twitter:card'), 'summary_large_image')
    const image = await fetch(`${base}/img/share.jpg`)
    assert.deepEqual([image.status, image.headers.get('content-type')], [200, 'image/jpeg'])
    await image.arrayBuffer()
    assert.ok(tuned.text.includes('noindex') && !(await pageOf('/s/snapglide')).text.includes('noindex'), 'search engines find the originals only')

    for (const bad of ['speed=0', 'speed=1001', 'speed=abc', 'speed=', 'speed=1e999', 'speed=0x10', 'shape=star', 'shape=constructor', 'duration=0.5', 'elevation=31', 'targets=1.5', 'targets=13', 'seed=-1', 'seed=18446744073709551616', 'racing_line=1']) assert.equal((await pageOf(`/s/snapglide?${bad}`)).status, 400, bad)
    assert.ok((await pageOf('/s/snapglide?seed=18446744073709551615&elevation=-20.5&speed=1e-3')).text.includes('<td>18446744073709551615</td>'))
    for (const bad of ['/s/', '/s/moonglide', '/s/constructor', '/s/snapglide/', '/s/0123456789abcdef', '/g/moonglide', '/g/snapglide,', '/g/snapglide,snapglide', `/g/${Array(25).fill('snapglide').join(',')}`]) assert.equal((await pageOf(bad)).status, 404, bad)

    // Nobody checks the name of such a group, so the page doesn't repeat it.
    const list = await pageOf('/g/swiftglide,snapglide?name=Rude%20%3Cname%3E')
    assert.equal(list.status, 200)
    assert.ok(list.text.includes('<h1>2 Breezy scenarios</h1>') && list.text.indexOf('Swiftglide') < list.text.indexOf('Snapglide'))
    assert.ok(list.text.includes('breezyaim://group/swiftglide,snapglide?name=Rude%20%3Cname%3E"') && !/Rude <|Rude &#60;/.test(list.text))
    assert.equal(metaOf(list.text, 'og:title'), '2 Breezy scenarios')
    assert.equal((await pageOf('/g/snapglide?name=%E2%80%AEx')).status, 400)
    assert.equal(await stored(async env => (await env.REPLAYS.list()).objects.length), before)
})

test('a link to a player’s scenario gives the exact file, always the same one', async () => {
    const [admin, ann, bob] = [await logIn('1'), await logIn('91'), await logIn('92')]
    const file = Buffer.from(JSON.stringify(scenario(), null, 2).replace('100', '100.0'))
    assert.equal((await call('POST', '/api/scenarios', '', file)).status, 401)
    const { scenario: id } = (await call('POST', '/api/scenarios', ann, file)).body
    assert.match(id, /^[0-9a-f]{16}$/)
    const get = async () => { const answer = await fetch(`${base}/api/scenarios/${id}`); return { status: answer.status, file: Buffer.from(await answer.arrayBuffer()) } }
    assert.deepEqual((await get()).file, file)

    // The same one again is stored once. A changed one gets another link, and the first still leads to what it did.
    const count = () => stored(async env => (await env.REPLAYS.list({ prefix: 'scenarios/' })).objects.length)
    const files = await count()
    assert.equal((await call('POST', '/api/scenarios', ann, file)).body.scenario, id)
    assert.equal(await count(), files)
    const changed = (await call('POST', '/api/scenarios', ann, scenario({ seconds: 30 }))).body.scenario
    assert.notEqual(changed, id)
    assert.deepEqual((await get()).file, file)

    const shown = await pageOf(`/s/${id}?size=120&seed=7`)
    assert.equal(shown.status, 200)
    for (const part of ['Dots &#38; &#34;lines&#34; (tuned)', 'One &#60;i&#62;dot&#60;/i&#62;.', 'shared by Player 91', '<td>45 s</td>', '<td>120%</td>', `breezyaim://scenario/${id}?size=120&#38;seed=7"`, `/play/?scenario=${id}&amp;size=120`, `/api/scenarios/${id}`]) assert.ok(shown.text.includes(part), part)
    assert.ok(!shown.text.includes('<i>') && shown.text.includes('noindex'))
    assert.match(metaOf(shown.text, 'og:description')!, /&#60;i&#62;dot.*\nShared by Player 91\.$/)

    // Neither kind passes for the other.
    assert.equal((await pageOf(`/g/${id}`)).status, 404)
    assert.equal((await call('GET', `/api/groups/${id}`)).status, 404)
    const { group: pack } = (await call('POST', '/api/groups', ann, group({ id: 'with-links' }))).body
    assert.equal((await pageOf(`/s/${pack}`)).status, 404)
    const links = (await call('GET', '/api/shared', ann)).body
    assert.deepEqual(links.map((link: any) => [link.id, link.kind, link.hidden]).sort(), [[id, 'scenario', false], [changed, 'scenario', false], [pack, 'group', false]].sort())
    assert.deepEqual((await call('GET', '/api/shared', bob)).body, [])
    assert.equal((await call('GET', '/api/shared')).status, 401)

    assert.equal((await call('POST', `/api/groups/${id}/hide`, bob, { hidden: true })).status, 403)
    assert.equal((await call('POST', `/api/groups/${id}/hide`, admin, { hidden: true })).status, 200)
    assert.deepEqual([(await get()).status, (await pageOf(`/s/${id}`)).status], [404, 404])
    assert.equal((await call('POST', '/api/scenarios', ann, file)).status, 403, 'sharing it again does not bring it back')
    assert.equal((await call('DELETE', `/api/groups/${changed}`, bob)).status, 403)
    assert.equal((await call('DELETE', `/api/groups/${changed}`, ann)).status, 200)
    assert.equal((await pageOf(`/s/${changed}`)).status, 404)
    assert.equal(await count(), files)
})

test('only scenarios get in as scenarios, and only so many', async () => {
    const token = await logIn('93')
    const refused: [string, unknown][] = [['a list', []], ['a group', group()], ['no ID', scenario({ id: '' })], ['no name', scenario({ name: ' ' })], ['a turned name', scenario({ name: 'a\u202eb' })],
        ['nothing to play', scenario({ pattern: undefined, setup: undefined })], ['a long description', scenario({ about: { description: 'a'.repeat(4001) } })], ['an odd description', scenario({ about: { description: {} } })], ['an odd length', scenario({ seconds: '<b>' })]]
    for (const [name, file] of refused) assert.equal((await call('POST', '/api/scenarios', token, file as object)).status, 400, name)
    assert.equal((await call('POST', '/api/scenarios', token, Buffer.alloc(65 * 1024, 32))).status, 413)
    const eager = await logIn('94')
    for (let i = 0; i < 50; i++) assert.equal((await call('POST', '/api/scenarios', eager, scenario({ seconds: 10 + i }))).status, 200)
    assert.equal((await call('POST', '/api/scenarios', eager, scenario({ seconds: 99 }))).status, 409)
    assert.equal((await call('POST', '/api/scenarios', eager, scenario({ seconds: 17 }))).status, 200, 'one that has a link already')
    assert.equal((await call('POST', '/api/groups', eager, group())).status, 200, 'groups have a limit of their own')
    // Everything counts towards the hour's limit.
    let last = 200
    for (let i = 0; i < 10 && last === 200; i++) last = (await call('POST', '/api/scenarios', eager, scenario({ seconds: 17 }))).status
    assert.equal(last, 429)
})

test('a shared scenario follows its player: hidden name, export, merge and deleted account', async () => {
    const token = await logIn('95'), id = await idOf(token), theirs = await logIn('76561190000000095', 'steam')
    const share = async (who: string, more: object = {}) => (await call('POST', '/api/scenarios', who, scenario(more))).body.scenario as string
    const mine = await share(token), twin = await share(theirs), extra = await share(theirs, { seconds: 20 })
    await call('PATCH', '/api/me', token, { anonymous: true })
    assert.ok(!(await pageOf(`/s/${mine}`)).text.includes('Player 95') && (await pageOf(`/s/${mine}`)).text.includes(`Player ${id}.`))
    const exported = (await call('GET', '/api/account', token)).body
    assert.deepEqual([exported.shared_groups, exported.shared_scenarios.map((s: any) => [s.scenario, s.name])], [[], [[mine, 'Dots & "lines"']]])
    const own = await fetch(`${base}/api/account/${mine}`, { headers: { authorization: `Bearer ${token}` } })
    assert.deepEqual(await own.json(), scenario())

    await (await startLink(token, 'steam', '76561190000000095')).redeem(await idOf(theirs))
    for (const link of [mine, twin, extra]) assert.equal((await pageOf(`/s/${link}`)).status, 200, 'links keep working')
    assert.ok([mine, twin].includes(await share(token)))
    const keys = await stored(async env => (await env.DB.prepare('SELECT file_key FROM shared_groups WHERE player = ?').bind(id).all<{ file_key: string }>()).results.map(row => row.file_key))
    assert.equal(keys.length, 3)
    assert.deepEqual((await call('DELETE', '/api/account', token, { player_id: id })).body, { deleted: true })
    await stored(async env => { for (const key of keys) assert.equal(await env.REPLAYS.head(key), null) })
    assert.equal((await pageOf(`/s/${twin}`)).status, 404)
})

const runPage = async (where: string) => { const answer = await fetch(`${base}/replay/${where}`); return { status: answer.status, headers: answer.headers, html: await answer.text() } }
const meta = (html: string, name: string) => html.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`))![1]!.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
const details = (id: string) => call('GET', `/api/runs/${id}/about`)

test('a run has a page that says what it is, and old links lead to it', async () => {
    await publish()
    const token = await join('77')
    const { run: id, url } = (await call('POST', '/api/runs', token, run(99.5, 770))).body
    assert.equal(url, `${base}/replay/${id}`)
    assert.equal((await call('GET', `/api/boards/${boardId}`)).body.entries.find((e: any) => e.run === id).url, url)
    const linked = await runPage(id)
    assert.equal(linked.status, 200)
    assert.deepEqual([linked.headers.get('cache-control'), linked.headers.get('x-robots-tag')], ['no-store', 'noindex'])
    assert.equal(meta(linked.html, 'og:title'), `${AWKWARD}: 99.50% on Snapglide`)
    assert.equal(meta(linked.html, 'og:description'), '#1 on the leaderboard. Watch the replay in your browser.')
    assert.equal(meta(linked.html, 'og:url'), url)
    assert.ok(!linked.html.replaceAll(/content="[^"]*"/g, '').includes('<script>x'), 'a name is only text')
    // The small kind of preview.
    assert.equal(meta(linked.html, 'twitter:card'), 'summary')
    for (const [t, text] of [['12.5', 'Watch from 0:12'], ['1m', 'Watch the replay'], ['0:59', 'Watch from 0:59'], ['x', 'Watch the replay'], ['%3Cb%3E', 'Watch the replay']])
        assert.ok(meta((await runPage(`${id}?t=${t}`)).html, 'og:description').includes(`${text} `), t)
    const { player, score, rank, best, scenario, board, duration_ms, ...rest } = (await details(id)).body
    assert.deepEqual([player, score, rank, best, scenario, board, duration_ms], [AWKWARD, 99.5, 1, null, 'Snapglide', boardId, 60000])
    assert.deepEqual(Object.keys(rest).sort(), ['at', 'run', 'unit'], 'nothing else about the player')
    // It says no more about a player than the leaderboard does.
    await call('PATCH', '/api/me', token, { anonymous: true })
    assert.equal(meta((await runPage(id)).html, 'og:title'), `Player ${await idOf(token)}: 99.50% on Snapglide`)
    await call('PATCH', '/api/me', token, { anonymous: false })

    // The page without a run, or with a file from another site, is as it is.
    const plain = fs.readFileSync(path.join(here, '../replay/index.html'), 'utf8')
    for (const where of ['', '?src=https%3A%2F%2Ffiles.example%2Fa.breezy']) assert.deepEqual([(await runPage(where)).status, (await runPage(where)).html], [200, plain])
    // A link that was cut short still gets a page.
    for (const where of [id.slice(0, 20), '0'.repeat(32), 'x%0d%0a']) {
        const { status, html } = await runPage(where)
        assert.deepEqual([status, meta(html, 'og:title')], [404, 'Replay not available'], where)
    }
    for (const [where, to] of [[`/play/?replay=${id}`, id], [`/play/index.html?replay=${id}`, id], [`/replay/?run=${id}&t=12.5`, `${id}?t=12.5`], [`/replay/${id}/?t=3`, `${id}?t=3`], ['/play/?replay=a%26b%0d%0a', 'a%26b%0D%0A']]) {
        const old = await fetch(base + where, { redirect: 'manual' })
        assert.deepEqual([old.status, old.headers.get('location')], [301, `${base}/replay/${to}`])
    }
    for (const where of ['/play/?group=0123456789abcdef', `/play/?run=${id}&seed=same`]) assert.equal((await fetch(base + where, { redirect: 'manual' })).status, 200)
})

test('taking a run out of sight ends its links at once, and undoing that brings them back', async () => {
    await publish()
    const admin = await logIn('1'), token = await join('96'), player = await idOf(token)
    const { run: id } = (await call('POST', '/api/runs', token, run(90, 9200))).body
    const seen = async () => [await watch(id), (await details(id)).status, (await runPage(id)).status]
    const ways: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
        ['hidden', () => call('POST', `/api/runs/${id}/hide`, admin, { hidden: true }), () => call('POST', `/api/runs/${id}/hide`, admin, { hidden: false })],
        ['banned', () => call('POST', `/api/players/${player}/ban`, admin, { banned: true }), () => call('POST', `/api/players/${player}/ban`, admin, { banned: false })],
        ['left', () => call('PATCH', '/api/me', token, { leaderboards: false }), () => call('PATCH', '/api/me', token, { leaderboards: true })],
    ]
    for (const [way, take, back] of ways) {
        assert.deepEqual(await seen(), [200, 200, 200], `before ${way}`)
        await take()
        assert.deepEqual(await seen(), [404, 404, 404], way)
        // Not why, and nothing about whose it was.
        assert.deepEqual((await details(id)).body, { error: 'This replay isn’t available. Its player or a moderator may have taken it down' }, way)
        assert.ok(!(await runPage(id)).html.includes('Player 96'), way)
        await back()
    }
    assert.deepEqual(await seen(), [200, 200, 200])
})

test('a link to a run that was beaten leads to the better one', async () => {
    await publish()
    const token = await join('97'), other = await logIn('76561190000000097', 'steam')
    const runs: string[] = []
    for (const score of [51, 52, 53, 54]) runs.push((await call('POST', '/api/runs', token, run(score, 9300 + score))).body.run)
    const [first, second, , last] = runs as [string, string, string, string]
    // The best few stay. They say that there is a better one instead of a rank.
    assert.equal(await watch(second), 200)
    const kept = (await details(second)).body
    assert.deepEqual([kept.rank, kept.score, kept.best.run, kept.best.score], [null, 52, last, 54])
    assert.match(meta((await runPage(second)).html, 'og:description'), /^Since beaten by the same player\. /)
    // The rest are deleted, and only where their links lead is kept.
    const gone = async (who = first) => { const { status, body } = await details(who); return [status, body.replaced?.best.run, body.replaced?.player] }
    assert.deepEqual([await watch(first), (await runPage(first)).status], [404, 404])
    assert.deepEqual(await gone(), [404, last, 'Player 97'])
    assert.deepEqual((await call('GET', '/api/account', token)).body.replaced_runs, [{ run: first, board: boardId }])
    // It follows the player's choices, and never leads to a run that nobody may see.
    const admin = await logIn('1')
    await call('PATCH', '/api/me', token, { anonymous: true })
    assert.deepEqual(await gone(), [404, last, `Player ${await idOf(token)}`])
    await call('POST', `/api/runs/${last}/hide`, admin, { hidden: true })
    assert.deepEqual((await gone())[1], runs[2])
    await call('POST', `/api/runs/${last}/hide`, admin, { hidden: false })
    await call('PATCH', '/api/me', token, { leaderboards: false })
    assert.deepEqual(await gone(), [404, undefined, undefined])
    await call('PATCH', '/api/me', token, { leaderboards: true })
    // It moves along when two accounts become one.
    await call('PATCH', '/api/me', other, { leaderboards: true })
    await (await startLink(other, 'discord', '97')).redeem(await idOf(token))
    assert.deepEqual((await gone())[1], last)
    // Deleting the scores leaves nothing that says there was one.
    await call('DELETE', `/api/scores/${boardId}`, other)
    assert.deepEqual(await gone(), [404, undefined, undefined])
    assert.deepEqual((await call('GET', '/api/account', other)).body.replaced_runs, [])
})

test('only finished replays get in', async () => {
    const token = await join('4')
    await call('PUT', `/api/boards/${boardId}?unit=percent`, await logIn('1'), scene)
    const damaged = run(50, 9)
    damaged[200]! ^= 1
    const refused: [string, Buffer][] = [
        ['someone’s holiday photo', randomBytes(5000)], ['empty', Buffer.alloc(0)], ['damaged', damaged], ['cut short', run(50, 9).subarray(0, 4000)],
        ['another format', run(50, 9, r => { r[3] = 9 })], ['aimbot', run(50, 9, r => { r[46] = 1 })], ['unfinished', run(50, 9, r => { r[46] = 2 })],
        ['too short a run', run(50, 9, r => { r.writeUInt32LE(500, 38) })], ['no inputs', run(50, 9, r => { r.writeUInt32LE(0xffffffff, 55) })],
        ['over 100%', run(101, 9)], ['more notes than the game writes', run(50, 9, r => { r.writeUInt32LE(1025, 55) })], ['not a number', run(NaN, 9)],
    ]
    for (const [name, raw] of refused) assert.equal((await call('POST', '/api/runs', token, raw)).status, 400, name)
    assert.equal((await call('POST', '/api/runs', token, Buffer.alloc(300 * 1024))).status, 413)
    assert.equal((await call('POST', '/api/runs', '', run(50, 9))).status, 401)
    let last = 0
    for (let i = 0; i < 60 && last !== 429; i++) last = (await call('POST', '/api/runs', token, Buffer.alloc(9))).status
    assert.equal(last, 429)
})

test('one address can only ask so often, and an upload past the limit writes nothing', async () => {
    const token = await join('72'), id = await idOf(token)
    await stored(env => env.DB.prepare('UPDATE players SET hour = ?, uploads = 60 WHERE id = ?').bind(Math.floor(Date.now() / 3_600_000), id).run())
    assert.equal((await call('POST', '/api/runs', token, Buffer.alloc(9))).status, 429)
    assert.equal(await stored(env => env.DB.prepare('SELECT uploads FROM players WHERE id = ?').bind(id).first('uploads')), 60)
    const ask = async (ip: string) => { const answer = await fetch(`${base}/api/nope`, { headers: { 'cf-connecting-ip': ip } }); await answer.text(); return answer.status }
    const statuses = await Promise.all(Array.from({ length: 320 }, (_, i) => ask(`2001:db8:0:7::${(i + 1).toString(16)}`)))
    assert.ok(statuses.includes(429), 'a home has many addresses')
    assert.equal(await ask('2001:db8:0:8::1'), 404)
    assert.equal(await ask('2001:db8::1'), 404)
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
    const bare = await fetch(`${base}/replay?src=x&t=3`, { redirect: 'manual' })
    assert.deepEqual([bare.status, bare.headers.get('location')], [301, `${base}/replay/?src=x&t=3`])
    // Each folder only has its own.
    for (const name of ['aim.wasm', 'viewer.js', '..%2fplay%2faim.wasm', 'a/b']) assert.equal((await fetch(`${base}/replay/${name}`)).status, 404, name)
})

test('the pages share a nav, and unknown paths are not served', async () => {
    const nav = async (where: string) => (await (await fetch(base + where)).text()).match(/<nav.*<\/nav>/)?.[0]
    const plain = await nav('/login')
    assert.ok(plain)
    assert.equal(await nav('/'), plain, '/')
    assert.equal(await nav('/privacy'), plain, '/privacy')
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

test('an account on its own publishes nothing, and leaving the leaderboards takes everything out of sight', async () => {
    await publish()
    const token = await logIn('30')
    const refused = await call('POST', '/api/runs', token, run(61, 3000))
    assert.equal(refused.status, 403)
    assert.match(refused.body.error, /^Not sent\. Choose Account/)
    assert.deepEqual((await call('GET', '/api/scores', token)).body, { scores: [], deleted: [] })

    for (const bad of [{}, { leaderboards: 1 }, { leaderboards: null }, { anonymous: 'yes' }, { leaderboards: true, admin: true }, { banned: false }])
        assert.equal((await call('PATCH', '/api/me', token, bad)).status, 400, JSON.stringify(bad))
    const joined = (await call('PATCH', '/api/me', token, { leaderboards: true })).body
    assert.ok(joined.chosen > 0)
    assert.equal((await call('PATCH', '/api/me', token, { leaderboards: true })).body.chosen, joined.chosen, 'only a change is a new choice')
    const sent = (await call('POST', '/api/runs', token, run(61, 3000))).body
    assert.equal(sent.accepted, true)
    assert.ok((await shown()).some(([name]: [string]) => name === 'Player 30'))

    const hidden = (await call('PATCH', '/api/me', token, { anonymous: true })).body
    assert.equal(hidden.shown_as, `Player ${hidden.player_id}`)
    assert.equal(hidden.leaderboards, true)
    const public_ = JSON.stringify((await call('GET', `/api/boards/${boardId}`)).body)
    assert.ok(public_.includes(hidden.shown_as) && !public_.includes('"Player 30"'))

    await call('PATCH', '/api/me', token, { leaderboards: false })
    assert.ok(!(await shown()).some(([, score]: [string, number]) => score === 61))
    assert.equal(await watch(sent.run), 404)
    assert.deepEqual((await call('GET', '/api/bests', token)).body, [])
    assert.match((await call('POST', '/api/runs', token, run(62, 3001))).body.error, /^Leaderboards are off/)
    const kept = (await call('GET', '/api/scores', token)).body.scores
    assert.deepEqual(kept.map((s: any) => [s.score, s.listed]), [[61, false]], 'the player still sees it')
    // An admin putting a run back doesn't overrule its player.
    const admin = await logIn('1')
    for (const value of [true, false]) await call('POST', `/api/runs/${sent.run}/hide`, admin, { hidden: value })
    await call('POST', `/api/players/${hidden.player_id}/ban`, admin, { banned: false })
    assert.ok(!(await shown()).some(([, score]: [string, number]) => score === 61))

    await call('PATCH', '/api/me', token, { leaderboards: true })
    assert.ok((await shown()).some(([, score]: [string, number]) => score === 61))
    assert.equal(await watch(sent.run), 200)
})

test('a deleted score stays deleted until it is beaten or restored, whichever game uploads it', async () => {
    await publish()
    const token = await join('31'), other = await join('32')
    for (const [score, seed] of [[41, 3100], [42, 3101], [43, 3102]] as const) assert.equal((await call('POST', '/api/runs', token, run(score, seed))).body.accepted, true)
    await call('POST', '/api/runs', other, run(44, 3200))
    const mine = (await call('GET', '/api/scores', token)).body.scores
    assert.deepEqual(mine.map((s: any) => [s.score, s.listed]), [[43, true], [42, false], [41, false]])

    assert.equal((await call('DELETE', `/api/scores/${boardId}`)).status, 401)
    assert.equal((await call('DELETE', `/api/scores/${boardId}`, await logIn('33'))).status, 404, 'nobody can delete what is not theirs')
    assert.deepEqual((await call('DELETE', `/api/scores/${boardId}`, token)).body, { deleted: 1, replays: 3 })
    for (const { run } of mine) assert.equal(await watch(run), 404)
    const now = await shown()
    assert.ok(![41, 42, 43].some(score => now.some(([, s]: [string, number]) => s === score)), 'no older score takes its place')
    assert.ok(now.some(([name]: [string]) => name === 'Player 32'))

    // The same run, and an older one from another computer.
    assert.deepEqual((await call('GET', '/api/bests', token)).body.find((b: any) => b.id === boardId).score, 43, 'the score to beat, so that games do not even try')
    for (const [score, seed] of [[43, 3102], [42.5, 3103]] as const) {
        const again = (await call('POST', '/api/runs', token, run(score, seed))).body
        assert.deepEqual([again.accepted, again.deleted, again.best], [false, true, 43])
    }
    assert.equal((await call('POST', '/api/runs', token, run(45, 3104))).body.accepted, true, 'a better one counts')
    assert.deepEqual((await call('GET', '/api/scores', token)).body.deleted, [])

    // Everything at once, then the way back.
    assert.equal((await call('DELETE', '/api/scores', token)).body.deleted, 1)
    assert.equal((await call('GET', '/api/scores', token)).body.deleted[0].score, 45)
    assert.equal((await call('POST', `/api/scores/${boardId}/restore`, other)).status, 404)
    assert.equal((await call('POST', `/api/scores/${boardId}/restore`, token)).status, 200)
    assert.equal((await call('POST', '/api/runs', token, run(45, 3104))).body.accepted, true)
    assert.deepEqual((await call('DELETE', '/api/scores', await logIn('33'))).body, { deleted: 0, replays: 0 })
    const files = await stored(async env => [(await env.REPLAYS.list()).objects.filter(file => !/^(groups|scenarios)\//.test(file.key)).length, await env.DB.prepare('SELECT count(*) AS n FROM runs').first('n')])
    assert.equal(files[0], files[1], 'no file is left behind')
})

test('deleting a hidden run is no way around a moderator', async () => {
    await publish()
    const token = await join('34'), admin = await logIn('1')
    const { run: id } = (await call('POST', '/api/runs', token, run(99, 3400))).body
    await call('POST', `/api/runs/${id}/hide`, admin, { hidden: true })
    assert.equal((await call('GET', '/api/scores', token)).body.scores[0].hidden, true)
    await call('DELETE', `/api/scores/${boardId}`, token)
    assert.equal((await call('POST', '/api/runs', token, run(99, 3400))).status, 409)
    assert.equal((await call('POST', '/api/runs', token, run(50, 3401))).body.accepted, true)
})

test('an export has everything about its player, and only that', async () => {
    await publish()
    const token = await join('35'), other = await join('36')
    const raw = run(35, 3500)
    const { run: id } = (await call('POST', '/api/runs', token, raw)).body
    await call('POST', '/api/runs', other, run(36, 3600))
    await call('PATCH', '/api/me', token, { leaderboards: false })
    assert.equal((await call('GET', '/api/account')).status, 401)
    const { body } = await call('GET', '/api/account', token)
    assert.deepEqual(body.login_accounts, [{ provider: 'discord', account: '35', name: 'Player 35' }])
    assert.equal(body.player.name, 'Player 35')
    assert.equal(body.logged_in_since.length, 1)
    assert.deepEqual(body.runs.map((r: any) => [r.run, r.score]), [[id, 35]])
    assert.ok(!JSON.stringify(body).includes(sha(token).toString('hex')), 'no login can be made from it')
    // The replay too, although nobody else can watch it now.
    const replay = (who: string) => fetch(`${base}/api/account/${id}`, { headers: who ? { authorization: `Bearer ${who}` } : {} })
    assert.deepEqual(Buffer.from(await (await replay(token)).arrayBuffer()), raw)
    assert.deepEqual([(await replay(other)).status, (await replay('')).status], [404, 401])
    // A table that knows players has to be in the export and in what deleting an account clears.
    const tables = await stored(async env => (await env.DB.prepare("SELECT m.name FROM sqlite_master m, pragma_table_info(m.name) c WHERE m.type = 'table' AND c.name = 'player' ORDER BY m.name").all<{ name: string }>()).results.map(t => t.name))
    assert.deepEqual(tables, ['deleted_scores', 'identities', 'logins', 'replaced_runs', 'runs', 'shared_groups', 'tokens'])
})

test('deleting an account leaves nothing behind and touches nobody else', async () => {
    await publish()
    const [token, second] = [await join('37'), await logIn('37')], other = await join('38')
    const id = await idOf(token)
    const { run: gone } = (await call('POST', '/api/runs', token, run(37, 3700))).body
    await call('DELETE', '/api/scores', token)
    const { run: last } = (await call('POST', '/api/runs', token, run(37.5, 3701))).body
    const { run: theirs } = (await call('POST', '/api/runs', other, run(38, 3800))).body
    assert.equal((await call('DELETE', '/api/account', '', { player_id: id })).status, 401)
    for (const body of [{}, { player_id: await idOf(other) }]) assert.equal((await call('DELETE', '/api/account', token, body)).status, 409)
    assert.equal(await idOf(token), id, 'still there')

    // What a version from before accounts could be deleted sends to log out.
    const old = await logIn('37')
    await call('DELETE', '/api/me', old)
    assert.equal(await idOf(token), id)

    assert.deepEqual((await call('DELETE', '/api/account', token, { player_id: id })).body, { deleted: true })
    for (const [method, where] of [['GET', '/api/me'], ['GET', '/api/account'], ['GET', '/api/scores']] as const)
        for (const who of [token, second]) assert.equal((await call(method, where, who)).status, 401)
    assert.equal((await call('POST', '/api/runs', second, run(39, 3702))).status, 401, 'an upload that was still waiting')
    for (const run of [gone, last]) assert.equal(await watch(run), 404)
    assert.equal(await watch(theirs), 200)
    await stored(async env => {
        for (const table of ['deleted_scores', 'identities', 'logins', 'replaced_runs', 'runs', 'tokens'])
            assert.equal(await env.DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE player = ?`).bind(id).first('n'), 0, table)
        assert.equal(await env.DB.prepare('SELECT count(*) AS n FROM players WHERE id = ?').bind(id).first('n'), 0)
        assert.equal(await env.DB.prepare('SELECT count(*) AS n FROM banned_logins').first('n'), 0)
        assert.ok(!(await env.REPLAYS.list()).objects.some(file => file.key.startsWith(last)))
    })
    // Coming back is a new account, which has joined nothing.
    const fresh = (await call('GET', '/api/me', await logIn('37'))).body
    assert.notEqual(fresh.player_id, id)
    assert.equal(fresh.leaderboards, null)
})

test('banned players can still take their data and leave, but not come back', async () => {
    await publish()
    const token = await join('39'), admin = await logIn('1'), id = await idOf(token)
    await call('POST', '/api/runs', token, run(39.5, 3900))
    await call('POST', `/api/players/${id}/ban`, admin, { banned: true })
    assert.equal((await call('GET', '/api/me', token)).body.banned, true)
    assert.equal((await call('GET', '/api/account', token)).body.runs.length, 1)
    assert.equal((await call('PATCH', '/api/me', token, { leaderboards: true })).status, 200)
    assert.ok(!(await shown()).some(([name]: [string]) => name === 'Player 39'))
    assert.equal((await call('DELETE', '/api/account', token, { player_id: id })).status, 200)
    const back = await logIn('39'), now = (await call('GET', '/api/me', back)).body
    assert.equal(now.banned, true)
    await call('PATCH', '/api/me', back, { leaderboards: true })
    assert.equal((await call('POST', '/api/runs', back, run(40, 3901))).status, 403)
    await call('POST', `/api/players/${now.player_id}/ban`, admin, { banned: false })
    assert.equal((await call('POST', '/api/runs', back, run(40, 3901))).body.accepted, true)
})

test('logging out everywhere ends every login of one player', async () => {
    const [here, there, other] = [await logIn('40'), await logIn('40'), await logIn('41')]
    assert.equal((await call('DELETE', '/api/logins', here)).status, 200)
    for (const token of [here, there]) assert.equal((await call('GET', '/api/me', token)).status, 401)
    assert.equal((await call('GET', '/api/me', other)).status, 200)
})

test('files that could not be deleted are deleted later, but not ones that are still being uploaded', async () => {
    await stored(async env => {
        for (const [key, after] of [['left/behind.aat', 0], ['just/coming.aat', Date.now() + 3_600_000]] as const) {
            await env.REPLAYS.put(key, 'x')
            await env.DB.prepare('INSERT INTO trash (key, after) VALUES (?, ?)').bind(key, after).run()
        }
    })
    await call('DELETE', '/api/scores', await logIn('42'))
    await stored(async env => {
        assert.equal(await env.REPLAYS.head('left/behind.aat'), null)
        assert.ok(await env.REPLAYS.head('just/coming.aat'))
        assert.deepEqual((await env.DB.prepare('SELECT key FROM trash').all()).results, [{ key: 'just/coming.aat' }])
    })
})

test('accounts from before the choice keep what was public and publish nothing more', async () => {
    // The migration itself, on a database as it was.
    const db = new DatabaseSync(':memory:'), migration = (n: string) => db.exec(fs.readFileSync(path.join(here, 'migrations', fs.readdirSync(path.join(here, 'migrations')).find(f => f.startsWith(n))!), 'utf8'))
    migration('0001'); migration('0002'); migration('0003')
    db.exec(`INSERT INTO players (id, name, created) VALUES (7, 'Old', 1); INSERT INTO identities VALUES ('discord', '70', 7); INSERT INTO tokens VALUES ('t', 7, 1);
        INSERT INTO boards VALUES ('b', 'Board', 'percent', '{}', 1, 1); INSERT INTO runs (id, board, player, score, format, created, best, replay) VALUES ('r', 'b', 7, 5, 1, 1, 1, X'00')`)
    migration('0004')
    assert.deepEqual({ ...db.prepare('SELECT * FROM players').get() }, { id: 7, name: 'Old', banned: 0, hour: 0, uploads: 0, created: 1, leaderboards: null, chosen: null, anonymous: 0 })
    assert.equal(db.prepare('SELECT best FROM runs').get()!.best, 1)

    // And what such an account can do then, with the login it already had.
    await publish()
    const token = await join('43'), id = await idOf(token)
    const { run: first } = (await call('POST', '/api/runs', token, run(71, 4300))).body
    await stored(env => env.DB.prepare('UPDATE players SET leaderboards = NULL, chosen = NULL WHERE id = ?').bind(id).run())
    assert.ok((await shown()).some(([name]: [string]) => name === 'Player 43'))
    assert.equal(await watch(first), 200)
    assert.deepEqual((await call('GET', '/api/bests', token)).body, [], 'old versions of the game find nothing to upload')
    assert.equal((await call('POST', '/api/runs', token, run(72, 4301))).status, 403)
    await call('PATCH', '/api/me', token, { anonymous: true })
    assert.ok((await shown()).some(([name, score]: [string, number]) => name === `Player ${id}` && score === 71), 'hiding the name is not a choice about scores')
    await call('PATCH', '/api/me', token, { leaderboards: false })
    assert.ok(!(await shown()).some(([, score]: [string, number]) => score === 71))
})

test('an upload that is still arriving when its player leaves, deletes the score or deletes the account is not kept', async () => {
    await publish()
    /** Send half a replay, do something else, then send the rest. */
    async function meanwhile(token: string, raw: Buffer, act: () => Promise<unknown>) {
        let more!: ReadableStreamDefaultController<Uint8Array>
        const body = new ReadableStream<Uint8Array>({ start(controller) { more = controller; more.enqueue(new Uint8Array(raw.subarray(0, 3000))) } })
        const answer = fetch(`${base}/api/runs`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body, duplex: 'half' } as RequestInit)
        // By then the server has looked up who is sending it.
        await new Promise(done => setTimeout(done, 400))
        await act()
        more.enqueue(new Uint8Array(raw.subarray(3000)))
        more.close()
        const done = await answer
        return { status: done.status, body: await done.json() as any }
    }
    const token = await join('44'), id = await idOf(token)
    const left = await meanwhile(token, run(51, 4400), () => call('PATCH', '/api/me', token, { leaderboards: false }))
    assert.deepEqual([left.status, left.body.error.split('.')[0]], [403, 'Leaderboards are off'])
    await call('PATCH', '/api/me', token, { leaderboards: true })
    await call('POST', '/api/runs', token, run(52, 4401))
    const deleted = await meanwhile(token, run(51.5, 4402), () => call('DELETE', '/api/scores', token))
    assert.deepEqual([deleted.body.accepted, deleted.body.deleted], [false, true])
    const gone = await meanwhile(token, run(53, 4403), () => call('DELETE', '/api/account', token, { player_id: id }))
    assert.equal(gone.status, 401)
    await stored(async env => {
        assert.equal(await env.DB.prepare('SELECT count(*) AS n FROM runs WHERE player = ?').bind(id).first('n'), 0)
        assert.equal(await env.DB.prepare("SELECT count(*) AS n FROM trash WHERE key <> 'just/coming.aat'").first('n'), 0)
        const kept = new Set((await env.DB.prepare('SELECT replay_key FROM runs').all<{ replay_key: string }>()).results.map(r => r.replay_key))
        assert.deepEqual((await env.REPLAYS.list()).objects.map(o => o.key).filter(key => !kept.has(key) && !/^(groups|scenarios)\//.test(key)), ['just/coming.aat'])
    })
})

/** What the game does to add a login. Ends with the answer to redeeming it. */
async function startLink(token: string, provider: string, account: string) {
    const secret = randomBytes(32).toString('hex'), code = sha(secret).toString('hex')
    const asked = await call('POST', '/api/link', token, { code, provider })
    if (asked.status !== 200) return { secret, asked, page: '', redeem: async () => asked }
    const page = await inBrowser(provider, account, code, '&link=1')
    const ticket = page.match(/name="ticket" value="([0-9a-f]+)"/)?.[1] ?? ''
    if (ticket) await fetch(`${base}/login/confirm`, { method: 'POST', body: new URLSearchParams({ code, ticket }) })
    return { secret, asked, page, redeem: (merge?: number, who = token) => call('POST', '/api/links', who, { secret, ...merge && { merge } }) }
}

test('Steam logs players in by itself, and its answers are checked', async () => {
    const token = await logIn('76561190000000001', 'steam')
    const { body } = await call('GET', '/api/me', token)
    assert.deepEqual([body.player, body.providers, body.name_from, body.leaderboards, body.admin], ['Gamer 1', ['steam'], 'steam', null, false])
    assert.equal(await idOf(await logIn('76561190000000001', 'steam')), body.player_id)
    // The admin's Discord ID means nothing as a Steam ID, and the two kinds of account never meet by themselves.
    assert.notEqual(await idOf(await logIn('76561190000000002', 'steam')), body.player_id)

    const forge = async (change: (answer: URLSearchParams) => void) => {
        const code = sha(randomBytes(32)).toString('hex')
        const begun = await fetch(`${base}/login?with=steam&code=${code}`, { redirect: 'manual' })
        const away = new URL(begun.headers.get('location')!)
        const back = new URL(steamAnswer(away, '76561190000000001'))
        change(back.searchParams)
        return (await fetch(back, { headers: { cookie: begun.headers.get('set-cookie')!.split(';')[0]! } })).status
    }
    assert.equal(await forge(() => {}), 200)
    const id = `${steamBase}/openid/id/76561190000000003`
    const bad: Record<string, (a: URLSearchParams) => void> = {
        'someone else': a => { a.set('openid.claimed_id', id); a.set('openid.identity', id) },
        'only the claimed ID': a => a.set('openid.claimed_id', id),
        'another provider': a => a.set('openid.op_endpoint', 'https://example.org/openid/login'),
        'an ID elsewhere': a => { a.set('openid.claimed_id', 'https://example.org/openid/id/76561190000000001'); a.set('openid.identity', 'https://example.org/openid/id/76561190000000001') },
        'made for another site': a => a.set('openid.return_to', 'https://example.org/login/steam'),
        'an unsigned ID': a => a.set('openid.signed', 'op_endpoint,return_to,response_nonce'),
        'two IDs': a => a.append('openid.claimed_id', id),
        'an old answer': a => a.set('openid.response_nonce', '2020-01-01T00:00:00Zabc'),
        'a cancelled login': a => a.set('openid.mode', 'cancel'),
        'a wrong signature': a => a.set('openid.sig', 'forged'),
    }
    for (const [what, change] of Object.entries(bad)) assert.equal(await forge(change), 502, what)
    nameless = true
    assert.equal(await forge(() => {}), 502, 'no name')
    nameless = false
    assert.equal((await fetch(`${base}/login?with=myspace&code=${'a'.repeat(64)}`)).status, 400)
})

test('a login can be added, named after, used and removed, but never the last one', async () => {
    const token = await logIn('60'), id = await idOf(token), steamId = '76561190000000060'
    const link = await startLink(token, 'steam', steamId)
    assert.match(link.page, /Gamer 60<\/strong>, will be added to the BreezyAim account <strong>Player 60</)
    assert.deepEqual((await call('POST', '/login/token', '', { secret: link.secret })).body, { waiting: true }, 'it is no login of its own')
    assert.deepEqual((await link.redeem(undefined, await logIn('61'))).body, { waiting: true }, 'only for the player who asked')
    const added = (await link.redeem()).body
    assert.deepEqual(added.logins, [{ provider: 'discord', name: 'Player 60' }, { provider: 'steam', name: 'Gamer 60' }])
    assert.deepEqual((await link.redeem()).body, { waiting: true }, 'once')
    assert.equal(added.player, 'Player 60')
    assert.equal(await idOf(await logIn(steamId, 'steam')), id)
    assert.equal((await call('GET', '/api/me', token)).body.player, 'Player 60', 'logging in with the other one keeps the chosen name')
    assert.equal((await startLink(token, 'steam', '76561190000000069')).asked.status, 409, 'one of each')

    assert.equal((await call('PATCH', '/api/me', token, { name_from: 'steam' })).body.shown_as, 'Gamer 60')
    await logIn('60')
    assert.equal((await call('GET', '/api/me', token)).body.player, 'Gamer 60')
    assert.equal((await call('PATCH', '/api/me', await logIn('61'), { name_from: 'steam' })).status, 400)
    assert.deepEqual((await call('GET', '/api/account', token)).body.login_accounts, [{ provider: 'discord', account: '60', name: 'Player 60' }, { provider: 'steam', account: steamId, name: 'Gamer 60' }])

    const alone = (await call('DELETE', '/api/links', token, { provider: 'steam' })).body
    assert.deepEqual([alone.providers, alone.player], [['discord'], 'Player 60'], 'the name goes with it')
    assert.equal((await call('DELETE', '/api/links', token, { provider: 'steam' })).status, 404)
    assert.equal((await call('DELETE', '/api/links', token, { provider: 'discord' })).status, 409)
    assert.equal((await call('DELETE', '/api/links', '', { provider: 'discord' })).status, 401)
    assert.notEqual(await idOf(await logIn(steamId, 'steam')), id, 'a removed login starts over')
})

test('a browser can’t be tricked into adding a login', async () => {
    const token = await logIn('62')
    // No game asked for this link.
    assert.match(await inBrowser('steam', '76561190000000062', sha(randomBytes(32)).toString('hex'), '&link=1'), /expired/)
    // Asked for, but opened as a plain login: it logs in as Steam's own player and adds nothing.
    const secret = randomBytes(32).toString('hex'), code = sha(secret).toString('hex')
    await call('POST', '/api/link', token, { code, provider: 'steam' })
    await inBrowser('steam', '76561190000000062', code)
    assert.deepEqual((await call('POST', '/api/links', token, { secret })).body, { waiting: true })
    // Another provider than the one asked for.
    const other = randomBytes(32).toString('hex')
    await call('POST', '/api/link', token, { code: sha(other).toString('hex'), provider: 'steam' })
    assert.match(await inBrowser('discord', '63', sha(other).toString('hex'), '&link=1'), /expired/)
    assert.deepEqual((await call('GET', '/api/me', token)).body.providers, ['discord'])
    assert.equal((await call('POST', '/api/link', '', { code, provider: 'steam' })).status, 401)
})

test('two accounts become one only when the player says so, and nothing private becomes public', async () => {
    await publish()
    const [mine, id] = [await join('64'), '76561190000000064'], theirs = await logIn(id, 'steam')
    await call('PATCH', '/api/me', theirs, { leaderboards: true, anonymous: true })
    const sent: string[] = []
    for (const [who, score, seed] of [[mine, 10.1, 6400], [mine, 10.3, 6401], [theirs, 10.2, 6402], [theirs, 10.4, 6403]] as const)
        sent.push((await call('POST', '/api/runs', who, run(score, seed))).body.run)
    const otherId = await idOf(theirs)
    const link = await startLink(mine, 'steam', id)
    assert.deepEqual((await link.redeem()).body, { merge: { player_id: otherId, player: 'Gamer 64', scores: 1 } })
    assert.deepEqual((await link.redeem(otherId + 1)).body.merge.player_id, otherId, 'only the one they were shown')
    assert.equal(await idOf(theirs), otherId, 'nothing has happened yet')
    const one = (await link.redeem(otherId)).body
    assert.deepEqual([one.providers, one.player, one.leaderboards, one.anonymous], [['discord', 'steam'], 'Player 64', true, true])
    assert.equal((await call('GET', '/api/me', theirs)).status, 401)
    assert.equal(await idOf(await logIn(id, 'steam')), one.player_id)
    assert.deepEqual((await call('GET', '/api/scores', mine)).body.scores.map((s: any) => [s.score, s.listed]), [[10.4, true], [10.3, false], [10.2, false]], 'the best three')
    const files = await stored(async env => (await env.REPLAYS.list()).objects.map(file => file.key.split('/')[0]))
    assert.deepEqual(sent.map(id => files.includes(id)), [false, true, true, true], 'the fourth best is gone')

    // An account that hides its scores, and one with a deleted score.
    const [joined, hides] = [await join('65'), await logIn('76561190000000065', 'steam')]
    await call('PATCH', '/api/me', hides, { leaderboards: true })
    await call('POST', '/api/runs', hides, run(12, 6500))
    await call('DELETE', '/api/scores', hides)
    await call('POST', '/api/runs', hides, run(13, 6501))
    await call('PATCH', '/api/me', hides, { leaderboards: false })
    const second = await startLink(joined, 'steam', '76561190000000065'), before = (await call('GET', '/api/me', joined)).body
    const after = (await second.redeem(await idOf(hides))).body
    assert.equal(after.leaderboards, false)
    assert.ok(after.chosen > before.chosen, 'other computers hear of it')
    assert.ok(!(await shown()).some(([, score]: [string, number]) => score === 13))

    const [clean, deleted] = [await join('66'), await logIn('76561190000000066', 'steam')]
    await call('PATCH', '/api/me', deleted, { leaderboards: true })
    await call('POST', '/api/runs', deleted, run(14, 6600))
    await call('DELETE', '/api/scores', deleted)
    await (await startLink(clean, 'steam', '76561190000000066')).redeem(await idOf(deleted))
    assert.equal((await call('POST', '/api/runs', clean, run(14, 6600))).body.deleted, true, 'a deleted score stays deleted')
})

test('a shared group follows its player: hidden name, export, merge and deleted account', async () => {
    // Sharing is a choice of its own, so nobody has to join for it.
    const token = await logIn('80'), id = await idOf(token), theirs = await logIn('76561190000000080', 'steam')
    const share = async (who: string, more: object) => (await call('POST', '/api/groups', who, Buffer.from(JSON.stringify(group(more))))).body.group as string
    const page = async (link: string) => { const answer = await fetch(`${base}/g/${link}`); return [answer.status, await answer.text()] as const }
    const mine = await share(token, { id: 'same', name: 'Mine' }), twin = await share(theirs, { id: 'same', name: 'Twin' }), extra = await share(theirs, { id: 'extra', name: 'Extra' })
    assert.ok((await page(mine))[1].includes('from Player 80'))
    await call('PATCH', '/api/me', token, { anonymous: true })
    assert.ok((await page(mine))[1].includes(`from Player ${id}.`) && !(await page(mine))[1].includes('Player 80'))

    const own = (link: string, who: string) => fetch(`${base}/api/account/${link}`, { headers: { authorization: `Bearer ${who}` } })
    await call('POST', `/api/groups/${mine}/hide`, await logIn('1'), { hidden: true })
    assert.deepEqual((await call('GET', '/api/account', token)).body.shared_groups.map((g: any) => [g.group, g.name, g.hidden]), [[mine, 'Mine', 1]])
    assert.equal((await (await own(mine, token)).json() as any).name, 'Mine', 'also while an admin hides it')
    assert.equal((await own(mine, theirs)).status, 404)

    await (await startLink(token, 'steam', '76561190000000080')).redeem(await idOf(theirs))
    assert.deepEqual(await Promise.all([mine, twin, extra].map(async link => (await page(link))[0])), [404, 200, 200], 'links keep working, and hidden ones stay hidden')
    assert.ok((await page(twin))[1].includes(`from Player ${id}.`))
    assert.equal((await call('POST', '/api/groups', token, Buffer.from(JSON.stringify(group({ id: 'same' }))))).status, 403)

    const keys = await stored(async env => (await env.DB.prepare('SELECT file_key FROM shared_groups WHERE player = ?').bind(id).all<{ file_key: string }>()).results.map(row => row.file_key))
    assert.equal(keys.length, 3)
    assert.deepEqual((await call('DELETE', '/api/account', token, { player_id: id })).body, { deleted: true })
    await stored(async env => { for (const key of keys) assert.equal(await env.REPLAYS.head(key), null) })
    assert.equal((await page(twin))[0], 404)
})

/** A player's page as others get it, and what agents get. */
async function profileOf(id: number) {
    const [page, api] = await Promise.all([fetch(`${base}/players/${id}`), call('GET', `/api/players/${id}`)])
    return { status: [page.status, api.status], page, text: await page.text(), ...api.body as { player: string, bests: any[], error?: string } }
}

test('a profile is a choice of its own, and shows exactly what the leaderboards do', async () => {
    await publish()
    const token = await join('90'), id = await idOf(token), admin = await logIn('1')
    const { run: low } = (await call('POST', '/api/runs', token, run(20, 9000))).body
    const { run: high } = (await call('POST', '/api/runs', token, run(99.5, 9001))).body
    const entry = async () => (await call('GET', `/api/boards/${boardId}`)).body.entries.find((e: any) => e.player_id === id)
    const gone = async (why: string) => {
        const { status, text, error } = await profileOf(id)
        assert.deepEqual([status, error], [[404, 404], 'This player has no public profile'], why)
        assert.ok(!text.includes('Player 90') && !text.includes(high) && !text.includes('og:title'), why)
    }
    await gone('joining alone makes no profile')
    assert.equal((await entry()).profile, false)
    assert.equal((await call('PATCH', '/api/me', token, { profile: 1 })).status, 400)
    assert.equal((await call('PATCH', '/api/me', token, { profile: true })).body.profile, true)
    assert.equal((await entry()).profile, true)

    const seen = await profileOf(id), listed = await entry()
    assert.deepEqual(seen.status, [200, 200])
    assert.equal(seen.player, 'Player 90')
    assert.deepEqual(seen.bests, [{ board: boardId, scenario: 'Snapglide', level: 'Normal', unit: 'percent', duration_ms: seen.bests[0].duration_ms, score: 99.5, rank: listed.rank, run: high, at: listed.at, url: `${base}/replay/${high}` }])
    for (const part of ['<h1>Player 90</h1>', `/replay/${high}"`, `breezyaim://replay/${high}`, `/leaderboards#${boardId}`, '99.50%', `<meta property="og:url" content="${base}/players/${id}">`, `Snapglide (99.50%).`, 'noindex'])
        assert.ok(seen.text.includes(part), part)
    assert.ok(!seen.text.includes(low) && !JSON.stringify(seen.bests).includes(low), 'only the best is listed')
    assert.deepEqual(Object.keys((await call('GET', `/api/players/${id}`)).body), ['player_id', 'player', 'bests'], 'nothing about logins')
    assert.equal((await fetch(`${base}/img/profile.png`)).headers.get('content-type'), 'image/png')
    assert.equal((await call('GET', '/api/account', token)).body.player.profile, 1)

    // A new name from Discord, one that tries to be HTML, then a hidden one. The address stays.
    await stored(env => env.DB.prepare('UPDATE players SET name = ? WHERE id = ?').bind('<img src=x> "B"', id).run())
    const renamed = await profileOf(id)
    assert.ok(renamed.text.includes('<h1>&#60;img src=x&#62; &#34;B&#34;</h1>') && !renamed.text.includes('<img'))
    await logIn('90')
    assert.equal((await profileOf(id)).player, 'Player 90')
    await call('PATCH', '/api/me', token, { anonymous: true })
    const hidden = await profileOf(id)
    assert.ok(hidden.player === `Player ${id}` && !hidden.text.includes('Player 90'))
    await call('PATCH', '/api/me', token, { anonymous: false })

    // Everything that takes a score or a player off the leaderboards does so here.
    await call('POST', `/api/runs/${high}/hide`, admin, { hidden: true })
    assert.deepEqual((await profileOf(id)).bests.map(b => b.run), [low])
    await call('POST', `/api/runs/${high}/hide`, admin, { hidden: false })
    await call('POST', `/api/players/${id}/ban`, admin, { banned: true })
    await gone('banned')
    await call('POST', `/api/players/${id}/ban`, admin, { banned: false })
    await call('PATCH', '/api/me', token, { leaderboards: false })
    await gone('left')
    await call('PATCH', '/api/me', token, { leaderboards: true })
    assert.equal((await profileOf(id)).bests.length, 1)
    await call('PATCH', '/api/me', token, { profile: false })
    await gone('turned off')
    await call('PATCH', '/api/me', token, { profile: true })
    await call('DELETE', '/api/scores', token)
    const empty = await profileOf(id)
    assert.ok(empty.status[0] === 200 && !empty.bests.length && empty.text.includes('No scores on the leaderboards right now'))
    await call('DELETE', '/api/account', token, { player_id: id })
    await gone('deleted')
    for (const where of ['/players/', '/players/0', '/players/zz', `/players/${id}/x`, '/api/players/0', '/api/players/ab']) assert.equal((await fetch(base + where)).status, 404, where)
})

test('a merge doesn’t put scores on a profile that their player never made public', async () => {
    await publish()
    const token = await join('91'), id = await idOf(token), steam = '76561190000000091', theirs = await logIn(steam, 'steam')
    await call('PATCH', '/api/me', token, { profile: true })
    await call('PATCH', '/api/me', theirs, { leaderboards: true })
    await call('POST', '/api/runs', theirs, run(21, 9100))
    assert.equal((await (await startLink(token, 'steam', steam)).redeem(await idOf(theirs))).body.profile, false)
    assert.deepEqual((await profileOf(id)).status, [404, 404])
    // An account without scores has nothing to protect.
    const other = '76561190000000092', bare = await logIn(other, 'steam'), second = await join('92')
    await call('PATCH', '/api/me', second, { profile: true })
    assert.equal((await (await startLink(second, 'steam', other)).redeem(await idOf(bare))).body.profile, true)
})

test('a profile names variants like the leaderboards page, counts ranks up to 100 and stays cheap', async () => {
    const id = 77, cost = await stored(async env => {
        const board = env.DB.prepare("INSERT INTO boards (id, name, unit, scene, duration, created) VALUES (?, ?, ?, '{}', ?, ?)")
        const player = env.DB.prepare('INSERT INTO players (id, name, created, leaderboards, profile) VALUES (?, ?, 1, 1, 1)')
        const score = env.DB.prepare("INSERT INTO runs (id, board, player, score, format, created, best, replay) VALUES (?, ?, ?, ?, 1, 1, 1, X'')")
        const hex = (n: number, size: number) => n.toString(16).padStart(size, 'f')
        await env.DB.batch([
            board.bind(hex(1, 20), 'Orbit Hard', 'points', 60000, 3), board.bind(hex(2, 20), 'Orbit Hard', 'points', 30000, 2), board.bind(hex(3, 20), 'Orbit Hard', 'points', 60000, 1),
            ...Array.from({ length: 150 }, (_, i) => player.bind(1000 + i, `Bot ${i}`)), player.bind(id, 'Ranked'),
            ...Array.from({ length: 150 }, (_, i) => score.bind(hex(5000 + i, 32), hex(1, 20), 1000 + i, 1000 + i)),
            score.bind(hex(1, 32), hex(1, 20), id, 1049), score.bind(hex(2, 32), hex(2, 20), id, 5), score.bind(hex(3, 32), hex(3, 20), id, 1234.5),
        ])
        const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN SELECT count(*) FROM (SELECT 1 FROM runs o WHERE o.board = 'x' AND o.best = 1 AND o.score > 1 LIMIT 100)`).all<{ detail: string }>()
        return results.map(row => row.detail).join()
    })
    assert.match(cost, /runs_shown \(board=\? AND score>\?\)/)
    const { bests, text } = await profileOf(id)
    assert.deepEqual(bests.map(b => [b.scenario, b.level, b.rank]), [['Orbit Hard (2)', 'Hard', 1], ['Orbit Hard 30s', 'Hard', 1], ['Orbit Hard', 'Hard', null]])
    for (const part of ['1,234.500', '>100+<', '3 personal bests, 2 first places.']) assert.ok(text.includes(part), part)
    await stored(env => env.DB.prepare('UPDATE runs SET score = 1050 WHERE id = ?').bind('1'.padStart(32, 'f')).run())
    assert.equal((await profileOf(id)).bests.find(b => b.scenario === 'Orbit Hard').rank, 100)
})

test('linking is no way around a ban', async () => {
    const admin = await logIn('1'), bannedId = '76561190000000070'
    const banned = await logIn(bannedId, 'steam'), player = await idOf(banned)
    await call('POST', `/api/players/${player}/ban`, admin, { banned: true })
    const clean = await logIn('70')
    assert.equal((await (await startLink(clean, 'steam', bannedId)).redeem(player)).status, 403)
    assert.equal((await startLink(banned, 'discord', '71')).asked.status, 403)
    assert.equal((await call('DELETE', '/api/links', banned, { provider: 'steam' })).status, 403)
    // Also after deleting the banned account.
    await call('DELETE', '/api/account', banned, { player_id: player })
    assert.equal((await (await startLink(clean, 'steam', bannedId)).redeem()).status, 409)
    assert.equal((await call('GET', '/api/me', await logIn(bannedId, 'steam'))).body.banned, true)
})

test('usage reports only add to anonymous totals', async () => {
    const send = (report: object) => call('POST', '/api/usage', '', report)
    const report = { version: '1.2.3', system: 'linux', first: ['day', 'week', 'month', 'new'], features: { settings: [3, 1], 'from-a-newer-game': [1, 1], constructor: [1, 1] }, scenarios: { snapglide: [5, 1], own: [2, 1], 'My secret scenario': [1, 1] } }
    assert.deepEqual(await send(report), { status: 200, body: { counted: true } })
    await send({ ...report, first: [], features: { settings: [100000, 0] }, scenarios: undefined })
    await send({ ...report, system: 'windows', first: ['day'], features: {}, scenarios: { snapglide: [1, 1] } })
    assert.deepEqual(await counted(), {
        'active day': [2, 2], 'active week': [1, 1], 'active month': [1, 1], 'active new': [1, 1], 'system linux': [1, 1], 'system windows': [1, 1], 'version 1.2.3': [2, 2],
        'feature settings': [1, 1003], 'scenario snapglide': [2, 6], 'scenario own': [1, 2],
    })
    for (const wrong of [{ version: 'x' }, { system: 'amiga' }, { first: ['day', 'day'] }, { first: ['new'] }, { first: 'day' }, { features: [] }, { features: { settings: 3 } }, { features: { settings: [-1, 0] } }, { scenarios: { own: [1, 5] } }])
        assert.equal((await send({ ...report, ...wrong })).status, 400, JSON.stringify(wrong))
    assert.equal((await call('POST', '/api/usage', '', Buffer.alloc(9000))).status, 413)
    // The table has no place for anything else.
    assert.deepEqual(await stored(async env => (await env.DB.prepare("SELECT name FROM pragma_table_info('usage')").all<{ name: string }>()).results.map(column => column.name)), ['day', 'kind', 'name', 'people', 'uses'])
})

test('made-up reports have limits', async () => {
    const send = (version: string) => call('POST', '/api/usage', '', { version, system: 'mac', first: ['day'] })
    let last = 0
    for (let i = 0; i < 45 && last !== 429; i++) last = (await send(`9.0.${i}`)).status
    assert.equal(last, 429)
    address = '203.0.113.1'
    for (let i = 100; i < 125; i++) assert.equal((await send(`9.0.${i}`)).status, 200)
    const versions = Object.keys(await counted()).filter(name => name.startsWith('version'))
    assert.equal(versions.length, 40)
    assert.ok(versions.includes('version 1.2.3'))
})

test('website visits count the kind of page, and only from our own pages', async () => {
    const send = (name: string, site = 'same-origin') => fetch(`${base}/api/visits`, { method: 'POST', body: name, headers: { 'sec-fetch-site': site } }).then(answer => answer.status)
    assert.deepEqual([await send('replay'), await send('replay'), await send('get-mac')], [200, 200, 200])
    assert.deepEqual([await send('replay', 'cross-site'), await send('0123456789abcdef'), await send('toString'), await send('x'.repeat(100))], [403, 400, 400, 413])
    const all = await counted()
    assert.deepEqual([all['page replay'], all['page get-mac']], [[0, 2], [0, 1]])
})

test('only admins see the totals', async () => {
    const enter = async (account: string) => {
        const begun = await fetch(`${base}/login?for=stats`, { redirect: 'manual' }), away = new URL(begun.headers.get('location')!)
        return fetch(`${base}/login/discord?code=${account}&state=${away.searchParams.get('state')}`, { headers: { cookie: begun.headers.get('set-cookie')!.split(';')[0]! }, redirect: 'manual' })
    }
    const see = async (cookie = '', query = '') => { const answer = await fetch(`${base}/stats${query}`, { headers: { cookie } }); return { status: answer.status, text: await answer.text() } }
    const before = await stored(env => env.DB.prepare('SELECT count(*) AS n FROM players').first('n'))
    const refused = await enter('4242')
    assert.equal(refused.status, 403)
    assert.ok(!refused.headers.getSetCookie().some(cookie => cookie.startsWith('stats=')))
    assert.equal(await stored(env => env.DB.prepare('SELECT count(*) AS n FROM players').first('n')), before, 'looking in makes no account')

    const nobody = await see()
    assert.equal(nobody.status, 401)
    assert.ok(!nobody.text.includes('Players today'))
    const let_in = await enter('1')
    assert.deepEqual([let_in.status, let_in.headers.get('location')], [302, '/stats'])
    const cookie = let_in.headers.getSetCookie().find(cookie => cookie.startsWith('stats='))!
    assert.match(cookie, /HttpOnly; SameSite=Lax/)
    const mine = cookie.split(';')[0]!, [account, until, signed] = mine.slice('stats='.length).split('.')
    const page = await see(mine)
    assert.equal(page.status, 200)
    for (const text of ['Players today', '<th scope="row">Settings', '<th scope="row">Snapglide<', '1.2.3', 'Replay viewer']) assert.ok(page.text.includes(text), text)
    for (const range of ['7', '365', '1e9', '-3', 'x']) assert.equal((await see(mine, `?days=${range}`)).status, 200, range)
    for (const wrong of [`stats=2.${until}.${signed}`, `stats=${account}.${Number(until) + 1}.${signed}`, `stats=${account}.${until}.${'0'.repeat(64)}`, 'stats=x']) assert.equal((await see(wrong)).status, 401, wrong)
    // It opens nothing else.
    assert.equal((await fetch(`${base}/api/me`, { headers: { cookie: mine, authorization: `Bearer ${signed}` } })).status, 401)
    assert.match((await fetch(`${base}/stats/logout`, { method: 'POST', headers: { cookie: mine }, redirect: 'manual' })).headers.get('set-cookie')!, /^stats=;.*Max-Age=0/)
})
