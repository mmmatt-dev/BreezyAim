// Plays a run in Firefox, WebKit (Safari's engine) and Chromium, with real mouse and key events, then checks that the desktop game replays it to
// the same result. `tests/web.mjs` tries much more, but only in Chromium.
//
//   python3 tools/web.py --no-serve && blood build -o aim && PLAYWRIGHT=/folder/node_modules/playwright/index.mjs node tests/engines.mjs [firefox|webkit|chromium]...
//
// The game doesn't depend on Playwright, so PLAYWRIGHT says where it is. PLAYWRIGHT_WS uses the browsers of a Playwright server instead of ones on
// this computer. FALLBACK=1 plays without JSPI, as in older browsers, after a build with --fallback. SHOTS is a folder for pictures.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { root, site, sleep } from './browser.mjs'

const engines = (await import(process.env.PLAYWRIGHT ?? 'playwright')).default
const names = process.argv.length > 2 ? process.argv.slice(2) : ['chromium', 'firefox', 'webkit']
const website = await site(), temp = mkdtempSync(join(tmpdir(), 'aim-engines-'))

async function play(name) {
    // Without a window, engines don't give a page the mouse.
    const options = { headless: false, firefoxUserPrefs: { 'webgl.force-enabled': true } }
    const browser = process.env.PLAYWRIGHT_WS
        ? await engines[name].connect(process.env.PLAYWRIGHT_WS, { headers: { 'x-playwright-launch-options': JSON.stringify(options) } })
        : await engines[name].launch(options)
    try {
        const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }), errors = []
        page.on('pageerror', e => errors.push(e.stack ?? e.message))
        page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
        const shoot = async what => { if (process.env.SHOTS) { mkdirSync(process.env.SHOTS, { recursive: true }); await page.screenshot({ path: join(process.env.SHOTS, `${name}-${what}.png`) }) } }
        const until = async (what, test, ms = 20000) => {
            for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
                // It can be between two pages.
                if (await page.evaluate(test).catch(e => { if (!/context was destroyed|navigation/i.test(e.message)) throw e })) return
                if (await page.isVisible('#note')) throw new Error(`${name}: ${await page.innerText('#note')} ${errors.join('\n')}`)
            }
            await shoot('stuck')
            throw new Error(`${name}: gave up waiting until ${what}. The title is ${await page.title()}. ${errors.join('\n')}`)
        }
        const key = async what => { await page.keyboard.press(what); await sleep(150) }
        // How long the game itself takes for each frame: from when it is told to draw until it asks for the next.
        await page.addInitScript(() => {
            window.work = []
            const { instantiate } = WebAssembly
            let from = 0
            WebAssembly.instantiate = (module, imports) => {
                const { env } = imports ?? {}
                if (env?.aim_web_draw) {
                    const { aim_web_draw: draw, aim_web_events: events } = env
                    env.aim_web_events = at => { from ||= performance.now(); return events(at) }
                    env.aim_web_draw = (...a) => { if (from && document.pointerLockElement) work.push(performance.now() - from); from = 0; draw(...a) }
                }
                return instantiate.call(WebAssembly, module, imports)
            }
        })
        const began = Date.now()
        await page.goto(`${website.address}/play/`)
        await until('the menu opens', () => document.title === 'BreezyAim')
        const opened = Date.now() - began
        await sleep(200)
        await key('Enter')
        await page.evaluate(() => {
            const dataTransfer = new DataTransfer()
            const drill = { name: 'Engine test', pattern: [{ way: 'sideways', limit: 600, moves: [{ name: 'slide', speed: 400, seconds: 1, accel: 1200, turn: 1 }] }] }
            dataTransfer.items.add(new File([JSON.stringify(drill)], 'test.json'))
            document.title = 'dropped'
            dispatchEvent(new DragEvent('drop', { dataTransfer, cancelable: true }))
        })
        await until('the scenario loads', () => document.title === 'BreezyAim')
        await sleep(500)
        // Six seconds, then play.
        const s = Math.floor(Math.min(1280 / 588, 720 / 332) * 4) / 4
        await page.mouse.click(Math.floor((1280 - 576 * s) / 2) + 512 * s, Math.floor((720 - 320 * s) / 2) + 221 * s)
        await sleep(200)
        await key('6')
        await key('Enter')
        await key('Enter')
        await shoot('ready')
        await page.mouse.move(640, 360)
        await page.mouse.down()
        await until('the mouse is ours', () => document.pointerLockElement?.id === 'game')
        await page.evaluate(() => { work.length = 0 })
        // By the clock, because the run ends after six seconds however slowly these get there.
        for (let i = 0, end = Date.now() + 2500; Date.now() < end; i++) {
            await page.mouse.move(640 + 60 * Math.sin(i / 5), 360 + 10 * Math.cos(i / 3))
            await sleep(16)
            if (i === 40) await shoot('run')
        }
        await page.mouse.up()
        // Pause, then go on with the same run.
        await key('Escape')
        await until('the run is paused', () => document.title === 'BreezyAim' && !document.pointerLockElement)
        await sleep(300)
        await page.mouse.click(Math.floor((1280 - 576 * s) / 2) + 410 * s, Math.floor((720 - 320 * s) / 2) + 12 * s)
        await until('the run goes on', () => document.pointerLockElement?.id === 'game')
        await until('the results show', () => document.title === 'BreezyAim / Results')
        await sleep(300)
        await shoot('results')
        const { file, text, id, scene, work } = await page.evaluate(async () => {
            const files = await import('./files.js'), path = (await files.list()).find(p => p.endsWith('.breezy')), bytes = await files.read(path)
            const { scene } = files.about(bytes), work = window.work.sort((a, b) => a - b)
            return { file: path.split('/').pop(), text: btoa(Array.from(bytes, b => String.fromCharCode(b)).join('')), id: scene, scene: new TextDecoder().decode(await files.read(files.sceneOf(scene))), work: [0.5, 0.99].map(p => work[Math.floor(work.length * p)]) }
        })
        const home = join(temp, name)
        mkdirSync(join(home, 'runs/scenarios'), { recursive: true })
        writeFileSync(join(home, 'runs/scenarios', `${id}.json`), scene)
        writeFileSync(join(home, 'runs', file), Buffer.from(text, 'base64'))
        const replayed = JSON.parse(execFileSync(join(root, 'aim'), ['summary', file.replace('.breezy', '')], { env: { ...process.env, AIM_HOME: home }, encoding: 'utf8' }))
        assert.equal(replayed.verified, true)
        assert.equal(replayed.complete, true)
        assert.equal(replayed.elapsed_ms, 6000)
        assert.ok(replayed.played.paused_ms >= 300, JSON.stringify(replayed.played))
        assert.ok(replayed.events > 25, `${name}: only ${replayed.events} events`)
        // Everything saved is still there after a reload.
        await page.evaluate(() => { document.title = 'reloading' })
        await page.reload()
        await until('the menu opens again', () => document.title === 'BreezyAim')
        assert.ok(await page.evaluate(async path => (await (await import('./files.js')).list()).includes(path), `/aim/runs/${file}`))
        assert.deepEqual(errors, [])
        const { played } = replayed
        console.log(`${name} ${browser.version()}: opens in ${opened} ms, ${replayed.events} events, ${Math.round(played.fps)} FPS, ${played.mouse_hz} Hz mouse, ${work.map(w => w?.toFixed(2)).join(' / ')} ms of work a frame (median / 99th percentile), digest ${replayed.digest}`)
    } finally { await browser.close() }
}

try {
    // One at a time, because only one window can have the mouse.
    for (const name of names) await play(name).catch(e => { console.error(e); process.exitCode = 1 })
    if (!process.exitCode) console.log('ok')
} finally {
    website.close()
    rmSync(temp, { recursive: true, force: true })
}
