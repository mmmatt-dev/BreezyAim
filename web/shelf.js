// The files page: back up, restore, share and watch what this browser has saved. Nothing is sent anywhere.
import * as files from './files.js'

const RUNS = files.RUNS, COPIES = '/aim/backups/', OUTSIDE = '/outside/'
const by = id => document.getElementById(id)
// On the website the game is in a folder of its own. Alone on this computer there is nothing above it.
by('site').hidden = !location.pathname.startsWith('/play/')

function save(name, blob) {
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name })
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

const count = (n, what) => `${n.toLocaleString()} ${what}${n === 1 ? '' : 's'}`
const size = n => n >= 2 ** 30 ? `${(n / 2 ** 30).toFixed(1)} GB` : n >= 2 ** 20 ? `${(n / 2 ** 20).toFixed(1)} MB` : `${Math.max(1, Math.floor(n / 1024))} KB`
const last = path => path.split('/').pop()
const items = texts => texts.map(textContent => Object.assign(document.createElement('li'), { textContent }))
const link = (textContent, act) => Object.assign(document.createElement('a'), { href: '#', textContent, onclick: e => { e.preventDefault(); act() } })

// The game's own code for backups and replays.

/** What `aim_files_do` can do, as `src/files/exports.blood` numbers them. */
const DO = { backUp: 0, backUpSmall: 1, share: 2, look: 3, keep: 4, replace: 5 }
let compiled
const compile = () => compiled ??= WebAssembly.compileStreaming(fetch('files.wasm')).catch(e => { compiled = undefined; throw new Error('Could not load this part of the page. Check your connection', { cause: e }) })

/** Do one of them. `outside` has files by name, and gets the one that comes out. Every call has memory of its own, which goes away with it. */
async function ask(what, { name = '', display = false, outside, heard } = {}) {
    if (!WebAssembly.Suspending) throw new Error('This needs a current desktop version of Chrome or Edge')
    const module = await compile()
    let memory, said = '{"error":"No answer"}'
    const lines = [], bytes = (at, n) => new Uint8Array(memory.buffer, at >>> 0, n >>> 0), text = (at, n) => new TextDecoder().decode(bytes(at, n))
    const env = {
        ...files.calls({ bytes, text }, outside, heard),
        aim_web_wall: () => Date.now(),
        aim_web_now: () => performance.now() * 1e6,
        aim_web_zone: ms => -60 * new Date(ms).getTimezoneOffset(),
        aim_web_log: (at, n) => { lines.push(text(at, n)) },
        aim_web_answer: (at, n) => { said = text(at, n) },
    }
    for (const name of files.WAITING) env[`aim_web_${name}`] = new WebAssembly.Suspending(env[`aim_web_${name}`])
    for (const { name } of WebAssembly.Module.imports(module)) env[name] ??= () => { throw new Error(`${name} is not for this page`) }
    const { exports } = await WebAssembly.instantiate(module, { env })
    memory = exports.memory
    const words = new TextEncoder().encode(name), at = words.length ? exports.blood_alloc(words.length, 16) >>> 0 : 16
    bytes(at, words.length).set(words)
    try { await WebAssembly.promising(exports.aim_files_do)(what, at, words.length, display ? 1 : 0) } catch (e) {
        console.error(e, ...lines)
        throw new Error('Something went wrong. Your files are as they were, or partly restored', { cause: e })
    }
    const answer = JSON.parse(said)
    if (answer.error) throw new Error(answer.error)
    return answer
}

// One thing at a time.

let busy = false
const stay = e => { e.preventDefault() }

/** Show that something is going on, and what went wrong if it did. `work` gets a function to say how far it is, from 0 to 1. */
async function during(doing, work, where = by('did')) {
    if (busy) return
    busy = true
    const buttons = [...document.querySelectorAll('main button')].filter(b => !b.disabled)
    for (const b of buttons) b.disabled = true
    addEventListener('beforeunload', stay)
    by('doing').textContent = doing
    by('far').removeAttribute('value')
    by('busy').hidden = false
    by('did').textContent = by('said').textContent = ''
    let shown = 0
    try {
        return await work(far => { if (performance.now() - shown > 100) { shown = performance.now(); by('far').value = Math.min(far, 0.99) } })
    } catch (e) {
        console.warn(e)
        // The code says it as Linux does, and `files.add` as the browser does.
        const why = e?.name === 'QuotaExceededError' ? 'This browser has no more room for this site' : e.message.replace('No space left on device', 'This browser has no more room for this site')
        where.textContent = `${why.replace(/\.$/, '')}.`
    } finally {
        busy = false
        for (const b of buttons) b.disabled = false
        removeEventListener('beforeunload', stay)
        by('busy').hidden = true
    }
}

