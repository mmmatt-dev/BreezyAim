// What the browser tests share: the website with one leaderboard and one run on it, and a Chromium of their own to visit it with.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'

export const root = resolve(import.meta.dirname, '..')
export const LINKED = '0123456789abcdef0123456789abcdef', BOARD = '72f0a65b878bfc41d309', GROUP = '0123456789abcdef', SCENARIO = 'fedcba9876543210'
/** Runs that the player of `LINKED` has since beaten: one that is still kept, and one that is gone. */
export const BEATEN = 'b'.repeat(32), GONE = 'c'.repeat(32)
export const RUN = join(root, 'tests/runs/20261227T170028146720Z-8596c2.breezy')
export const sleep = ms => new Promise(go => setTimeout(go, ms))

/** A built file as the tests serve it. FALLBACK=1 has pages and workers do without JSPI, as in older browsers. */
export function built(path) {
    const bytes = readFileSync(path)
    if (!process.env.FALLBACK || basename(path) !== 'wait.js') return bytes
    const text = bytes.toString(), without = text.replace(/^const NATIVE = .*$/m, 'const NATIVE = false')
    if (text === without) throw new Error('web/wait.js no longer says whether JSPI is there')
    return Buffer.from(without)
}

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' }

/** Serve everything on this computer: the game at /play/, the replay viewer at /replay/ and `server/public`. */
export async function site() {
    /** What the pages reported, as path, body and headers. */
    const posts = []
    const server = createServer((ask, reply) => {
        const { pathname } = new URL(ask.url, 'http://localhost')
        const about = { id: BOARD, name: 'Snapglide', unit: 'percent', duration_ms: 60000 }
        const details = { board: BOARD, scenario: 'Snapglide', unit: 'percent', duration_ms: 60000, player: 'Ann', score: 50, at: Date.UTC(2026, 11, 27, 12) }, best = { run: LINKED, score: 50, rank: 1 }
        const api = {
            '/api/boards': () => JSON.stringify([about]),
            [`/api/boards/${BOARD}`]: () => JSON.stringify({ ...about, entries: [{ rank: 1, run: LINKED, player_id: 1, player: 'Ann', score: 50, at: 0 }] }),
            [`/api/boards/${BOARD}/scene`]: () => readFileSync(join(root, 'tests/runs/scenarios', `${BOARD}.json`)),
            [`/api/groups/${GROUP}`]: () => JSON.stringify({ breezy: 'group', version: 1, id: 'linked-1', name: 'From a link', members: [{ builtin: 'slowglide', name: 'Slowglide' }] }),
            [`/api/scenarios/${SCENARIO}`]: () => JSON.stringify({ id: 'linked-2', name: 'Linked scenario', pattern: [{ way: 'sideways', limit: 600, moves: [{ name: 'slide', speed: 400, seconds: 1, accel: 1200, turn: 1 }] }] }),
            [`/api/runs/${LINKED}`]: () => readFileSync(RUN).subarray(8),
            [`/api/runs/${BEATEN}`]: () => readFileSync(RUN).subarray(8),
            [`/api/runs/${LINKED}/about`]: () => JSON.stringify({ ...details, run: LINKED, rank: 1, best: null }),
            [`/api/runs/${BEATEN}/about`]: () => JSON.stringify({ ...details, run: BEATEN, rank: null, best }),
        }
        if (pathname === `/api/runs/${GONE}/about`) return reply.writeHead(404).end(JSON.stringify({ error: 'Ann has beaten this run, and only each player’s best few are kept', replaced: { board: BOARD, scenario: 'Snapglide', unit: 'percent', player: 'Ann', best } }))
        if (ask.method === 'POST' && ['/api/usage', '/api/visits'].includes(pathname)) {
            let body = ''
            ask.on('data', part => { body += part }).on('end', () => { posts.push([pathname, body, ask.headers]); reply.writeHead(200).end('{"counted":true}') })
            return
        }
        if (ask.method !== 'GET') posts.push([pathname, '', ask.headers])
        if (pathname.startsWith('/api/')) return api[pathname] ? reply.writeHead(200).end(api[pathname]()) : reply.writeHead(404).end('{"error":"There is no such run"}')
        const [, part] = pathname.match(/^\/(play|replay)\//) ?? [], game = part === 'play'
        const folder = join(root, part ? { play: 'build/web', replay: 'build/replay' }[part] : 'server/public')
        // Each run has a page of its own.
        const name = part === 'replay' && !extname(pathname) ? '/' : part ? pathname.slice(part.length + 1) : pathname
        const file = join(folder, name === '/' ? 'index.html' : extname(name) ? name : `${name}.html`)
        if (!file.startsWith(folder) || !existsSync(file)) return reply.writeHead(404).end()
        reply.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'text/plain', ...game && { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } })
        reply.end(built(file))
    })
    await new Promise(go => server.listen(0, '127.0.0.1', go))
    return { address: `http://localhost:${server.address().port}`, posts, close: () => server.close() }
}

