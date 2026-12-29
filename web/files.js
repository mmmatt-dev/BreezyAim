// The player's files, in IndexedDB by path. The game sees the same folders as on a desktop, under /aim.
export const RUNS = '/aim/runs/'
const SCENE = /^[0-9a-f]{20}\.json$/
const NAME = /^\d{8}T\d{12}Z-[0-9a-f]{6}\.aat$/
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
export const read = path => done(table('readonly').get(path))
export const list = () => done(table('readonly').getAllKeys())

const text = bytes => new TextDecoder().decode(bytes)

/** What a run says about itself. `src/replay.blood` describes where. `scene` is the ID of its scenario, which older files hold themselves. */
export function about(bytes) {
    try {
        if (bytes[0] === 123) {
            const line = JSON.parse(text(bytes.subarray(0, bytes.indexOf(10))))
            return { score: line.kind === 'player' ? line.summary.score_pct : null, complete: line.complete, name: line.config.base.name }
        }
        if (text(bytes.subarray(0, 3)) !== 'AAT' || bytes[3] !== 1) return null
        const view = new DataView(bytes.buffer, bytes.byteOffset), scene = Array.from(bytes.subarray(4, 14), b => b.toString(16).padStart(2, '0')).join('')
        return { score: bytes[46] & 2 ? view.getFloat64(47, true) : null, complete: !!(bytes[46] & 1), scene }
    } catch { return null }
}

export const sceneOf = id => `${RUNS}scenarios/${id}.json`

/** What the scenario of a run is called. */
export async function titled(meta) {
    if (!meta.scene) return meta.name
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

function* unpacked(tar) {
    for (let at = 0; at + 512 <= tar.length && tar[at];) {
        const word = (from, to) => text(tar.subarray(at + from, at + to)).split('\0')[0], size = parseInt(word(124, 136), 8)
        if (!(size >= 0)) return
        // Folders and other things have no '0' here. Older tars leave it out for files.
        if (tar[at + 156] === 48 || tar[at + 156] === 0) yield { name: word(0, 100), bytes: tar.slice(at + 512, at + 512 + size) }
        at += 512 + Math.ceil(size / 512) * 512
    }
}

/** Take runs and scenarios from outside, also out of a tar. The game imports scenarios and groups when it starts. A run needs the scenario it was
 *  played on, from `runs/scenarios`, and `alone` lists those without. */
export async function add(list) {
    const said = { runs: 0, scenarios: 0, groups: 0, alone: [], refused: [] }, all = [], runs = []
    for (const file of list) {
        const bytes = new Uint8Array(await file.arrayBuffer())
        if (/\.tar$/i.test(file.name)) all.push(...unpacked(bytes)); else all.push({ name: file.name, bytes })
    }
    for (const { name: path, bytes } of all) {
        const name = path.split('/').pop()
        if (SCENE.test(name)) await store(sceneOf(name.slice(0, 20)), bytes)
        else if (/\.json$/i.test(name) && bytes.length <= 8 << 20) { await store(`/aim/inbox/${name}`, bytes); said.scenarios++ }
        // A group is JSON. A shared replay ends the same, and only the desktop game opens those.
        else if (/\.breezy$/i.test(name) && bytes.length <= 2 << 20 && /^\s*\{/.test(text(bytes.subarray(0, 64)))) { await store(`/aim/inbox/${name}`, bytes); said.groups++ }
        else if (NAME.test(name) && about(bytes)) runs.push({ name, bytes })
        else said.refused.push(name)
    }
    for (const { name, bytes } of runs) {
        const { scene } = about(bytes)
        if (scene && !await read(sceneOf(scene))) { said.alone.push(name); continue }
        await store(RUNS + name, bytes)
        said.runs++
    }
    return said
}

// For the game, which asks for a file's size, makes room and then takes it.
export const held = () => last
export const hold = bytes => (last = bytes).length
export async function find(path) {
    const bytes = await read(path)
    if (!bytes) return -1
    return hold(bytes)
}
export async function paths() {
    return hold(new TextEncoder().encode((await list()).join('\n')))
}