// Backing up.

/** Take the file that came out of `outside`. */
const out = async (outside, path) => (await outside.get(path).done())

async function backUp(runs) {
    await during('Backing up…', async far => {
        const outside = new Map(), all = await files.list(), waiting = all.filter(p => p.startsWith('/aim/inbox/')).length
        let read = 0
        const done = await ask(runs ? DO.backUp : DO.backUpSmall, { outside, heard: () => far(++read / (all.length || 1)) })
        const blob = await out(outside, done.path).catch(e => { throw new Error('There is not enough room on this computer for the backup', { cause: e }) })
        save(last(done.path), blob)
        const words = [`Downloaded ${last(done.path)} with ${done.runs ? `${count(done.runs, 'run')}, ` : ''}${size(done.bytes)}.`]
        if (done.left_out.length) words.push(`${count(done.left_out.length, 'file')} could not be read: ${done.left_out.slice(0, 3).join('; ')}.`)
        if (waiting) words.push('What you added since you last played isn’t in it yet. Press Play once, then back up again.')
        by('did').textContent = words.join(' ')
    })
}
by('backup').onclick = () => backUp(true)
by('small').onclick = () => backUp(false)

// Restoring.

const SYSTEMS = { linux: 'on Linux', windows: 'on Windows', macos: 'on a Mac', browser: 'in a browser' }
/** The backup that the preview is about. */
let chosen

const path = () => `${OUTSIDE}${chosen.name.replaceAll('/', '_')}`
/** Read it `times` over, and count how much of that is done. */
function reading(far, times) {
    let read = 0
    return { outside: new Map([[path(), { blob: chosen }]]), heard: n => far((read += n) / (chosen.size * times || 1)) }
}

async function look(file) {
    chosen = file
    by('preview').hidden = true
    await during('Reading the backup…', async far => {
        const display = by('display').checked, seen = await ask(DO.look, { name: path(), display, ...reading(far, 1) })
        const { report } = seen
        const nothing = seen.idle
        by('which').textContent = nothing ? 'You have everything in this backup' : `Restore the backup from ${report.made.slice(0, 10)}?`
        by('from').textContent = `${file.name}, ${size(file.size)}, made ${SYSTEMS[seen.system] ?? 'elsewhere'} with BreezyAim ${report.game}.`
        by('parts').replaceChildren(...items(seen.lines))
        const notes = [...report.notes]
        if (seen.left_out.length && seen.system !== 'browser') notes.push(`Left out: ${seen.left_out.join(' and ').toLowerCase()}. They are about the computer that the backup is from.`)
        by('notes').replaceChildren(...items(notes))
        const names = report.parts.flatMap(p => p.names)
        by('differs').hidden = !names.length
        by('differs').lastElementChild.replaceChildren(...items(names))
        by('skipped').hidden = !report.skipped_count
        by('skipped').firstElementChild.textContent = `${count(report.skipped_count, 'file')} can’t be restored`
        by('skipped').lastElementChild.replaceChildren(...items(report.skipped))
        by('screen').hidden = !seen.display
        by('question').hidden = by('replace').hidden = !seen.clashes
        by('keep').hidden = nothing
        by('keep').textContent = seen.clashes ? 'Keep mine' : 'Restore'
        by('cancel').textContent = nothing ? 'Close' : 'Cancel'
        by('preview').hidden = false
    })
    if (!by('preview').hidden) by('preview').focus()
}

async function restore(how) {
    let shown = false
    by('preview').hidden = true
    await during('Restoring. Keep this page open…', async far => {
        // So that the browser doesn't throw it all away when the disk fills up. It may say no.
        navigator.storage?.persist?.().catch(() => {})
        const { report } = await files.alone(() => ask(how, { name: path(), display: by('display').checked, ...reading(far, 2) }))
        const runs = report.parts.filter(p => p.part === 'runs').reduce((n, p) => n + p.added + (p.repaired ?? 0), 0)
        const words = [`Restored${runs ? ` with ${count(runs, 'run')}` : ''}.`]
        if (report.skipped_count) words.push(`${count(report.skipped_count, 'file')} couldn’t be restored.`)
        if (report.copy_of_yours) words.push('What you had is kept below.')
        by('did').textContent = words.join(' ')
        await done()
        // While it still says that it's busy, so that the note about a restore that was cut short never stands beside this.
        await show()
        shown = true
    })
    if (!shown) await show()
}
/** The preview is over, so a reload shouldn't bring it back. */
async function done() {
    by('preview').hidden = true
    by('display').checked = false
    chosen = undefined
    await files.forget().catch(console.warn)
}
by('restore').onclick = () => by('archive').click()
by('archive').onchange = () => { const [file] = by('archive').files; by('archive').value = ''; if (file) look(file) }
by('display').onchange = () => look(chosen)
by('keep').onclick = () => restore(DO.keep)
by('replace').onclick = () => restore(DO.replace)
by('cancel').onclick = done

