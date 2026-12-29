// The game's own replay code, as a page can call it. `src/embed/exports.blood` is the other side.
//
// It checks a replay, plays it through the game's simulation and makes the triangles of each picture. Unlike the whole game it needs
// no JSPI, imports nothing and has no threads, so it also runs in Node.

/** What `Replay.act` can do, as `Embed.act` numbers them. */
export const ACT = { toggle: 1, pause: 2, jump: 3, rate: 4, slow: 5, slowRate: 6, zoom: 7, zoomRate: 8, path: 9, graph: 10, hidden: 11 }
/** Playback speeds in the order that `ACT.rate` counts them. */
export const RATES = [0.25, 0.5, 1, 2]

const STATE = 17, EYE = 12, ENDS = 12, VERTEX = 20, CORNER = 32
/** The server and the desktop game refuse larger ones too. */
export const MOST_BYTES = 8 << 20

let compiled
/** Get the code once, however many replays the page shows. `from` can be its bytes, or a response with them. */
export function load(from) {
    compiled ??= compile(from ?? fetch(new URL('replay.wasm', import.meta.url))).catch(e => { compiled = undefined; throw e })
    return compiled
}

async function compile(from) {
    const answer = await from
    if (!(answer instanceof Response)) return WebAssembly.compile(answer)
    if (!answer.ok) throw new Error('Could not load the replay viewer')
    // Compiles while it downloads, but only if the host sends the right type.
    if (WebAssembly.compileStreaming && answer.headers.get('content-type') === 'application/wasm') return WebAssembly.compileStreaming(answer)
    return WebAssembly.compile(await answer.arrayBuffer())
}

export class Replay {
    #calls
    #handle
    #places
    #state = new Float64Array(STATE)
    #room = 0
    #view
    #size = 0
    /** The run, its graphs and where its best moments are. `Facts` in `src/embed.blood` says what is in it. */
    about

    /** Open a `.breezy` file. A run from the leaderboards also needs its scenario, as the server sends it. Throws an Error that players can read. */
    static async open(file, scene = new Uint8Array(0)) {
        if (file.length > MOST_BYTES) throw new Error('This file is too large to be a replay')
        const { exports } = await WebAssembly.instantiate(await load(), {})
        const replay = new Replay()
        try {
            replay.#open(exports, file, scene)
        } catch (e) {
            // Each replay has memory of its own, so one that breaks the code can't harm another.
            if (e instanceof WebAssembly.RuntimeError) throw new Error('This replay is damaged', { cause: e })
            throw e
        }
        return replay
    }

    #open(calls, file, scene) {
        this.#calls = calls
        calls.__wasm_call_ctors?.()
        const at = this.#give(file), rules = this.#give(scene)
        this.#handle = calls.aim_replay_open(at, file.length, rules, scene.length)
        this.#free(at, file.length)
        this.#free(rules, scene.length)
        if (!this.#handle) throw new Error('There is not enough memory for this replay')
        this.about = JSON.parse(new TextDecoder().decode(this.#take(calls.aim_replay_said)))
        if (this.about.error) throw new Error(this.about.error)
        this.#places = { state: this.#need(STATE * 8), eye: this.#need(EYE * 4), ends: this.#need(ENDS * 4), shapes: 0 }
    }

    #need(size) {
        const at = this.#calls.blood_alloc(size, 16) >>> 0
        if (!at) throw new Error('There is not enough memory for this replay')
        return at
    }
    #free(at, size) { if (size) this.#calls.blood_free(at, size, 16) }
    #give(bytes) {
        if (!bytes.length) return 16
        const at = this.#need(bytes.length)
        this.memory.set(bytes, at)
        return at
    }
    /** Ask how many bytes there are, then for those. */
    #take(call) {
        const size = call(this.#handle, 16, 0)
        if (!size) return new Uint8Array(0)
        const at = this.#need(size)
        call(this.#handle, at, size)
        const out = this.memory.slice(at, at + size)
        this.#free(at, size)
        return out
    }

    /** All of the code's memory, as bytes. It moves when it grows, so don't keep it. */
    get memory() {
        const { buffer } = this.#calls.memory
        if (this.#view?.buffer !== buffer) this.#view = new Uint8Array(buffer)
        return this.#view
    }

    act(what, value = 0) { this.#calls.aim_replay_act(this.#handle, what, Number(value)) }
    /** Whether the key did something. `mods` is 1 for Control, 2 for Shift and 4 for a repeat. */
    key(sym, mods, down) { return !!this.#calls.aim_replay_key(this.#handle, sym, mods, down) }
    /** The page lost the keyboard. */
    letGo() { this.#calls.aim_replay_let_go(this.#handle) }
    /** The score if the whole run went like the moment at `ms`. */
    pace(ms) { return this.#calls.aim_replay_pace(this.#handle, ms) }
    /** The run as a `.breezy` file, or nothing if it can't be one. */
    file() { return this.#take(this.#calls.aim_replay_file) }

    /** Go on by `ms`, and make a picture of `w` by `h` pixels with `dots` to each of the page's. */
    frame(ms, w, h, dots) {
        const at = this.#places
        for (;;) {
            this.#calls.aim_replay_frame(this.#handle, ms * 1e6, w, h, dots, at.state, STATE, at.eye, EYE, at.shapes || 16, this.#room)
            this.#state.set(new Float64Array(this.#calls.memory.buffer, at.state, STATE))
            if (this.#state[14] <= this.#room) break
            // More triangles than ever before, so make room for them and ask again without going on.
            this.#free(at.shapes, this.#room * VERTEX)
            this.#room = this.#state[14] * 2
            at.shapes = this.#need(this.#room * VERTEX)
            ms = 0
        }
        const s = this.#state
        return {
            ms: s[0], running: !!s[1], playing: !!s[2], rate: s[3], slow: !!s[4], slowRate: s[5], zoomed: !!s[6], zoomRate: s[7], path: !!s[8], graph: !!s[9], hidden: !!s[10],
            /** NaN for a run with assistance, which has no score. */
            score: s[11], onTarget: !!s[12], pace: s[13],
        }
    }

    /** Draw the last picture with `web/painter.js`. A new painter needs the room first. */
    draw(painter) {
        const s = this.#state, at = this.#places
        painter.draw(this.memory, at.shapes, s[14], s[15], at.eye, s[16])
    }

    build(painter) {
        const n = this.#calls.aim_replay_room(this.#handle, 16, 0, this.#places.ends, ENDS), corners = this.#need(n * CORNER)
        this.#calls.aim_replay_room(this.#handle, corners, n, this.#places.ends, ENDS)
        painter.build(this.memory, corners, n, this.#places.ends)
        this.#free(corners, n * CORNER)
    }

    /** The last picture's triangles, for tests. */
    get shapes() { return this.memory.slice(this.#places.shapes, this.#places.shapes + this.#state[14] * VERTEX) }
}
