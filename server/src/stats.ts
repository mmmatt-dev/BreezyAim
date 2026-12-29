/** /stats: what `usage.ts` has added up, for admins. They log in with Discord in the browser, which gives that browser a cookie that opens only this page. */
import { escape, page, SCRIPTED } from './page'
import { dayOf, FEATURES, PAGES, SCENARIOS, SYSTEMS } from './usage'

const DAY = 86_400_000
const RANGES = [7, 30, 90, 365]
const STAY = 30 * DAY
const cookieName = (url: URL) => url.protocol === 'https:' ? '__Host-stats' : 'stats'
const isAdmin = (account: string, env: Env) => env.ADMINS.split(/\s+/).includes(account)

const signingKey = (env: Env, use: 'sign' | 'verify') => crypto.subtle.importKey('raw', new TextEncoder().encode(`stats:${env.DISCORD_CLIENT_SECRET}`), { name: 'HMAC', hash: 'SHA-256' }, false, [use])
const cookie = (url: URL, value: string, seconds: number) => `${cookieName(url)}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${seconds}${url.protocol === 'https:' ? '; Secure' : ''}`

/** Whether this browser has logged in as someone who is still an admin. */
async function allowed(request: Request, url: URL, env: Env) {
    const value = request.headers.get('cookie')?.split('; ').find(c => c.startsWith(`${cookieName(url)}=`))?.slice(cookieName(url).length + 1)
    const [, account, until, signed] = value?.match(/^(\d{1,20})\.(\d{13})\.([0-9a-f]{64})$/) ?? []
    // Without the secret, anyone could sign.
    if (!account || !until || !signed || !env.DISCORD_CLIENT_SECRET || Number(until) < Date.now() || !isAdmin(account, env)) return false
    const bytes = Uint8Array.from(signed.match(/../g)!, byte => parseInt(byte, 16))
    return crypto.subtle.verify('HMAC', await signingKey(env, 'verify'), bytes, new TextEncoder().encode(`${account}.${until}`))
}

