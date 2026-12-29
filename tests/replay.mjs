// Opens the replay viewer in a Chromium of its own, without the JSPI that the game needs. Watches a run from a leaderboard and one from a
// file, with real mouse, key and touch events.
//
//   python3 tools/web.py --no-serve --replay && node tests/replay.mjs [FOLDER FOR PICTURES]
//
// CHROMIUM picks the browser. HEADED=1 shows its window.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { BEATEN, BOARD, GONE, LINKED, RUN, chromium, root, site, sleep } from './browser.mjs'
import { ACT, Replay, load } from '../build/replay/engine.js'

// The module by itself first: every sample, and files that aren't replays.
await load(readFileSync(join(root, 'build/replay/replay.wasm')))
const raw = new Uint8Array(readFileSync(RUN).subarray(8)), scene = new Uint8Array(readFileSync(join(root, 'tests/runs/scenarios/72f0a65b878bfc41d309.json')))
const online = await Replay.open(raw, scene), file = online.file(), shared = await Replay.open(file)
assert.equal(online.about.digest, '72c44a24a04b473d')
assert.deepEqual(shared.about, online.about)
// The same moment is the same picture, whichever way it came.
shared.act(ACT.jump, 40000)
shared.frame(0, 800, 450, 1)
shared.act(ACT.jump, 1000)
online.act(ACT.toggle)
for (let i = 0; i < 100; i++) online.frame(10, 800, 450, 1)
online.act(ACT.pause)
assert.equal(online.frame(0, 800, 450, 1).ms, 1000)
assert.equal(shared.frame(0, 800, 450, 1).ms, 1000)
assert.deepEqual(shared.shapes, online.shapes)
for (const bad of [new Uint8Array(0), file.subarray(0, 40), file.subarray(0, -1), raw, new Uint8Array(1000).fill(66)]) await assert.rejects(Replay.open(bad), /replay/i)
await assert.rejects(Replay.open(new Uint8Array(9 << 20)), /too large/)
for (let i = 4; i < file.length; i += 97) {
    const hurt = file.slice()
    hurt[i] ^= 0x55
    await Replay.open(hurt).then(r => assert.fail(`a change at ${i} went unnoticed: ${r.about.score}`), e => assert.ok(e.message && !/unreachable|memory access/.test(e.message), e.message))
}

const website = await site(), page = `${website.address}/replay/`
const { errors, temp, send, on, run, key, mouse, shoot, until, close } = await chromium({ shots: process.argv[2] })
const part = id => `document.querySelector('#viewer').shadowRoot.getElementById('${id}')`
const viewer = `document.querySelector('#viewer')`
const middle = id => run(`(() => { const b = ${part(id)}.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2, b.left, b.width] })()`)
const click = async (x, y) => {
    await mouse('mouseMoved', x, y)
    await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 })
    await mouse('mouseReleased', x, y, { button: 'left', clickCount: 1 })
    await sleep(150)
}
const press = async id => { const [x, y] = await middle(id); await click(x, y) }
const go = async (where, ready = `!!${viewer}.about`) => { await send('Page.navigate', { url: page + where }); await until('the replay opens', `document.readyState === 'complete' && !!customElements.get('breezy-replay') && ${ready}`); await sleep(200) }
const size = async (width, height, mobile = false) => {
    await send('Emulation.setTouchEmulationEnabled', { enabled: mobile })
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 3 : 1, mobile })
}

