/** The parts of a replay that can be checked without simulating it. The layout is in src/replay.blood. */

const HEAD = 59
const SEAL = 8
/** A minute takes about 13 KB. Ten minutes of the least compressible motion still fits. */
export const MOST_BYTES = 256 * 1024
/** Without the player's settings, notes take about 160 bytes. Nothing else should be stored in them. */
const MOST_NOTES = 1024

export interface Replay { id: string, board: string, format: number, elapsed: number, percent: number }

export const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
export const sha256 = async (data: Uint8Array | string) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', (typeof data === 'string' ? new TextEncoder().encode(data) : data) as BufferSource))

/** What the replay says about itself, or why it can't be accepted. */
export async function readReplay(raw: Uint8Array): Promise<Replay | string> {
    if (raw.length < HEAD + SEAL || raw[0] !== 0x41 || raw[1] !== 0x41 || raw[2] !== 0x54) return 'This is not a BreezyAim replay'
    if (raw[3] !== 1) return 'This replay format is not supported'
    const end = raw.length - SEAL
    const seal = await sha256(raw.subarray(0, end))
    for (let i = 0; i < SEAL; i++) if (raw[end + i] !== seal[i]) return 'Damaged replay'
    const view = new DataView(raw.buffer, raw.byteOffset, raw.length)
    const inputs = HEAD + view.getUint32(55, true)
    if (inputs >= end) return 'Damaged replay'
    if (inputs > HEAD + MOST_NOTES) return 'This replay is too large'
    if (raw[46] !== 3) return 'Only finished runs that you played yourself count'
    // The scenario, seed and inputs. The same play is the same run, whatever the rest of the file says.
    const play = new Uint8Array(18 + end - inputs)
    play.set(raw.subarray(4, 22))
    play.set(raw.subarray(inputs, end), 18)
    return {
        id: hex((await sha256(play)).subarray(0, 16)), board: hex(raw.subarray(4, 14)), format: raw[3],
        elapsed: view.getUint32(38, true), percent: view.getFloat64(47, true),
    }
}
