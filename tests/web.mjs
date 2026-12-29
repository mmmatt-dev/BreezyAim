// Plays the browser version in a Chromium of its own, with real mouse and key events, then checks that the desktop
// game replays the run it saved to the same result.
//
//   python3 tools/web.py --no-serve && blood build -o aim && node tests/web.mjs [FOLDER FOR PICTURES]
//
// CHROMIUM picks the browser. HEADED=1 shows its window. SITE plays at another address, such as http://localhost:8787/play/.
// The leaderboard page that links to replays comes from server/public. QUICK=1 stops once the game is open with a scenario, for computers too slow to play on.
import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const root = resolve(import.meta.dirname, '..'), shots = process.argv[2]
const GROUP = '0123456789abcdef', SCENARIO = 'fedcba9876543210', LINKED = '0123456789abcdef0123456789abcdef', BOARD = '72f0a65b878bfc41d309'
const temp = mkdtempSync(join(tmpdir(), 'aim-web-'))
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.png': 'image/png' }
const server = createServer((ask, reply) => {
    const { pathname } = new URL(ask.url, 'http://localhost')
    // The website around the game, with one leaderboard and one run on it.
    const about = { id: BOARD, name: 'Snapglide', unit: 'percent', duration_ms: 60000 }
    const api = {
        '/api/boards': () => JSON.stringify([about]),
        [`/api/boards/${BOARD}`]: () => JSON.stringify({ ...about, entries: [{ rank: 1, run: LINKED, player_id: 1, player: 'Ann', score: 50, at: 0 }] }),
        [`/api/boards/${BOARD}/scene`]: () => readFileSync(join(root, 'tests/runs/scenarios', `${BOARD}.json`)),
        [`/api/groups/${GROUP}`]: () => JSON.stringify({ breezy: 'group', version: 1, id: 'linked-1', name: 'From a link', members: [{ builtin: 'slowglide', name: 'Slowglide' }] }),
        [`/api/scenarios/${SCENARIO}`]: () => JSON.stringify({ id: 'linked-2', name: 'Linked scenario', pattern: [{ way: 'sideways', limit: 600, moves: [{ name: 'slide', speed: 400, seconds: 1, accel: 1200, turn: 1 }] }] }),
        [`/api/runs/${LINKED}`]: () => readFileSync(join(root, 'tests/runs/20261227T170028146720Z-8596c2.aat')),
    }
    if (pathname.startsWith('/api/')) return api[pathname] ? reply.writeHead(200).end(api[pathname]()) : reply.writeHead(404).end('{"error":"There is no such run"}')
    const game = pathname.startsWith('/play/'), site = game ? join(root, 'build/web') : join(root, 'server/public')
    const name = game ? pathname.slice('/play'.length) : pathname
    const file = join(site, name === '/' ? 'index.html' : extname(name) ? name : `${name}.html`)
    if (!file.startsWith(site) || !existsSync(file)) return reply.writeHead(404).end()
    reply.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'text/plain', ...game && { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } })
    reply.end(readFileSync(file))
})
await new Promise(go => server.listen(0, '127.0.0.1', go))
const address = process.env.SITE ?? `http://localhost:${server.address().port}/play/`