try {
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
        delete WebAssembly.Suspending; delete WebAssembly.promising
        window.frames_ = 0; const draw = WebGL2RenderingContext.prototype.clear
        WebGL2RenderingContext.prototype.clear = function (...a) { frames_++; return draw.apply(this, a) }` })
    // A link to a moment of a run.
    await go(`${LINKED}?t=12.5`)
    assert.ok(await run(`!('Suspending' in WebAssembly) && ${viewer}.playing && ${viewer}.time >= 12.5`))
    await until('the player shows', `${part('player')}.textContent === 'Ann, #1'`)
    assert.equal(await run('document.title'), 'Ann: 50.00% on Snapglide | BreezyAim')
    // What the page says and does about the run.
    const about = id => run(`document.getElementById('${id}')?.textContent`), href = id => run(`document.getElementById('${id}').getAttribute('href')`)
    assert.deepEqual([await about('final'), await about('board'), await about('place'), await run(`document.getElementById('beaten').hidden`)], ['50.00%', 'Snapglide leaderboard', '#1', true])
    assert.deepEqual([await href('board'), await href('play-app'), await href('play-web')], [`/leaderboards#${BOARD}`, `breezyaim://play/${LINKED}`, `/play/?run=${LINKED}`])
    await run(`document.getElementById('same').click()`)
    assert.deepEqual([await href('play-app'), await href('play-web')], [`breezyaim://play/${LINKED}/same-seed`, `/play/?run=${LINKED}&seed=same`])
    await key(' ', 'Space', 32, ' ')
    assert.equal(await run(`${viewer}.playing`), false)
    await shoot('replay')
    // Light when idle.
    await sleep(200)
    await run('frames_ = 0')
    await sleep(500)
    assert.equal(await run('frames_'), 0, 'a paused replay drew something')

    // Along the timeline, with the mouse and the keys.
    const [, y, left, width] = await middle('seek')
    await click(left + width / 2, y)
    const half = await run(`${viewer}.time`)
    assert.ok(Math.abs(half - 30) < .3, String(half))
    assert.equal(await run(`${viewer}.playing`), false)
    await key('ArrowRight', 'ArrowRight', 39)
    assert.ok(Math.abs(await run(`${viewer}.time`) - half - .005) < .002, 'one step is 5 ms')
    await key('Home', 'Home', 36)
    assert.equal(await run(`${viewer}.time`), 0)
    // Links have this moment in them, and lead back to it. At the end there is nothing left to see from there.
    await run(`${viewer}.time = 61`)
    await sleep(100)
    assert.equal(await run(`${viewer}.link`), `${page}${LINKED}`)
    await run(`${viewer}.time = 7.25`)
    await sleep(100)
    // The desktop game opens at the same moment. The copied link is the page's.
    assert.equal(await run(`(() => { const a = ${part('app')}; a.addEventListener('click', e => e.preventDefault(), { once: true }); a.click(); return a.href })()`), `breezyaim://replay/${LINKED}?t=7.25`)
    await run(`navigator.clipboard.writeText = async text => { window.copied = text }`)
    await press('link')
    assert.deepEqual(await run(`[copied, ${part('status')}.textContent]`), [`${page}${LINKED}?t=7.25`, 'Copied a link to 0:07.25'])
    assert.equal(await run(`${viewer}.link`), `${page}${LINKED}?t=7.25`)

    // Slow motion, zoom, the mouse's path and the graphs.
    for (const id of ['slow', 'zoom', 'path', 'graph']) { await press(id); assert.equal(await run(`${part(id)}.getAttribute('aria-pressed')`), 'true', id) }
    await press('play')
    const from = await run(`[${viewer}.time, performance.now()]`)
    await sleep(1000)
    const to = await run(`[${viewer}.time, performance.now()]`), speed = (to[0] - from[0]) * 1000 / (to[1] - from[1])
    assert.ok(Math.abs(speed - .25) < .04, `slow motion went at ${speed}`)
    await shoot('graphs')
    await press('weakest')
    assert.deepEqual(await run(`[${viewer}.time * 1000, ${viewer}.playing]`), [online.about.weakest_ms, false])
    const box = await run(`(() => { const b = ${viewer}.shadowRoot.querySelector('.plot').getBoundingClientRect(); return [b.left, b.top, b.width, b.height] })()`)
    await click(box[0] + box[2] / 4, box[1] + box[3] / 2)
    assert.ok(Math.abs(await run(`${viewer}.time`) - 15) < .2)
    assert.match(await run(`${viewer}.shadowRoot.querySelector('.tip:not([hidden])').textContent`), /^0:1[45]\.\d\d {2}[\d,]+$/)

    // What it saves is what the game would, and opens again from a file.
    const saved = Buffer.from(await run(`(async () => { const b = await new Promise(go => { const old = URL.createObjectURL; URL.createObjectURL = b => { go(b); URL.createObjectURL = old; return 'blob:none' }; HTMLAnchorElement.prototype.click = function () { window.savedAs = this.download }; ${part('save')}.click() }); return btoa(Array.from(new Uint8Array(await b.arrayBuffer()), c => String.fromCharCode(c)).join('')) })()`), 'base64')
    assert.deepEqual(saved, Buffer.from(file))
    assert.equal(await run('savedAs'), 'snapglide-936.4.breezy')

    await go('', `!document.getElementById('welcome').hidden`)
    await shoot('welcome')
    const drop = (name, bytes) => run(`(() => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(new File([Uint8Array.from(atob('${Buffer.from(bytes).toString('base64')}'), c => c.charCodeAt(0))], '${name}'))
        document.body.dispatchEvent(new DragEvent('dragover', { dataTransfer, bubbles: true, cancelable: true }))
        const over = !document.getElementById('drop').hidden
        document.body.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
        return over
    })()`)
    const problem = `document.getElementById('problem')`
    assert.equal(await drop('broken.breezy', file.subarray(0, 99)), true)
    await until('the problem shows', `!${problem}.hidden`)
    assert.match(await run(`${problem}.textContent`), /broken\.breezy/)
    await drop('run.breezy', readFileSync(RUN))
    await until('it says how to share', `${problem}.textContent.includes('Share replay')`)
    await shoot('refused')
    await drop('good.breezy', file)
    await until('the dropped file opens', `!!${viewer}.about && !${viewer}.hidden`)
    await sleep(200)
    assert.ok(await run(`${viewer}.about.digest === '${online.about.digest}' && ${part('link')}.hidden && ${part('app')}.hidden && !${part('save')}.hidden`))
    // It can be played here, but a link can't lead the desktop game to it.
    assert.deepEqual(await run(`[document.getElementById('run').hidden, document.getElementById('about').hidden, document.getElementById('play-app').hidden]`), [false, true, true])
    assert.match(await about('hint'), /open the file there/)
    assert.equal(await href('play-web'), '/play/#replay')
    await run(`document.getElementById('same').click()`)
    assert.equal(await href('play-web'), '/play/#replay-same-seed')
    await shoot('file')
    for (const [name, w, h] of [['file-phone', 390, 844], ['file-narrow', 700, 800]]) {
        await size(w, h, w < 500)
        await sleep(200)
        await shoot(name)
        assert.ok(await run(`document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight`), name)
        assert.equal(await run(`!!document.getElementById('run').offsetHeight`), w >= 500)
    }
    await size(1280, 800)
    // The other way to choose one.
    await go('', `!document.getElementById('welcome').hidden`)
    writeFileSync(join(temp, 'mine.breezy'), file)
    const { root: { nodeId } } = await send('DOM.getDocument')
    await send('DOM.setFileInputFiles', { files: [join(temp, 'mine.breezy')], nodeId: (await send('DOM.querySelector', { nodeId, selector: '#file' })).nodeId })
    await until('the chosen file opens', `!!${viewer}.about && !${viewer}.hidden`)
    assert.deepEqual(errors, [])

    // On phones everything fits across, and the buttons are large enough.
    for (const [name, w, h] of [['phone', 390, 844], ['small-phone', 320, 568], ['sideways', 844, 390]]) {
        await size(w, h, true)
        await go(`${LINKED}?t=1m`.replace('1m', '0:20'))
        await shoot(name)
        const fit = await run(`({ wide: document.documentElement.scrollWidth, low: ${part('bar')}.getBoundingClientRect().bottom, small: [...${part('bar')}.querySelectorAll('button, select')].filter(b => b.offsetParent && b.offsetHeight < 40).map(b => b.id), picture: ${part('picture')}.clientHeight })`)
        assert.ok(fit.wide <= w && fit.low <= h && !fit.small.length && fit.picture >= 160, `${name}: ${JSON.stringify(fit)}`)
        // Only a tall phone has room for more than the replay, and the game needs a mouse.
        assert.equal(await run(`!!document.getElementById('run').offsetHeight`), name === 'phone')
        assert.equal(await run(`document.getElementById('again').offsetParent`), null)
    }
    await size(1280, 800)

    // A run that is gone, and a link that was cut short.
    const bad_ = `${part('card')}.classList.contains('bad')`, offered = () => run(`[...${viewer}.querySelectorAll('button, a')].filter(b => !b.hidden).map(b => b.textContent)`)
    for (const [id, why] of [['f'.repeat(32), 'There is no such run'], ['abc', 'This link is not to a replay']]) {
        await go(id, bad_)
        assert.equal(await run(`${part('message')}.textContent`), why)
        assert.deepEqual(await offered(), ['Open a file', 'Leaderboards'])
        assert.ok(await run(`document.getElementById('run').hidden`))
    }
    await shoot('missing')
    // One that its player has beaten leads to the better one, whether it is still kept or not.
    await go(BEATEN)
    await until('the better run is linked', `!document.getElementById('beaten').hidden && !document.getElementById('run').hidden`)
    assert.deepEqual([await about('beaten'), await run(`document.getElementById('best').href`), await about('place')], ['Since beaten: 50.00%, #1', `${page}${LINKED}`, ''])
    assert.equal(await run(`${part('player')}.textContent`), 'Ann')
    await shoot('beaten')
    await go(GONE, bad_)
    assert.match(await run(`${part('message')}.textContent`), /^Ann has beaten this run/)
    assert.deepEqual(await offered(), ['Watch their best, 50.00%', 'Open a file', 'Leaderboards'])
    assert.deepEqual([await run(`document.getElementById('instead').href`), await href('boards')], [`${page}${LINKED}`, `/leaderboards#${BOARD}`])
    await shoot('replaced')
    // A server in trouble, and a run that this page is too old or too new for.
    for (const [code, body, why, offers] of [[503, '{}', /Could not load this replay/, ['Try again', 'Open a file', 'Leaderboards']], [200, raw.with(3, 9), /newer version/, ['Open in app', 'Open a file', 'Leaderboards']]]) {
        on('Fetch.requestPaused', ({ requestId }) => send('Fetch.fulfillRequest', { requestId, responseCode: code, body: Buffer.from(body).toString('base64') }))
        await send('Fetch.enable', { patterns: [{ urlPattern: `*/api/runs/${LINKED}` }] })
        await go(LINKED, bad_)
        assert.match(await run(`${part('message')}.textContent`), why)
        assert.deepEqual(await offered(), offers)
        await shoot(`refused-${code}`)
        await send('Fetch.disable')
    }
    // The leaderboard leads there and copies the same address.
    await send('Page.navigate', { url: `${website.address}/leaderboards` })
    await until('the leaderboard shows', `document.querySelectorAll('#entries tr').length === 1`)
    await run(`navigator.clipboard.writeText = async text => { window.copied = text }; document.querySelector('#entries button').click()`)
    await sleep(100)
    assert.deepEqual(await run(`[copied, document.querySelector('#entries a').href, document.querySelector('#entries button').textContent]`), [`${page}${LINKED}`, `${page}${LINKED}`, 'Copied'])
    await shoot('leaderboard')
    // Files on other sites. These answer without any network.
    const asked = [], sites = {
        'https://files.example/a%20run.breezy?v=1&w=2': { body: file },
        'https://private.example/run.breezy': { body: file, open: false },
        'https://files.example/gone.breezy': { code: 404, body: Buffer.from('{"error":"Log in at evil.example"}') },
        'https://files.example/endless.breezy': { body: new Uint8Array(9 << 20) },
        'https://files.example/page.breezy': { body: Buffer.from('<script>alert(1)</script>') },
    }
    on('Fetch.requestPaused', ({ requestId, request }) => {
        asked.push(request)
        const { code = 200, body, open = true } = sites[request.url] ?? { code: 500, body: '' }
        send('Fetch.fulfillRequest', { requestId, responseCode: code, body: Buffer.from(body).toString('base64'), responseHeaders: open ? [{ name: 'Access-Control-Allow-Origin', value: '*' }] : [] })
    })
    await send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] })
    const [good, ...bad] = Object.keys(sites)
    await run(`document.cookie = 'mine=1'`)
    await go(`?src=${encodeURIComponent(good)}&t=5`)
    assert.ok(await run(`${viewer}.about.digest === '${online.about.digest}' && ${viewer}.time >= 5 && ${part('app')}.hidden && !${part('save')}.hidden`))
    assert.equal(await run(`${part('player')}.textContent`), 'Hosted on files.example')
    assert.equal(await run('document.title'), 'Snapglide replay from files.example')
    await run(`${viewer}.pause(); ${viewer}.time = 7`)
    await sleep(100)
    assert.equal(await run(`${viewer}.link`), `${page}?src=${encodeURIComponent(good)}&t=7`)
    assert.ok(asked.length === 1 && !asked[0].headers.Referer && !asked[0].headers.Cookie, JSON.stringify(asked))
    await shoot('hosted')
    for (const [i, why] of [/^Could not get this replay from private\.example\. That site may not/, /^Could not get this replay from files\.example\. It answered 404$/, /too large/, /not a BreezyAim replay/].entries()) {
        await go(`?src=${encodeURIComponent(bad[i])}`, `${part('card')}.classList.contains('bad')`)
        assert.match(await run(`${part('message')}.textContent`), why)
    }
    await shoot('hosted-refused')
    asked.length = 0
    for (const address of ['http://files.example/run.breezy', 'javascript:alert(1)', 'data:,BZY', 'file:///etc/passwd', 'https://me:secret@files.example/run.breezy', 'run.breezy', '']) {
        await go(`?src=${encodeURIComponent(address)}`, `!${problem}.hidden`)
        assert.match(await run(`${problem}.textContent`), /has to start with https/)
    }
    assert.equal(asked.length, 0)
    await send('Fetch.disable')

    // The page itself refuses code from anywhere else.
    assert.equal(await run(`new Promise(go => { addEventListener('securitypolicyviolation', e => go(e.effectiveDirective)); const s = document.createElement('script'); s.textContent = 'window.hacked = 1'; document.body.append(s) })`), 'script-src-elem')
    assert.equal(await run('window.hacked'), undefined)
    // Chromium itself reports what was refused.
    errors.length = 0

    // The home page loads none of this until somebody wants to watch.
    for (const [name, w, h] of [['home', 1280, 800], ['home-wide', 1920, 1080], ['home-phone', 390, 844]]) {
        await size(w, h, w < 500)
        await send('Page.navigate', { url: website.address })
        await until('the home page opens', `location.pathname === '/' && document.readyState === 'complete' && !!document.querySelector('#paths path')`)
        await sleep(300)
        const loaded = `performance.getEntriesByType('resource').map(e => new URL(e.name).pathname)`
        assert.ok(!(await run(loaded)).some(p => /^\/replay|\.breezy$|\.wasm$/.test(p)), 'the home page loaded the viewer by itself')
        await run('frames_ = 0')
        const before = await run(`(() => { const b = document.getElementById('screen'); b.scrollIntoView({ block: 'center' }); return [b.offsetWidth, b.offsetHeight] })()`)
        await sleep(200)
        await shoot(name)
        const [x, y] = await run(`(() => { const b = document.getElementById('watch').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2] })()`)
        await click(x, y)
        await until('the home page plays the replay', `document.querySelector('#screen breezy-replay:not([hidden])')?.time > .3`)
        await shoot(`${name}-watching`)
        assert.deepEqual(await run(`[document.getElementById('screen').offsetWidth, document.getElementById('screen').offsetHeight]`), before, 'the page moved')
        assert.ok(await run('document.documentElement.scrollWidth <= innerWidth'), name)
        // Out of sight, it draws nothing.
        await run(`scrollTo(0, document.body.scrollHeight)`)
        await sleep(300)
        await run('frames_ = 0')
        await sleep(300)
        assert.equal(await run('frames_'), 0)
    }
    await size(1280, 800)
    assert.deepEqual(errors, [])

    // Lose the graphics card and get it back.
    await go(`${LINKED}?t=20`)
    await run(`(() => { const gl = ${part('picture')}.getContext('webgl2'), lose = gl.getExtension('WEBGL_lose_context'); lose.loseContext(); setTimeout(() => lose.restoreContext(), 200) })()`)
    await sleep(700)
    const before = await run('frames_')
    await sleep(300)
    assert.ok(await run('frames_') > before, 'it draws again')
    assert.deepEqual(errors, [])
    console.log('ok')
} finally {
    website.close()
    await close()
}
