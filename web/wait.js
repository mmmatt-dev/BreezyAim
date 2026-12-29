// Lets the game's code wait for the browser inside a call, so that it can loop and wait as it does on a desktop.
//
// Browsers with JSPI (Chrome and Edge 137, Firefox 153 and Safari 27, or later) do that themselves. For older ones, `tools/web.py --fallback`
// makes a second copy of each module that Binaryen's Asyncify has rewritten. That copy can put its whole stack aside in memory, return, and pick
// up where it was. It is larger and slower, so only browsers without JSPI load it.
const NATIVE = 'Suspending' in WebAssembly && 'promising' in WebAssembly
/** Room for the stack that is put aside. Asyncify traps if it isn't enough. */
const STACK = 1 << 20
const RUNNING = 0, LEAVING = 1

/** Too old a browser for a site without the second copies. */
export class TooOld extends Error {}

/** Get and compile `aim` or `files`. */
export async function compile(name) {
    const answer = await fetch(NATIVE ? `${name}.wasm` : `${name}-fallback.wasm`)
    if (!NATIVE && answer.status === 404) throw new TooOld('This browser is too old for BreezyAim')
    if (!answer.ok) throw new Error(`The site answered ${answer.status} for ${name}`)
    return WebAssembly.compileStreaming(answer)
}

/** Start a module. The calls of `env` that `waiting` names, without their `aim_web_`, may return promises. `call` runs an export until it is done. */
export async function begin(module, env, waiting, missing) {
    const slow = waiting.map(name => `aim_web_${name}`).filter(name => env[name])
    let exports, stack = 0, promise = null, answer
    for (const name of slow) {
        const act = env[name]
        env[name] = NATIVE ? new WebAssembly.Suspending(act) : (...args) => {
            if (exports.asyncify_get_state() !== RUNNING) {
                // Back where it was, with what it waited for.
                exports.asyncify_stop_rewind()
                return answer
            }
            const said = act(...args)
            if (typeof said?.then !== 'function') return said
            promise = said
            exports.asyncify_start_unwind(stack)
        }
    }
    // Anything that `env` lacks isn't for here, such as the two calls that only a Mac has.
    for (const { name } of WebAssembly.Module.imports(module)) env[name] ??= () => { throw new Error(`${name} is not for ${missing}`) }
    ;({ exports } = await WebAssembly.instantiate(module, { env }))
    async function call(name, ...args) {
        if (NATIVE) return WebAssembly.promising(exports[name])(...args)
        if (!stack) {
            stack = exports.blood_alloc(STACK, 16) >>> 0
            new Uint32Array(exports.memory.buffer, stack, 2).set([stack + 8, stack + STACK])
        }
        let said = exports[name](...args)
        while (exports.asyncify_get_state() === LEAVING) {
            exports.asyncify_stop_unwind()
            answer = await promise
            exports.asyncify_start_rewind(stack)
            said = exports[name](...args)
        }
        return said
    }
    return { exports, call }
}