const browser = spawn(process.env.CHROMIUM ?? 'chromium', [...(process.env.HEADED ? [] : ['--headless=new', '--enable-unsafe-swiftshader']), `--user-data-dir=${temp}/profile`,
    '--remote-debugging-port=0', '--no-first-run', '--mute-audio', '--window-size=1280,800', ...(process.env.FLAGS?.split(' ') ?? []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
const debug = await new Promise((yes, no) => {
    let said = ''
    browser.stderr.on('data', d => { said += d; const m = said.match(/ws:\/\/\S+/); if (m) yes(m[0]) })
    browser.on('exit', () => no(new Error(said)))
})
const sleep = ms => new Promise(go => setTimeout(go, ms))

const errors = []
let id = 0
const waiting = new Map()
const targets = await (await fetch(`http://${new URL(debug).host}/json`)).json()
const socket = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl)
await new Promise(go => { socket.onopen = go })
socket.onmessage = ({ data }) => {
    const m = JSON.parse(data)
    if (m.id) { waiting.get(m.id)(m); waiting.delete(m.id) }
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
        const card = await run(`document.querySelector('#note:not([hidden])')?.innerText`)
        if (card) throw new Error(card)
    }
    await shoot('stuck')
    throw new Error(`Gave up waiting until ${what}. ${errors.join('\n')}`)
}

async function clean() {
    browser.kill()
    server.close()
    await sleep(300)
    rmSync(temp, { recursive: true, force: true })
}

try {
    await send('Runtime.enable')
    await send('Page.enable')
    await send('Page.navigate', { url: address })
    await until('the menu opens', `document.title === 'BreezyAim'`)
    await sleep(200)
    await shoot('empty')
    const drop = (name, text, x, y) => run(`(() => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(new File([Uint8Array.from(atob('${text}'), c => c.charCodeAt(0))], '${name}'))
        document.title = 'dropped'
        dispatchEvent(new DragEvent('drop', { dataTransfer, clientX: ${x}, clientY: ${y}, cancelable: true }))
    })()`)
    const drill = { name: 'Browser test', pattern: [{ way: 'sideways', limit: 600, moves: [
        { name: 'slide', speed: 400, seconds: 1, accel: 1200, turn: 1 }
    ] }] }
    await drop('test.json', Buffer.from(JSON.stringify(drill)).toString('base64'), 0, 0)
    await until('the first scenario loads', `document.title === 'BreezyAim'`)
    await sleep(500)
    await shoot('browser')
    assert.deepEqual(errors, [])
    // Watch a run from a leaderboard. SITE has runs of its own, so only here.
    if (!process.env.SITE) {
        await send('Page.navigate', { url: new URL('/leaderboards', address).href })
        await until('the leaderboard loads', `!!document.querySelector('#entries a')`)
        await sleep(300)
        await shoot('leaderboard')
        assert.deepEqual(await run(`[...document.querySelectorAll('#entries a')].map(a => a.href)`), [`${address}?replay=${LINKED}`, `breezyaim://replay/${LINKED}`])
        await run(`document.querySelector('#entries a').click()`)
        await until('the linked replay opens', `document.title.startsWith('Replay / ')`)
        await sleep(500)
        await shoot('linked')
        await key('Escape', 'Escape', 27)
        await until('its leaderboard is back', `location.pathname === '/leaderboards' && location.hash === '#${BOARD}'`)
        // One that was hidden since gets a page, which also leads back.
        await send('Page.navigate', { url: `${address}?replay=${'f'.repeat(32)}` })
        await until('the problem shows', `document.title === 'BreezyAim' && performance.getEntriesByName('${new URL(`/api/runs/${'f'.repeat(32)}`, address)}').length > 0`)
        await sleep(500)
        await shoot('linked-missing')
        await key('Escape', 'Escape', 27)
        await until('the leaderboards are back', `location.pathname === '/leaderboards'`)
        // Chromium itself reports the 404.
        errors.length = 0
        await send('Page.navigate', { url: address })
        await until('the menu opens again', `document.title === 'BreezyAim'`)
        await sleep(500)
    }
    if (process.env.QUICK) {
        console.log('ok, it opens')
        await clean()
        process.exit()
    }

    // Note every refresh that draws something.
    await run(`(() => {
        window.drawn = []
        const draw = WebGL2RenderingContext.prototype.drawElements
        WebGL2RenderingContext.prototype.drawElements = function (...a) { const t = document.timeline.currentTime; if (drawn.at(-1) !== t) drawn.push(t); draw.apply(this, a) }
    })()`)

    // Watch the scenario preview. Then type a speed of 1,000% and a duration of six seconds, and play.
    const { w, h } = await run(`({ w: innerWidth, h: innerHeight })`)
    const s = Math.floor(Math.min(w / 588, h / 332) * 4) / 4
    const at = (x, y) => [Math.floor((w - 576 * s) / 2) + x * s, Math.floor((h - 320 * s) / 2) + y * s]
    const c = Math.max(1, Math.floor(Math.min(w / 640, h / 360) * 4 + 0.01) / 4)
    const card = (x, y) => [Math.floor((w - 616 * c) / 2) + x * c, Math.floor((h - 337 * c) / 2) + y * c]
    const click = async (x, y) => {
        await mouse('mouseMoved', x, y)
        await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 })
        await mouse('mouseReleased', x, y, { button: 'left', clickCount: 1 })
        await sleep(200)
    }
    await key('Enter', 'Enter', 13, '\r')
    await key('v', 'KeyV', 86, 'v')
    assert.match(await run('document.title'), /^Preview/)
    await run('drawn.length = 0')
    await sleep(1000)
    await shoot('preview')
    const moved = await run('drawn.length')
    assert.ok(moved > 45, `the preview only drew ${moved} refreshes in a second`)
    await key('Escape', 'Escape', 27)
    await key('Escape', 'Escape', 27)

    await click(...at(512, 123))
    for (const c of '10') await key(c, `Digit${c}`, c.charCodeAt(0), c)
    await run(`(() => {
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', '00')
        dispatchEvent(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', ctrlKey: true, cancelable: true }))
        dispatchEvent(new ClipboardEvent('paste', { clipboardData }))
    })()`)
    await sleep(150)
    await shoot('editor')
    await key('Enter', 'Enter', 13, '\r')
    await shoot('speed')
    await click(...at(512, 221))
    await key('6', 'Digit6', 54, '6')
    await key('Enter', 'Enter', 13, '\r')
    await key('Enter', 'Enter', 13, '\r')
    await shoot('ready')
    await mouse('mousePressed', w / 2, h / 2, { button: 'left', buttons: 1, clickCount: 1 })
    await until('the mouse is ours', `document.pointerLockElement?.id === 'game'`)
    for (let i = 0; i < 100; i++) {
        await mouse('mouseMoved', w / 2 + 60 * Math.sin(i / 5), h / 2 + 10 * Math.cos(i / 3), { button: 'left', buttons: 1 })
        await sleep(16)
        if (i === 60) await shoot('run')
    }
    await mouse('mouseReleased', w / 2, h / 2, { button: 'left', clickCount: 1 })
    // Pause after scoring some inputs. Keep the same attempt through a settings visit.
    await key('Escape', 'Escape', 27)
    await until('paused with a live run', `document.title === 'BreezyAim' && !document.pointerLockElement`)
    await click(...at(520, 14))
    await sleep(350)
    await key('Enter', 'Enter', 13, '\r')
    await click(...at(410, 12))
    await until('the same attempt resumes', `document.pointerLockElement?.id === 'game'`)
    await until('the results show', `document.title === 'BreezyAim / Results'`)
    await sleep(500)
    await shoot('results')

    // Technique plays the run through again.
    await click(...card(145, 93))
    await sleep(500)
    await shoot('technique')
    assert.equal(await run('document.title'), 'BreezyAim / Results')
    assert.deepEqual(errors, [])

    // The desktop game must agree with what the browser saved.
    const [name, text, scene, about, title] = await run(`(async () => {
        const files = await import('./files.js')
        const path = (await files.list()).find(p => p.endsWith('.aat'))
        const bytes = await files.read(path)
        const about = files.about(bytes), scene = new TextDecoder().decode(await files.read(files.sceneOf(about.scene)))
        return [path.split('/').pop(), btoa(Array.from(bytes, b => String.fromCharCode(b)).join('')), scene, about, await files.titled(about)]
    })()`)
    mkdirSync(join(temp, 'home/runs/scenarios'), { recursive: true })
    writeFileSync(join(temp, 'home/runs/scenarios', `${about.scene}.json`), scene)
    writeFileSync(join(temp, 'home/runs', name), Buffer.from(text, 'base64'))
    const replayed = JSON.parse(execFileSync(join(root, 'aim'), ['summary', name.replace('.aat', '')], { env: { ...process.env, AIM_HOME: join(temp, 'home') }, encoding: 'utf8' }))
    assert.equal(replayed.verified, true)
    assert.equal(replayed.complete, true)
    assert.equal(replayed.speed, 1000)
    assert.equal(replayed.elapsed_ms, 6000)
    // What the files page shows.
    assert.deepEqual([about.score, about.complete, title], [replayed.score_pct, true, replayed.scenario])
    // How the run was played.
    const { played } = replayed
    assert.ok(played.system === 'web' && played.fps > 10 && played.width === w && played.mouse_hz > 0, JSON.stringify(played))
    assert.ok(played.paused_ms >= 300, JSON.stringify(played))
    assert.ok(Math.abs(Date.now() - Date.parse(played.started)) < 60000, played.started)
    assert.ok(replayed.events > 50, `only ${replayed.events} events`)
    console.log(`the desktop game replays the run exactly: ${replayed.scenario}, ${replayed.events} events, ${replayed.score_pct}%, digest ${replayed.digest}`)

    // Watch it back. Escape returns to the results.
    await click(...card(442, 321))
    await sleep(300)
    await run('drawn.length = 0')
    await key(' ', 'Space', 32, ' ')
    await sleep(2000)
    await shoot('replay')
    const drawn = await run('drawn.length')
    assert.ok(drawn > 90, `the replay only drew ${drawn} refreshes in two seconds`)
    await key('Escape', 'Escape', 27)
    await until('the results are back', `document.title === 'BreezyAim / Results'`)

    // Escape opens Scenarios. Resume reclaims the mouse and continues the run.
    await key('Enter', 'Enter', 13, '\r')
    await mouse('mousePressed', w / 2, h / 2, { button: 'left', buttons: 1, clickCount: 1 })
    await until('the mouse is ours again', `document.pointerLockElement?.id === 'game'`)
    await key('Escape', 'Escape', 27)
    await until('the mouse is free', `!document.pointerLockElement`)
    await sleep(300)
    await until('paused in Scenarios', `document.title === 'BreezyAim'`)
    await shoot('paused')
    await click(...at(410, 12))
    await until('the run goes on', `document.pointerLockElement?.id === 'game'`)
    await mouse('mouseReleased', w / 2, h / 2, { button: 'left', clickCount: 1 })

    // A dropped scenario starts the game again with it in the list.
    const saved = path => run(`(async () => { const b = await (await import('./files.js')).read('${path}'); return b && new TextDecoder().decode(b) })()`)
    const mine = { ...drill, name: 'Mine' }
    await drop('mine.json', Buffer.from(JSON.stringify(mine)).toString('base64'), 0, 0)
    await until('the menu opens again', `document.title === 'BreezyAim'`)
    await sleep(500)
    await shoot('imported')
    const more = await run(`import('./files.js').then(f => f.list())`)
    assert.equal(more.filter(p => p.startsWith('/aim/scenarios/')).length, 2, more.join(' '))
    assert.ok(!more.some(p => p.startsWith('/aim/inbox/')), more.join(' '))

    // A dropped group asks first, then comes with its scenario.
    const group = { breezy: 'group', version: 1, id: 'from-a-friend-1', name: 'From a friend', members: [{ builtin: 'snapglide', name: 'Snapglide' }, { scenario: { ...drill, name: 'Zigzag', id: 'zigzag-1' } }] }
    await drop('friend.breezy', Buffer.from(JSON.stringify(group)).toString('base64'), 0, 0)
    await until('the game asks about the group', `document.title === 'BreezyAim'`)
    await sleep(500)
    await shoot('group')
    assert.ok(!await saved('/aim/groups.json'))
    await key('Enter', 'Enter', 13, '\r')
    await sleep(500)
    await shoot('group-added')
    assert.deepEqual(JSON.parse(await saved('/aim/groups.json')).at(-1), { id: 'from-a-friend-1', name: 'From a friend', members: ['id snapglide', 'id zigzag-1'] })
    const all = await run(`import('./files.js').then(f => f.list())`)
    assert.equal(all.filter(p => p.startsWith('/aim/scenarios/')).length, 3, all.join(' '))
    assert.ok(!all.some(p => p.startsWith('/aim/inbox/')), all.join(' '))

    // Export that group, then its scenario. Both come out as downloads.
    await run(`(() => {
        window.downloads = []
        const click = HTMLAnchorElement.prototype.click
        HTMLAnchorElement.prototype.click = function () { if (this.download) fetch(this.href).then(r => r.text()).then(text => downloads.push([this.download, text])); else click.call(this) }
    })()`)
    await click(...at(156, 80))
    await click(...at(297, 98 + 23 * 4))
    await shoot('share-group')
    await click(...at(214, 193))
    await until('the group is downloaded', `downloads.length === 1`)
    await shoot('shared-group')
    const [groupFile, groupText] = (await run('downloads'))[0]
    assert.equal(groupFile, 'from-a-friend.breezy')
    assert.deepEqual(JSON.parse(groupText).members.map(m => m.builtin ?? m.scenario.id), ['snapglide', 'zigzag-1'])
    writeFileSync(join(temp, groupFile), groupText)
    assert.deepEqual(JSON.parse(execFileSync(join(root, 'aim'), ['import-group', join(temp, groupFile)], { env: { ...process.env, AIM_HOME: join(temp, 'friend') }, encoding: 'utf8' })).added, ['Zigzag'])
    await click(...at(195, 266))
    await click(...at(195, 266))
    await key('ArrowDown', 'ArrowDown', 40)
    // Only the desktop game can log in, so there is no button for a link here.
    await click(...at(465, 298))
    await sleep(300)
    await shoot('share-scenario')
    await click(...at(214, 193))
    await until('the scenario is downloaded', `downloads.length === 2`)
    await shoot('shared-scenario')
    const [ownFile, ownText] = (await run('downloads'))[1]
    assert.deepEqual([ownFile, JSON.parse(ownText).id], ['zigzag.json', 'zigzag-1'])
    await click(...at(195, 266))

    // A link to a group asks in the same way, and reloading doesn't ask again.
    if (!process.env.SITE) {
        await run(`document.title = 'leaving'`)
        await send('Page.navigate', { url: `${address}?group=${GROUP}` })
        await until('the game asks about the linked group', `document.title === 'BreezyAim' && location.search === ''`)
        await sleep(500)
        await shoot('linked-group')
        await key('Enter', 'Enter', 13, '\r')
        await sleep(500)
        assert.equal(JSON.parse(await saved('/aim/groups.json')).at(-1).name, 'From a link')

        const follow = async (what, name) => {
            await run(`document.title = 'leaving'`)
            await send('Page.navigate', { url: `${address}?${what}` })
            await until(`the game asks about ${what}`, `document.title === 'BreezyAim' && location.search === ''`)
            await sleep(500)
            await shoot(name)
        }
        await follow('group=swiftglide,snapglide&name=Warm%20up%20%26%20more', 'linked-builtin-group')
        await key('Enter', 'Enter', 13, '\r')
        await sleep(500)
        assert.deepEqual(JSON.parse(await saved('/aim/groups.json')).at(-1), { name: 'Warm up & more', members: ['id swiftglide', 'id snapglide'] })
        // Escape adds nothing. Enter plays with the seed and tuning of the link.
        const count = async () => (await run(`import('./files.js').then(f => f.list())`)).filter(p => p.startsWith('/aim/scenarios/')).length
        const had = await count()
        await follow(`scenario=${SCENARIO}&size=150&seed=42`, 'linked-scenario')
        await key('Escape', 'Escape', 27)
        await sleep(300)
        assert.equal(await count(), had)
        await follow(`scenario=${SCENARIO}&size=150&seed=42`, 'linked-scenario')
        await key('Enter', 'Enter', 13, '\r')
        await sleep(500)
        assert.equal(await count(), had + 1)
        await shoot('linked-scenario-ready')
        await follow('scenario=snapglide&speed=80&seed=42', 'linked-builtin')
        await key('Enter', 'Enter', 13, '\r')
        await sleep(500)
        await shoot('linked-builtin-ready')
        await key('Escape', 'Escape', 27)
        await sleep(300)
        // Share copies a link to one of ours, tuning and all, without a server.
        await run(`navigator.clipboard.writeText = async text => { window.copied = text }`)
        await click(...at(465, 298))
        await until('the link is copied', `!!window.copied`)
        assert.match(await run('copied'), /^https:\/\/[a-z.]+\/s\/snapglide\?speed=80$/)
        await shoot('shared-link')
        await follow('scenario=snapglide&speed=0', 'linked-damaged')
        await key('Escape', 'Escape', 27)
        await sleep(300)
    }

    // A picture dropped on Walls becomes the wall.
    await click(...at(520, 14))
    for (let i = 0; i < 2; i++) await key('Tab', 'Tab', 9)
    const row = card(208, 74)
    await drop('wall.png', readFileSync(join(root, 'assets/icon.png')).toString('base64'), ...row)
    await sleep(500)
    await shoot('wall')
    await key('Enter', 'Enter', 13, '\r')
    await sleep(300)
    assert.equal(JSON.parse(await saved('/aim/settings.json')).wall_image, '/aim/pictures/wall.png')

    await click(...at(520, 14))
    await key('Tab', 'Tab', 9)
    for (let i = 0; i < 6; i++) await key('Tab', 'Tab', 9)
    await shoot('video')
    await key('Escape', 'Escape', 27)

    // All of it is still there after a reload, and the way out leads to the saved files.
    await run(`document.title = 'reloading'`)
    await send('Page.reload')
    await until('the menu opens after a reload', `document.title === 'BreezyAim'`)
    await sleep(500)
    // Browser test still comes first after adding Mine.

    await shoot('browser-history')
    await click(...at(285, 222))
    assert.equal(await run('document.title'), 'BreezyAim / Results')
    await shoot('scores')
    await key('Escape', 'Escape', 27)
    await click(...at(520, 14))
    await click(...card(58, 289))
    await until('the files page opens', `location.pathname.endsWith('/files.html') && document.querySelectorAll('#runs tbody tr').length >= 1`)
    await shoot('files')
    await run(`HTMLAnchorElement.prototype.click = function () { window.took = fetch(this.href).then(r => r.arrayBuffer()) }; document.getElementById('all').click()`)
    await until('the runs are packed', `!!window.took`)
    writeFileSync(join(temp, 'runs.tar'), Buffer.from(await run(`took.then(b => btoa(Array.from(new Uint8Array(b), c => String.fromCharCode(c)).join('')))`), 'base64'))
    execFileSync('tar', ['-xf', join(temp, 'runs.tar'), '-C', temp])
    assert.deepEqual(readFileSync(join(temp, name)), Buffer.from(text, 'base64'))
    assert.equal(readFileSync(join(temp, 'scenarios', `${about.scene}.json`), 'utf8'), scene)
    // What came out goes back in, but a run without its scenario does not.
    const tar = readFileSync(join(temp, 'runs.tar')).toString('base64')
    const again = await run(`(async () => {
        const files = await import('./files.js'), take = (name, text) => files.add([new File([Uint8Array.from(atob(text), c => c.charCodeAt(0))], name)])
        for (const path of await files.list()) if (path.startsWith(files.RUNS)) await files.erase(path)
        return [await take('${name}', '${text}'), await take('runs.tar', '${tar}'), await files.list()]
    })()`)
    assert.deepEqual(again[0].alone, [name])
    assert.ok(again[1].runs >= 1 && !again[1].refused.length && again[2].includes(`/aim/runs/${name}`), JSON.stringify(again))
    assert.deepEqual(errors, [])
    console.log('ok')
} finally { await clean() }
