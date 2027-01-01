// Files on their way from one of our pages to another: what was dropped on the game for the files page to open, or a replay to play in the game. In a
// database of its own, so that it is never part of the library. The replay viewer has a copy of this.
async function passing(act) {
    const request = indexedDB.open('breezyaim-dropped', 1), done = it => new Promise((yes, no) => { it.onsuccess = () => yes(it.result); it.onerror = () => no(it.error) })
    request.onupgradeneeded = () => request.result.createObjectStore('files')
    const own = await done(request)
    try { return await done(act(own.transaction('files', 'readwrite').objectStore('files'))) } finally { own.close() }
}
export const pass = file => passing(t => t.put(file, 'dropped'))
export const passed = () => passing(t => t.get('dropped'))
export const forget = () => passing(t => t.delete('dropped'))
/** Where the game plays what was passed to it. */
export const practice = same => `#replay${same ? '-same-seed' : ''}`
