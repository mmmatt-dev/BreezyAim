// <breezy-replay>: watch a replay on any page.
//
//   <script type="module" src="/replay/viewer.js"></script>
//   <breezy-replay run="0123456789abcdef0123456789abcdef" start="12.5"></breezy-replay>
//
// Attributes:
//   run    a run on the leaderboards, by its ID
//   src    the address of a .breezy file. Another site has to allow it with CORS, and the viewer says which site it came from
//   start  where to begin, in seconds
//   autoplay  play once it's ready, unless the visitor asked for less motion
//   keys="page"  take the game's shortcuts from the whole page, not only while the viewer has the focus
//   fill   be as high as the element. Otherwise the picture is 16:9
//
// `open(bytes)` shows a file that the page already has, and `play()` and `pause()` do what they say. `ready` and `problem` events say how it went.
// `details` has what the leaderboards know about a run, as `About` in server/src/runs.ts, once that is here. A `problem` can have a `status`
// from the server, the run it was `replaced` by, or be `unreadable`.
import { ACT, MOST_BYTES, RATES, Replay, load } from './engine.js'
import { keysym } from './keys.js'
import { painter } from './painter.js'
import * as shaders from './shaders.js'

const here = name => new URL(name, import.meta.url).href
const SVG = 'http://www.w3.org/2000/svg'
const PLAY = 'M7 4.5v15l12.5-7.5z', PAUSE = 'M6 4.5h4.5v15H6zM13.5 4.5H18v15h-4.5z'

/** Seconds as `1:05.25`. */
export function clock(ms, places = 2) {
    const units = 10 ** places, all = Math.floor(ms * units / 1000 + 1e-6), seconds = all % (60 * units) / units
    return `${Math.floor(all / units / 60)}:${seconds.toFixed(places).padStart(places ? places + 3 : 2, '0')}`
}

/** Seconds from `83.5`, `83.5s`, `1m23s` or `1:23.5`, or nothing. */
export function seconds(text) {
    const m = /^(?:(\d+)(?:m|:))?(\d+(?:\.\d+)?)?s?$/.exec(text?.trim() ?? '')
    return m && (m[1] || m[2]) ? Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0) : undefined
}

/** Any server may be on the other end. It learns nothing about the visitor's page or logins, can't send without end, and doesn't get to put words on ours. */
async function get(path, what) {
    const { origin, host } = new URL(path, document.baseURI), far = origin !== location.origin
    let answer
    try { answer = await fetch(path, { credentials: 'omit', referrerPolicy: 'no-referrer' }) } catch (e) {
        throw new Error(far ? `Could not get ${what} from ${host}. That site may not let other sites read its files` : `Could not reach the server for ${what}`, { cause: e })
    }
    if (!answer.ok) {
        // Another site's own words stay out of it.
        const said = far ? {} : await answer.json().catch(() => ({}))
        throw Object.assign(new Error(far ? `Could not get ${what} from ${host}. It answered ${answer.status}` : said.error || `Could not load ${what}`), { status: answer.status, replaced: said.replaced })
    }
    const parts = [], reader = answer.body.getReader()
    let size = 0
    for (let next; !(next = await reader.read()).done;) {
        size += next.value.length
        if (size > MOST_BYTES) { reader.cancel().catch(() => {}); throw new Error('This file is too large to be a replay') }
        parts.push(next.value)
    }
    return new Uint8Array(await new Blob(parts).arrayBuffer())
}

/** The scenario that a run was played on, which comes after the four bytes of its format. */
const boardOf = raw => Array.from(raw.subarray(4, 14), b => b.toString(16).padStart(2, '0')).join('')

