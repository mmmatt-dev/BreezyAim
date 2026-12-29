// What the game asks of the page and of its workers alike: time, randomness, files and the leaderboard server.
import * as files from './files.js'

const encoder = new TextEncoder(), decoder = new TextDecoder()
const SUSPEND = ['sleep', 'wait', 'frame', 'grab', 'find', 'store', 'erase', 'paths', 'ask', 'login', 'job']
/** As much as the installed game takes. */
const MOST = 4194304

let owned
/** The game's memory at `at`, which moves when it grows. */
export const bytes = (at, n) => new Uint8Array(owned.buffer, at >>> 0, n >>> 0)
export const text = (at, n) => decoder.decode(bytes(at, n))
export const held = text => files.hold(encoder.encode(text))
export const memory = () => owned

/** Only what needs the login's cookie gets it. `gone` gives up early. */
async function ask(what, body, gone) {
    const [method, path, login] = what.split('\n'), headers = body.length ? { 'content-type': 'application/octet-stream' } : {}
    if (login) headers[login.slice(0, login.indexOf(':'))] = login.slice(login.indexOf(':') + 1).trim()
    const limit = AbortSignal.timeout(30000)
    try {
        const answer = await fetch(path, {
            method, headers, body: body.length ? body : undefined, cache: 'no-store', redirect: 'error',
            credentials: login || path.startsWith('/login/') ? 'same-origin' : 'omit', signal: gone ? AbortSignal.any([limit, gone]) : limit,
        })
        const said = new Uint8Array(await answer.arrayBuffer())
        if (said.length > MOST) return -held('The leaderboard server sent too much')
        const all = new Uint8Array(3 + said.length)
        all.set(encoder.encode(String(answer.status)))
        all.set(said, 3)
        return files.hold(all)
    } catch {
        return -held(gone?.aborted ? 'Cancelled' : limit.aborted ? 'The leaderboard server took too long to answer' : "Can't reach the leaderboard server. Check your connection")
    }
}

/** The calls that both have. `patient` runs a request so that the player can give up on it. */
export const calls = (log, patient = act => act()) => ({
    aim_web_now: () => performance.now() * 1e6,
    aim_web_sleep: ms => new Promise(go => setTimeout(go, ms)),
    aim_web_wall: () => Date.now(),
    aim_web_zone: ms => -60 * new Date(ms).getTimezoneOffset(),
    aim_web_random: (at, n) => { crypto.getRandomValues(bytes(at, n)) },
    aim_web_log: (at, n) => log(text(at, n)),
    aim_web_find: (at, n) => files.find(text(at, n)),
    aim_web_take: (at, n) => { bytes(at, n).set(files.held()) },
    aim_web_store: (path, n, at, size) => files.store(text(path, n), bytes(at, size).slice()),
    aim_web_erase: (at, n) => files.erase(text(at, n)),
    aim_web_paths: () => files.paths(),
    aim_web_origin: () => held(location.origin),
    aim_web_ask: (at, n, from, size) => { const what = text(at, n), body = bytes(from, size).slice(); return patient(gone => ask(what, body, gone)) },
})

/** Start one of the game's exports. Anything that `env` lacks isn't for here, such as the two calls that only a Mac has. */
export async function start(module, env, name) {
    for (const call of SUSPEND) if (env[`aim_web_${call}`]) env[`aim_web_${call}`] = new WebAssembly.Suspending(env[`aim_web_${call}`])
    for (const { name } of WebAssembly.Module.imports(module)) env[name] ??= () => { throw new Error(`${name} is not for here`) }
    const { exports } = await WebAssembly.instantiate(module, { env })
    owned = exports.memory
    return WebAssembly.promising(exports[name])()
}
