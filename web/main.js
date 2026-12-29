// Starts the game: aim.wasm with the page's window, sound and files behind it.
import * as files from './files.js'
import * as sound from './sound.js'
import { open } from './window.js'

const note = document.getElementById('note')
/** What to open first, when its page sent the visitor here, as the game's own links have it: a group or scenario to add, or a run whose scenario to play. */
const asked = new URLSearchParams(location.search), kind = ['scenario', 'group'].find(name => asked.has(name)), more = new URLSearchParams(asked)
more.delete(kind)
const linked = kind ? `${kind}/${asked.get(kind)}${more.size ? `?${more}` : ''}`.replaceAll('+', '%20') : asked.has('run') ? `play/${asked.get('run')}${asked.get('seed') === 'same' ? '/same-seed' : ''}` : ''

/** Say why there is no game. */
function stop(title, text) {
    note.replaceChildren()
    const h = document.createElement('h1'), p = document.createElement('p')
    h.textContent = title
    p.textContent = text
    const again = Object.assign(document.createElement('button'), { textContent: 'Reload', onclick: () => location.reload() })
    note.append(h, p, again)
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
    let why = 'Could not reach the leaderboard server'
    try {
        const answer = await fetch(path)
        if (answer.ok) return files.hold(new Uint8Array(await answer.arrayBuffer()))
        why = (await answer.json()).error || why
    } catch (e) { console.warn(e) }
    return -files.hold(new TextEncoder().encode(why))
}

/** Take what was dropped on the game. The files page opens backups and shared replays. */
async function add(list) {
    const said = await files.add(list)
    if (!said.later.length) return said
    await files.pass(said.later[0]).catch(console.warn)
    location.href = 'files.html#dropped'
    return {}
}

async function start() {
    if (!WebAssembly.Suspending) return stop('Your browser is too old for this', 'BreezyAim needs WebAssembly JSPI. Use a current desktop version of Chrome or Edge.')
    const [scene, room, paint] = await Promise.all(['scene.vert', 'room.vert', 'scene.frag'].map(async name => (await fetch(name)).text()))
    const page = open(document.getElementById('game'), { shaders: { scene, room, paint }, memory: () => memory, bytes, text, keep: files.store, add, lost: () => stop('The graphics card reset', 'Your finished runs are saved.') })
    if (!page) return stop('No WebGL 2', 'Turn on hardware acceleration in your browser, then try again.')
    await files.open()
    if (!await files.playing()) return stop('A backup is being restored', 'Wait until it is done in the other tab, then reload.')
    const env = {
        ...page.calls, ...sound.calls(() => memory), ...files.calls({ bytes, text }),
        aim_web_wall: () => Date.now(),
        aim_web_zone: ms => -60 * new Date(ms).getTimezoneOffset(),
        aim_web_random: (at, n) => { crypto.getRandomValues(bytes(at, n)) },
        aim_web_log: (at, n) => { const line = text(at, n); console.error(line); lines.push(line) },
        aim_web_linked: () => files.hold(new TextEncoder().encode(linked)),
        aim_web_fetch: (at, n) => ask(text(at, n)),
        aim_web_report: (at, n) => { if (!navigator.globalPrivacyControl && navigator.doNotTrack !== '1') fetch('/api/usage', { method: 'POST', body: text(at, n), credentials: 'omit', keepalive: true }).catch(() => {}) },
    }
    for (const name of ['sleep', 'wait', 'frame', 'grab', 'fetch', ...files.WAITING]) {
        env[`aim_web_${name}`] = new WebAssembly.Suspending(env[`aim_web_${name}`])
    }
    // Reloading later is for playing, not for opening the link again.
    if (linked) history.replaceState(null, '', location.pathname)
    const module = await WebAssembly.compileStreaming(fetch('aim.wasm'))
    // The Mac's callbacks are always exported, and they mention two calls that only a Mac has.
    for (const { name } of WebAssembly.Module.imports(module)) env[name] ??= () => { throw new Error(`${name} is not for browsers`) }
    const { exports } = await WebAssembly.instantiate(module, { env })
    memory = exports.memory
    const fine = await WebAssembly.promising(exports.aim_web_run)()
    if (!fine && /No space left/.test(lines.at(-1))) return stop('This browser has no more room', 'The last thing could not be saved, but everything before it is. Make room on the disk, then reload. Under Files you can back up what you have.')
    if (!fine) return stop('Something went wrong', lines.at(-1) ?? 'See the console for details.')
    location.href = 'files.html'
}

start().catch(e => { console.error(e); stop('Something went wrong', `${e.message}. Your finished runs are saved.`) })
