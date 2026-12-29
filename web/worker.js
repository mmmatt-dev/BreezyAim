// Asks the leaderboard server things for the game while it goes on playing. `errands.js` starts it, and src/web.blood does the work.
import * as files from './files.js'
import { calls, held, start, text } from './host.js'

const jobs = []
let next = null, busy = false

async function serve(module) {
    await files.open()
    await start(module, {
        ...calls(line => console.warn(line)),
        aim_web_job: async () => {
            if (busy) postMessage({ done: true })
            if (!jobs.length) await new Promise(go => { next = go })
            busy = true
            return held(jobs.shift())
        },
        aim_web_reply: (at, n) => postMessage({ reply: text(at, n) }),
    }, 'aim_web_serve')
    throw new Error('The worker stopped')
}

onmessage = ({ data: { module, job } }) => {
    // Out of the promise, so that the page hears of it.
    if (module) return void serve(module).catch(e => setTimeout(() => { throw e }))
    jobs.push(job)
    next?.()
    next = null
}