const TEMPLATE = document.createElement('template')
TEMPLATE.innerHTML = `
<link rel="stylesheet" href="${here('viewer.css')}">
<div id="all" hidden>
<div id="stage">
<canvas id="picture" role="img" aria-label="The replay"></canvas>
<div id="title"><strong id="scenario"></strong><span id="player"></span></div>
<div id="score"><strong id="points"></strong><span id="unit"></span></div>
<button id="start" aria-label="Play"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${PLAY}"/></svg></button>
<p id="status" role="status"></p>
</div>
<div id="panel" role="group" aria-label="Replay controls">
<div id="line">
<svg id="strip" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true"><path id="off"/><path id="on"/></svg>
<div id="rest"></div><div id="head"></div>
<input id="seek" type="range" min="0" value="0" step="any" aria-label="Position in the replay">
<output id="tip" hidden></output>
</div>
<div id="bar">
<button id="play" class="main"><svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg></button>
<span id="time"><span id="now"></span> / <span id="end"></span></span>
<label class="pick"><span class="unseen">Playback speed</span><select id="rate" title="Playback speed (S)">${RATES.map((r, i) => `<option value="${i}">${r}×</option>`).join('')}</select></label>
<span class="pair"><button id="slow" aria-pressed="false" title="Slow motion. Hold F for a moment of it">Slow</button><select id="slow-rate" aria-label="Slow motion speed"></select></span>
<span class="pair"><button id="zoom" aria-pressed="false" title="Zoom. Hold G for a moment of it">Zoom</button><select id="zoom-rate" aria-label="Zoom level"></select></span>
<button id="path" aria-pressed="false" title="Show where the mouse just went">Mouse path</button>
<button id="graph" aria-pressed="false" aria-controls="graphs" title="Graphs of the run (R)">Graphs</button>
<span class="gap"></span>
<button id="link" title="Copy a link to this moment" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.6 13.4a1 1 0 0 1 0-1.4l3.5-3.5 1.4 1.4-3.5 3.5a1 1 0 0 1-1.4 0zM8.1 18.8a4 4 0 0 1-2.9-6.8l2.8-2.8 1.4 1.4-2.8 2.8a2 2 0 0 0 2.9 2.9l2.8-2.8 1.4 1.4-2.8 2.8a4 4 0 0 1-2.8 1.1zM16 14.8l-1.4-1.4 2.8-2.8a2 2 0 0 0-2.9-2.9l-2.8 2.8-1.4-1.4 2.8-2.8a4 4 0 0 1 5.7 5.7z"/></svg><span>Copy link</span></button>
<button id="save" title="Save the replay as a .breezy file" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.7 4h2.6v7.3l2.7-2.7 1.8 1.8-5.8 5.8-5.8-5.8L8 8.6l2.7 2.7zM5 17.4h14V20H5z"/></svg><span>Download</span></button>
<a id="app" class="button" title="Watch in the desktop game" hidden>Open in app</a>
<button id="full" aria-label="Full screen" title="Full screen" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5v2.5H6.5V9zM15 4h5v5h-2.5V6.5H15zM4 15h2.5v2.5H9V20H4zM17.5 15H20v5h-5v-2.5h2.5z"/></svg></button>
</div>
<div id="graphs" hidden>
<p id="key"><span class="on">On target</span><span class="off">Off target</span><span id="moments"><button id="best">Best moment</button><button id="weakest">Weakest moment</button></span></p>
<div id="charts"></div>
<dl id="facts"></dl>
</div>
</div>
</div>
<div id="card"><p id="message" role="status">Loading the replay…</p><slot name="problem"></slot></div>`