/** After Discord. Nothing is stored about anyone, admin or not. */
export async function enter(account: string, url: URL, env: Env, clear: string) {
    if (!isAdmin(account, env)) return page('Not for this account', '<p>Only BreezyAim’s admins can see this page.</p>', 403, { 'set-cookie': clear })
    const text = `${account}.${Date.now() + STAY}`
    const signed = new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey(env, 'sign'), new TextEncoder().encode(text)))
    const headers = new Headers({ location: '/stats', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
    headers.append('set-cookie', clear)
    headers.append('set-cookie', cookie(url, `${text}.${Array.from(signed, byte => byte.toString(16).padStart(2, '0')).join('')}`, STAY / 1000))
    return new Response(null, { status: 302, headers })
}

const HEAD = '<meta name="robots" content="noindex"><link rel="icon" href="/img/icon.png"><link rel="stylesheet" href="/stats.css"><script type="module" src="/stats.js"></script>'
const HEADERS = { 'content-security-policy': SCRIPTED, 'cache-control': 'private, no-store' }

const whole = (n: number) => Math.round(n).toLocaleString('en-US')
const percent = (part: number, all: number) => all ? `${(part / all * 100).toFixed(part / all < .1 ? 1 : 0)}%` : '–'

/** A round number at or above `most` whose half is whole too. */
function top(most: number) {
    for (let unit = 1; ; unit *= 10) for (const step of [2, 4, 10]) if (step * unit >= most) return step * unit
}

/** One line over the days. The numbers are in the table below it as well. */
function chart(title: string, what: string, days: string[], values: number[]) {
    const high = top(Math.max(...values)), x = (i: number) => (i / (days.length - 1) * 1000).toFixed(1), y = (n: number) => (200 - n / high * 200).toFixed(1)
    const line = values.map((n, i) => `${x(i)},${y(n)}`).join(' ')
    return `<section class="chart"><h2>${title}</h2>
<div class="plot" data-what="${what}" data-days="${days.join()}" data-values="${values.join()}" data-high="${high}" tabindex="0" role="img" aria-label="${title}, ${days[0]} to ${days.at(-1)}. The table below has every number.">
<div class="ticks"><span>${whole(high)}</span><span>${whole(high / 2)}</span><span>0</span></div>
<svg viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true"><path class="grid" d="M0 0H1000M0 100H1000M0 200H1000"/><polygon points="0,200 ${line} 1000,200"/><polyline points="${line}"/></svg>
<div class="span"><span>${days[0]}</span><span>${days.at(-1)}</span></div></div>
<details><summary>Show as a table</summary><div class="scroll"><table><thead><tr><th>Day<th>${what}</thead><tbody>${days.map((day, i) => `<tr><td>${day}<td>${whole(values[i]!)}`).reverse().join('')}</tbody></table></div></details></section>`
}

interface Total { kind: string, name: string, people: number, uses: number }

/** Names with a bar each, most first. */
function bars(title: string, about: string, columns: string[], rows: { name: string, value: number, cells: string[] }[], none = 'Nothing yet.') {
    const most = Math.max(...rows.map(row => row.value), 1)
    return `<section><h2>${title}</h2>${about && `<p class="about">${about}</p>`}${rows.length ? `<div class="scroll"><table class="bars"><thead><tr><th>${columns.map((c, i) => i ? `<th class="number">${c}` : `${c}<th><span class="unseen">Compared</span>`).join('')}</thead>
<tbody>${rows.sort((a, b) => b.value - a.value).map(row => `<tr><th scope="row">${escape(row.name)}<td class="track"><svg class="bar" width="${Math.max(row.value / most * 100, .5).toFixed(1)}%" height="14" aria-hidden="true"></svg>${row.cells.map(cell => `<td class="number">${cell}`).join('')}`).join('')}</tbody></table></div>` : `<p>${none}</p>`}</section>`
}

const tile = (label: string, value: number, note = '') => `<div><dt>${label}</dt><dd>${whole(value)}</dd>${note && `<dd class="note">${note}</dd>`}</div>`

async function dashboard(url: URL, env: Env) {
    const asked = Number(url.searchParams.get('days')), range = RANGES.includes(asked) ? asked : 30
    const now = Date.now(), today = dayOf(now), days = Array.from({ length: range }, (_, i) => dayOf(now - (range - 1 - i) * DAY)), from = days[0]!
    // Weeks start on Monday, as they do in the game.
    const monday = now - (new Date(now).getUTCDay() + 6) % 7 * DAY, month = today.slice(0, 7), before = dayOf(Date.parse(`${month}-01`) - DAY).slice(0, 7)
    const active = (name: string, first: string, end: string) => env.DB.prepare(`SELECT coalesce(sum(people), 0) AS n FROM usage WHERE kind = 'active' AND name = ? AND day BETWEEN ? AND ?`).bind(name, first, end)
    const [totals, daily, ...counted] = await env.DB.batch([
        env.DB.prepare('SELECT kind, name, sum(people) AS people, sum(uses) AS uses FROM usage WHERE day >= ? GROUP BY kind, name').bind(from),
        env.DB.prepare(`SELECT day, sum(CASE WHEN kind = 'active' THEN people ELSE 0 END) AS players, sum(CASE WHEN kind = 'scenario' THEN uses ELSE 0 END) AS runs, sum(CASE WHEN kind = 'page' THEN uses ELSE 0 END) AS views
            FROM usage WHERE day >= ? AND (kind = 'active' AND name = 'day' OR kind = 'scenario' OR kind = 'page' AND name NOT LIKE 'get-%') GROUP BY day`).bind(from),
        active('day', today, today), active('day', dayOf(now - DAY), dayOf(now - DAY)),
        active('week', dayOf(monday), today), active('week', dayOf(monday - 7 * DAY), dayOf(monday - DAY)),
        active('month', `${month}-01`, today), active('month', `${before}-01`, `${before}-31`),
        active('new', `${month}-01`, today), active('new', `${before}-01`, `${before}-31`),
        env.DB.prepare('SELECT count(*) AS n FROM players'), env.DB.prepare('SELECT count(*) AS n FROM players WHERE leaderboards = 1'),
    ])
    const [day, yesterday, week, lastWeek, thisMonth, lastMonth, fresh, lastFresh, accounts, joined] = counted.map(result => (result.results[0] as { n: number }).n) as [number, number, number, number, number, number, number, number, number, number]
    const byDay = new Map((daily!.results as { day: string, players: number, runs: number, views: number }[]).map(row => [row.day, row]))
    const each = (what: 'players' | 'runs' | 'views') => days.map(day => byDay.get(day)?.[what] ?? 0)
    const all = totals!.results as unknown as Total[], of = (kind: string) => all.filter(row => row.kind === kind)
    const played = of('active').find(row => row.name === 'day')?.people ?? 0
    const share = (kind: string, names: Record<string, string>) => of(kind).map(row => ({ name: names[row.name] ?? row.name, value: row.people, cells: [percent(row.people, played)] }))
    const used = (kind: string, names: Record<string, string>) => of(kind).map(row => ({ name: names[row.name] ?? row.name, value: row.people, cells: [percent(row.people, played), whole(row.uses)] }))
    const runs = of('scenario').map(row => ({ name: SCENARIOS[row.name] ?? row.name, value: row.uses, cells: [whole(row.uses), percent(row.people, played)] }))
    const pages = of('page').map(row => ({ name: PAGES[row.name] ?? row.name, value: row.uses, cells: [whole(row.uses)] }))
    return page('Usage', `<dl class="tiles">${tile('Players today', day, `Yesterday ${whole(yesterday)}`)}${tile('This week', week, `Last week ${whole(lastWeek)}`)}${tile('This month', thisMonth, `Last month ${whole(lastMonth)}`)}${tile('New this month', fresh, `Last month ${whole(lastFresh)}`)}${tile('Accounts', accounts, `${whole(joined)} on the leaderboards`)}</dl>
<nav class="ranges" aria-label="Period">${RANGES.map(n => `<a href="/stats?days=${n}"${n === range ? ' aria-current="page"' : ''}>${n === 365 ? 'Year' : `${n} days`}</a>`).join('')}</nav>
${chart('Players each day', 'Players', days, each('players'))}
${chart('Finished runs each day', 'Runs', days, each('runs'))}
${bars('Features', 'How often a player who opened the game used it that day.', ['Feature', 'Days played', 'Times'], used('feature', FEATURES))}
${bars('Scenarios', '', ['Scenario', 'Runs', 'Days played'], runs)}
${bars('Systems', '', ['System', 'Days played'], share('system', SYSTEMS))}
${bars('Versions', '', ['Version', 'Days played'], share('version', {}))}
${chart('Website pages opened each day', 'Pages', days, each('views'))}
${bars('Website', 'Visitors, countries and the sites they came from are in Cloudflare’s dashboard, under Web Analytics.', ['Page', 'Times'], pages)}
<p class="about">Days are in UTC. Players who turned usage stats off aren’t in here, and one player on two computers counts twice. Reports are anonymous, so anyone could send made-up ones.</p>
<form method="post" action="/stats/logout"><button>Log out</button></form>`, 200, HEADERS, HEAD)
}

export async function stats(request: Request, url: URL, env: Env): Promise<Response | null> {
    switch (`${request.method} ${url.pathname}`) {
        case 'GET /stats': return await allowed(request, url, env) ? dashboard(url, env)
            : page('Usage', '<p>This page is for BreezyAim’s admins.</p><p><a class="button" href="/login?for=stats">Log in with Discord</a></p>', 401, HEADERS, HEAD)
        case 'POST /stats/logout': return new Response(null, { status: 303, headers: { location: '/stats', 'cache-control': 'no-store', 'set-cookie': cookie(url, '', 0) } })
        default: return null
    }
}
