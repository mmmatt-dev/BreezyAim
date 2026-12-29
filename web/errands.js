// Hands what the game wants from the leaderboard server to workers: one for scores and one for uploads, so neither waits for the other or
// holds up the game. A worker starts with its first job and ends when it has had none for a while.
const REST = 60000

/** `wake` tells the game that there are answers. */
export function errands(module, wake) {
    const lanes = [{ jobs: [] }, { jobs: [] }], answers = []
    function end(lane) {
        clearTimeout(lane.rest)
        lane.worker?.terminate()
        lane.worker = null
    }
    function begin(lane) {
        const worker = lane.worker = new Worker('worker.js', { type: 'module' })
        worker.onmessage = ({ data }) => {
            if (data.reply) { answers.push(data.reply); wake() }
            if (!data.done) return
            lane.jobs.shift()
            if (!lane.jobs.length) lane.rest = setTimeout(end, REST, lane)
        }
        // It couldn't load, maybe offline. The game decides what that means for each job.
        worker.onerror = () => {
            end(lane)
            answers.push(...lane.jobs.splice(0).map(job => `{"lost":${job}}`))
            wake()
        }
        worker.postMessage({ module })
    }
    return {
        hand(at, job) {
            const lane = lanes[at]
            clearTimeout(lane.rest)
            if (!lane.worker) begin(lane)
            lane.jobs.push(job)
            lane.worker.postMessage({ job })
        },
        take: () => answers.splice(0).join('\n'),
    }
}
