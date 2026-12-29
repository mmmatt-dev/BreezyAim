// The player's files, in IndexedDB by path. The game sees the same folders as on a desktop, under /aim.
export const RUNS = '/aim/runs/'
const SCENE = /^[0-9a-f]{20}\.json$/
const NAME = /^\d{8}T\d{12}Z-[0-9a-f]{6}\.breezy$/
/** The name of a lock that every open game shares, and a restore has to itself. */
const LOCK = 'breezyaim-library'
let db, last = new Uint8Array(0)

const done = request => new Promise((yes, no) => { request.onsuccess = () => yes(request.result); request.onerror = () => no(request.error) })
const table = mode => db.transaction('files', mode).objectStore('files')

export async function open() {
    const request = indexedDB.open('breezyaim', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('files')
    db = await done(request)
}

/** Wait until it is really stored, so a run that says it is saved is. */
function change(act) {
    return new Promise((yes, no) => {
        const t = db.transaction('files', 'readwrite')
        t.oncomplete = () => yes()
        t.onabort = () => no(t.error ?? new Error('The browser could not save'))
        act(t.objectStore('files'))
    })
}

export const store = (path, bytes) => change(t => t.put(bytes, path))
export const erase = path => change(t => t.delete(path))
/** All of it or nothing, as renaming a file does. */
const move = (path, to) => change(t => { t.get(path).onsuccess = e => { if (e.target.result !== undefined) { t.put(e.target.result, to); t.delete(path) } } })
export const read = path => done(table('readonly').get(path))
export const list = () => done(table('readonly').getAllKeys())

const text = bytes => new TextDecoder().decode(bytes)

// A zero-length scenario reference identifies a private library run.
const privateRun = bytes => bytes.length >= 8 && text(bytes.subarray(0, 3)) === 'BZY' && bytes[3] === 2 && bytes.subarray(4, 8).every(b => b === 0)

/** What a run says about itself. `src/replay.blood` describes where. `scene` is the ID of its scenario. */
export function about(bytes) {
    try {
        if (!privateRun(bytes)) return null
        bytes = bytes.subarray(8)
        if (text(bytes.subarray(0, 3)) !== 'AAT' || bytes[3] !== 1) return null
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), scene = Array.from(bytes.subarray(4, 14), b => b.toString(16).padStart(2, '0')).join('')
        return { score: bytes[46] & 2 ? view.getFloat64(47, true) : null, complete: !!(bytes[46] & 1), scene }
    } catch { return null }
}

/** Whether two files have the same bytes. */
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])

export const sceneOf = id => `${RUNS}scenarios/${id}.json`

/** What the scenario of a run is called. */
export async function titled(meta) {
    try { return JSON.parse(text(await read(sceneOf(meta.scene)))).base.name } catch { return 'Missing scenario' }
}

/** One file of a tar, padded to its blocks of 512 bytes. */
export function packed(name, bytes, seconds) {
    const head = new Uint8Array(512), put = (at, text) => head.set(new TextEncoder().encode(text), at)
    put(0, name)
    put(100, '0000644\0'); put(108, '0000000\0'); put(116, '0000000\0')
    put(124, `${bytes.length.toString(8).padStart(11, '0')}\0`)
    put(136, `${seconds.toString(8).padStart(11, '0')}\0`)
    put(148, '        0')
    put(257, 'ustar\x0000')
    put(148, `${head.reduce((a, b) => a + b).toString(8).padStart(6, '0')}\0 `)
    return [head, bytes, new Uint8Array(-bytes.length & 511)]
}

/** The files in a tar, one at a time, so that a large one is never in memory as a whole. */
async function* unpacked(tar) {
    const whole = reader(tar)
    for (let at = 0; at + 512 <= tar.size;) {
        const head = (await whole(at, 512)).slice(), word = (from, to) => text(head.subarray(from, to)).split('\0')[0], size = parseInt(word(124, 136), 8)
        if (!head[0] || !(size >= 0) || at + 512 + size > tar.size) return
        const from = at + 512
        // Folders and other things have no '0' here. Older tars leave it out for files.
        if (head[156] === 48 || head[156] === 0) yield { name: word(0, 100), size, bytes: async () => (await whole(from, size)).slice() }
        at = from + Math.ceil(size / 512) * 512
    }
}

async function* loose(list) {
    for (const file of list) {
        if (/\.tar$/i.test(file.name)) yield* unpacked(file)
        else yield { name: file.name, size: file.size, file, bytes: async () => new Uint8Array(await file.arrayBuffer()) }
    }
}