// Replays.

/** Watch a `.breezy` replay in the website's viewer, without sending it there. */
async function watch(bytes, name) {
    try { await import('/replay/viewer.js') } catch (e) { throw new Error('The replay viewer isn’t on this site', { cause: e }) }
    const viewer = document.createElement('breezy-replay'), box = by('watch')
    viewer.setAttribute('keys', 'page')
    viewer.setAttribute('autoplay', '')
    viewer.setAttribute('fill', '')
    box.querySelector('breezy-replay')?.remove()
    box.append(viewer)
    box.setAttribute('aria-label', name)
    box.onclose = () => viewer.remove()
    by('same').checked = false
    by('practise').onclick = async () => {
        viewer.pause()
        try { await files.pass(new File([bytes], name)) } catch (e) { console.warn(e); box.close(); by('said').textContent = 'This browser could not pass the replay to the game.'; return }
        location.href = `./${files.practice(by('same').checked)}`
    }
    if (!box.open) box.showModal()
    try { await viewer.open(bytes) } catch (e) {
        box.close()
        throw new Error(`Couldn’t open ${name}. ${e.message}`, { cause: e })
    }
}

async function shared(id) {
    const outside = new Map(), { path } = await ask(DO.share, { name: id, outside })
    return { name: last(path), blob: await out(outside, path) }
}
const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer())

/** A shared replay from someone, which isn't kept. */
const receive = file => during('Opening the replay…', async () => {
    if (file.size > 8 << 20) throw new Error(`${file.name} is too large to be a replay`)
    await watch(await bytesOf(file), file.name)
}, by('said'))

/** What `files.add` left for this page: a backup, or a shared replay. */
const open = file => /\.breezy$/i.test(file.name) ? receive(file) : look(file)

// The runs.

/** Runs with the scenarios they were played on, as `runs` has them on a desktop. */
async function pack(name, paths, far = () => {}) {
    const tar = files.collector(), now = Math.floor(Date.now() / 1000), scenes = new Set()
    const put = async path => {
        const bytes = await files.read(path)
        if (bytes) for (const part of files.packed(path.slice(RUNS.length), bytes, now)) tar.add(part)
        return bytes
    }
    let n = 0
    for (const path of paths) {
        const bytes = await put(path), scene = bytes && files.about(bytes)?.scene
        if (scene) scenes.add(files.sceneOf(scene))
        far(++n / paths.length)
    }
    for (const path of scenes) await put(path)
    tar.add(new Uint8Array(1024))
    save(name, await tar.done())
}

const PAGE = 100
let shown = PAGE

const runsIn = all => all.filter(p => p.startsWith(RUNS) && p.endsWith('.aat')).sort().reverse()

