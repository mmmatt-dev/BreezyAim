// Leaderboards used to be on this page, so links to one of them still arrive here.
if (/^#[0-9a-f]+$/.test(location.hash)) location.replace(`/leaderboards${location.hash}`)

const by = id => document.getElementById(id)
const canvas = by('arena'), stage = by('stage'), seek = by('seek'), play = by('play'), slow = by('slow')
const draw = canvas.getContext('2d')
const SPEEDS = [.1, .25, 1], ZOOM = 1700, RADIUS = .0157, TRAIL = 400
const still = matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * run.bin has ten seconds of the run that comes with the game, one sample each millisecond: where the player aimed and where the
 * target was, sideways and up, in 1/200 of a degree. It starts with four 32-bit numbers, then has the change of each in a byte,
 * then a bit for each sample that says whether the player was on target.
 */
const bytes = await (await fetch('/img/run.bin')).arrayBuffer()
const COUNT = 10_000, END = COUNT - 1, view = new DataView(bytes), path = new Float32Array(COUNT * 4), on = new Uint8Array(COUNT)
{
    const at = [0, 4, 8, 12].map(i => view.getInt32(i, true))
    for (let i = 0; i < COUNT; i++) {
        for (let k = 0; k < 4; k++) {
            if (i) at[k] += view.getInt8(16 + (i - 1) * 4 + k)
            path[i * 4 + k] = at[k] / 200 * Math.PI / 180
        }
        on[i] = view.getUint8(16 + (COUNT - 1) * 4 + (i >> 3)) >> (i & 7) & 1
    }
}
/** One of the four angles at any time in between samples, so slow motion has as many different frames as the screen can show. */
const angle = (ms, k) => { const i = Math.min(Math.floor(ms), COUNT - 2), part = ms - i; return path[i * 4 + k] * (1 - part) + path[i * 4 + 4 + k] * part }

let now = 0, speed = 0, playing = !still, last = 0, marked = 0, seen = true, frame = 0

function paint() {
    const box = canvas.getBoundingClientRect(), place = stage.getBoundingClientRect(), dots = Math.min(devicePixelRatio, 2)
    const wide = Math.round(box.width * dots), high = Math.round(box.height * dots)
    if (canvas.width !== wide || canvas.height !== high) { canvas.width = wide; canvas.height = high }
    draw.setTransform(dots, 0, 0, dots, 0, 0)
    draw.fillStyle = '#101b28'
    draw.fillRect(0, 0, box.width, box.height)
    const x = place.left - box.left + place.width / 2, y = place.top - box.top + place.height * .36, zoom = ZOOM
    const yaw = angle(now, 0), pitch = angle(now, 1)
    const sinY = Math.sin(yaw), cosY = Math.cos(yaw), sinP = Math.sin(pitch), cosP = Math.cos(pitch)
    const turn = ([a, b, c]) => { const side = a * cosY - c * sinY, deep = a * sinY + c * cosY; return [side, b * cosP - deep * sinP, b * sinP + deep * cosP] }
    const line = (from, to) => {
        let a = turn(from), b = turn(to)
        if (a[2] < .1 && b[2] < .1) return
        if (a[2] < b[2]) [a, b] = [b, a]
        if (b[2] < .1) { const t = (a[2] - .1) / (a[2] - b[2]); b = a.map((v, i) => v + (b[i] - v) * t) }
        draw.moveTo(x + a[0] / a[2] * zoom, y - a[1] / a[2] * zoom)
        draw.lineTo(x + b[0] / b[2] * zoom, y - b[1] / b[2] * zoom)
    }
    const towards = (yaw, pitch) => [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)]
    // The room: 24 wide, 10 high, with the far wall 14 away.
    const W = 12, LOW = -4, HIGH = 6, FAR = 14
    draw.lineWidth = 1
    draw.strokeStyle = '#24384a'
    draw.beginPath()
    for (let i = -W; i <= W; i++) { line([i, LOW, FAR], [i, HIGH, FAR]); line([i, LOW, 0], [i, LOW, FAR]); line([i, HIGH, 0], [i, HIGH, FAR]) }
    for (let i = LOW; i <= HIGH; i++) { line([-W, i, FAR], [W, i, FAR]); line([-W, i, 0], [-W, i, FAR]); line([W, i, 0], [W, i, FAR]) }
    for (let i = 0; i < FAR; i++) for (const h of [LOW, HIGH]) line([-W, h, i], [W, h, i])
    for (let i = 0; i < FAR; i++) for (const s of [-W, W]) line([s, LOW, i], [s, HIGH, i])
    draw.stroke()
    draw.strokeStyle = '#4b7590'
    draw.beginPath()
    for (const h of [LOW, HIGH]) { line([-W, h, FAR], [W, h, FAR]); for (const s of [-W, W]) line([s, h, 0], [s, h, FAR]) }
    for (const s of [-W, W]) line([s, LOW, FAR], [s, HIGH, FAR])
    draw.stroke()

    // Where the player just aimed, as the game's Mouse path shows it.
    draw.strokeStyle = '#ffd84d'
    draw.lineWidth = 3
    draw.lineJoin = 'round'
    draw.beginPath()
    for (let ms = Math.max(0, now - TRAIL); ms < now; ms += 4) line(towards(angle(ms, 0), angle(ms, 1)), towards(angle(Math.min(ms + 4, now), 0), angle(Math.min(ms + 4, now), 1)))
    draw.stroke()

    const [a, b, c] = turn(towards(angle(now, 2), angle(now, 3)))
    if (c > .1) {
        const bx = x + a / c * zoom, by = y - b / c * zoom, r = RADIUS * zoom
        const light = draw.createRadialGradient(bx - r * .35, by - r * .4, r * .1, bx, by, r)
        for (const [stop, colour] of on[Math.floor(now)] ? [[0, '#e4f1ff'], [.5, '#5caaff'], [1, '#27609f']] : [[0, '#fff'], [.5, '#d3e6ec'], [1, '#6d838c']]) light.addColorStop(stop, colour)
        draw.fillStyle = light
        draw.beginPath()
        draw.arc(bx, by, r, 0, 7)
        draw.fill()
    }
    // The game's Small + crosshair as it comes: green, 3 thick with arms of 3, and a black edge. It starts on a whole pixel, as there.
    const whole = at => Math.floor((at - 1.5) * dots) / dots + 1.5, midX = whole(x), midY = whole(y)
    for (const [edge, colour] of [[1, '#17141f'], [0, '#0f0']]) {
        const long = 4.5 + edge, thin = 1.5 + edge
        draw.fillStyle = colour
        draw.fillRect(midX - long, midY - thin, long * 2, thin * 2)
        draw.fillRect(midX - thin, midY - long, thin * 2, long * 2)
    }
}

