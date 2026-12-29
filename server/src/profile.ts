/**
 * A player's public page: their best run on each leaderboard. It only exists for players who asked for one, and shows nothing that the
 * leaderboards don't. One batch of two statements gives everything, and filtering and sorting happen in the browser.
 */
import { LEVELS, scoreText, sort } from '../public/boards.js'
import { json, Refused } from './http'
import { CSP, escape, page } from './page'

/** The leaderboards list this many, so a lower rank isn't counted. That also bounds what a profile costs. */
const LISTED = 100

interface Best { board: string, scenario: string, level: string, unit: string, duration_ms: number, score: number, rank: number | null, run: string, at: number }
interface Row { player: string, board: string | null, unit: string, score: number, run: string, at: number, above: number }
interface Profile { player_id: number, player: string, bests: Best[] }

async function find(id: string, env: Env): Promise<Profile> {
    const [mine, boards] = /^[1-9][0-9]{0,14}$/.test(id) ? await env.DB.batch([
        // `best` already leaves out hidden runs. A player without scores still gives a row.
        env.DB.prepare(`SELECT CASE WHEN p.anonymous THEN 'Player ' || p.id ELSE p.name END AS player, r.board, b.unit, r.score, r.id AS run, r.created AS at,
            (SELECT count(*) FROM (SELECT 1 FROM runs o WHERE o.board = r.board AND o.best = 1 AND o.score > r.score LIMIT ${LISTED})) AS above
            FROM players p LEFT JOIN runs r ON r.player = p.id AND r.best = 1 LEFT JOIN boards b ON b.id = r.board
            WHERE p.id = ? AND p.profile = 1 AND p.banned = 0 AND p.leaderboards IS NOT 0`).bind(Number(id)),
        // What a leaderboard is called depends on the others with its name.
        env.DB.prepare('SELECT id, name, duration AS duration_ms FROM boards ORDER BY name, created DESC'),
    ]) : []
    const rows = (mine?.results ?? []) as unknown as Row[]
    // The same answer whether they never had a profile, turned it off, left, were banned or deleted their account.
    if (!rows[0]) throw new Refused(404, 'This player has no public profile')
    const named = new Map([...sort(boards!.results as { id: string, name: string, duration_ms: number }[]).values()].flat().map(board => [board.id, board]))
    const bests = rows.filter(row => row.board !== null).map(({ board, unit, score, run, at, above }) => {
        const { title, level, duration_ms } = named.get(board!)!
        return { board: board!, scenario: title, level, unit, duration_ms, score, rank: above < LISTED ? above + 1 : null, run, at }
    })
    bests.sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.scenario.localeCompare(b.scenario))
    return { player_id: Number(id), player: rows[0].player, bests }
}

const CACHE = { 'cache-control': 'public, max-age=15' }

/** For agents and the command line. */
export async function profile(id: string, url: URL, env: Env) {
    const { bests, ...player } = await find(id, env)
    return json({ ...player, bests: bests.map(best => ({ ...best, url: `${url.origin}/replay/${best.run}` })) }, CACHE)
}

const rankText = (rank: number | null) => rank === null ? `${LISTED}+` : `${rank}`
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

function row(best: Best) {
    const scenario = escape(best.scenario), rank = rankText(best.rank), day = new Date(best.at).toISOString().slice(0, 10)
    return `<tr data-name="${scenario}" data-level="${best.level}" data-rank="${best.rank ?? LISTED + 1}" data-at="${best.at}"><td><span class="rank" data-rank="${rank}">${rank}</span>
<td class="scenario"><a href="/leaderboards#${best.board}">${scenario}</a><td class="score">${scoreText(best.score, best.unit, 'en')}<td class="date"><time datetime="${new Date(best.at).toISOString()}">${day}</time>
<td><a class="button" href="/replay/${best.run}" aria-label="Watch the ${scenario} replay in the browser">Watch</a><a class="button plain" href="breezyaim://replay/${best.run}" aria-label="Open the ${scenario} replay in the app">Open in app</a>`
}

export async function profilePage(url: URL, env: Env) {
    const head = '<meta name="robots" content="noindex"><link rel="icon" href="/img/icon.png">', policy = `${CSP}; img-src 'self'; script-src 'self'`
    try {
        const { player_id, player, bests } = await find(url.pathname.slice('/players/'.length), env)
        const name = escape(player), first = bests.filter(best => best.rank === 1).length, top = bests.filter(best => best.rank && best.rank <= 10).length
        const about = bests.length ? [plural(bests.length, 'personal best'), ...first ? [plural(first, 'first place')] : [], ...top > first ? [`${top} in the top 10`] : []].join(', ') : 'No scores on the leaderboards right now'
        const shown = bests.slice(0, 3).map(best => `${best.rank ? `#${best.rank} on ` : ''}${best.scenario} (${scoreText(best.score, best.unit, 'en')})`)
        const card = escape(`${about}.${shown.length ? ` ${shown.join(', ')}.` : ''}`), title = `${name} on BreezyAim`
        const levels = [...new Set(bests.map(best => best.level))]
        return page(name, `<p>${about}.</p>${bests.length ? `
<form id="filters" class="filters" hidden><input id="find" type="search" placeholder="Search scenarios" aria-label="Search scenarios" autocomplete="off">
<select id="level" aria-label="Difficulty"><option value="">All difficulties${LEVELS.filter(level => levels.includes(level)).map(level => `<option>${level}`).join('')}</select>
<select id="order" aria-label="Sort by"><option value="rank">Best rank<option value="at">Newest<option value="name">Scenario</select></form>
<p id="none" role="status" hidden>No scores match.</p>
<table id="table"><thead><tr><th>Rank<th>Scenario<th class="score">Score<th class="date">Date<th><span class="unseen">Replay</span></thead><tbody id="entries">${bests.map(row).join('')}</tbody></table>
<p id="help"><strong>Watch</strong> plays the replay in your browser. <strong>Open in app</strong> needs <a href="/download">the desktop game</a>.</p>` : ''}
<p class="others">Players choose whether to have a page like this. <a href="/privacy">What we store and what others can see</a></p>`, 200, { ...CACHE, 'content-security-policy': policy }, `${head}
<meta name="description" content="${card}"><meta property="og:title" content="${title}"><meta property="og:description" content="${card}"><meta property="og:site_name" content="BreezyAim"><meta property="og:type" content="profile">
<meta property="og:url" content="${url.origin}/players/${player_id}"><meta property="og:image" content="${url.origin}/img/profile.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="BreezyAim player profile">
<meta name="twitter:card" content="summary_large_image"><link rel="stylesheet" href="/board.css"><script type="module" src="/profile.js"></script>`)
    } catch (error) {
        if (error instanceof Refused) return page('Profile not found', `<p>${escape(error.message)}. It may be off, or the link may be incomplete.</p><p><a href="/leaderboards">See the leaderboards</a></p>`, error.status, { 'content-security-policy': policy }, head)
        throw error
    }
}
