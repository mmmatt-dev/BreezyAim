// The page as a window, for src/screen/web. It gathers mouse and keyboard events, draws with WebGL2 and decides when
// each frame is drawn.
//
// What keeps the mouse close to the picture:
// - `desynchronized` asks the browser to put the canvas on the screen without going through its own compositor.
// - Mouse movement is taken as it arrives, not once a frame, and keeps the time it happened.
// - A frame is not started until the GPU has finished the one before, so frames never queue.
// - Nothing in the play loop makes garbage worth collecting, and no HTML lies over the canvas.

import { keysym } from './keys.js'
import { painter } from './painter.js'

const MS = 1e6, WORDS = 6, ROOM = 128
/** How long before the next refresh a late frame starts, in milliseconds. */
const CLOSE_TO = 2.5
const [REDRAW, BLUR, POINT, MOTION, BUTTON, WHEEL, KEY, KEY_UP, DROP] = [1, 2, 3, 4, 5, 6, 7, 8, 9]

export function open(canvas, { memory, bytes, text, keep, add, lost, shaders }) {
    const gl = canvas.getContext('webgl2', {
        alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance',
        // Without the second, the screen could catch the canvas while it is cleared.
        desynchronized: true, preserveDrawingBuffer: true,
    })
    if (!gl) return null
    const direct = gl.getContextAttributes().desynchronized === true
    const paint = painter(gl, shaders)
    canvas.addEventListener('webglcontextlost', lost)

    // Events. They wait in one array until the game asks.

    let queue = new Float64Array(1024 * WORDS), first = 0, count = 0
    let wake = null, alarm = 0
    let view = new Uint8Array(0)
    /** All of the game's memory. It is a new buffer after it grows. */
    const all = () => view.buffer === memory().buffer ? view : (view = new Uint8Array(memory().buffer))

    function rouse() {
        if (!wake) return
        const go = wake
        wake = null
        clearTimeout(alarm)
        go()
    }
    function push(kind, a, b, c, d, time) {
        if (first + count === queue.length / WORDS) {
            const from = count * 2 > queue.length / WORDS ? new Float64Array(queue.length * 2) : queue
            from.set(queue.subarray(first * WORDS, (first + count) * WORDS))
            queue = from
            first = 0
        }
        const i = (first + count++) * WORDS
        queue[i] = kind; queue[i + 1] = a; queue[i + 2] = b; queue[i + 3] = c; queue[i + 4] = d; queue[i + 5] = Math.round(time * MS)
        rouse()
    }
    const blur = () => push(BLUR, 0, 0, 0, 0, performance.now())

    // The size, in the screen's own pixels.

    let density = devicePixelRatio, stopped = false, resized = null
    function fit(entry) {
        // A new size clears the canvas, so leave it until the game can draw again.
        if (stopped) { resized = entry; return }
        const box = entry.devicePixelContentBoxSize?.[0]
        const w = Math.max(1, box ? box.inlineSize : Math.round(entry.contentRect.width * devicePixelRatio))
        const h = Math.max(1, box ? box.blockSize : Math.round(entry.contentRect.height * devicePixelRatio))
        if (w === canvas.width && h === canvas.height && density === devicePixelRatio) return
        density = devicePixelRatio
        canvas.width = w
        canvas.height = h
        push(REDRAW, 0, 0, 0, 0, 0)
    }
    new ResizeObserver(([entry]) => fit(entry)).observe(canvas)
    function still(on) {
        stopped = on
        if (!on && resized) fit(resized)
        resized = null
    }
    /** Something came in for the game, which looks for it on a redraw. A run in progress doesn't have to know. */
    const nudge = () => { if (!grabbed) push(REDRAW, 0, 0, 0, 0, 0) }
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * density))
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * density))

    // The mouse.

    let grabbed = false
    /** Whether `pointerrawupdate` says how far the mouse moved. Not every browser fills that in. */
    let raw = 'onpointerrawupdate' in window

    function moved(e) {
        // In Safari the event itself only has the last of its steps. Some versions of Firefox leave the steps empty instead.
        const steps = e.getCoalescedEvents?.() ?? []
        for (const s of steps.some(s => s.movementX || s.movementY) ? steps : [e]) if (s.movementX || s.movementY) push(MOTION, s.movementX, s.movementY, 0, 0, s.timeStamp)
    }
    let unheard = 0
    function rawMoved(e) {
        const before = count
        moved(e)
        unheard = count > before ? 0 : unheard + 1
    }
    addEventListener('pointermove', e => {
        if (!grabbed) {
            // Only the newest place matters to a menu.
            const last = (first + count - 1) * WORDS
            if (count && queue[last] === POINT) { queue[last + 1] = e.clientX * density; queue[last + 2] = e.clientY * density }
            else push(POINT, e.clientX * density, e.clientY * density, 0, 0, 0)
        } else if (!raw) moved(e)
        else if (unheard && (e.movementX || e.movementY)) {
            raw = false
            removeEventListener('pointerrawupdate', rawMoved)
            moved(e)
        }
    })
    function click(e, down) {
        // The browser's own uses for the side buttons would leave the page.
        if (e.button > 2) e.preventDefault()
        push(BUTTON, [1, 2, 3, 4, 5][e.button] ?? e.button + 1, down, e.clientX * density, e.clientY * density, e.timeStamp)
        if (down) refillSoon()
    }
    addEventListener('mousedown', e => { canvas.focus(); click(e, 1) })
    addEventListener('mouseup', e => click(e, 0))
    addEventListener('contextmenu', e => e.preventDefault())
    addEventListener('wheel', e => {
        e.preventDefault()
        push(WHEEL, Math.sign(e.deltaX), -Math.sign(e.deltaY), 0, 0, e.timeStamp)
    }, { passive: false })

    function hold(on) {
        grabbed = on
        if (raw) (on ? addEventListener : removeEventListener)('pointerrawupdate', rawMoved)
    }
    document.addEventListener('pointerlockchange', () => {
        if (document.pointerLockElement || !grabbed) return
        // The browser may consume Escape when it releases pointer lock.
        hold(false)
        if (!document.hasFocus() || document.hidden) blur()
        else if (!down.has('Escape')) push(KEY, 0xff1b, 0, 0, 0, performance.now())
    })
    document.addEventListener('visibilitychange', () => { if (document.hidden) { blur(); skip() } })

    async function lock() {
        // Older browsers don't return a promise, and only say in an event how it went.
        const heard = new AbortController(), told = new Promise(go => { for (const how of ['change', 'error']) document.addEventListener(`pointerlock${how}`, go, { signal: heard.signal }) })
        const ask = async (...how) => { const asked = canvas.requestPointerLock(...how); await (asked ?? told) }
        try { await ask({ unadjustedMovement: true }) }
        catch (e) {
            // This system has no movement without mouse acceleration.
            if (e.name !== 'NotSupportedError') throw e
            await ask()
        } finally { heard.abort() }
    }
    let grabbing = false
    async function grab() {
        grabbing = true
        try {
            // After Escape, browsers refuse for about a second. They also refuse anyone who asks too often.
            for (let tries = 0; tries < 8 && !document.hidden; tries++) {
                try {
                    await lock()
                    if (document.pointerLockElement === canvas) { hold(true); return 1 }
                } catch { /* Try again. */ }
                await new Promise(go => setTimeout(go, 250))
            }
            return 0
        } finally {
            grabbing = false
            refill()
        }
    }

    // Full screen, which browsers only allow just after a click or a key. It uses that click up, and the mouse needs it
    // too, so the mouse goes first.

    let wanted = false, declined = false
    const refillSoon = () => { if (wanted) setTimeout(() => { if (!grabbing) refill() }, 100) }
    function refill() {
        if (!wanted || declined || document.fullscreenElement) return
        document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(() => navigator.keyboard?.lock?.(['Escape'])).catch(() => {})
    }
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && wanted) declined = true })

    // The keyboard.

    const down = new Map()
    let pasted = '', dropped = ''
    function press(e) {
        const sym = keysym(e), ctrl = e.ctrlKey || e.metaKey
        if (!sym) return
        const typed = !ctrl && e.key.length === 1 && e.key >= ' ' && e.key <= '~' ? e.key.charCodeAt(0) : 0
        push(KEY, sym, typed, (ctrl ? 1 : 0) | (e.shiftKey ? 2 : 0) | (e.repeat ? 4 : 0), 0, e.timeStamp)
        down.set(e.code, sym)
    }
    let pasting = null
    addEventListener('keydown', e => {
        if (e.key !== 'Escape') refillSoon()
        if (['F5', 'F11', 'F12'].includes(e.key)) return
        const ctrl = e.ctrlKey || e.metaKey
        // The text comes in an event of its own, just after this one.
        if (ctrl && keysym(e) === 118 && !grabbed) { pasting = e; return }
        if (!ctrl || grabbed || 'acx'.includes(e.key)) e.preventDefault()
        press(e)
    })
    addEventListener('paste', e => {
        pasted = e.clipboardData?.getData('text/plain') ?? ''
        if (pasting) press(pasting)
        pasting = null
    })
    addEventListener('keyup', e => {
        const sym = down.get(e.code)
        if (sym) push(KEY_UP, sym, 0, 0, 0, e.timeStamp)
        down.delete(e.code)
    })
    addEventListener('blur', () => { down.clear(); blur() })

    // Files dropped on the page. Pictures go to the setting they land on, and the game starts again to take in a scenario, a group or a run.
    // Backups and shared replays open on the files page.

    addEventListener('dragover', e => e.preventDefault())
    addEventListener('drop', async e => {
        e.preventDefault()
        const file = e.dataTransfer?.files[0], x = e.clientX * density, y = e.clientY * density
        if (!file) return
        if (/\.(sce|json|breezy|breezybackup|aat|tar)$/i.test(file.name)) {
            const { runs, scenarios, groups } = await add(e.dataTransfer.files)
            if (runs || scenarios || groups) location.reload()
            return
        }
        if (file.size > 32e6) return
        dropped = `/aim/pictures/${file.name}`
        await keep(dropped, new Uint8Array(await file.arrayBuffer()))
        push(DROP, x, y, 0, 0, 0)
    })

    // When to draw.

    let late = false, turn = null, request = 0, fence = null
    let previous = 0, period = 1000 / 60
    const channel = new MessageChannel()
    let due = 0
    function answer(yes) {
        if (!turn) return
        const go = turn
        turn = null
        go(yes)
    }
    /** The tab is hidden, so there will be no frame. */
    function skip() {
        cancelAnimationFrame(request)
        answer(0)
    }
    function busy() {
        if (!fence) return false
        const state = gl.clientWaitSync(fence, 0, 0)
        if (state === gl.TIMEOUT_EXPIRED) return true
        gl.deleteSync(fence)
        fence = null
        return false
    }
    function refresh(now) {
        const gap = now - previous
        previous = now
        // Follow the screen's rate, but not a missed frame.
        if (gap > 1 && gap < 50) period += (gap - period) * (gap < period ? 0.1 : 0.01)
        due = 0
        if (!late || !direct || period < CLOSE_TO + 0.5) return spin()
        due = now + period - CLOSE_TO
        const rest = due - performance.now() - 1.5
        if (rest >= 1) setTimeout(spin, rest); else spin()
    }
    // Timers are only good to a millisecond or so. Passing messages lets mouse events in between.
    // A GPU that is still busy delays the frame. Leaving the refresh out instead would halve the frame rate of one that is
    // only just too slow.
    function spin() {
        if (!turn) return
        if (performance.now() < due || busy()) channel.port2.postMessage(0); else answer(1)
    }
    channel.port1.onmessage = spin

    const calls = {
        aim_web_wait: ms => count ? undefined : new Promise(go => { wake = go; if (ms >= 0) alarm = setTimeout(rouse, ms) }),
        aim_web_frame: () => new Promise(go => {
            turn = go
            if (document.hidden) setTimeout(answer, 100, 0); else request = requestAnimationFrame(refresh)
        }),
        aim_web_events(at) {
            const n = Math.min(count, ROOM)
            new Float64Array(memory().buffer, at >>> 0, n * WORDS).set(queue.subarray(first * WORDS, (first + n) * WORDS))
            count -= n
            first = count ? first + n : 0
            return n
        },
        aim_web_size: at => { new Float64Array(memory().buffer, at >>> 0, 3).set([canvas.width, canvas.height, density]) },
        aim_web_title: (at, n) => { document.title = text(at, n) },
        aim_web_fill(on) {
            if (!!on === wanted) return
            wanted = !!on
            declined = false
            if (on) refill(); else if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
        },
        aim_web_pace: on => { late = !!on },
        aim_web_grab: grab,
        aim_web_release() {
            if (grabbed) hold(false)
            if (document.pointerLockElement) document.exitPointerLock()
        },
        aim_web_offer: (at, n) => { pasted = text(at, n); navigator.clipboard?.writeText(pasted).catch(() => {}) },
        aim_web_download(at, n, from, size) {
            const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([bytes(from, size).slice()])), download: text(at, n) })
            link.click()
            setTimeout(() => URL.revokeObjectURL(link.href), 60000)
        },
        aim_web_paste: (at, n) => new TextEncoder().encodeInto(pasted, bytes(at, n)).written,
        aim_web_dropped: (at, n) => new TextEncoder().encodeInto(dropped, bytes(at, n)).written,
        aim_web_picture: (at, w, h, from, n) => paint.picture(at, w, h, bytes(from, n)),
        aim_web_build: (at, n, ends) => paint.build(all(), at >>> 0, n, ends >>> 0),
        aim_web_period: () => period * MS,
        aim_web_draw(at, n, back, eye, rows, shown) {
            paint.draw(all(), at >>> 0, n, back, rows ? eye >>> 0 : 0, shown)
            fence ??= gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
            gl.flush()
        },
    }
    return { calls, gl, direct, still, wake: nudge }
}