/** Move the slider to where the replay is. The browser lays out and repaints the panel each time, so not on every frame. */
function mark() {
    marked = last
    seek.value = now
    seek.setAttribute('aria-valuetext', `${(now / 1000).toFixed(1)} seconds`)
}
function tick(time) {
    frame = 0
    if (!playing) return
    // About 60 frames a second is plenty here. Leaving out whole refreshes keeps them even on any screen: 60 at 240 Hz, 72 at 144 Hz.
    if (time - last >= 13) {
        now = Math.min(now + Math.min(time - last, 100) * SPEEDS[speed], END)
        last = time
        if (now === END) turnOn(false)
        else if (time - marked >= 100) mark()
        paint()
    }
    wake()
}
/** Ask for the next frame, unless nobody would see it move. */
function wake() { if (!frame && seen && playing) frame = requestAnimationFrame(tick) }

function turnOn(yes) {
    playing = yes
    play.textContent = yes ? 'Pause' : 'Play'
    last = performance.now()
    mark()
    wake()
}
play.addEventListener('click', () => { if (now === END) now = 0; turnOn(!playing) })
slow.addEventListener('click', () => { speed = (speed + 1) % SPEEDS.length; slow.textContent = `${SPEEDS[speed]}×` })
seek.addEventListener('input', () => { now = seek.valueAsNumber; turnOn(false); paint() })

const stops = []
for (let from = 0; from < COUNT;) {
    let to = from
    while (to < COUNT && on[to] === on[from]) to++
    stops.push(`${on[from] ? '#5caaff' : '#ff5c9a'} ${from / COUNT * 100}% ${to / COUNT * 100}%`)
    from = to
}
seek.style.background = `linear-gradient(90deg, ${stops.join(', ')})`

new IntersectionObserver(([entry]) => {
    seen = entry.isIntersecting
    last = performance.now()
    wake()
}).observe(canvas)
new ResizeObserver(paint).observe(canvas)
turnOn(playing)
paint()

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
