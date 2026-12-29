// Logs in and uses the leaderboards in the browser version, against the real Worker on this computer with stand-ins for Discord and Steam.
//
//   python3 tools/web.py --no-serve && (cd server && npm ci) && node tests/online.mjs [FOLDER FOR PICTURES]
//
// CHROMIUM, HEADED and FALLBACK work as in tests/web.mjs. The four parts run at the same time, each with a server and browser of its own. PART=board,
// PART=login, PART=switch or PART=usage runs only that one. PART=switch also needs the desktop build.
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'
import { built, chromium, root, sleep } from './browser.mjs'
import * as server from '../server/test/local.ts'
import { who } from '../server/test/local.ts'

if (!process.env.PART) {
    const ends = await Promise.all(['board', 'login', 'switch', 'usage'].map(PART => new Promise(go => spawn(process.execPath, process.argv.slice(1), { env: { ...process.env, PART }, stdio: 'inherit' }).on('exit', go))))
    process.exit(ends.some(code => code !== 0) ? 1 : 0)
}
const shots = process.argv[2] && join(process.argv[2], process.env.PART)
await server.start(Object.fromEntries(['web', 'replay'].flatMap(from => readdirSync(join(root, 'build', from)).filter(name => name.includes('.'))
    .map(name => [`${from === 'web' ? 'play' : 'replay'}/${name}`, built(join(root, 'build', from, name))]))))
const page = await chromium({ shots, stuck: `window.broken ?? document.querySelector('#note:not([hidden])')?.innerText` }).catch(async e => { await server.stop(); throw e })
const { errors, send, on, run, key, mouse, shoot, until } = page, address = `${server.base}/play/`

/** What the page itself asked the server, without the game's files. Workers are counted apart. */
const asked = []
on('Network.requestWillBeSent', ({ request }) => { const { pathname } = new URL(request.url); if (/^\/(api|login)/.test(pathname)) asked.push(`${request.method} ${pathname}`) })
const count = () => server.stored(async env => (await env.DB.prepare('SELECT COUNT(*) n FROM runs').first()).n)
const settled = async (what, look, right, ms = 15000) => {
    let got
    for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { got = await look(); if (right(got)) return got }
    await shoot('stuck')
    throw new Error(`Gave up waiting until ${what}: ${JSON.stringify(got)}. ${errors.join('\n')}`)
}
const files = () => run(`import('./files.js').then(f => f.list())`)
const saved = path => run(`(async () => { const b = await (await import('./files.js')).read('${path}'); return b && new TextDecoder().decode(b) })()`)
/** The login's file and what the game knows about the account. */
const login = async () => { const path = (await files()).find(p => /online\/.*\.header$/.test(p)); return path ? (await saved(path)).trim().split(': ')[1] : null }
const choice = async () => { const path = (await files()).find(p => /online\/.*\.account$/.test(p)); return path ? JSON.parse(await saved(path)) : null }