/** Larger files than any of these are something else, and stay unread. */
const MOST = 64 << 20

const LOGIN = /^\/aim\/online\/.*\.account$/

/** Runs from outside were never meant for the leaderboards, so if `run` could go up, only runs from now on count: `hold_uploads` in
 *  `src/restore.blood`. Returns the time in a run's ID that anything older is held back from, and whether that changed something. */
async function holdUploads(run) {
    const at = run.slice(0, 22), now = `${new Date().toISOString().replace(/[-:.Z]/g, '')}000Z`
    // From a computer whose clock was ahead.
    const since = at >= now ? `${at}+` : now
    let held = false
    for (const path of (await list()).filter(p => LOGIN.test(p))) {
        let choice
        try { choice = JSON.parse(text(await read(path))) } catch { continue }
        if (!choice?.login || choice.since && at < choice.since) continue
        await store(path, new TextEncoder().encode(JSON.stringify({ ...choice, since })))
        held = true
    }
    return { since, held }
}

/** Take runs and scenarios from outside, also out of a tar. The game imports scenarios and groups when it starts. A run needs the scenario it was
 *  played on, from `runs/scenarios`, and `alone` lists those without. What is here already stays: `had` counts runs that are the same, and
 *  `differ` lists other ones with the same name. `held` says that personal bests among them won't be uploaded by themselves. `later` has backups and shared replays, which `web/shelf.js` opens. */
