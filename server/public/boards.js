/** What the leaderboards page and the Worker's profile pages share, so that both call a leaderboard the same. */

/** As in the game's scenario list. A name without a level is the Normal one. */
export const LEVELS = ['Novice', 'Easy', 'Normal', 'Hard']

/**
 * Boards by type, each with its level. The newest of several with one name keeps the plain label.
 * @template {{ name: string, duration_ms: number }} T
 * @param {T[]} boards Newest first
 */
export function sort(boards) {
    /** @type {Map<string, (T & { type: string, level: string, label: string, title: string })[]>} */
    const found = new Map()
    for (const board of boards) {
        const level = LEVELS.find(l => board.name.endsWith(` ${l}`)) ?? 'Normal'
        const type = board.name.endsWith(` ${level}`) ? board.name.slice(0, -level.length - 1) : board.name
        const group = found.get(type) ?? []
        found.set(type, group)
        /** @param {string} label */
        const taken = label => group.some(b => b.label === label)
        let label = level
        const newest = group.find(b => b.label === level)
        if (newest && newest.duration_ms !== board.duration_ms) label = `${level} ${board.duration_ms / 1000}s`
        for (let n = 2, plain = label; taken(label); n++) label = `${plain} (${n})`
        group.push({ ...board, type, level, label, title: label === level ? board.name : `${type} ${label}` })
    }
    for (const group of found.values()) group.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level))
    return found
}

/** @param {number} score @param {string} unit @param {string} [locale] */
export const scoreText = (score, unit, locale) => unit === 'percent' ? `${score.toFixed(2)}%` : score.toLocaleString(locale, { minimumFractionDigits: 3, maximumFractionDigits: 3 })
