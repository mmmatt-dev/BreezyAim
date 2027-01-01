// Backs up, restores, shares and watches on the files page of the browser version, in a Chromium of its own, and checks each file against
// the desktop game's.
//
//   python3 tools/web.py --no-serve && blood build -o aim && node tests/files.mjs [FOLDER FOR PICTURES]
//
// CHROMIUM picks the browser. HEADED=1 shows its window. QUICK=1 only backs up and restores in the browser, for computers without the desktop build.
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, root, site, sleep } from './browser.mjs'

const website = await site(), page = `${website.address}/play/files.html`
const { temp, errors, send, run, key, shoot, until, close } = await chromium({ shots: process.argv[2] })
const downloads = join(temp, 'downloads')
mkdirSync(downloads)

/** The desktop game with a library of its own. */
const home = name => join(temp, name)
const aim = (name, ...args) => JSON.parse(execFileSync(join(root, 'aim'), args, { env: { ...process.env, AIM_HOME: home(name), AIM_HEADLESS: '1', AIM_SOUND: 'null' }, encoding: 'utf8' }))
/** What belongs in a backup in a library, by path. */
const PLAYERS = /^(runs\/[^/]+\.breezy|runs\/scenarios\/.*|scenarios\/.*|tuning\/.*|groups\.json|settings\.json|replay-(bindings|presets)\.json)$/
function library(folder, under = '') {
    const out = {}
    for (const name of readdirSync(join(folder, under))) {
        const path = under + name
        if (statSync(join(folder, path)).isDirectory()) Object.assign(out, library(folder, `${path}/`))
        else if (PLAYERS.test(path)) out[path] = readFileSync(join(folder, path)).toString('base64')
    }
    return out
}
/** The same for the browser's. */
const kept = () => run(`(async () => {
    const files = await import('./files.js'), out = {}
    for (const path of await files.list()) if (${PLAYERS}.test(path.slice(5))) out[path.slice(5)] = (await files.read(path)).toBase64()
    return out
})()`)
const paths = () => run(`import('./files.js').then(f => f.list())`)
const put = (path, text) => run(`import('./files.js').then(f => f.store('/aim/${path}', new TextEncoder().encode(${JSON.stringify(text)})))`)
const settings = async () => JSON.parse(Buffer.from((await kept())['settings.json'], 'base64'))
const empty = () => run(`(async () => { const files = await import('./files.js'); for (const path of await files.list()) await files.erase(path) })()`)

const words = id => run(`document.getElementById('${id}').innerText`)
const click = id => run(`document.getElementById('${id}').click()`)
const idle = (what, ms = 20000) => until(what, `document.getElementById('busy').hidden`, ms)
const open = async () => { await send('Page.navigate', { url: page }); await until('the files page opens', `document.readyState === 'complete' && !!document.getElementById('room')?.textContent`) }
/** Pick files from the disk, as with the button. */
async function pick(input, ...files) {
    const { root: { nodeId } } = await send('DOM.getDocument')
    const { nodeId: at } = await send('DOM.querySelector', { nodeId, selector: `#${input}` })
    await send('DOM.setFileInputFiles', { nodeId: at, files })
    await sleep(50)
}
const preview = async file => { await pick('archive', file); await idle('the backup is read'); return run(`document.getElementById('preview').hidden ? '' : document.getElementById('preview').innerText`) }
async function restore(button = 'keep') { await click(button); await sleep(50); await idle('it is restored'); return words('did') }
/** Click something that downloads, and wait for the file. */
async function download(act) {
    const before = new Set(readdirSync(downloads))
    await act()
    for (const end = Date.now() + 10000; Date.now() < end; await sleep(50)) {
        const [name] = readdirSync(downloads).filter(n => !before.has(n) && !n.endsWith('.crdownload') && !n.startsWith('.'))
        if (name) { await idle('the page is done'); return join(downloads, name) }
    }
    await shoot('stuck')
    throw new Error(`Nothing was downloaded. ${await words('did')} ${await words('said')}`)
}
const row = (i, label) => run(`[...document.querySelectorAll('#runs tbody tr')[${i}].querySelectorAll('a')].find(a => a.textContent === '${label}').click()`)