export async function add(list) {
    const said = { runs: 0, had: 0, scenarios: 0, groups: 0, alone: [], differ: [], refused: [], later: [], held: false }
    let since = ''
    list = [...list]
    // The scenarios first, wherever they are, because the runs need them.
    for await (const { name: path, size, bytes, file } of loose(list)) {
        const name = path.split('/').pop()
        if (SCENE.test(name) && size <= MOST) { const id = sceneOf(name.slice(0, 20)); if (!await read(id)) await store(id, await bytes()) }
        else if (/\.json$/i.test(name) && size <= 8 << 20) { await store(`/aim/inbox/${name}`, await bytes()); said.scenarios++ }
        else if (file && /\.(breezybackup|zip)$/i.test(name)) said.later.push(file)
        else if (/\.breezy$/i.test(name) && size <= (NAME.test(name) ? MOST : 8 << 20)) {
            // A group is JSON, and a shared replay starts with BZY.
            const raw = await bytes()
            if (privateRun(raw) && NAME.test(name)) continue
            if (text(raw.subarray(0, 3)) === 'BZY') said.later.push(file ?? new File([raw], name))
            else if (size <= 2 << 20 && /^\s*\{/.test(text(raw.subarray(0, 64)))) { await store(`/aim/inbox/${name}`, raw); said.groups++ }
            else said.refused.push(name)
        }
        else said.refused.push(name)
    }
    for await (const { name: path, size, bytes } of loose(list)) {
        const name = path.split('/').pop()
        if (!NAME.test(name) || size > MOST) continue
        const raw = await bytes()
        if (!privateRun(raw)) continue
        const about_ = about(raw), mine = about_ && await read(RUNS + name)
        if (!about_) said.refused.push(name)
        else if (mine) { if (same(mine, raw)) said.had++; else said.differ.push(name) }
        else if (about_.scene && !await read(sceneOf(about_.scene))) said.alone.push(name)
        else {
            // Before the run can be found by something that uploads personal bests.
            if (name.slice(0, 22) >= since) { const now = await holdUploads(name); since = now.since; said.held ||= now.held }
            await store(RUNS + name, raw)
            said.runs++
        }
    }
    return said
}

// For the game, which asks for a file's size, makes room and then takes it with `aim_web_take`.
export const hold = bytes => (last = bytes).length
async function find(path) {
    const bytes = await read(path)
    if (!bytes) return -1
    return hold(bytes)
}
async function paths() {
    return hold(new TextEncoder().encode((await list()).join('\n')))
}

// Files as the game's code opens them: ones of the library, and ones from outside that the player picked or is about to download.

const WINDOW = 1 << 20
/** Read parts of a file. Most follow each other, so one read of the disk serves many. */
function reader(blob) {
    let from = 0, held = new Uint8Array(0)
    return async (at, size) => {
        if (at < from || at + size > from + held.length) {
            held = new Uint8Array(await blob.slice(at, at + Math.max(size, WINDOW)).arrayBuffer())
            from = at
        }
        return held.subarray(at - from, at - from + size)
    }
}

/** Collects a file of any size. The browser keeps large blobs on the disk, so only the end of it is in memory here. */
export function collector() {
    const parts = []
    let loose = [], held = 0, size = 0
    const settle = () => { if (loose.length) parts.push(new Blob(loose)); loose = []; held = 0 }
    return {
        get size() { return size },
        add(bytes) { loose.push(bytes); held += bytes.length; size += bytes.length; if (held >= 4 * WINDOW) settle() },
        /** The whole file. Fails if the disk was too full for some of it, which a blob only says when it is read. */
        async done() {
            settle()
            const blob = new Blob(parts, { type: 'application/octet-stream' })
            await blob.slice(-1).arrayBuffer()
            return blob
        },
    }
}

const OUTSIDE = '/outside/'
const KEPT = 0, NO_ROOM = 1, BROKEN = 2

/** What `PageFs` in `src/web.blood` asks the page for. `memory` has the code's memory, `outside` files by name, and `heard` how far it is. */
export function calls({ bytes, text }, outside = new Map(), heard = () => {}) {
    const opened = new Map()
    let next = 0
    const keep = file => { opened.set(++next, file); return next }
    const tell = async work => {
        try { await work; return KEPT } catch (e) { console.warn(e); return e?.name === 'QuotaExceededError' ? NO_ROOM : BROKEN }
    }
    return {
        aim_web_find: (at, n) => find(text(at, n)),
        aim_web_take: (at, n) => { bytes(at, n).set(last); last = new Uint8Array(0) },
        aim_web_paths: () => paths(),
        aim_web_store: (path, n, at, size) => tell(store(text(path, n), bytes(at, size).slice())),
        aim_web_erase(at, n) {
            const path = text(at, n)
            if (!path.startsWith(OUTSIDE)) return tell(erase(path))
            outside.delete(path)
            return KEPT
        },
        aim_web_move(at, n, to, m) {
            const path = text(at, n), name = text(to, m)
            if (!path.startsWith(OUTSIDE)) return tell(move(path, name))
            outside.set(name, outside.get(path))
            outside.delete(path)
            return KEPT
        },
        async aim_web_open(at, n) {
            const path = text(at, n)
            if (path.startsWith(OUTSIDE)) {
                const file = outside.get(path)
                if (!file) return -1
                if (file.add) return keep({ size: file.size })
                file.read ??= reader(file.blob)
                return keep({ size: file.blob.size, read: async (at, size) => { const part = await file.read(at, size); heard(size); return part } })
            }
            const all = await read(path)
            if (!all) return -1
            heard(1)
            return keep({ size: all.length, read: (at, size) => all.subarray(at, at + size) })
        },
        aim_web_length: id => opened.get(id).size,
        async aim_web_read(id, at, to, n) {
            try {
                const part = await opened.get(id).read(at, n >>> 0)
                bytes(to, part.length).set(part)
                return part.length
            } catch (e) { console.warn(e); return -1 }
        },
        aim_web_create(at, n) {
            const file = collector()
            outside.set(text(at, n), file)
            return keep(file)
        },
        aim_web_write: (id, at, n) => { opened.get(id).add(bytes(at, n).slice()) },
        aim_web_close: id => { opened.delete(id) },
    }
}
/** The calls among these that wait for the browser. */
export const WAITING = ['find', 'paths', 'store', 'erase', 'move', 'open', 'read']

/** Say that a game is open, for as long as this page is. False while a backup is being restored. */
export const playing = () => new Promise(tell => {
    if (!navigator.locks) return tell(true)
    navigator.locks.request(LOCK, { mode: 'shared', ifAvailable: true }, lock => { tell(!!lock); return lock && new Promise(() => {}) })
})

/** Do something while no game is open, because one would save its own settings and groups over what changes. */
export async function alone(work) {
    if (!navigator.locks) return work()
    try {
        // One that has just been left takes a moment to go.
        return await navigator.locks.request(LOCK, { signal: AbortSignal.timeout(3000) }, work)
    } catch (e) {
        if (e?.name !== 'TimeoutError') throw e
        throw new Error('BreezyAim is open in another tab, or restoring there. Close that tab, then try again', { cause: e })
    }
}

export { forget, pass, passed, practice } from './pass.js'

/** Ask the browser not to clear all this by itself, once there are runs to lose. Safari does that after a week without a visit. Firefox would put a
 *  question to the player, and only clears sites when the disk is nearly full, so leave it be. */
export async function settle() {
    try {
        if (/Firefox/.test(navigator.userAgent) || await navigator.storage.persisted()) return
        if ((await list()).some(path => path.startsWith(RUNS))) await navigator.storage.persist()
    } catch { /* It's only a request. */ }
}