async function show() {
    const all = await files.list(), names = runsIn(all), rows = []
    by('all').disabled = !names.length
    by('runs').hidden = !names.length
    by('more').hidden = names.length <= shown
    by('more').textContent = `Show more of ${count(names.length, 'run')}`
    for (const path of names.slice(0, shown)) {
        const bytes = await files.read(path), meta = bytes && files.about(bytes)
        if (!meta) continue
        const row = document.createElement('tr'), t = path.slice(RUNS.length), id = t.slice(0, -4)
        const when = new Date(`${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(9, 11)}:${t.slice(11, 13)}:${t.slice(13, 15)}Z`)
        const score = typeof meta.score !== 'number' ? 'No score' : `${meta.score.toFixed(2)}%${meta.complete ? '' : ', left early'}`
        for (const words of [when.toLocaleString(), await files.titled(meta), score]) row.append(Object.assign(document.createElement('td'), { textContent: words }))
        row.append(document.createElement('td'))
        row.lastChild.append(
            link('Watch', () => during('Opening the replay…', async () => { const { name, blob } = await shared(id); await watch(await bytesOf(blob), name) }, by('said'))),
            link('Share replay', () => during('Saving the replay…', async () => { const { name, blob } = await shared(id); save(name, blob); by('said').textContent = `Downloaded ${name}. Anyone can watch it on the replay page or in the game.` }, by('said'))),
            link('Download', () => during('Packing the run…', () => pack(`${id}.tar`, [path]), by('said'))),
        )
        rows.push(row)
    }
    by('runs').tBodies[0].replaceChildren(...rows)
    showCopies(all)
    const unfinished = await files.read('/aim/restore-unfinished.json')
    by('unfinished').hidden = !unfinished
    if (unfinished) {
        let name = ''
        try { name = last(JSON.parse(new TextDecoder().decode(unfinished)).backup) } catch { /* Even a damaged note means that a restore was cut short. */ }
        by('unfinished').textContent = `A restore was cut short. Nothing you had is lost. Restore ${name || 'the same backup'} again to finish it.`
    }
    // Its quota is no use: browsers give the same number whatever the disk has left.
    const used = await navigator.storage?.estimate?.().catch(() => {})
    by('room').textContent = `${count(names.length, 'run')}${used?.usage ? `, using ${size(used.usage)}` : ''}.`
}
by('more').onclick = () => { shown += PAGE; show() }

/** What a restore put aside before it replaced anything. */
function showCopies(all) {
    const kept = all.filter(p => p.startsWith(COPIES) || p.startsWith(RUNS) && p.includes('.aat.damaged')).sort().reverse()
    by('copies').hidden = !kept.length
    by('copies').querySelector('tbody').replaceChildren(...kept.map(path => {
        const row = document.createElement('tr'), name = last(path), take = async () => new File([await files.read(path)], name)
        row.append(Object.assign(document.createElement('td'), { textContent: name }), document.createElement('td'))
        row.lastChild.append(...path.startsWith(COPIES) ? [link('Restore', async () => { if (!busy) look(await take()) }), ' '] : [],
            link('Download', async () => save(name, await take())), ' ',
            link('Delete', async () => { if (!busy && confirm(`Delete ${name}? This can’t be undone.`)) { await files.erase(path); show() } }))
        return row
    }))
}

by('all').onclick = () => during('Packing your runs…', async far => pack('breezyaim-runs.tar', runsIn(await files.list()), far), by('said'))

async function add(list) {
    if (busy) return
    let later = []
    list = [...list]
    await during('Adding files…', async () => {
        const said = [], { runs, had, scenarios, groups, alone, differ, refused, held, ...more } = await files.add(list)
        later = more.later
        if (runs) said.push(`Added ${count(runs, 'run')}.`)
        if (held) said.push('They aren’t uploaded by themselves. To put your saved bests on the leaderboards, use Add saved bests on the Account page.')
        if (had) said.push(`You have ${count(had, 'run')} of these already.`)
        if (scenarios) said.push(`${count(scenarios, 'scenario')} will be in the list when you press Play, if the game can play ${scenarios > 1 ? 'them' : 'it'}.`)
        if (groups) said.push(`Press Play to add the group${groups > 1 ? 's' : ''}.`)
        if (differ.length) said.push(`Kept your own ${differ.join(', ')}, which ${differ.length > 1 ? 'differ' : 'differs'}.`)
        if (alone.length) said.push(`Add ${alone.join(', ')} together with the scenario file from runs/scenarios.`)
        if (refused.length) said.push(`Couldn't use ${refused.join(', ')}.`)
        if (later.length > 1) said.push(`Only opened ${later[0].name}. Open the others one at a time.`)
        by('said').textContent = said.join(' ')
    }, by('said'))
    await show()
    if (later.length) await open(later[0])
}
by('add').onclick = () => by('pick').click()
by('pick').onchange = () => { const list = [...by('pick').files]; by('pick').value = ''; add(list) }
addEventListener('dragover', e => e.preventDefault())
addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer.files.length) add(e.dataTransfer.files) })

await files.open()
await show()
if (location.hash === '#dropped') {
    // From the game, which can't open these itself.
    history.replaceState(null, '', location.pathname)
    const file = await files.passed().catch(console.warn)
    if (!file) by('did').textContent = 'That file could not be passed on from the game. Drop it here instead.'
    else { await open(file); if (/\.breezy$/i.test(file.name)) await files.forget().catch(console.warn) }
} else files.forget().catch(console.warn)