/** A line over the whole run, with a crosshair that follows the pointer. Clicking it goes there. */
function chart({ title, values, top, places, value, unit, colour, duration, seek }) {
    const make = (tag, name, ...inside) => { const it = document.createElement(tag); if (name) it.className = name; it.append(...inside); return it }
    const say = x => `${x.toLocaleString(undefined, { maximumFractionDigits: places })}${unit}`
    const svg = document.createElementNS(SVG, 'svg'), path = document.createElementNS(SVG, 'path')
    svg.setAttribute('viewBox', '0 0 1 1')
    svg.setAttribute('preserveAspectRatio', 'none')
    path.setAttribute('d', values.map((v, i) => `${i ? 'L' : 'M'}${(i / (values.length - 1)).toFixed(5)} ${(1 - Math.min(v / top, 1)).toFixed(4)}`).join(''))
    path.style.stroke = colour
    svg.append(path)
    const now = make('i', 'now'), cross = make('i', 'cross'), dot = make('i', 'dot'), tip = make('output', 'tip')
    dot.style.background = colour
    cross.hidden = dot.hidden = tip.hidden = true
    const plot = make('div', 'plot', svg, now, cross, dot, tip)
    const figure = make('figure', '', make('figcaption', '', title), make('div', 'axis', make('span', '', say(top)), make('span', '', say(top / 2)), make('span', '', '0')), plot)
    svg.setAttribute('role', 'img')
    svg.setAttribute('aria-label', `${title}, from ${say(Math.min(...values))} to ${say(Math.max(...values))}`)
    const part = e => { const box = plot.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) }
    const hide = () => { cross.hidden = dot.hidden = tip.hidden = true }
    plot.addEventListener('pointermove', e => {
        const x = part(e), y = value(x * duration)
        cross.hidden = dot.hidden = tip.hidden = false
        cross.style.left = dot.style.left = tip.style.left = `${x * 100}%`
        dot.style.top = `${(1 - Math.min(y / top, 1)) * 100}%`
        tip.classList.toggle('left', x > .5)
        tip.textContent = `${clock(x * duration)}  ${say(y)}`
        if (e.buttons & 1) seek(x * duration)
    })
    plot.addEventListener('pointerdown', e => { if (e.button === 0) { plot.setPointerCapture(e.pointerId); seek(part(e) * duration) } })
    plot.addEventListener('pointerleave', hide)
    plot.addEventListener('pointercancel', hide)
    return { figure, at: x => { now.style.left = `${x * 100}%` } }
}

/** A round number at or above `x`, for the top of an axis. */
const roundUp = x => { const unit = 10 ** Math.floor(Math.log10(x || 1)); return [1, 2, 4, 5, 10].map(n => n * unit).find(n => n >= x) }

export class BreezyReplay extends HTMLElement {
    static observedAttributes = ['run', 'src']

    #by = {}
    #replay
    #painter
    #gl
    #state
    /** What is on the page already, so that a picture only changes what is new. */
    #shown = {}
    #frame = 0
    #last = 0
    #turn = 0
    #seen = true
    #charts = []
    #player
    #run = ''
    /** Where the file came from, if it has an address. */
    #from
    #stops
    /** Playing goes on after a drag along the timeline. */
    #resume = false

    constructor() {
        super()
        this.attachShadow({ mode: 'open' }).append(TEMPLATE.content.cloneNode(true))
        for (const it of this.shadowRoot.querySelectorAll('[id]')) this.#by[it.id] = it
        this.#controls()
    }

