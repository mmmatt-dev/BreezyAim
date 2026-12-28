const pick = document.getElementById('board'), status = document.getElementById('status'), table = document.getElementById('table'), entries = document.getElementById('entries'), help = document.getElementById('help')
let latest = 0

async function get(path) {
    const answer = await fetch(path)
    const value = await answer.json()
    if (!answer.ok) throw new Error(value.error)
    return value
}

const say = text => { status.textContent = text; status.hidden = !text }

async function show(id) {
    const turn = ++latest
    table.hidden = help.hidden = true
    say('Loading…')
    try {
        const board = await get(`/api/boards/${encodeURIComponent(id)}`)
        // Another scenario may have been picked since.
        if (turn !== latest) return
        entries.replaceChildren(...board.entries.map(e => {
            const row = document.createElement('tr')
            const score = board.unit === 'percent' ? `${e.score.toFixed(2)}%` : e.score.toLocaleString()
            const cells = [e.rank, e.player, score, new Date(e.at).toLocaleDateString()].map(text => Object.assign(document.createElement('td'), { textContent: text }))
            const watch = document.createElement('td')
            watch.append(Object.assign(document.createElement('a'), { textContent: 'Watch', href: `breezyaim://replay/${e.run}`, ariaLabel: `Watch ${e.player}’s replay` }))
            row.append(...cells, watch)
            return row
        }))
        table.hidden = help.hidden = !board.entries.length
        say(board.entries.length ? '' : 'No runs yet. Yours could be the first.')
    } catch (error) { if (turn === latest) say(`Couldn’t load the leaderboard. ${error.message}`) }
}

pick.addEventListener('change', () => { location.hash = pick.value })
addEventListener('hashchange', () => { pick.value = location.hash.slice(1); if (pick.value) show(pick.value) })
try {
    const boards = await get('/api/boards')
    pick.replaceChildren(...boards.map(b => new Option(b.name, b.id)))
    if (boards.length) {
        pick.disabled = false
        const wanted = location.hash.slice(1)
        pick.value = boards.some(b => b.id === wanted) ? wanted : boards[0].id
        show(pick.value)
    } else say('There are no leaderboards yet.')
} catch (error) { say(`Couldn’t load the leaderboards. ${error.message}`) }
