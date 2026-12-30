// Plays the browser version in a Chromium of its own, with real mouse and key events, then checks that the desktop
// game replays the run it saved to the same result.
//
//   python3 tools/web.py --no-serve && blood build -o aim && node tests/web.mjs [FOLDER FOR PICTURES]
//
// CHROMIUM picks the browser. HEADED=1 shows its window. SITE plays at another address, such as http://localhost:8787/play/.
// FALLBACK=1 plays without JSPI, as in older browsers, after a build with --fallback.
// The leaderboard page that links to replays comes from server/public. QUICK=1 stops once the game is open with a scenario, for computers too slow to play on.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { BOARD, GROUP, LINKED, SCENARIO, chromium, root, site, sleep } from './browser.mjs'

const shots = process.argv[2]
const website = await site()
const address = process.env.SITE ?? `${website.address}/play/`
const { temp, errors, send, run, key, mouse, shoot, until, close } = await chromium({ shots, stuck: `document.querySelector('#note:not([hidden])')?.innerText` })
const clean = () => { website.close(); return close() }

try {
    await send('Page.navigate', { url: address })
    await until('the menu opens', `document.title === 'BreezyAim'`)
    await sleep(200)
    await shoot('usage-notice')
    if (!process.env.SITE) assert.deepEqual(website.posts.filter(([path]) => path === '/api/usage'), [], 'nothing is sent before the notice is read')
    await key('Enter', 'Enter', 13, '\r')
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
        assert.deepEqual(await run(`[...document.querySelectorAll('#entries a')].map(a => a.href)`), [new URL(`/replay/${LINKED}`, address).href, `breezyaim://replay/${LINKED}`])
        await send('Page.navigate', { url: address })
        await until('the menu opens again', `document.title === 'BreezyAim'`)
        await sleep(500)
    }
    // A browser that can't play says why.
    if (!process.env.SITE) {
        for (const [without, title] of [
            ['delete Element.prototype.requestPointerLock', 'BreezyAim needs a mouse'],
            [`IDBFactory.prototype.open = () => { throw new DOMException('Blocked', 'SecurityError') }`, 'This browser won’t save your runs'],
            [`{ const { fetch } = window; window.fetch = (what, ...more) => fetch(/^aim.*wasm$/.test(what) ? 'missing.wasm' : what, ...more) }`, process.env.FALLBACK ? 'Your browser is too old for this' : 'Something went wrong'],
        ]) {
            const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: without })
            await send('Page.navigate', { url: address })
            let said
            for (const end = Date.now() + 10000; Date.now() < end && !said; await sleep(100)) said = await run(`document.querySelector('#note:not([hidden]) h1')?.innerText`).catch(() => {})
            await shoot(`refused-${title.replace(/\W+/g, '-')}`)
            assert.equal(said, title)
            await send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
        }
        // The last of them is an error on purpose.
        errors.length = 0
        await send('Page.navigate', { url: address })
        await until('the menu opens after that', `document.title === 'BreezyAim'`)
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
    // Change the height too so ResizeObserver picks up the new density. Inject a known delta because DevTools
    // can't tell us how many counts a physical mouse would have sent.
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h - 1, deviceScaleFactor: 2, mobile: false })
    await until('the canvas resizes', `devicePixelRatio === 2 && game.height !== ${h}`)
    await mouse('mousePressed', w / 2, h / 2, { button: 'left', buttons: 1, clickCount: 1 })
    await until('the mouse is ours', `document.pointerLockElement?.id === 'game'`)
    await sleep(100)
    await run(`dispatchEvent(new PointerEvent('pointerrawupdate', { movementX: 37, movementY: -19 }))`)
    await send('Emulation.clearDeviceMetricsOverride')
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
        const path = (await files.list()).find(p => p.endsWith('.breezy'))
        const bytes = await files.read(path)
        const about = files.about(bytes), scene = new TextDecoder().decode(await files.read(files.sceneOf(about.scene)))
        return [path.split('/').pop(), btoa(Array.from(bytes, b => String.fromCharCode(b)).join('')), scene, about, await files.titled(about)]
    })()`)
    mkdirSync(join(temp, 'home/runs/scenarios'), { recursive: true })
    writeFileSync(join(temp, 'home/runs/scenarios', `${about.scene}.json`), scene)
    writeFileSync(join(temp, 'home/runs', name), Buffer.from(text, 'base64'))
    const query = (command, ...args) => JSON.parse(execFileSync(join(root, 'aim'), [command, name.replace('.breezy', ''), ...args], {
        env: { ...process.env, AIM_HOME: join(temp, 'home') }, encoding: 'utf8',
    }))
    const replayed = query('summary')
    // Raw input is available in windows of up to 100 ms.
    let found = false
    for (let ms = 0; ms < 1000 && !found; ms += 100) {
        const { events } = query('window', String(ms), String(ms + 100), '--raw')
        found = events?.some(e => e.dx === 37 && e.dy === -19)
    }
    assert.ok(found, 'the replay keeps the reported movement at double density')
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

    // Share replay downloads the same file that the desktop game would write.
    await run(`(() => { const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { HTMLAnchorElement.prototype.click = click; const { download } = this; window.shared = fetch(this.href).then(r => r.bytes()).then(b => [download, b.toBase64()]) } })()`)
    await click(...card(305, 321))
    await until('the replay is downloaded', `!!window.shared`)
    await shoot('shared-replay')
    const [sharedName, sharedText] = await run('shared')
    execFileSync(join(root, 'aim'), ['share', name.replace('.breezy', ''), '--path', join(temp, 'own.breezy')], { env: { ...process.env, AIM_HOME: join(temp, 'home') } })
    assert.ok(sharedName.startsWith(`${replayed.scenario.toLowerCase().replaceAll(' ', '-')}-`) && sharedName.endsWith('.breezy'), sharedName)
    assert.deepEqual(Buffer.from(sharedText, 'base64'), readFileSync(join(temp, 'own.breezy')))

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
    // A link to one of our own needs a login, which tests/online.mjs has.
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
        assert.match(await run('copied'), /^http:\/\/localhost:\d+\/s\/snapglide\?speed=80$/)
        await shoot('shared-link')
        await follow('scenario=snapglide&speed=0', 'linked-damaged')
        await key('Escape', 'Escape', 27)
        await sleep(300)
    }

    // A replay's page can send the visitor here to play its scenario with the same seed. Nothing is saved until they play.
    if (!process.env.SITE) {
        const before = await saved('/aim/settings.json')
        await run(`document.title = 'leaving'`)
        await send('Page.navigate', { url: `${address}?run=${LINKED}&seed=same` })
        await until('the ready screen of the linked run opens', `document.title.startsWith('Snapglide') && location.search === ''`)
        await sleep(500)
        await shoot('linked-run')
        await key('Escape', 'Escape', 27)
        await until('the menu is behind it', `document.title === 'BreezyAim'`)
        assert.equal(await saved('/aim/settings.json'), before)
        await run(`document.title = 'leaving'`)
        // So can a file that somebody sent, from the replay viewer or the files page. It is of a scenario that isn't in the list here.
        const theirs = join(temp, 'theirs'), env = { ...process.env, AIM_HOME: theirs, AIM_HEADLESS: '1', AIM_SOUND: 'null' }
        const cli = (...words) => JSON.parse(execFileSync(join(root, 'aim'), words, { env, encoding: 'utf8' }))
        cli('save-as', 'Snapglide', 'Theirs', '--speed', '87.65')
        const sent = cli('simulate', 'Theirs', '--seed', '77', '--duration', '1')
        const file = join(temp, 'theirs.breezy'), bytes = readFileSync((cli('share', sent.run, '--path', file), file)).toString('base64')
        const library = () => run(`import('/play/files.js').then(f => f.open().then(() => f.list())).then(l => l.sort())`)
        const give = where => run(`(() => { const dataTransfer = new DataTransfer(); dataTransfer.items.add(new File([Uint8Array.fromBase64('${bytes}')], 'theirs.breezy')); (${where}).dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true })) })()`)
        for (const same of [true, false]) {
            await send('Page.navigate', { url: new URL(same ? '/replay/' : '/play/files.html', address).href })
            await until('the page is ready', same ? `location.pathname === '/replay/' && document.readyState === 'complete' && !!customElements.get('breezy-replay')` : `location.pathname.endsWith('files.html') && document.getElementById('room')?.textContent`)
            await sleep(300)
            const had = await library(), sentBefore = website.posts.length
            await give('document.body')
            await until('the file opens', `document.querySelector('breezy-replay')?.about?.scenario === 'Theirs'`)
            if (same) await run(`document.getElementById('same').click()`)
            await shoot(`received-${same ? 'viewer' : 'files'}`)
            await run(`document.getElementById('${same ? 'play-web' : 'practise'}').click()`)
            await until('its scenario is ready', `location.pathname === '/play/' && !location.hash && document.title.includes('Theirs')`)
            await sleep(300)
            await shoot(`received-ready-${same}`)
            assert.deepEqual(await library(), had, 'nothing of the file is saved')
            assert.ok(!website.posts.slice(sentBefore).some(([path]) => !/^\/api\/(usage|visits)$/.test(path)), 'nothing is uploaded')
            await mouse('mousePressed', w / 2, h / 2, { button: 'left', buttons: 1, clickCount: 1 })
            await sleep(1500)
            await mouse('mouseReleased', w / 2, h / 2, { button: 'left', clickCount: 1 })
            await until('the own run is saved', `import('/play/files.js').then(f => f.list()).then(l => l.filter(p => p.endsWith('.breezy')).length === ${had.filter(p => p.endsWith('.breezy')).length + 1})`)
            const [path] = (await library()).filter(p => p.endsWith('.breezy') && !had.includes(p))
            const [scene, seed] = await run(`import('/play/files.js').then(f => f.read('${path}')).then(raw => raw.subarray(8)).then(b => [Array.from(b.subarray(4, 14), x => x.toString(16).padStart(2, '0')).join(''), String(new DataView(b.buffer, b.byteOffset).getBigUint64(14, true))])`)
            assert.equal(scene, sent.variant)
            assert.equal(seed === '77', same)
        }
        await send('Page.navigate', { url: `${address}?run=${'f'.repeat(32)}` })
        await until('the game opens for a missing run', `document.title === 'BreezyAim' && location.search === ''`)
        await sleep(500)
        await shoot('linked-run-missing')
        await key('Enter', 'Enter', 13, '\r')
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
    // What got used went out between runs, without cookies.
    if (!process.env.SITE) {
        const reports = website.posts.filter(([path]) => path === '/api/usage').map(([, body, headers]) => { assert.ok(!headers.cookie && !headers.authorization); return JSON.parse(body) })
        assert.deepEqual([reports[0].system, reports[0].first], ['browser', ['day', 'week', 'month', 'new']])
        assert.ok(reports.slice(1).every(r => !r.first.length), JSON.stringify(reports))
        const names = kind => new Set(reports.flatMap(r => Object.keys(r[kind])))
        for (const name of ['settings', 'preview', 'tuning', 'technique', 'watch-replay', 'share-group', 'share-scenario']) assert.ok(names('features').has(name), `${name} wasn't counted: ${JSON.stringify(reports)}`)
        assert.ok(names('scenarios').has('snapglide'), JSON.stringify(reports))
        assert.ok(website.posts.some(([path, body]) => path === '/api/visits' && body === 'play'))
    }
    assert.deepEqual(errors, [])
    console.log('ok')
} finally { await clean() }