    connectedCallback() {
        fonts()
        // Whatever the replay is, it needs this.
        load().catch(() => {})
        const { signal } = this.#stops = new AbortController()
        const watched = new ResizeObserver(() => this.#wake()), near = new IntersectionObserver(all => { this.#seen = all.at(-1).isIntersecting; this.#wake() })
        watched.observe(this.#by.picture)
        near.observe(this)
        signal.addEventListener('abort', () => { watched.disconnect(); near.disconnect() })
        const keys = this.getAttribute('keys') === 'page' ? window : this
        keys.addEventListener('keydown', e => this.#key(e, true), { signal })
        window.addEventListener('keyup', e => this.#key(e, false), { signal })
        window.addEventListener('blur', () => { this.#replay?.letGo(); this.#wake() }, { signal })
        document.addEventListener('visibilitychange', () => { this.#last = 0; this.#wake() }, { signal })
        this.#wake()
    }

    disconnectedCallback() {
        this.#stops.abort()
        cancelAnimationFrame(this.#frame)
        this.#frame = this.#last = 0
    }

    attributeChangedCallback(name, _, value) {
        if (!value) return
        if (name === 'run') this.openRun(value).catch(() => {})
        else this.openAddress(value).catch(() => {})
    }

    /** Watch a `.breezy` file. */
    open(file) { return this.#load(async () => ({ file })) }

    /** Watch a `.breezy` file that some site hosts. */
    openAddress(address) {
        return this.#load(async () => {
            if (!URL.canParse(address, document.baseURI)) throw new Error('This link is not to a replay')
            const from = new URL(address, document.baseURI)
            return { file: await get(from, 'this replay'), from }
        })
    }

    /** Watch a run from the leaderboards. */
    openRun(run) {
        return this.#load(async turn => {
            if (!/^[0-9a-f]{32}$/.test(run)) throw new Error('This link is not to a replay')
            // Only for the name above the picture and the page, so nothing waits for it.
            const details = get(`/api/runs/${run}/about`, 'its details').then(raw => {
                const about = JSON.parse(new TextDecoder().decode(raw))
                if (turn !== this.#turn) return
                this.#player = about
                this.#by.player.textContent = this.#name
                this.dispatchEvent(new CustomEvent('details', { detail: about }))
            })
            details.catch(() => {})
            const file = await get(`/api/runs/${run}`, 'this replay').catch(async error => {
                // They also know what a run that is gone was replaced by.
                if (error.status === 404) await details
                throw error
            })
            const board = boardOf(file)
            return { file, scene: await get(`/api/boards/${board}/scene`, 'its scenario'), run, board }
        })
    }

    /** What is known about the run, once it is open. */
    get about() { return this.#replay?.about }
    get run() { return this.#run }
    /** Where it is, in seconds. */
    get time() { return (this.#state?.ms ?? 0) / 1000 }
    set time(seconds) { this.#act(ACT.jump, seconds * 1000) }
    get playing() { return !!this.#state?.playing }
    play() { if (!this.playing) this.#act(ACT.toggle) }
    pause() { this.#act(ACT.pause) }
    /** The replay as a `.breezy` file. */
    file() { return this.#replay?.file() }
    /** Who played, and their place if the leaderboard shows this run. */
    get #name() { return this.#player ? `${this.#player.player}${this.#player.rank ? `, #${this.#player.rank}` : ''}` : this.#host && `Hosted on ${this.#host}` }

    /** The page that shows this moment, or nothing for a file that only this visitor has. The end leads to the start, since nothing comes after it. */
    get link() {
        const from = this.#from, home = new URL(here('./'))
        // The page takes the same ones.
        if (!this.#run && !(from && (from.protocol === 'https:' || from.origin === home.origin))) return
        const at = this.#moment
        return this.#run ? `${home}${this.#run}${at ? `?t=${at}` : ''}` : `${home}?src=${encodeURIComponent(from)}${at ? `&t=${at}` : ''}`
    }

    get #moment() { return this.about && this.time * 1000 < this.about.duration_ms ? Math.round(this.time * 1000) / 1000 : 0 }

    /** The other site that the file came from. Anyone can put any name and score in a file, so the picture always says so. */
    get #host() { return this.#from && this.#from.origin !== location.origin ? this.#from.host : '' }

    async #load(find) {
        const turn = ++this.#turn, by = this.#by
        this.#player = undefined
        this.#say('Loading the replay…')
        try {
            // The code and the replay come at the same time.
            const [{ file, scene, run = '', board = '', from }] = await Promise.all([find(turn), load()])
            if (turn !== this.#turn) return
            const replay = await Replay.open(file, scene).catch(error => { throw Object.assign(error, { unreadable: true }) })
            if (turn !== this.#turn) return
            this.#replay = replay
            this.#run = run
            this.#from = from
            this.#state = undefined
            this.#shown = {}
            this.#last = 0
            this.#show()
            by.all.hidden = false
            by.card.hidden = true
            this.#draws()
            const start = Number(this.getAttribute('start'))
            if (start > 0) replay.act(ACT.jump, start * 1000)
            if (this.hasAttribute('autoplay') && !matchMedia('(prefers-reduced-motion: reduce)').matches) replay.act(ACT.toggle)
            this.#wake()
            this.dispatchEvent(new CustomEvent('ready', { detail: { ...replay.about, run, board, host: this.#host } }))
        } catch (error) {
            if (turn !== this.#turn) return
            this.#replay = undefined
            this.#say(error.message, true)
            this.dispatchEvent(new CustomEvent('problem', { detail: error }))
            throw error
        }
    }

    #say(text, bad = false) {
        const { message, card, all } = this.#by
        message.textContent = text
        card.classList.toggle('bad', bad)
        card.hidden = false
        all.hidden = true
    }

    /** Get WebGL ready. It can also go away later, when the graphics card resets. */
    #draws() {
        const { picture } = this.#by
        if (!this.#gl) {
            this.#gl = picture.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false })
            if (!this.#gl) throw new Error('Your browser can’t draw this replay. Turn on hardware acceleration, then try again.')
            picture.addEventListener('webglcontextlost', e => { e.preventDefault(); this.#painter = undefined })
            picture.addEventListener('webglcontextrestored', () => { this.#painter = painter(this.#gl, shaders); this.#room = false; this.#wake() })
        }
        if (!this.#gl.isContextLost()) this.#painter ??= painter(this.#gl, shaders)
        this.#room = false
    }
    /** The painter has this replay's room. */
    #room = false

    /** Everything that stays the same for the whole replay. */
    #show() {
        const by = this.#by, a = this.#replay.about, percent = x => `${x.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`
        by.scenario.textContent = a.scenario
        by.player.textContent = this.#name
        by.score.hidden = !a.curve.length
        by.unit.textContent = a.counted ? 'points' : '%'
        by.end.textContent = clock(a.duration_ms, 0)
        by.seek.max = a.duration_ms
        by['slow-rate'].replaceChildren(...a.slow_presets.map((x, i) => new Option(`${x / 100}×`, i)))
        by['zoom-rate'].replaceChildren(...a.zoom_presets.map((x, i) => new Option(`${x / 100}×`, i)))
        by.app.hidden = !this.#run
        by.link.hidden = !this.link
        by.app.href = `breezyaim://replay/${this.#run}`
        by.save.hidden = !this.#replay.file().length
        by.full.hidden = !document.fullscreenEnabled
        by.status.textContent = ''
        // Blue as high as the share on target, with pink above it.
        const n = a.on_target.length, bar = (i, from, to) => `M${i / n} ${from}H${(i + 1) / n}V${to}H${i / n}z`
        by.on.setAttribute('d', a.on_target.map((x, i) => x ? bar(i, 1, 1 - x) : '').join(''))
        by.off.setAttribute('d', 'M0 0H1V1H0z')
        for (const [name, at] of [['best', a.best_ms], ['weakest', a.weakest_ms]]) by[name].hidden = at == null
        by.moments.hidden = a.best_ms == null
        const seek = ms => { this.pause(); this.#act(ACT.jump, ms) }, duration = a.duration_ms
        this.#charts = []
        if (a.curve.length) this.#charts.push(chart({ title: a.counted ? 'Score pace' : 'Accuracy', values: a.curve, top: a.top, places: a.counted ? 0 : 1, unit: a.counted ? '' : '%', colour: '#3df27a', value: ms => this.#replay.pace(ms), duration, seek }))
        const steps = a.off_by.length
        this.#charts.push(chart({ title: 'Distance off target', values: a.off_by, top: roundUp(Math.max(...a.off_by)), places: 2, unit: '°', colour: '#c79bff', value: ms => a.off_by[Math.min(steps - 1, Math.floor(ms / duration * steps))], duration, seek }))
        by.charts.replaceChildren(...this.#charts.map(c => c.figure))
        const facts = [
            ['On target', percent(a.on_target_pct)], a.accuracy_pct != null && a.accuracy_pct !== a.on_target_pct && ['Accuracy', percent(a.accuracy_pct)],
            ['Average distance', `${a.mean_error_deg.toFixed(2)}°`], ['Field of view', `${a.fov.toLocaleString()}°`], ['Seed', a.seed], ['Inputs', a.inputs.toLocaleString()],
        ]
        by.facts.replaceChildren(...facts.filter(Boolean).map(([name, value]) => {
            const it = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd')
            dt.textContent = name
            dd.textContent = value
            it.append(dt, dd)
            return it
        }))
    }

    #act(what, value) {
        if (!this.#replay) return
        this.#replay.act(what, value)
        this.#wake()
    }

    #wake() {
        if (!this.#frame && this.#replay && this.isConnected) this.#frame = requestAnimationFrame(now => this.#next(now))
    }

    /** Draw one picture. The next one only follows if something moves and somebody can see it. */
    #next(now) {
        this.#frame = 0
        if (!this.#seen) { this.#last = 0; return }
        const { picture } = this.#by, dots = Math.min(devicePixelRatio, 2)
        const w = Math.max(1, Math.round(picture.clientWidth * dots)), h = Math.max(1, Math.round(picture.clientHeight * dots))
        if (picture.width !== w || picture.height !== h) { picture.width = w; picture.height = h }
        let state
        try { state = this.#replay.frame(this.#last ? now - this.#last : 0, w, h, dots) } catch (e) {
            this.#replay = undefined
            console.error(e)
            return this.#say('This replay is damaged', true)
        }
        if (this.#painter) {
            if (!this.#room) { this.#replay.build(this.#painter); this.#room = true }
            this.#replay.draw(this.#painter)
        }
        this.#update(state)
        this.#last = state.running ? now : 0
        if (state.running) this.#wake()
    }

    #update(s) {
        const by = this.#by, a = this.#replay.about, end = s.ms >= a.duration_ms
        this.#state = s
        const once = (name, value, set) => { if (this.#shown[name] !== value) { this.#shown[name] = value; set(value) } }
        once('ms', s.ms, () => {
            const part = s.ms / a.duration_ms
            by.head.style.left = by.rest.style.left = `${part * 100}%`
            by.seek.value = s.ms
            for (const c of this.#charts) c.at(part)
        })
        once('now', clock(s.ms), x => { by.now.textContent = x })
        const score = Number.isNaN(s.score) ? '' : s.score.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
        once('points', score, x => { by.points.textContent = x })
        once('on', s.onTarget, x => by.score.classList.toggle('on', x))
        // A screen reader would read every change out, so only when it stops.
        if (!s.running) once('said', `${clock(s.ms)}${score && `, score ${score}`}`, x => by.seek.setAttribute('aria-valuetext', x))
        once('playing', s.playing && !end, x => {
            by.play.setAttribute('aria-label', x ? 'Pause' : 'Play')
            by.play.title = x ? 'Pause (Space)' : 'Play (Space)'
            by.play.querySelector('path').setAttribute('d', x ? PAUSE : PLAY)
        })
        once('start', s.running || s.ms > 0 || this.#resume, x => { by.start.hidden = x })
        once('rate', s.rate, x => { by.rate.value = x })
        once('slowRate', s.slowRate, x => { by['slow-rate'].value = x })
        once('zoomRate', s.zoomRate, x => { by['zoom-rate'].value = x })
        for (const [name, on] of [['slow', s.slow], ['zoom', s.zoomed], ['path', s.path], ['graph', s.graph]]) once(name, on, x => by[name].setAttribute('aria-pressed', x))
        once('graphs', s.graph, x => { by.graphs.hidden = !x })
        once('hidden', s.hidden, x => by.all.classList.toggle('bare', x))
    }

    #controls() {
        const by = this.#by, on = (id, type, does) => by[id].addEventListener(type, does)
        const press = (id, does) => on(id, 'click', e => {
            does(e)
            // After a click with the mouse, Space should play and not press this again.
            if (e.detail) by[id].blur()
        })
        const toggle = () => this.#act(ACT.toggle)
        for (const id of ['play', 'start', 'picture']) press(id, toggle)
        for (const [id, what, name] of [['slow', ACT.slow, 'slow'], ['zoom', ACT.zoom, 'zoomed'], ['path', ACT.path, 'path'], ['graph', ACT.graph, 'graph']]) press(id, () => this.#act(what, !this.#state?.[name]))
        const pick = (id, does) => on(id, 'change', () => does(Number(by[id].value)))
        pick('rate', x => this.#act(ACT.rate, x))
        // Choosing a level is asking to see it.
        pick('slow-rate', x => { this.#act(ACT.slowRate, x); this.#act(ACT.slow, 1) })
        pick('zoom-rate', x => { this.#act(ACT.zoomRate, x); this.#act(ACT.zoom, 1) })
        press('best', () => { this.pause(); this.#act(ACT.jump, this.about.best_ms) })
        press('weakest', () => { this.pause(); this.#act(ACT.jump, this.about.weakest_ms) })

        on('seek', 'pointerdown', () => { this.#resume = this.playing; this.pause() })
        const drop = () => { if (this.#resume) { this.#resume = false; this.play() } }
        on('seek', 'pointerup', drop)
        on('seek', 'pointercancel', drop)
        on('seek', 'input', () => this.#act(ACT.jump, Number(by.seek.value)))
        on('seek', 'pointermove', e => {
            const box = by.seek.getBoundingClientRect(), x = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width))
            by.tip.hidden = false
            by.tip.textContent = clock(x * this.about.duration_ms)
            by.tip.style.left = `clamp(34px, ${x * 100}%, 100% - 34px)`
        })
        for (const type of ['pointerleave', 'pointercancel']) on('seek', type, () => { by.tip.hidden = true })

        press('save', () => {
            const url = URL.createObjectURL(new Blob([this.file()], { type: 'application/octet-stream' }))
            Object.assign(document.createElement('a'), { href: url, download: `${this.about.file}.breezy` }).click()
            setTimeout(() => URL.revokeObjectURL(url), 60000)
        })
        press('link', async () => {
            const link = this.link, at = this.#moment
            // Phones have a better place to send it from.
            if (navigator.share && matchMedia('(pointer: coarse)').matches) return navigator.share({ title: document.title, url: link }).catch(() => {})
            try { await navigator.clipboard.writeText(link); this.#tell(at ? `Copied a link to ${clock(at * 1000)}` : 'Copied a link to the replay') } catch { this.#tell(link, 20000) }
        })
        press('app', () => {
            this.pause()
            // The link is followed after this.
            by.app.href = `breezyaim://replay/${this.#run}${this.#moment ? `?t=${this.#moment}` : ''}`
            this.#tell('This needs the newest desktop game.', 8000, { href: '/download', text: 'Get it' })
        })
        press('full', () => document.fullscreenElement ? document.exitFullscreen() : this.requestFullscreen().catch(() => {}))
    }

    #telling
    #tell(text, ms = 2500, link) {
        const { status } = this.#by
        status.textContent = text
        if (link) status.append(' ', Object.assign(document.createElement('a'), { href: link.href, textContent: link.text }))
        clearTimeout(this.#telling)
        this.#telling = setTimeout(() => { status.textContent = '' }, ms)
    }

    #key(e, down) {
        if (!this.#replay || e.altKey || e.metaKey || down && e.defaultPrevented) return
        const at = e.composedPath()[0], types = at instanceof HTMLInputElement && at.type !== 'range' || at instanceof HTMLTextAreaElement || at instanceof HTMLSelectElement || at.isContentEditable
        const presses = (at instanceof HTMLButtonElement || at instanceof HTMLAnchorElement) && (e.key === ' ' || e.key === 'Enter')
        if (down && (types || presses)) return
        const sym = keysym(e)
        if (!sym) return
        const took = this.#replay.key(sym, (e.ctrlKey ? 1 : 0) | (e.shiftKey ? 2 : 0) | (e.repeat ? 4 : 0), down)
        if (took && down) e.preventDefault()
        this.#wake()
    }
}

let asked = false
/** A shadow root can't bring fonts of its own, so they go on the page under names that nothing else has. */
function fonts() {
    if (asked) return
    asked = true
    for (const [name, file] of [['Breezy Titan', 'TitanOne-Regular.ttf'], ['Breezy Fredoka', 'Fredoka-SemiBold.ttf']]) document.fonts.add(new FontFace(name, `url(${here(file)})`, { display: 'swap' }))
}

customElements.define('breezy-replay', BreezyReplay)
