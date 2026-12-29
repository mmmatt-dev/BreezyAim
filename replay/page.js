// The page around the replay viewer: files, drag and drop, and links to a run and a moment in it.
import { MOST_BYTES } from './engine.js'
import { seconds } from './viewer.js'

const by = id => document.getElementById(id)
const viewer = by('viewer'), welcome = by('welcome'), problem = by('problem'), file = by('file'), drop = by('drop')
const asked = new URLSearchParams(location.search), run = asked.get('run'), src = asked.get('src'), start = seconds(asked.get('t'))

function show(watching) {
    welcome.hidden = watching
    viewer.hidden = !watching
    document.body.classList.toggle('watching', watching)
}

function refuse(text) {
    if (!viewer.hidden && viewer.about) viewer.pause()
    show(false)
    problem.textContent = text
    problem.hidden = false
}

async function take(chosen) {
    if (!chosen) return
    if (/\.aat$/i.test(chosen.name)) return refuse('This run comes without its scenario. Choose Share replay in the game to save it as a .breezy file.')
    if (chosen.size > MOST_BYTES) return refuse('This file is too large to be a replay.')
    try {
        const bytes = new Uint8Array(await chosen.arrayBuffer())
        viewer.removeAttribute('start')
        show(true)
        await viewer.open(bytes)
        // The address was about another replay.
        history.replaceState(null, '', location.pathname)
    } catch (error) { refuse(`Couldn’t open ${chosen.name}. ${error.message}.`) }
}

viewer.addEventListener('ready', ({ detail }) => { document.title = `${detail.scenario} replay ${detail.host ? `from ${detail.host}` : '| BreezyAim'}` })
viewer.addEventListener('problem', () => { document.title = 'Watch a replay | BreezyAim' })
for (const id of ['choose', 'other']) by(id).addEventListener('click', () => file.click())
file.addEventListener('change', () => { take(file.files[0]); file.value = '' })

const carries = e => e.dataTransfer?.types.includes('Files')
addEventListener('dragover', e => { if (carries(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; drop.hidden = false } })
addEventListener('dragleave', e => { if (!e.relatedTarget) drop.hidden = true })
addEventListener('drop', e => { if (carries(e)) { e.preventDefault(); drop.hidden = true; take(e.dataTransfer.files[0]) } })

/** A replay on any site, as long as nobody between can change it. */
function hosted(address) {
    if (!URL.canParse(address)) return
    const { protocol, origin, username, password, href } = new URL(address)
    if ((protocol === 'https:' || origin === location.origin) && !username && !password) return href
}

if (run !== null || src !== null) {
    const address = run === null && hosted(src)
    if (start) viewer.setAttribute('start', start)
    if (run === null && !address) refuse('This link is not to a replay. The address of the file has to start with https://.')
    else {
        show(true)
        viewer.setAttribute(address ? 'src' : 'run', address || run || 'none')
    }
}
