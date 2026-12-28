// Web Audio for src/speaker/web/audio.blood. Sounds queue one after another.
const RATE = 48000
let audio, end = 0
const playing = new Set()

export const calls = memory => ({
    aim_web_sound_open() {
        try { audio ??= new AudioContext({ latencyHint: 'interactive', sampleRate: RATE }) } catch { return 0 }
        return 1
    },
    // Browsers only allow this once the player has clicked or pressed something.
    aim_web_sound_wake() { if (audio.state !== 'running') audio.resume().catch(() => {}) },
    aim_web_sound_rest() { if (audio.state === 'running') audio.suspend().catch(() => {}) },
    aim_web_sound_play(at, n) {
        const buffer = audio.createBuffer(1, n, RATE)
        buffer.copyToChannel(new Float32Array(memory().buffer, at >>> 0, n), 0)
        const source = new AudioBufferSourceNode(audio, { buffer })
        source.connect(audio.destination)
        source.onended = () => playing.delete(source)
        playing.add(source)
        end = Math.max(end, audio.currentTime)
        source.start(end)
        end += n / RATE
    },
    aim_web_sound_stop() {
        for (const source of playing) source.stop()
        playing.clear()
        end = 0
    },
})
