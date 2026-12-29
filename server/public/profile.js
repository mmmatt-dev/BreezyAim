const by = id => document.getElementById(id)
const entries = by('entries'), filters = by('filters'), find = by('find'), level = by('level'), order = by('order')

for (const time of document.querySelectorAll('time')) time.textContent = new Date(time.dateTime).toLocaleDateString(undefined, { dateStyle: 'medium' })

const ORDERS = {
    rank: (a, b) => a.rank - b.rank || ORDERS.name(a, b),
    at: (a, b) => b.at - a.at,
    name: (a, b) => a.name.localeCompare(b.name),
}

function show() {
    const wanted = find.value.trim().toLowerCase(), rows = [...entries.rows]
    for (const row of rows) row.hidden = !row.dataset.name.toLowerCase().includes(wanted) || level.value && row.dataset.level !== level.value
    entries.append(...rows.sort((a, b) => ORDERS[order.value](a.dataset, b.dataset)))
    by('table').hidden = by('help').hidden = rows.every(row => row.hidden)
    by('none').hidden = !by('table').hidden
}

if (entries?.rows.length > 1) {
    filters.hidden = false
    level.hidden = level.options.length < 3
    filters.addEventListener('input', show)
    filters.addEventListener('submit', event => event.preventDefault())
    // Browsers put back what was chosen when the player returns from a replay, some of them only after this has run.
    addEventListener('pageshow', show)
}
