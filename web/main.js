// Starts the game: aim.wasm with the page's window, sound and files behind it.
import { errands } from './errands.js'
import * as files from './files.js'
import { bytes, calls, held, memory, start as run, text } from './host.js'
import * as sound from './sound.js'
import { open } from './window.js'
import { TooOld, compile } from './wait.js'

const note = document.getElementById('note')
/** What to open first, when its page sent the visitor here, as the game's own links have it: a group or scenario to add, or a run whose scenario to play. */
const asked = new URLSearchParams(location.search), kind = ['scenario', 'group'].find(name => asked.has(name)), more = new URLSearchParams(asked)
more.delete(kind)
/** A replay that another page passed on, to play what it was played on. */
const received = [false, true].find(same => location.hash === files.practice(same))
const linked = received !== undefined ? `received${received ? '/same-seed' : ''}` : kind ? `${kind}/${asked.get(kind)}${more.size ? `?${more}` : ''}`.replaceAll('+', '%20') : asked.has('run') ? `play/${asked.get('run')}${asked.get('seed') === 'same' ? '/same-seed' : ''}` : ''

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

const lines = []

/** What became of the last usage report, as `Browser.reported` in src/web.blood numbers it. */
let reported = 0
async function report(body, wake) {
    if (navigator.globalPrivacyControl || navigator.doNotTrack === '1') return
    reported = 1
    try { reported = (await fetch('/api/usage', { method: 'POST', body, credentials: 'omit', keepalive: true })).ok ? 0 : 2 } catch { reported = 2 }
    if (reported === 2) wake()
}

/** Wait for what the player may give up on with Escape. The picture stays as it is meanwhile, because the game can't draw another. */
async function patient(page, act) {
    const gone = new AbortController(), key = e => { if (e.key === 'Escape') gone.abort() }
    addEventListener('keydown', key)
    page.still(true)
    try { return await act(gone.signal) } finally {
        removeEventListener('keydown', key)
        page.still(false)
    }
}

/** Log in in a window of its own, which says on a channel how it went. This page can't look into it, because it's isolated from other windows. */
function login(what, gone) {
    const [code, path] = what.split('\n'), channel = new BroadcastChannel('breezyaim-login')
    return new Promise(go => {
        channel.onmessage = ({ data }) => { if (data?.code === code) go(data.how === 'done' ? 0 : 3) }
        gone.addEventListener('abort', () => go(1))
        setTimeout(go, 600000, 3)
        if (!window.open(path, '_blank', 'popup,width=560,height=780')) go(2)
    }).finally(() => channel.close())
}

/** Take what was dropped on the game. The files page adds runs, and opens backups and shared replays. */
async function add(list) {
    const said = await files.add(list), rest = [...said.runs, ...said.later]
    if (!rest.length) return said
    await files.pass(rest).catch(console.warn)
    location.href = 'files.html#dropped'
    return {}
}

async function start() {
    // Phones and tablets, mostly. They could open the menu, but never play.
    if (!Element.prototype.requestPointerLock) return stop('BreezyAim needs a mouse', 'This browser can’t give the game your mouse. Play on a computer with a current version of Chrome, Edge, Firefox or Safari.')
    const [scene, room, paint] = await Promise.all(['scene.vert', 'room.vert', 'scene.frag'].map(async name => (await fetch(name)).text()))
    const page = open(document.getElementById('game'), { shaders: { scene, room, paint }, memory, bytes, text, keep: files.store, add, lost: () => stop('The graphics card reset', 'Your finished runs are saved.') })
    if (!page) return stop('No WebGL 2', 'Turn on hardware acceleration in your browser, then try again.')
    try { await files.open() } catch (e) {
        console.warn(e)
        return stop('This browser won’t save your runs', 'BreezyAim keeps runs and settings in the browser’s storage, which is blocked or damaged. Allow site data for this site, or leave private browsing, then reload.')
    }
    if (!await files.playing()) return stop('A backup is being restored', 'Wait until it is done in the other tab, then reload.')
    const outside = new Map()
    if (received !== undefined) {
        const blob = await files.passed().catch(console.warn)
        if (blob) outside.set('/outside/received.breezy', { blob })
        await files.forget().catch(console.warn)
    }
    // Reloading later is for playing, not for opening the link again.
    if (linked) history.replaceState(null, '', location.pathname)
    let module
    try { module = await compile('aim') } catch (e) {
        if (e instanceof TooOld) return stop('Your browser is too old for this', 'Update it, or use a current version of Chrome, Edge, Firefox or Safari on a computer.')
        throw e
    }
    files.settle()
    const away = errands(module, page.wake)
    const fine = await run(module, {
        ...page.calls, ...sound.calls(memory), ...calls(line => { console.error(line); lines.push(line) }, act => patient(page, act), outside),
        aim_web_linked: () => held(linked),
        aim_web_login: (at, n) => { const what = text(at, n); return patient(page, gone => login(what, gone)) },
        aim_web_show: (at, n) => { window.open(text(at, n), '_blank', 'noopener') },
        aim_web_hand: (lane, at, n) => away.hand(lane, text(at, n)),
        aim_web_replies: () => held(away.take()),
        aim_web_report: (at, n) => { report(text(at, n), page.wake) },
        aim_web_reported: () => reported || (navigator.onLine ? 0 : 3),
    }, 'aim_web_run')
    if (!fine && /No space left/.test(lines.at(-1))) return stop('This browser has no more room', 'The last thing could not be saved, but everything before it is. Make room on the disk, then reload. Under Files you can back up what you have.')
    if (!fine) return stop('Something went wrong', lines.at(-1) ?? 'See the console for details.')
    location.href = 'files.html'
}

start().catch(e => { console.error(e); stop('Something went wrong', `${e.message}. Your finished runs are saved.`) })
