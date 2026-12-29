// The files page: take runs out of the browser, and put runs and scenarios in.
import * as files from './files.js'

const RUNS = files.RUNS
const by = id => document.getElementById(id)
// On the website the game is in a folder of its own. Alone on this computer there is nothing above it.
by('site').hidden = !location.pathname.startsWith('/play/')

function save(name, parts) {
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob(parts)), download: name })
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

/** Runs with the scenarios they were played on, as `runs` has them on a desktop. */
async function pack(name, paths) {
    const parts = [], now = Math.floor(Date.now() / 1000), scenes = new Set()
    for (const path of paths) {
        const bytes = await files.read(path), scene = files.about(bytes)?.scene
        if (scene) scenes.add(files.sceneOf(scene))
        parts.push(...files.packed(path.slice(RUNS.length), bytes, now))
    }
    for (const path of scenes) {
        const bytes = await files.read(path)
        if (bytes) parts.push(...files.packed(path.slice(RUNS.length), bytes, now))
    }
    save(name, [...parts, new Uint8Array(1024)])
}

async function show() {
    const names = (await files.list()).filter(p => p.startsWith(RUNS) && p.endsWith('.aat')).sort().reverse()
    by('all').disabled = !names.length
    by('runs').hidden = !names.length
    const rows = []
    // Enough to find a recent one. The button has them all.
    for (const path of names.slice(0, 100)) {
        const bytes = await files.read(path), meta = files.about(bytes)
        if (!meta) continue
        const row = document.createElement('tr'), t = path.slice(RUNS.length)
        const when = new Date(`${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(9, 11)}:${t.slice(11, 13)}:${t.slice(13, 15)}Z`)
        const score = typeof meta.score !== 'number' ? 'No score' : `${meta.score.toFixed(2)}%${meta.complete ? '' : ', left early'}`
        for (const words of [when.toLocaleString(), await files.titled(meta), score]) row.append(Object.assign(document.createElement('td'), { textContent: words }))
        const link = Object.assign(document.createElement('a'), { href: '#', textContent: 'Download', onclick: e => { e.preventDefault(); pack(`${t.slice(0, -4)}.tar`, [path]) } })
        row.append(document.createElement('td'))
        row.lastChild.append(link)
        rows.push(row)
    }
    by('runs').tBodies[0].replaceChildren(...rows)
}

by('all').onclick = async () => pack('breezyaim-runs.tar', (await files.list()).filter(p => p.startsWith(RUNS) && p.endsWith('.aat')))

async function add(list) {
    const { runs, scenarios, groups, alone, refused } = await files.add(list)
    const said = []
    if (runs) said.push(`Added ${runs} run${runs > 1 ? 's' : ''}.`)
    if (scenarios) said.push(`${scenarios} scenario${scenarios > 1 ? 's' : ''} will be in the list when you press Play, if the game can play ${scenarios > 1 ? 'them' : 'it'}.`)
    if (groups) said.push(`Press Play to add the group${groups > 1 ? 's' : ''}.`)
    if (alone.length) said.push(`Add ${alone.join(', ')} together with the scenario file from runs/scenarios.`)
    if (refused.length) said.push(`Couldn't use ${refused.join(', ')}.`)
    by('said').textContent = said.join(' ')
    await show()
}
by('add').onclick = () => by('pick').click()
by('pick').onchange = () => add(by('pick').files)
addEventListener('dragover', e => e.preventDefault())
addEventListener('drop', e => { e.preventDefault(); add(e.dataTransfer.files) })

await files.open()
await show()
