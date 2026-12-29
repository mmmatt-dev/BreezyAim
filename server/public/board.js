const by = id => document.getElementById(id)
const types = by('types'), levels = by('levels'), name = by('name'), status = by('status'), empty = by('empty'), table = by('table'), entries = by('entries'), help = by('help')
const search = by('search'), find = by('find'), none = by('none'), copied = by('copied')

/** As in the game's scenario list. A name without a level is the Normal one. */
const LEVELS = ['Novice', 'Easy', 'Normal', 'Hard']
/** Our own scenarios come first, in the game's order. Any others follow by name. */
const ABOUT = {
    Snapglide: 'Snap back after each turn.',
    Swiftglide: 'Stay with a fast ball.',
    Slowglide: 'Follow a small, slow ball.',
}

/** With more scenarios than this, the picker is compact, scrolls by itself and has a search. */
const FEW = 6

const make = (tag, set, ...inside) => { const it = Object.assign(document.createElement(tag), set); it.append(...inside); return it }
const say = text => { status.textContent = text; status.hidden = !text }

async function get(path) {
    const answer = await fetch(path)
    const value = await answer.json()
    if (!answer.ok) throw new Error(value.error)
    return value
}

/** Boards by type, each with its level. The newest of several with one name keeps the plain label. */
function sort(boards) {
    const found = new Map()
    for (const board of boards) {
        const level = LEVELS.find(l => board.name.endsWith(` ${l}`)) ?? 'Normal'
        const type = board.name.endsWith(` ${level}`) ? board.name.slice(0, -level.length - 1) : board.name
        if (!found.has(type)) found.set(type, [])
        const group = found.get(type), taken = label => group.some(b => b.label === label)
        let label = level
        const newest = group.find(b => b.label === level)
        if (newest && newest.duration_ms !== board.duration_ms) label = `${level} ${board.duration_ms / 1000}s`
        for (let n = 2, plain = label; taken(label); n++) label = `${plain} (${n})`
        group.push({ ...board, type, level, label, title: label === level ? board.name : `${type} ${label}` })
    }
    for (const group of found.values()) group.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level))
    const known = Object.keys(ABOUT), place = type => known.includes(type) ? known.indexOf(type) : known.length
    return new Map([...found].sort(([a], [b]) => place(a) - place(b) || a.localeCompare(b)))
}

const mark = (link, on) => on ? link.setAttribute('aria-current', 'true') : link.removeAttribute('aria-current')
const atLevel = (group, level) => group.find(b => b.level === level) ?? group.find(b => b.level === 'Normal') ?? group[0]

let sorted, latest = 0, shownType

/** Links stay in place while they are used, so the keyboard's focus does too. */
function choose(board) {
    const group = sorted.get(board.type)
    for (const link of types.children) {
        mark(link, link.dataset.type === board.type)
        // Another scenario opens at the same difficulty.
        link.href = `#${link.dataset.type === board.type ? board.id : atLevel(sorted.get(link.dataset.type), board.level).id}`
    }
    // Only the picker scrolls, not the page.
    const picked = [...types.children].find(link => link.dataset.type === board.type), top = picked.offsetTop, bottom = top + picked.offsetHeight
    if (top < types.scrollTop || bottom > types.scrollTop + types.clientHeight) types.scrollTop = top - (types.clientHeight - picked.offsetHeight) / 2
    if (shownType !== board.type) levels.replaceChildren(...group.map(b => make('a', { href: `#${b.id}` }, b.label)))
    shownType = board.type
    levels.hidden = group.length < 2
    group.forEach((b, i) => mark(levels.children[i], b === board))
    name.textContent = board.title
    name.hidden = false
    document.title = `${board.title} leaderboard | BreezyAim`
}

function row(entry, unit) {
    const score = unit === 'percent' ? `${entry.score.toFixed(2)}%` : entry.score.toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3 })
    const rank = make('span', { className: 'rank' }, entry.rank)
    rank.dataset.rank = entry.rank
    return make('tr', {},
        make('td', {}, rank), make('td', {}, entry.player), make('td', { className: 'score' }, score),
        make('td', { className: 'date' }, new Date(entry.at).toLocaleDateString(undefined, { dateStyle: 'medium' })),
        make('td', {},
            make('a', { className: 'button', href: `/replay/${entry.run}`, ariaLabel: `Watch ${entry.player}’s replay in the browser` }, 'Watch'),
            make('a', { className: 'button plain', href: `breezyaim://replay/${entry.run}`, ariaLabel: `Open ${entry.player}’s replay in the app` }, 'Open in app'),
            make('button', { className: 'plain', type: 'button', onclick: event => copy(event.target, entry), ariaLabel: `Copy a link to ${entry.player}’s replay` }, 'Copy link')))
}

async function copy(button, entry) {
    const link = `${location.origin}/replay/${entry.run}`
    try { await navigator.clipboard.writeText(link) } catch { return void prompt('Copy this link', link) }
    button.textContent = 'Copied'
    copied.textContent = `Copied a link to ${entry.player}’s replay`
    setTimeout(() => { button.textContent = 'Copy link'; copied.textContent = '' }, 2000)
}

async function show(board) {
    const turn = ++latest
    choose(board)
    // The last table stays, dimmed, so the page doesn't jump about while the next one loads.
    table.ariaBusy = 'true'
    empty.hidden = true
    say(table.hidden ? 'Loading…' : '')
    try {
        const { unit, entries: runs } = await get(`/api/boards/${board.id}`)
        // Another scenario may have been picked since.
        if (turn !== latest) return
        entries.replaceChildren(...runs.map(e => row(e, unit)))
        table.hidden = help.hidden = !runs.length
        empty.hidden = !!runs.length
        say('')
    } catch (error) {
        if (turn !== latest) return
        table.hidden = help.hidden = true
        say(`Couldn’t load the leaderboard. ${error.message}`)
    }
    table.ariaBusy = 'false'
}

function filter() {
    const wanted = find.value.trim().toLowerCase()
    for (const link of types.children) link.hidden = !link.dataset.type.toLowerCase().includes(wanted)
    none.hidden = [...types.children].some(link => !link.hidden)
}

/** The board in the address, or the first type's Normal one. */
function open() {
    const all = [...sorted.values()], id = location.hash.slice(1)
    show(all.flat().find(b => b.id === id) ?? atLevel(all[0], 'Normal'))
}

try {
    sorted = sort(await get('/api/boards'))
    if (sorted.size) {
        types.replaceChildren(...[...sorted.keys()].map(type => {
            const link = make('a', {}, make('strong', {}, type), ...ABOUT[type] ? [make('span', {}, ABOUT[type])] : [])
            link.dataset.type = type
            return link
        }))
        search.hidden = sorted.size <= FEW
        types.classList.toggle('many', sorted.size > FEW)
        find.addEventListener('input', filter)
        // Enter opens the first match.
        search.addEventListener('submit', event => { event.preventDefault(); if (find.value.trim()) [...types.children].find(link => !link.hidden)?.click() })
        addEventListener('hashchange', open)
        open()
    } else say('There are no leaderboards yet.')
} catch (error) { say(`Couldn’t load the leaderboards. ${error.message}`) }
