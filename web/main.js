// Starts the game: aim.wasm with the page's window, sound and files behind it.
import * as files from './files.js'
import * as sound from './sound.js'
import { open } from './window.js'

const note = document.getElementById('note')
/** The run to watch, when a leaderboard sent the visitor here. */
const asked = new URLSearchParams(location.search), linked = asked.get('replay')
/** The group or scenario to add, when its page did, as the game's own links have it. */
const kind = ['scenario', 'group'].find(name => asked.has(name)), more = new URLSearchParams(asked)
more.delete(kind)
const shared = kind && `${kind}/${asked.get(kind)}${more.size ? `?${more}` : ''}`.replaceAll('+', '%20')
/** The leaderboard that the run is on, once we know. */
let board = ''

/** Say why there is no game. */
function stop(title, text) {
    note.replaceChildren()
    const h = document.createElement('h1'), p = document.createElement('p')
    h.textContent = title
    p.textContent = text
    const again = Object.assign(document.createElement('button'), { textContent: 'Reload', onclick: () => location.reload() })
    note.append(h, p, again)
    if (linked) note.append(' ', Object.assign(document.createElement('a'), { href: '/download', className: 'button', textContent: 'Get the desktop game' }))
    note.hidden = false
    document.getElementById('game').hidden = true
}

let memory
const lines = []
/** The game's memory at `at`, which moves when it grows. */
const bytes = (at, n) => new Uint8Array(memory.buffer, at >>> 0, n >>> 0)
const text = (at, n) => new TextDecoder().decode(bytes(at, n))

/** Get something from the leaderboard server for the game. A size below zero means that it is why there is nothing. */
async function ask(path) {
    board = path.match(/^\/api\/boards\/([0-9a-f]+)/)?.[1] ?? board
    let why = 'Could not reach the leaderboard server'
    try {
        const answer = await fetch(path)
        if (answer.ok) return files.hold(new Uint8Array(await answer.arrayBuffer()))
        why = (await answer.json()).error || why
    } catch (e) { console.warn(e) }
    return -files.hold(new TextEncoder().encode(why))
}

async function start() {
    if (!WebAssembly.Suspending) return stop('Your browser is too old for this', 'BreezyAim needs WebAssembly JSPI. Use a current desktop version of Chrome or Edge.')
    const [scene, room, paint] = await Promise.all(['scene.vert', 'room.vert', 'scene.frag'].map(async name => (await fetch(name)).text()))
    const page = open(document.getElementById('game'), { shaders: { scene, room, paint }, memory: () => memory, bytes, text, keep: files.store, add: files.add, lost: () => stop('The graphics card reset', 'Your finished runs are saved.') })
    if (!page) return stop('No WebGL 2', 'Turn on hardware acceleration in your browser, then try again.')
    await files.open()
    const env = {
        ...page.calls, ...sound.calls(() => memory),
        aim_web_wall: () => Date.now(),
        aim_web_zone: ms => -60 * new Date(ms).getTimezoneOffset(),
        aim_web_random: (at, n) => { crypto.getRandomValues(bytes(at, n)) },
        aim_web_log: (at, n) => { const line = text(at, n); console.error(line); lines.push(line) },
        aim_web_find: (at, n) => files.find(text(at, n)),
        aim_web_take: (at, n) => { bytes(at, n).set(files.held()) },
        aim_web_store: (path, n, at, size) => files.store(text(path, n), bytes(at, size).slice()),
        aim_web_erase: (at, n) => files.erase(text(at, n)),
        aim_web_paths: () => files.paths(),
        aim_web_linked: () => files.hold(new TextEncoder().encode(linked ?? shared ?? '')),
        aim_web_fetch: (at, n) => ask(text(at, n)),
    }
    for (const name of ['sleep', 'wait', 'frame', 'grab', 'find', 'store', 'erase', 'paths', 'fetch']) {
        env[`aim_web_${name}`] = new WebAssembly.Suspending(env[`aim_web_${name}`])
    }
    // Reloading later is for playing, not for adding it again.
    if (shared) history.replaceState(null, '', location.pathname)
    const module = await WebAssembly.compileStreaming(fetch('aim.wasm'))
    // The Mac's callbacks are always exported, and they mention two calls that only a Mac has.
    for (const { name } of WebAssembly.Module.imports(module)) env[name] ??= () => { throw new Error(`${name} is not for browsers`) }
    const { exports } = await WebAssembly.instantiate(module, { env })
    memory = exports.memory
    const fine = await WebAssembly.promising(exports.aim_web_run)()
    if (!fine) return stop('Something went wrong', lines.at(-1) ?? 'See the console for details.')
    if (linked) location.replace(`/leaderboards${board && `#${board}`}`); else location.href = 'files.html'
}

start().catch(e => { console.error(e); stop('Something went wrong', `${e.message}. Your finished runs are saved.`) })