/** Start Chromium. `shots` is a folder for pictures, `flags` are more words for its command line, and `stuck` is a page's own way to say what went wrong. */
export async function chromium({ shots, flags = [], stuck }) {
    const temp = mkdtempSync(join(tmpdir(), 'aim-web-'))
    const browser = spawn(process.env.CHROMIUM ?? 'chromium', [...(process.env.HEADED ? [] : ['--headless=new', '--enable-unsafe-swiftshader']), `--user-data-dir=${temp}/profile`,
        '--remote-debugging-port=0', '--no-first-run', '--mute-audio', '--window-size=1280,800', ...(process.env.FLAGS?.split(' ') ?? []), ...flags, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
    const debug = await new Promise((yes, no) => {
        let said = ''
        browser.stderr.on('data', d => { said += d; const m = said.match(/ws:\/\/\S+/); if (m) yes(m[0]) })
        browser.on('exit', () => no(new Error(said)))
    })
    /** What the page complained about. */
    const errors = []
    let id = 0
    const waiting = new Map(), listening = new Map()
    const targets = await (await fetch(`http://${new URL(debug).host}/json`)).json()
    const socket = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl)
    await new Promise(go => { socket.onopen = go })
    socket.onmessage = ({ data }) => {
        const m = JSON.parse(data)
        if (m.id) { waiting.get(m.id)(m); waiting.delete(m.id) }
        listening.get(m.method)?.(m.params)
        if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
        if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' '))
    }
    const send = (method, params = {}) => new Promise((yes, no) => {
        waiting.set(++id, m => m.error ? no(new Error(`${method}: ${m.error.message}`)) : yes(m.result))
        socket.send(JSON.stringify({ id, method, params }))
    })
    const run = async expression => {
        const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
        return result.value
    }
    const key = async (name, code, vk, text) => {
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode: vk, text })
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk })
        await sleep(150)
    }
    const mouse = (type, x, y, more = {}) => send('Input.dispatchMouseEvent', { type, x, y, ...more })
    const shoot = async name => {
        if (!shots) return
        mkdirSync(shots, { recursive: true })
        writeFileSync(join(shots, `${name}.png`), Buffer.from((await send('Page.captureScreenshot')).data, 'base64'))
    }
    const until = async (what, expression, ms = 20000) => {
        for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
            if (await run(expression)) return
            const card = stuck && await run(stuck)
            if (card) throw new Error(card)
        }
        await shoot('stuck')
        throw new Error(`Gave up waiting until ${what}. ${errors.join('\n')}`)
    }
    const close = async () => {
        browser.kill()
        await sleep(300)
        rmSync(temp, { recursive: true, force: true })
    }
    await send('Runtime.enable')
    await send('Page.enable')
    /** Hear about one kind of DevTools event. */
    const on = (method, hear) => { listening.set(method, hear) }
    return { temp, errors, send, on, run, key, mouse, shoot, until, close }
}
