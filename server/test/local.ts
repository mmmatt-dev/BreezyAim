/** The real Worker and database on this computer, with stand-ins for Discord and Steam. For the server's tests and `tests/online.mjs`. */
import { getPlatformProxy } from 'wrangler'
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'

const here = path.join(import.meta.dirname, '..')
export const sha = (data: string | Buffer) => createHash('sha256').update(data).digest()
/** Players choose their own names. */
export const AWKWARD = '"><script>x</script>&'
/** Who agrees when a browser is sent to Discord or Steam. Their account is also their name. */
export const who = { discord: '1', steam: '76561190000000001', nameless: false }
export let base = '', steamBase = '', folder = ''
let fake = '', discord: Server, steam: Server, worker: ChildProcess

const listen = (server: Server) => new Promise<number>(done => server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port)))

const steamSignature = (answer: URLSearchParams) => sha(answer.get('openid.signed')!.split(',').map(key => `${key}:${answer.get(`openid.${key}`)}`).join('\n')).toString('base64')
/** Where Steam sends the browser after a login. */
export function steamAnswer(away: URL, account: string) {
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

/** Look at or change what the server has stored. */
export async function stored<T>(look: (env: Env) => Promise<T>) {
    const proxy = await getPlatformProxy<Env>({ configPath: path.join(here, 'wrangler.jsonc'), persist: { path: path.join(folder, 'v3') } })
    try { return await look(proxy.env) } finally { await proxy.dispose() }
}

export const sample = fs.readFileSync(path.join(here, '../tests/runs/20261227T170028146720Z-8596c2.breezy')).subarray(8)
export const boardId = sample.toString('hex', 4, 14)
export const scene = fs.readFileSync(path.join(here, `../tests/runs/scenarios/${boardId}.json`))

/** The tests send more than one address may. Each gets its own, as Cloudflare would say it. */
const realFetch = globalThis.fetch
export const from = { address: '192.0.2.1' }
globalThis.fetch = (where, init) => realFetch(where, { ...init, headers: { 'cf-connecting-ip': from.address, ...init?.headers as Record<string, string> } })
/** For `beforeEach`. */
export const nextAddress = () => { from.address = `192.0.2.${1 + Number(from.address.split('.')[3])}` }

/** The sample as another play of the same scenario, with its own seed. */
export function run(percent: number, seed: number, change: (raw: Buffer) => void = () => {}) {
    const raw = Buffer.from(sample)
    raw.writeBigUInt64LE(BigInt(seed), 14)
    raw.writeDoubleLE(percent, 47)
    change(raw)
    sha(raw.subarray(0, -8)).copy(raw, raw.length - 8, 0, 8)
    return raw
}

export async function call(method: string, where: string, token = '', body?: Buffer | object) {
    const answer = await fetch(base + where, { method, headers: token ? { authorization: `Bearer ${token}` } : {},
        body: body === undefined ? undefined : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body) })
    return { status: answer.status, body: await answer.json() as any }
}

/** Log in with a provider in a browser. Returns the page it ends on. */
export async function inBrowser(provider: string, account: string, code: string, more = '') {
    // Games from before Steam don't say which one.
    const begun = await fetch(`${base}/login?code=${code}${provider === 'discord' ? '' : `&with=${provider}`}${more}`, { redirect: 'manual' })
    const cookie = begun.headers.get('set-cookie')!.split(';')[0]!, away = new URL(begun.headers.get('location')!)
    const back = provider === 'steam' ? steamAnswer(away, account) : `${base}/login/discord?code=${account}&state=${away.searchParams.get('state')}`
    return (await fetch(back, { headers: { cookie } })).text()
}

/** What a browser and the game do between them. The account's name is its ID. */
export async function logIn(account: string, provider = 'discord') {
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

export const publish = async () => assert.equal((await call('PUT', `/api/boards/${boardId}?unit=percent`, await logIn('1'), scene)).status, 200)

/** `files` are more of what a release has, by name. */
export async function start(files: Record<string, Buffer> = {}) {
    discord = createServer(async (request, answer) => {
        let body = ''
        for await (const part of request) body += part
        const form = new URLSearchParams(body)
        const send = (status: number, value: object) => answer.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
        if (request.url === '/api/v10/oauth2/token') {
            const right = request.headers.authorization === `Basic ${Buffer.from('app:hush').toString('base64')}` && form.get('redirect_uri') === `${base}/login/discord`
            return send(right && form.get('code') !== 'bad' ? 200 : 400, { access_token: form.get('code') })
        }
        const url = new URL(request.url!, fake)
        // The browser itself, whose player agrees at once.
        if (url.pathname === '/oauth2/authorize') return answer.writeHead(302, { location: `${url.searchParams.get('redirect_uri')}?${new URLSearchParams({ code: who.discord, state: url.searchParams.get('state')! })}` }).end()
        const id = request.headers.authorization!.slice('Bearer '.length)
        send(200, { id, username: `user${id}`, global_name: id === '77' ? AWKWARD : `Player ${id}` })
    })
    fake = `http://127.0.0.1:${await listen(discord)}`
    steam = createServer(async (request, answer) => {
        let body = ''
        for await (const part of request) body += part
        const url = new URL(request.url!, steamBase)
        if (url.pathname === '/openid/login') {
            if (request.method === 'GET') return answer.writeHead(302, { location: steamAnswer(url, who.steam) }).end()
            const said = new URLSearchParams(body)
            const right = request.method === 'POST' && said.get('openid.mode') === 'check_authentication'
            // Steam signs the mode it answered with.
            said.set('openid.mode', 'id_res')
            return answer.end(`ns:http://specs.openid.net/auth/2.0\nis_valid:${right && steamSignature(said) === said.get('openid.sig')}\n`)
        }
        const id = url.searchParams.get('steamids')!
        if (url.pathname !== '/ISteamUser/GetPlayerSummaries/v2/' || url.searchParams.get('key') !== 'steamkey') return answer.writeHead(403).end()
        answer.setHeader('content-type', 'application/json')
        answer.end(JSON.stringify({ response: { players: who.nameless ? [] : [{ steamid: id, personaname: `Gamer ${Number(id.slice(-6))}` }] } }))
    })
    steamBase = `http://127.0.0.1:${await listen(steam)}`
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
    await stored(async env => { for (const [name, raw] of Object.entries(files)) await env.RELEASES.put(name, new Uint8Array(raw)) })
    // Just before it's used, because the tests' files run at the same time.
    const spare = createServer(), port = await listen(spare)
    await new Promise(done => spare.close(done))
    base = `http://127.0.0.1:${port}`
    worker = spawn(process.execPath, [wrangler, 'dev', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', '0', '--persist-to', folder, '--env-file', secrets, '--show-interactive-dev-session=false'], options)
    for (const stream of [worker.stdout!, worker.stderr!]) stream.on('data', d => said.push(String(d)))
    for (let i = 0; ; i++) {
        if ((await fetch(`${base}/api/boards`).catch(() => null))?.ok) break
        if (i > 200 || worker.exitCode !== null) throw new Error(said.join(''))
        await new Promise(done => setTimeout(done, 100))
    }
}

/** As if the player were offline. */
export async function hangUp() {
    if (worker && worker.exitCode === null) { worker.kill('SIGINT'); await new Promise(done => worker.on('close', done)) }
}

export async function stop() {
    discord?.close()
    steam?.close()
    await hangUp()
    if (folder) fs.rmSync(folder, { recursive: true, force: true })
}