try {
    await send('Network.enable')
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `addEventListener('error', e => { window.broken = e.message }); window.workers = []; { const Real = Worker; window.Worker = class extends Real { constructor(...a) { super(...a); workers.push(this) } } }` })
    await send('Page.navigate', { url: address })
    await until('the menu opens', `document.title === 'BreezyAim'`)
    await sleep(300)
    await key('Enter', 'Enter', 13, '\r')
    const { w, h } = await run(`({ w: innerWidth, h: innerHeight })`)
    const s = Math.floor(Math.min(w / 588, h / 332) * 4) / 4, c = Math.max(1, Math.floor(Math.min(w / 640, h / 360) * 4 + 0.01) / 4)
    const at = (x, y) => [Math.floor((w - 576 * s) / 2) + x * s, Math.floor((h - 320 * s) / 2) + y * s]
    const card = (x, y) => [Math.floor((w - 616 * c) / 2) + x * c, Math.floor((h - 337 * c) / 2) + y * c]
    const click = async (x, y) => {
        await mouse('mouseMoved', x, y)
        await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 })
        await mouse('mouseReleased', x, y, { button: 'left', clickCount: 1 })
        await sleep(200)
    }
    /** Where the buttons are, as src/rankings.blood and src/account_page.blood have them. */
    const row = n => at(490, 85 + 33 * n), [first, second, third] = [82, 230, 400].map(x => at(x, 188))
    const board = at(294, 43), mine = at(229, 43), left = at(225, 302), middle = at(300, 302), account = at(250, 302), refresh = at(346, 302), back = at(70, 295)
    const drop = (name, value) => run(`(() => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(new File([${JSON.stringify(JSON.stringify(value))}], '${name}'))
        document.title = 'dropped'
        dispatchEvent(new DragEvent('drop', { dataTransfer, clientX: 0, clientY: 0, cancelable: true }))
    })()`)
    const play = async () => {
        await key('Enter', 'Enter', 13, '\r')
        await sleep(300)
        await mouse('mousePressed', w / 2, h / 2, { button: 'left', buttons: 1, clickCount: 1 })
        await until('the mouse is ours', `document.pointerLockElement?.id === 'game'`)
        await until('the results show', `document.title === 'BreezyAim / Results'`)
        await mouse('mouseReleased', w / 2, h / 2, { button: 'left', clickCount: 1 })
        await sleep(500)
    }
    const runs = async () => (await files()).filter(p => p.endsWith('.breezy'))

    const drill = { name: 'Browser test', id: 'browser-test', seconds: 6, pattern: [{ way: 'sideways', limit: 600, moves: [{ name: 'slide', speed: 40, seconds: 1, accel: 1200, turn: 1 }] }] }
    await drop('mine.breezy', { breezy: 'group', version: 1, id: 'mine-1', name: 'Mine', members: [{ scenario: drill }] })
    await until('the game asks about the group', `document.title === 'BreezyAim'`)
    await sleep(500)
    await key('Enter', 'Enter', 13, '\r')
    await sleep(500)

    if (process.env.PART === 'board') {
        // Play without an account. Nothing is asked of the server for that, not even in the background.
        await play()
        assert.equal((await runs()).length, 1)
        assert.deepEqual(asked.filter(a => !/usage|visits/.test(a)), [])
        assert.equal(await run('workers.length'), 0)
        // Now that scenario gets a leaderboard.
        const scenePath = (await files()).find(p => p.startsWith('/aim/runs/scenarios/')), id = scenePath.match(/([0-9a-f]{20})\.json/)[1]
        const admin = await server.logIn('1')
        assert.equal((await server.call('PUT', `/api/boards/${id}?unit=percent`, admin, Buffer.from(await saved(scenePath)))).status, 200)
        const entries = async () => (await server.call('GET', `/api/boards/${id}`)).body.entries

        // Logged out, the leaderboard opens in the scenario list. A worker asks for it.
        await key('Escape', 'Escape', 27)
        await until('the list is back', `document.title === 'BreezyAim'`)
        await click(...board)
        await sleep(2500)
        await shoot('board-logged-out')
        assert.equal(await run('workers.length'), 1)

        // Log in with Discord, in a window that closes by itself. That sends nothing.
        who.discord = '2'
        await click(...left)
        await settled('the login arrives', login, id => /^[0-9a-f]{64}$/.test(id ?? ''))
        await sleep(1500)
        await shoot('logged-in')
        assert.ok(!(await run('document.cookie')).length, 'the page cannot read the session')
        assert.notEqual((await choice())?.on, true)
        assert.equal(await count(), 0)

        // Join with new runs only: the run from before stays here.
        await click(...middle)
        await sleep(1200)
        await shoot('account')
        await click(...row(0))
        await shoot('join')
        await click(...at(204, 188))
        await settled('the player has joined', choice, c => c?.on === true && c.since !== '')
        await sleep(1500)
        await shoot('joined')
        assert.equal(await count(), 0, 'the saved run stays private')
        await click(...back)
        await click(...board)

        // A new best goes up while the results show.
        await play()
        assert.equal((await runs()).length, 2)
        const [up] = await settled('the new run is on the leaderboard', entries, e => e.length === 1)
        assert.equal(up.player, 'Player 2')
        await sleep(700)
        await shoot('submitted')
        await click(...card(567, 52))
        await sleep(1500)
        await shoot('results-board')

        // Watch it from the leaderboard, and copy its link.
        await key('Escape', 'Escape', 27)
        await until('the list is back', `document.title === 'BreezyAim'`)
        await sleep(1500)
        await shoot('board')
        await run(`navigator.clipboard.writeText = async text => { window.copied = text }`)
        await click(...at(327, 81))
        assert.equal(await run('copied'), `${server.base}/replay/${up.run}`)
        await click(...at(356, 81))
        await sleep(1500)
        await shoot('watching')
        assert.notEqual(await run('document.title'), 'BreezyAim')
        await key('Escape', 'Escape', 27)
        await until('the list is back', `document.title === 'BreezyAim'`)

        // Hide the name, then delete the score and allow it again.
        await click(...account)
        await sleep(1000)
        await click(...row(1))
        await settled('the name is hidden', entries, e => e.length === 1 && e[0].player !== 'Player 2')
        await sleep(700)
        await click(...row(4))
        await sleep(1000)
        await shoot('scores')
        await click(...row(0))
        await click(...second)
        await settled('the score is gone', entries, e => e.length === 0)
        await sleep(1000)
        await shoot('deleted')
        await click(...row(0))
        await sleep(1000)
        await click(...back)
        await sleep(800)
        // Export, as one file.
        await run(`{ window.downloads = []; const click = HTMLAnchorElement.prototype.click
            HTMLAnchorElement.prototype.click = function () { if (this.download) fetch(this.href).then(r => r.arrayBuffer()).then(b => downloads.push([this.download, new TextDecoder('latin1').decode(b)])); else click.call(this) } }`)
        await click(...row(5))
        await until('the account is downloaded', `downloads.length === 1`)
        const [[zipName, zip]] = await run('downloads')
        assert.equal(zipName, 'breezyaim-account.zip')
        assert.ok(zip.startsWith('PK') && zip.includes('account.json'))
        assert.ok(!(await files()).some(p => p.startsWith('/aim/page/')), 'the export is not kept')
        // Saved bests too: what was restored goes up again from this browser.
        await sleep(700)
        await click(...row(2))
        await shoot('add-saved')
        await click(...second)
        await sleep(1000)
        await click(...back)
        await settled('the saved best is on the leaderboard', entries, e => e.length === 1)

        // Link Steam, whose account has nothing yet.
        who.steam = '76561190000000005'
        await click(...account)
        await sleep(800)
        await click(...at(280, 295))
        await sleep(500)
        await shoot('logins')
        await click(...row(1))
        await sleep(500)
        await shoot('link-steam')
        const linked = () => server.stored(async env => (await env.DB.prepare("SELECT COUNT(*) n FROM identities WHERE player = (SELECT player FROM identities WHERE provider = 'discord' AND account = '2')").first()).n)
        await settled('Steam is linked', linked, n => n === 2)
        await sleep(1500)
        await shoot('linked')
        await key('Escape', 'Escape', 27)
        await key('Escape', 'Escape', 27)

        // A link to the player's own scenario.
        await run(`window.copied = ''`)
        await click(...at(465, 298))
        await sleep(300)
        await shoot('share')
        if (!await run('copied')) await click(...at(214, 118))
        await until('the link is copied', `!!window.copied`)
        const share = await run('copied')
        assert.match(share, new RegExp(`^${server.base}/s/[0-9a-f]{16}`))
        assert.equal((await server.call('GET', `/api/scenarios/${share.match(/\/s\/([0-9a-f]+)/)[1]}`)).body.name, 'Browser test')
        await sleep(300)
        await shoot('shared')
        await key('Escape', 'Escape', 27)

    } else if (process.env.PART === 'switch') {
        // Two players share this browser, and the first one also has the installed game. What one of them chose never counts for the other.
        await play()
        const scenePath = (await files()).find(p => p.startsWith('/aim/runs/scenarios/')), id = scenePath.match(/([0-9a-f]{20})\.json/)[1]
        assert.equal((await server.call('PUT', `/api/boards/${id}?unit=percent`, await server.logIn('1'), Buffer.from(await saved(scenePath)))).status, 200)
        const names = async () => (await server.call('GET', `/api/boards/${id}`)).body.entries.map(e => e.player).sort()
        const reopen = async () => {
            await run(`document.title = 'leaving'`)
            await send('Page.reload')
            await until('the menu opens again', `document.title === 'BreezyAim'`)
            await sleep(800)
            await click(...at(24, 80))
            await click(...at(60, 62))
            for (const c of 'browser') await key(c, `Key${c.toUpperCase()}`, c.toUpperCase().charCodeAt(0), c)
        }
        await key('Escape', 'Escape', 27)
        await until('the list is back', `document.title === 'BreezyAim'`)
        await click(...board)
        who.discord = '2'
        await click(...left)
        await settled('the first player is logged in', login, id => !!id)
        await sleep(1500)
        await click(...left)
        await settled('the first player has joined', choice, c => c?.on === true && c.since === '')
        await settled('the saved best is up', names, n => n.join() === 'Player 2')
        const { run: first } = (await server.call('GET', `/api/boards/${id}`)).body.entries[0]

        // The command line shows the same account and score. Leaving there takes the score out of sight, and this browser hears of it.
        const home = join(page.temp, 'desktop'), key16 = createHash('sha256').update(server.base).digest('hex').slice(0, 16)
        mkdirSync(join(home, 'online'), { recursive: true })
        writeFileSync(join(home, 'online', `${key16}.header`), `Authorization: Bearer ${await server.logIn('2')}\n`)
        const aim = async (...args) => JSON.parse((await promisify(execFile)(join(root, 'aim'), args, { env: { ...process.env, AIM_HOME: home, AIM_SERVER: server.base, AIM_HEADLESS: '1', AIM_SOUND: 'null' } })).stdout)
        const status = await aim('account')
        assert.deepEqual([status.player, status.leaderboards], ['Player 2', 'on'])
        assert.match(status.sends, /since/, 'another computer never publishes its history by itself')
        assert.deepEqual((await aim('my-scores')).scores.map(s => [s.run, s.scenario, s.listed]), [[first, 'Browser test', true]])
        await aim('leave-leaderboards')
        assert.deepEqual(await names(), [])
        assert.equal((await server.call('GET', `/api/runs/${first}`)).status, 404)
        await reopen()
        await settled('this browser knows', choice, c => c?.on === false)

        // The second player logs in. Nothing of the first one's choice or runs comes along.
        await click(...board)
        await click(...middle)
        await sleep(1000)
        await click(...at(380, 295))
        await settled('the first player is logged out', login, id => id === null)
        await sleep(500)
        who.discord = '3'
        await click(...second)
        await settled('the second player is logged in', login, id => !!id)
        await sleep(1500)
        await shoot('second-player')
        assert.notEqual((await choice())?.on, true)
        await click(...row(0))
        await click(...at(204, 188))
        await settled('the second player has joined', choice, c => c?.on === true && c.since !== '')
        await sleep(1000)
        assert.equal(await count(), 1, 'the run from before stays here')
        await click(...back)
        await play()
        await settled('only the second player is shown', names, n => n.join() === 'Player 3')
        await key('Escape', 'Escape', 27)
        await until('the list is back', `document.title === 'BreezyAim'`)
        await sleep(500)

        // The first one comes back, having joined again elsewhere. The other's run isn't uploaded for them.
        await aim('join-leaderboards')
        assert.deepEqual(await names(), ['Player 2', 'Player 3'])
        await click(...account)
        await sleep(1000)
        await click(...at(380, 295))
        await settled('the second player is logged out', login, id => id === null)
        await sleep(500)
        who.discord = '2'
        await click(...second)
        await settled('the first player is back', choice, c => c?.on === true && c.since !== '')
        await sleep(1000)
        await click(...back)
        await reopen()
        await sleep(1500)
        assert.equal(await count(), 2)

        // Deleting the account takes down its score and replay, and nothing else.
        const had = (await runs()).length
        await click(...board)
        await click(...account)
        await sleep(1000)
        await shoot('before-delete')
        await click(...at(490, 297))
        await click(...second)
        await settled('the first player is gone', names, n => n.join() === 'Player 3')
        await settled('the login is gone too', login, id => id === null)
        assert.equal((await server.call('GET', `/api/runs/${first}`)).status, 404)
        assert.equal((await runs()).length, had)
        await sleep(500)
        await key('Escape', 'Escape', 27)

    } else if (process.env.PART === 'usage') {
        // Usage counts that can't be sent wait here for the next visit, as in the installed game.
        const waiting = async () => { const { names, times } = JSON.parse(await saved('/aim/usage.json')); return Object.fromEntries(names.map((name, i) => [name, times[i]])) }
        await server.hangUp()
        await play()
        await key('Escape', 'Escape', 27)
        await until('the list is back', `document.title === 'BreezyAim'`)
        await settled('the counts are kept', waiting, w => w['scenario:own'] === 1)
        // Nor are they taken out for a second try, which closing the tab would cut short.
        await play()
        await key('Escape', 'Escape', 27)
        await until('the list is back', `document.title === 'BreezyAim'`)
        await sleep(1000)
        assert.equal((await waiting())['scenario:own'], 2)

    } else {
        // Join on the way in, as the lines above the button say.
        who.discord = '2'
        who.steam = '76561190000000005'
        await server.logIn(who.steam, 'steam')
        const players = () => server.stored(async env => (await env.DB.prepare('SELECT COUNT(DISTINCT player) n FROM identities').first()).n)
        await click(...board)
        await click(...left)
        const firstLogin = await settled('the login arrives', login, id => /^[0-9a-f]{64}$/.test(id ?? ''))
        await sleep(1500)
        await click(...left)
        await settled('the player has joined', choice, c => c?.on === true && c.since === '')
        await click(...account)
        await sleep(800)
        await click(...at(280, 295))
        await sleep(500)
        // Somebody already played with that Steam login, so the game asks before it merges the two accounts.
        await click(...row(1))
        await sleep(1500)
        await shoot('merge')
        assert.equal(await players(), 2)
        await click(...second)
        await settled('the accounts are merged', players, n => n === 1)
        await sleep(800)
        await shoot('merged')
        await key('Escape', 'Escape', 27)
        await key('Escape', 'Escape', 27)

        // Reloading keeps the login. Then the server ends it, and the game says so and plays on.
        await run(`document.title = 'leaving'`)
        await send('Page.reload')
        await until('the menu opens again', `document.title === 'BreezyAim'`)
        await sleep(800)
        assert.equal(await login(), firstLogin)
        await server.stored(env => env.DB.prepare('UPDATE tokens SET expires = 1 WHERE expires IS NOT NULL').run())
        await click(...at(24, 80))
        await click(...at(60, 62))
        for (const c of 'browser') await key(c, `Key${c.toUpperCase()}`, c.toUpperCase().charCodeAt(0), c)
        await click(...board)
        await sleep(1000)
        await shoot('reloaded')
        await click(...account)
        await sleep(1500)
        await shoot('expired')
        assert.equal(await login(), null)
        assert.equal(await choice(), null)
        // From there, log in with Steam. It's the same account.
        await click(...third)
        await settled('the Steam login arrives', login, id => !!id && id !== firstLogin)
        await sleep(1500)
        await shoot('steam')
        assert.equal((await choice()).on, true)

        // Log out. The server forgets the session too.
        await click(...at(380, 295))
        await settled('the login is gone', login, id => id === null)
        await sleep(500)
        await shoot('logged-out')
        assert.equal(await server.stored(async env => (await env.DB.prepare('SELECT COUNT(*) n FROM tokens WHERE expires > 1').first()).n), 0)

        // Changing one's mind about a login.
        who.discord = ''
        await run(`window.realOpen = window.open; window.open = () => ({})`)
        await click(...second)
        await sleep(500)
        await shoot('waiting')
        await key('Escape', 'Escape', 27)
        await sleep(500)
        await shoot('cancelled')
        await run(`window.open = () => null`)
        await click(...second)
        await sleep(500)
        await shoot('blocked')
        await run(`window.open = realOpen`)
        who.discord = '2'
        await click(...second)
        await settled('logged in again', login, id => !!id)
        await sleep(1200)
        await click(...back)
        await sleep(1500)

        // Idle, nothing more is asked.
        const quiet = asked.length, workers = await run('workers.length')
        await sleep(5000)
        assert.deepEqual([asked.slice(quiet), await run('workers.length')], [[], workers])

        // Offline: runs are still saved, and logging out still works here.
        await server.hangUp()
        await run(`for (const w of workers) w.dispatchEvent(new ErrorEvent('error'))`)
        const before = (await runs()).length
        await shoot('before-offline')
        await play()
        assert.equal((await runs()).length, before + 1)
        await sleep(1000)
        await shoot('offline-results')
        await key('Escape', 'Escape', 27)
        await until('the list is back', `document.title === 'BreezyAim'`)
        await click(...refresh)
        await sleep(1500)
        await shoot('offline-board')
        await click(...account)
        await sleep(1000)
        await shoot('offline-account')
        await click(...third)
        await settled('logged out offline', login, id => id === null)
        await shoot('offline-logged-out')
    }

    const real = errors.filter(e => !/Failed to load resource|ERR_/.test(e))
    assert.deepEqual(real, [])
    console.log(`ok, ${process.env.PART}`)
} catch (e) { await shoot('failed').catch(() => {}); throw e } finally { await page.close(); await server.stop() }