/** A library that somebody has played in. */
function livedIn(name) {
    mkdirSync(join(home(name), 'runs'), { recursive: true })
    cpSync(join(root, 'tests/runs/scenarios'), join(home(name), 'runs/scenarios'), { recursive: true })
    for (const file of readdirSync(join(root, 'tests/runs'))) if (file.endsWith('.breezy')) copyFileSync(join(root, 'tests/runs', file), join(home(name), 'runs', file))
    aim(name, 'save-as', 'Snapglide', 'Mine', '--speed', '90')
    aim(name, 'tune', 'Mine', '--speed', '80')
    aim(name, 'group', 'create', 'Warm up', '--scenario', 'Mine')
    writeFileSync(join(home(name), 'settings.json'), JSON.stringify({ sensitivity: 0.031, dpi: 1600, fps_limit: 240, wall_image: '/home/somebody/wall.png' }))
}

try {
    await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
    await send('DOM.enable')
    if (process.env.QUICK) {
        await open()
        const folder = join(root, 'tests/runs')
        for (const [path, bytes] of [...readdirSync(folder).map(n => [n, join(folder, n)]), ...readdirSync(join(folder, 'scenarios')).map(n => [`scenarios/${n}`, join(folder, 'scenarios', n)])].filter(([, from]) => statSync(from).isFile()).map(([name, from]) => [`/aim/runs/${name}`, readFileSync(from)])) {
            await run(`import('./files.js').then(f => f.store('${path}', Uint8Array.fromBase64('${bytes.toString('base64')}')))`)
        }
        await put('settings.json', '{"dpi": 1600}')
        const had = await kept(), file = await download(() => click('backup'))
        await empty()
        assert.match(await preview(file), /made in a browser/)
        assert.match(await restore(), /^Restored with \d+ runs\.$/)
        const has = await kept()
        for (const path of Object.keys(had)) if (path !== 'settings.json') assert.equal(has[path], had[path], path)
        assert.equal((await settings()).dpi, 1600)
        assert.deepEqual(errors, [])
        console.log('ok, a backup brings everything back')
        website.close()
        await close()
        process.exit()
    }
    livedIn('desktop')
    const backup = aim('desktop', 'backup', '--path', join(temp, 'desktop.breezybackup')).path
    const mine = library(home('desktop')), runs = Object.keys(mine).filter(p => p.endsWith('.breezy')).map(p => p.slice(5, -7)).sort()

    // A thousand runs, in a browser without room for them. What fits stays, and the same backup finishes it later. This comes first, because
    // Chromium only notices a smaller quota before it has written anything.
    const many = home('many'), sample = readFileSync(join(home('desktop'), 'runs', `${runs[0]}.breezy`)), MANY = 1000
    cpSync(home('desktop'), many, { recursive: true })
    for (let i = 0; i < MANY; i++) writeFileSync(join(many, 'runs', `20250101T${String(i).padStart(12, '0')}Z-abcdef.breezy`), sample)
    const large = aim('many', 'backup', '--path', join(temp, 'large.breezybackup')).path, all = MANY + runs.length
    const have = `import('./files.js').then(f => f.list()).then(l => l.filter(p => p.endsWith('.breezy')).length)`
    await open()
    await send('Storage.overrideQuotaForOrigin', { origin: website.address, quotaSize: 2000000 })
    await preview(large)
    assert.match(await restore(), /Could not restore .*(space|room).*Restore the same backup again to finish/i)
    await shoot('restore-full')
    assert.match(await words('unfinished'), /cut short.*large\.breezybackup/)
    const fits = await run(have)
    assert.ok(fits > 0 && fits < all, `${fits} runs`)
    await send('Storage.overrideQuotaForOrigin', { origin: website.address })
    await preview(large)
    assert.match(await restore(), new RegExp(`^Restored with ${all - fits} runs\\.$`))
    assert.equal(await run(have), all)

    // From the desktop to a new browser.
    await empty()
    await open()
    await shoot('files-empty')
    let said = await preview(backup)
    await shoot('restore-preview')
    assert.match(said, /Restore the backup from 20\d\d-\d\d-\d\d\?/)
    assert.match(said, new RegExp(`made on (Linux|Windows|a Mac) with BreezyAim`))
    assert.match(said, new RegExp(`Runs and replays: ${runs.length} new`))
    assert.match(said, /Left out: display settings\. They are about the computer/)
    assert.ok(!/Also restore display settings|Use backup/.test(said), said)
    assert.deepEqual(await paths(), [], 'looking saves nothing')
    assert.match(await restore(), new RegExp(`^Restored with ${runs.length} runs\\.$`))
    await shoot('restored')
    const got = await kept()
    for (const path of Object.keys(mine)) if (path !== 'settings.json') assert.equal(got[path], mine[path], path)
    assert.deepEqual(Object.keys(got).sort(), Object.keys(mine).sort())
    const look = await settings()
    assert.deepEqual([look.sensitivity, look.dpi], [0.031, 1600])
    assert.ok(look.fps_limit !== 240 && !look.wall_image, 'what is about the desktop stays there')
    assert.ok(!(await paths()).some(p => /unfinished|lock|outside/.test(p)), 'nothing is left behind')

    // Again changes nothing.
    assert.match(await preview(backup), /You have everything in this backup/)
    await click('cancel')
    assert.deepEqual(await kept(), got)

    // And back to a new desktop, which gets the same files.
    const whole = await download(() => click('backup'))
    assert.match(whole, /breezyaim-\d{8}T\d{6}\.breezybackup$/)
    assert.match(await words('did'), new RegExp(`with ${runs.length} runs`))
    execFileSync('python3', ['-c', 'import sys, zipfile; assert zipfile.ZipFile(sys.argv[1]).testzip() is None', whole])
    const there = aim('desktop-2', 'restore', whole)
    assert.deepEqual([there.skipped_count, there.parts.find(p => p.part === 'runs').added], [0, runs.length])
    const moved = library(home('desktop-2'))
    for (const path of Object.keys(got)) if (path !== 'settings.json') assert.equal(moved[path], got[path], path)
    assert.equal(JSON.parse(readFileSync(join(home('desktop-2'), 'settings.json'))).dpi, 1600)
    assert.ok(aim('desktop-2', 'restore', whole, '--check').parts.every(p => !p.added && !p.different))
    assert.equal(aim('desktop-2', 'summary', runs[0]).digest, aim('desktop', 'summary', runs[0]).digest)
    // Its name has the second in it, and here a download replaces one with the same name.
    await sleep(1000)
    const small = await download(() => click('small'))
    assert.deepEqual(aim('desktop-3', 'restore', small).parts.map(p => p.part).sort(), ['groups', 'scenarios', 'settings', 'tuning'])

    // A replay to send is the one that the desktop makes, and opens here without being kept.
    const count = await run(`document.querySelectorAll('#runs tbody tr').length`)
    assert.equal(count, runs.length)
    const newest = runs.toReversed()
    for (const i of newest.keys()) {
        const file = await download(() => row(i, 'Share replay')), own = join(temp, `own-${i}.breezy`)
        aim('desktop', 'share', newest[i], '--path', own)
        assert.deepEqual(readFileSync(file), readFileSync(own), newest[i])
    }
    const replay = join(temp, 'own-0.breezy'), about = `document.querySelector('#watch[open] breezy-replay')?.about`
    const before = await paths()
    await pick('pick', replay)
    await until('the replay opens', `!!${about}`)
    await sleep(500)
    await shoot('replay')
    assert.equal(await run(`${about}.digest`), aim('desktop', 'summary', newest[0]).digest)
    assert.deepEqual(await paths(), before)
    await run(`document.querySelector('#watch button').click()`)
    await until('the replay closes', `!document.querySelector('breezy-replay')`)
    await row(1, 'Watch')
    await until('an own run opens', `!!${about}`)
    assert.equal(await run(`${about}.digest`), aim('desktop', 'summary', newest[1]).digest)
    await key('Escape', 'Escape', 27)
    await until('Escape closes it', `!document.querySelector('breezy-replay')`)
    writeFileSync(join(temp, 'hurt.breezy'), readFileSync(replay).subarray(0, 3000))
    await pick('pick', join(temp, 'hurt.breezy'))
    await until('a damaged one says so', `/^Couldn’t open hurt\\.breezy\\. Damaged/.test(document.getElementById('said').innerText)`)
    assert.equal(await run(`!!document.querySelector('#watch[open]')`), false)

    // Where the two differ, the player decides, and theirs is kept beside it.
    const changed = JSON.stringify({ ...await settings(), sensitivity: 0.05 })
    await put('settings.json', changed)
    said = await preview(backup)
    await shoot('restore-differs')
    assert.match(said, /Settings: 1 different from yours/)
    assert.match(said, /keep yours or use the backup/)
    assert.match(await restore('keep'), /^Restored\.$/)
    assert.equal((await settings()).sensitivity, 0.05)
    await preview(backup)
    assert.match(await restore('replace'), /What you had is kept below/)
    await shoot('restore-copy')
    assert.equal((await settings()).sensitivity, 0.031)
    const [copy] = (await paths()).filter(p => p.startsWith('/aim/backups/before-restore-'))
    await run(`[...document.querySelectorAll('#copies a')].find(a => a.textContent === 'Restore').click()`)
    await sleep(50)
    await idle('the copy is read')
    // It was made here, so its display settings would fit.
    assert.match(await words('preview'), /made in a browser[\s\S]*Settings: 1 different[\s\S]*Also restore display settings/)
    await restore('replace')
    assert.equal((await settings()).sensitivity, 0.05)
    assert.ok(copy)

    // A run is never replaced by another one, and a damaged one is.
    const [first, second] = runs, damaged = Buffer.from(mine[`runs/${first}.breezy`], 'base64')
    damaged[damaged.length >> 1] ^= 1
    await run(`(async () => { const files = await import('./files.js'); await files.store('/aim/runs/${first}.breezy', Uint8Array.fromBase64('${damaged.toString('base64')}')); await files.store('/aim/runs/${second}.breezy', await files.read('/aim/runs/${runs[2]}.breezy')) })()`)
    said = await preview(backup)
    assert.match(said, /1 repaired, 1 different from yours/)
    await restore('keep')
    const after = await kept()
    assert.equal(after[`runs/${first}.breezy`], mine[`runs/${first}.breezy`])
    assert.equal(after[`runs/${second}.breezy`], mine[`runs/${runs[2]}.breezy`])
    assert.ok((await paths()).includes(`/aim/runs/${first}.breezy.damaged`))

    // Files that aren't backups, or not whole.
    const raw = readFileSync(backup), hurt = (name, bytes) => { writeFileSync(join(temp, name), bytes); return join(temp, name) }
    for (const [name, bytes] of [['cut.breezybackup', raw.subarray(0, raw.length >> 1)], ['none.breezybackup', Buffer.alloc(0)], ['noise.zip', Buffer.alloc(5000, 7)]]) {
        assert.equal(await preview(hurt(name, bytes)), '')
        assert.match(await words('did'), /damaged or incomplete/)
    }
    await empty()
    const at = raw.indexOf(Buffer.from(mine[`runs/${first}.breezy`], 'base64')), one = Buffer.from(raw)
    one[at + 500] ^= 1
    said = await preview(hurt('one.breezybackup', one))
    assert.match(said, /1 file can’t be restored/)
    assert.match(await restore(), /1 file couldn’t be restored/)
    assert.equal(Object.keys(await kept()).filter(p => p.endsWith('.breezy')).length, runs.length - 1)

    // Not while a game is open, because that would save over it.
    await empty()
    await run(`document.body.append(Object.assign(document.createElement('iframe'), { id: 'game', src: './' }))`)
    await until('a game is open', `navigator.locks.query().then(q => q.held.length === 1)`)
    await preview(backup)
    assert.match(await restore(), /open in another tab/)
    assert.deepEqual(Object.keys(await kept()).filter(p => p.endsWith('.breezy')), [])
    await run(`document.querySelector('iframe').remove()`)

    // Cut short by leaving the page. The same backup finishes it.
    await open()
    await empty()
    await preview(large)
    await click('keep')
    await until('some of it is there', `${have}.then(n => n > 50)`)
    await send('Page.navigate', { url: 'about:blank' })
    await open()
    const part = await run(have)
    assert.ok(part > 50 && part < all, `${part} runs`)
    await shoot('restore-unfinished')
    assert.match(await words('unfinished'), /cut short.*large\.breezybackup/)
    assert.match(await preview(large), new RegExp(`${all - part} new, ${part} you have already`))
    assert.match(await restore(), new RegExp(`^Restored with ${all - part} runs\\.$`))
    assert.equal(await run(have), all)
    // The list is drawn again just after the page is done.
    await until('the page shows that it is finished', `document.getElementById('unfinished').hidden && document.querySelectorAll('#runs tbody tr').length === 100`)
    await click('more')
    await until('the older runs show', `document.querySelectorAll('#runs tbody tr').length === 200`)
    const again = await download(() => click('backup'))
    assert.ok(aim('many', 'restore', again, '--check').parts.filter(p => p.part === 'runs').every(p => p.already_had === all && !p.different))

    // Runs as files go through the same checks as those in a backup.
    const scenes = join(root, 'tests/runs/scenarios'), sceneFiles = readdirSync(scenes).map(name => join(scenes, name)), runFile = id => join(root, 'tests/runs', `${id}.breezy`)
    const add = async (...files) => { await pick('pick', ...files); await idle('the files are added'); return words('said') }
    await empty()
    assert.match(await add(runFile(first)), /Its scenario is missing[\s\S]*Add a run together with its scenario/)
    const half = readFileSync(runFile(first))
    mkdirSync(join(temp, 'half'))
    writeFileSync(join(temp, 'half', `${first}.breezy`), half.subarray(0, half.length >> 1))
    assert.match(await add(join(temp, 'half', `${first}.breezy`), ...sceneFiles), /Couldn’t add 1 file: .*Damaged/)
    assert.deepEqual((await paths()).filter(p => p.endsWith('.breezy')), [], 'neither was saved')
    await run(`import('./files.js').then(f => f.store('/aim/runs/${second}.breezy', Uint8Array.fromBase64('${readFileSync(runFile(runs[2])).toString('base64')}')))`)
    said = await add(...runs.map(runFile), ...sceneFiles)
    assert.match(said, new RegExp(`Added ${runs.length - 1} runs\\. 1 runs differ from yours`))
    assert.equal((await kept())[`runs/${first}.breezy`], half.toString('base64'))
    assert.equal(await run(`document.querySelectorAll('#runs tbody tr').length`), runs.length)

    // What is dropped on the game opens here.
    await empty()
    const drop = async (...files) => {
        await send('Page.navigate', { url: `${website.address}/play/` })
        await until('the game opens', `document.title === 'BreezyAim'`)
        await run(`(() => { const dataTransfer = new DataTransfer(); for (const [name, bytes] of ${JSON.stringify(files.map(([name, bytes]) => [name, bytes.toString('base64')]))}) dataTransfer.items.add(new File([Uint8Array.fromBase64(bytes)], name)); dispatchEvent(new DragEvent('drop', { dataTransfer, cancelable: true })) })()`)
    }
    await drop(['dropped.breezybackup', raw])
    await until('its preview opens', `location.pathname.endsWith('files.html') && document.getElementById('preview')?.hidden === false`)
    assert.match(await words('from'), /^dropped\.breezybackup/)
    await restore()
    await empty()
    await drop(...[runFile(first), ...sceneFiles].map(path => [path.split('/').pop(), readFileSync(path)]))
    await until('the dropped run is added', `location.pathname.endsWith('files.html') && /^Added 1 run\\./.test(document.getElementById('said')?.innerText)`)
    await drop(['dropped.breezy', readFileSync(replay)])
    await until('the dropped replay opens', `location.pathname.endsWith('files.html') && !!${about}`)
    // Somebody who takes part with all their runs gets a backup back. None of what comes out of it may go up by itself, and the login stays.
    await empty()
    await open()
    await put('online/1.header', 'X-BreezyAim-Session: 1')
    await put('online/1.account', '{"login":"1","on":true,"chosen":1,"since":""}')
    assert.match(await preview(backup), /Restored runs aren't uploaded/)
    await restore()
    const online = name => run(`import('./files.js').then(async f => new TextDecoder().decode(await f.read('/aim/online/1.${name}')))`)
    const choice = JSON.parse(await online('account'))
    assert.ok(choice.on && choice.since > runs.at(-1).slice(0, 22), JSON.stringify(choice))
    assert.equal(await online('header'), 'X-BreezyAim-Session: 1')
    // The same goes for runs that are added as files, which could be anyone's. Adding them again changes nothing.
    await empty()
    await open()
    await put('online/1.header', 'X-BreezyAim-Session: 1')
    await put('online/1.account', '{"login":"1","on":true,"chosen":1,"since":""}')
    const loose = [...runs.map(runFile), ...sceneFiles]
    assert.match(await add(...loose), new RegExp(`Added ${runs.length} runs\\. Restored runs aren't uploaded`))
    const added = await online('account'), { since, ...rest } = JSON.parse(added)
    assert.deepEqual(rest, { login: '1', on: true, chosen: 1, leaving: false })
    assert.match(since, /^\d{8}T\d{12}Z$/)
    assert.ok(since > runs.at(-1).slice(0, 22), since)
    assert.match(await add(...loose), new RegExp(`^You have ${runs.length} runs of these already\\.$`))
    assert.equal(await online('account'), added)
    assert.deepEqual(errors, [])
    assert.ok(existsSync(whole))
    console.log('ok')
} catch (e) { await shoot('failed'); console.error(errors.join('\n'), await words('did').catch(() => ''), await words('said').catch(() => '')); throw e } finally { website.close(); await close() }
