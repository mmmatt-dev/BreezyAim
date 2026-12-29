// Leaderboards used to be on this page, so links to one of them still arrive here.
if (/^#[0-9a-f]+$/.test(location.hash)) location.replace(`/leaderboards${location.hash}`)

const by = id => document.getElementById(id)
const watch = by('watch'), about = by('about')

// The viewer runs the game's own simulation. None of it loads until somebody wants to watch.
watch.addEventListener('click', async () => {
    watch.disabled = true
    about.textContent = 'Loading the replay…'
    try {
        await import('/replay/viewer.js')
        const viewer = document.createElement('breezy-replay')
        viewer.setAttribute('fill', '')
        // The picture stays until there is something to show instead.
        viewer.hidden = true
        const ready = new Promise((yes, no) => { viewer.addEventListener('ready', yes); viewer.addEventListener('problem', e => no(e.detail)) })
        viewer.setAttribute('src', '/img/snapglide.breezy')
        by('screen').append(viewer)
        await ready
        by('screen').replaceChildren(viewer)
        viewer.hidden = false
        viewer.play()
        about.textContent = 'This is the game’s own replay viewer, and it works with any .breezy file.'
    } catch (error) {
        console.error(error)
        by('screen').querySelector('breezy-replay')?.remove()
        watch.disabled = false
        about.textContent = 'Couldn’t load the replay. Check your connection, then try again.'
    }
})

/** Three target paths: the same seed twice, then a new one. */
{
    const sweep = seed => {
        const random = () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2 ** 32 }
        let x = 150, y = 0, way = 1, d = ''
        while (x < 690) { const wide = 24 + random() * 46, to = way * (8 + random() * 18); d += `${d ? '' : `M${x} ${y}`}C${x + wide / 2} ${y} ${x + wide / 2} ${to} ${x + wide} ${to}`; x += wide; y = to; way = -way }
        return d
    }
    by('paths').innerHTML = [['First try', 5, '#3df27a'], ['Same seed', 5, '#3df27a'], ['New seed', 12, '#ff5c9a']].map(([name, seed, colour], i) =>
        `<g transform="translate(0 ${35 + i * 70})"><text y="6" fill="#fff" font-size="20">${name}</text><path d="${sweep(seed)}" fill="none" stroke="${colour}" stroke-width="4" stroke-linecap="round"/></g>`).join('')
}
