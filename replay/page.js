// The page around the replay viewer: files, drag and drop, links to a run and a moment in it, and what to do with a run.
import { MOST_BYTES } from './engine.js'
import { pass, practice } from './pass.js'
import { seconds } from './viewer.js'

const by = id => document.getElementById(id)
const viewer = by('viewer'), welcome = by('welcome'), problem = by('problem'), file = by('file'), drop = by('drop')
const details = by('run')
const asked = new URLSearchParams(location.search), [, named = null] = location.pathname.match(/\/replay\/([^/.]+)$/) ?? []
/** `/replay/RUN` is a run's page. A server without those can take `?run=RUN`. */
const run = named ?? asked.get('run'), src = asked.get('src'), start = seconds(asked.get('t'))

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
    details.hidden = true
    if (/\.aat$/i.test(chosen.name)) return refuse('This run comes without its scenario. Choose Share replay in the game to save it as a .breezy file.')
    if (chosen.size > MOST_BYTES) return refuse('This file is too large to be a replay.')
    try {
        const bytes = new Uint8Array(await chosen.arrayBuffer())
        viewer.removeAttribute('start')
        show(true)
        await viewer.open(bytes)
        // The address was about another replay.
        history.replaceState(null, '', new URL('./', import.meta.url).pathname)
    } catch (error) { refuse(`Couldn’t open ${chosen.name}. ${error.message}.`) }
}

viewer.addEventListener('ready', ({ detail }) => { if (!detail.run || !by('board').textContent) document.title = `${detail.scenario} replay ${detail.host ? `from ${detail.host}` : '| BreezyAim'}` })
viewer.addEventListener('problem', ({ detail: { status, replaced, unreadable } }) => {
    document.title = 'Watch a replay | BreezyAim'
    details.hidden = true
    by('instead').hidden = !replaced && !(unreadable && run)
    if (replaced) Object.assign(by('instead'), { href: `./${replaced.best.run}`, textContent: `Watch their best, ${shown(replaced.best.score, replaced.unit)}` })
    // The desktop game may be newer than this page, or the other way round.
    else if (unreadable && run) Object.assign(by('instead'), { href: `breezyaim://replay/${run}`, textContent: 'Open in app' })
    // A new try can only help if the server couldn't answer.
    by('retry').hidden = unreadable || !run && !src || !!status && status < 500 && status !== 429 || !!run && !/^[0-9a-f]{32}$/.test(run)
    by('boards').href = replaced ? `/leaderboards#${replaced.board}` : '/leaderboards'
})
by('retry').addEventListener('click', () => location.reload())

const shown = (score, unit) => unit === 'percent' ? `${score.toFixed(2)}%` : `${score.toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3 })} points`

/** Where to play what a run was played on. A file has no `run`. */
function lead(run) {
    const go = () => {
        const same = by('same').checked
        by('play-app').href = `breezyaim://play/${run}${same ? '/same-seed' : ''}`
        by('play-web').href = run ? `/play/?run=${run}${same ? '&seed=same' : ''}` : `/play/${practice(same)}`
    }
    by('same').onchange = go
    go()
}

viewer.addEventListener('details', ({ detail: a }) => {
    const score = shown(a.score, a.unit)
    document.title = `${a.player}: ${score} on ${a.scenario} | BreezyAim`
    by('final').textContent = score
    Object.assign(by('board'), { href: `/leaderboards#${a.board}`, textContent: `${a.scenario} leaderboard` })
    by('place').textContent = a.rank ? `#${a.rank}` : ''
    Object.assign(by('when'), { dateTime: new Date(a.at).toISOString(), textContent: new Date(a.at).toLocaleDateString(undefined, { dateStyle: 'medium' }) })
    by('beaten').hidden = !a.best
    if (a.best) Object.assign(by('best'), { href: `./${a.best.run}`, textContent: `${shown(a.best.score, a.unit)}, #${a.best.rank}` })
    lead(a.run)
    details.hidden = !viewer.about
})
viewer.addEventListener('ready', ({ detail }) => {
    by('hint').textContent = ''
    details.classList.toggle('file', !detail.run)
    by('about').hidden = by('play-app').hidden = !detail.run
    if (detail.run) { details.hidden = !by('board').textContent; return }
    lead('')
    // A link can't name a file on this computer.
    by('hint').textContent = 'To play it in the desktop game, open the file there.'
    details.hidden = !viewer.file().length
})
by('play-web').addEventListener('click', async e => {
    if (viewer.run) return
    // The file goes to the game through this browser's own storage, not over the network.
    e.preventDefault()
    viewer.pause()
    try { await pass(new Blob([viewer.file()])) } catch (error) {
        console.warn(error)
        by('hint').textContent = 'This browser could not pass the replay to the game.'
        return
    }
    location.href = by('play-web').href
})
by('play-app').addEventListener('click', () => {
    viewer.pause()
    by('hint').replaceChildren('This needs the newest desktop game. ', Object.assign(document.createElement('a'), { href: '/download', textContent: 'Get it' }))
})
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
