/**
 * Logging in from a game that has no safe place for a password or a client secret:
 *
 * 1. The game makes up a secret and opens /login with its hash, `code`.
 * 2. After Discord, the browser delivers a ticket to the desktop listener. CLI users confirm a matching code.
 * 3. The game redeems the secret and ticket together. The CLI polls with the secret alone.
 *
 * The browser version goes the same way, with a cookie in place of the desktop listener: the ticket stays in the browser that logged in,
 * so only a game in that same browser can redeem it. It gets a session (`sessions.ts`) and never sees a token.
 *
 * Adding a login to an account (`links.ts`) goes the same way, but the game names the player first and redeems it with that player's token.
 */
import { json, readBody, readJson, Refused } from './http'
import { escape, page } from './page'
import { isProvider, PROVIDERS, type Identity, type ProviderName } from './providers'
import { hex, sha256 } from './replay'
import { cookie, readCookie, startSession, tokenHash } from './sessions'
import { enter } from './stats'

export const MINUTES = 10 * 60_000
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)))
export const hash = async (text: string) => hex(await sha256(text))
export const isHash = (text: unknown): text is string => typeof text === 'string' && /^[0-9a-f]{64}$/.test(text)
/** What the player compares. The game shows the same eight characters. */
const short = (code: string) => `${code.slice(0, 4)}-${code.slice(4, 8)}`.toUpperCase()

const again = (why: string, status = 400) => page('Login didn’t work', `<p>${escape(why)}</p><p>Go back to BreezyAim and try again. On the command line, run <code>aim login</code>.</p>`, status)

/** For the browser version, whose window this is. `/login.js` tells the game that asked for this login, then closes it. */
const tell = (code: string, how: 'done' | 'failed', title: string, text: string, status = 200, headers: Record<string, string> = {}) =>
    page(title, `<p>${escape(text)}</p>`, status, headers, `<meta name="login" content="${code}.${how}"><script type="module" src="/login.js"></script>`)

/** In place of a port, for the browser version. */
const WEB = 'web'
const validPort = (port: string) => /^[1-9][0-9]{3,4}$/.test(port) && Number(port) >= 1024 && Number(port) <= 65535

function start(url: URL, env: Env) {
    const desktop = url.pathname === '/login/desktop', web = url.pathname === '/login/web'
    const port = desktop ? url.searchParams.get('port') ?? '' : web ? WEB : ''
    if (desktop && !validPort(port)) return again('Invalid game port.')
    // An admin's browser, for /stats. There is no game to go back to.
    const stats = !desktop && !web && url.searchParams.get('for') === 'stats'
    const code = stats ? 'stats' : url.searchParams.get('code')
    if (!stats && !isHash(code)) return again('This link is incomplete.')
    const name = stats ? 'discord' : url.searchParams.get('with') ?? 'discord'
    if (!isProvider(name)) {
        const why = 'This login is unavailable. Please use Discord.'
        return web ? tell(code!, 'failed', 'Login didn’t work', why, 400) : again(why)
    }
    const provider = PROVIDERS[name]
    if (!provider.ready(env)) {
        const why = `${provider.label} login is not set up on this server.`
        return web ? tell(code!, 'failed', 'Login didn’t work', why, 503) : again(why, 503)
    }
    const state = random(), link = url.searchParams.get('link') === '1'
    return new Response(null, { status: 302, headers: {
        location: provider.away(url, state, env).href, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
        'set-cookie': cookie(url, 'login', `${state}.${code}.${port}.${link ? 'link' : ''}`, MINUTES / 1000),
    } })
}

/** All that is kept of a login once its account is gone, and only if it was banned. */
export const loginHash = (provider: string, account: string) => hash(`${provider}:${account}`)

/** Keep the name that this provider has now, and show it if it's the one the player chose. */
export const rename = (db: D1Database, player: number, provider: string, name: string) => [
    db.prepare('UPDATE identities SET name = ?3 WHERE player = ?1 AND provider = ?2 AND name IS NOT ?3').bind(player, provider, name),
    db.prepare('UPDATE players SET name = ?3 WHERE id = ?1 AND name_from = ?2 AND name <> ?3').bind(player, provider, name),
]

/** The player behind an account, made on their first login. */
async function playerFor(db: D1Database, provider: ProviderName, { account, name }: Identity): Promise<number> {
    const find = () => db.prepare('SELECT player FROM identities WHERE provider = ? AND account = ?').bind(provider, account).first<number>('player')
    const known = await find()
    if (known !== null) {
        await db.batch(rename(db, known, provider, name))
        return known
    }
    // Random, because SQLite would give the ID of a deleted account to the next player. It also doesn't say who joined when.
    const id = 1_000_000_000 + crypto.getRandomValues(new Uint32Array(1))[0]!
    const banned = await loginHash(provider, account)
    // In one transaction, so two first logins at once can't make two players.
    await db.batch([
        db.prepare(`INSERT INTO players (id, name, name_from, created, banned) SELECT ?, ?, ?, ?, EXISTS (SELECT 1 FROM banned_logins WHERE hash = ?)
            WHERE NOT EXISTS (SELECT 1 FROM identities WHERE provider = ? AND account = ?)`).bind(id, name, provider, Date.now(), banned, provider, account),
        db.prepare('INSERT INTO identities (provider, account, player, name) SELECT ?, ?, ?, ? WHERE changes() = 1').bind(provider, account, id, name),
        // The player carries the ban again, so an admin can lift it.
        db.prepare('DELETE FROM banned_logins WHERE hash = ?').bind(banned),
    ])
    return (await find())!
}

async function back(name: ProviderName, request: Request, url: URL, env: Env) {
    const provider = PROVIDERS[name]
    const [state, code, port, link] = readCookie(request, 'login')?.split('.') ?? []
    if (!isHash(state) || code !== 'stats' && !isHash(code) || url.searchParams.get('state') !== state) return again('This login has expired or was started in another browser.')
    const web = port === WEB
    if (port && !web && !validPort(port)) return again('Invalid game port.')
    const clear = cookie(url, 'login', '')
    const failed = (why: string, status?: number) => web ? tell(code!, 'failed', 'Login didn’t work', `${why} Go back to BreezyAim and try again.`, status ?? 400, { 'set-cookie': clear }) : again(why, status)
    const user = await provider.whoIs(url, state, env)
    if (!user) return failed(`${provider.label} didn’t log you in.`, 502)
    if (code === 'stats') return name === 'discord' ? enter(user.account, url, env, clear) : again('This link is incomplete.')
    const ticket = random()
    const now = Date.now()
    // Keep these tickets out of the CLI confirmation flow.
    const digest = (web ? 'web:' : port ? 'desktop:' : '') + await hash(ticket)
    let owner = ''
    if (link) {
        // Nothing is added to the account until the game that asked for this redeems it.
        const found = await env.DB.prepare(`UPDATE logins SET ticket = ?2, account = ?3, name = ?4 WHERE code = ?1 AND link = 1 AND provider = ?5 AND account IS NULL AND expires > ?6
            RETURNING (SELECT name FROM players WHERE id = logins.player) AS owner`).bind(code, digest, user.account, user.name, name, now).first<{ owner: string }>()
        if (!found) return failed('This login has expired.')
        owner = found.owner
    } else {
        const player = await playerFor(env.DB, name, user)
        await env.DB.batch([
            env.DB.prepare('DELETE FROM logins WHERE expires < ? OR player = ? AND link = 0').bind(now, player),
            env.DB.prepare('INSERT OR REPLACE INTO logins (code, ticket, player, expires) VALUES (?, ?, ?, ?)').bind(code, digest, player, now + MINUTES),
        ])
    }
    if (web) {
        const done = tell(code!, 'done', 'That’s done', 'Go back to BreezyAim. You can close this window.')
        for (const value of [clear, cookie(url, 'ticket', ticket, MINUTES / 1000, 'Strict')]) done.headers.append('set-cookie', value)
        return done
    }
    if (port) return new Response(null, { status: 302, headers: {
        location: `http://127.0.0.1:${port}/login/${code}/${ticket}`,
        'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'set-cookie': clear,
    } })
    const what = link ? `<p>Your ${provider.label} login, <strong>${escape(user.name)}</strong>, will be added to the BreezyAim account <strong>${escape(owner)}</strong>. Your game should show this code:</p>`
        : `<p>You’re logged in as <strong>${escape(user.name)}</strong>. Your game should show this code:</p>`
    return page('Is this your game?', `${what}<p class="code">${short(code)}</p>
<p><strong>Logging in makes nothing public.</strong> We keep your ${provider.label} ID and display name so that you can log in again. Joining the leaderboards is a separate choice in the game. <a href="/privacy">What we store and what others can see</a></p>
<p>Only continue if <strong>you</strong> just started this login in BreezyAim. If someone sent you a link, close this page.</p>
<form method="post" action="/login/confirm"><input type="hidden" name="code" value="${code}"><input type="hidden" name="ticket" value="${ticket}"><button>Yes, ${link ? 'add it' : 'log in my game'}</button></form>`,
        200, { 'set-cookie': clear })
}

async function confirm(request: Request, env: Env) {
    const form = new URLSearchParams(new TextDecoder().decode(await readBody(request, 1024)))
    const done = await env.DB.prepare('UPDATE logins SET confirmed = 1 WHERE code = ? AND ticket = ? AND expires > ?')
        .bind(form.get('code') ?? '', await hash(form.get('ticket') ?? ''), Date.now()).run()
    return done.meta.changes ? page('That’s done', '<p>Go back to BreezyAim. You can close this page.</p>') : again('This login has expired.')
}

/** What a login's row has to have for this request to redeem it: the ticket from the desktop listener, or from this browser's cookie. */
export async function ticketDigest(request: Request, ticket: unknown) {
    if (ticket !== undefined && !isHash(ticket)) throw new Refused(400, 'Invalid login ticket')
    if (ticket) return 'desktop:' + await hash(ticket)
    const kept = readCookie(request, 'ticket')
    return isHash(kept) ? 'web:' + await hash(kept) : ''
}

async function collect(request: Request, url: URL, env: Env) {
    const { secret, ticket } = await readJson(request)
    if (!isHash(secret)) throw new Refused(400, 'Expected a secret of 64 hex digits')
    const digest = await ticketDigest(request, ticket)
    // Taking the row away means that only one asker can ever get a token for it.
    const row = await env.DB.prepare('DELETE FROM logins WHERE code = ? AND link = 0 AND (confirmed = 1 OR ticket = ?) AND expires > ? RETURNING player, ticket').bind(await hash(secret), digest, Date.now()).first<{ player: number, ticket: string }>()
    if (!row) return json({ waiting: true })
    const { player } = row, token = random(), web = row.ticket.startsWith('web:')
    const begun = web ? await startSession(request, token, player, env) : null
    if (!begun) await env.DB.prepare('INSERT INTO tokens (hash, player, created) VALUES (?, ?, ?)').bind(await hash(token), player, Date.now()).run()
    const name = await env.DB.prepare('SELECT name FROM players WHERE id = ?').bind(player).first<string>('name')
    if (!begun) return json({ waiting: false, token, player: name })
    const answer = json({ waiting: false, session: begun.session, player: name })
    for (const value of [begun.cookie, cookie(url, 'ticket', '', 0, 'Strict')]) answer.headers.append('set-cookie', value)
    return answer
}

export async function login(request: Request, url: URL, env: Env): Promise<Response | null> {
    switch (`${request.method} ${url.pathname}`) {
        case 'GET /login/desktop':
        case 'GET /login/web':
        case 'GET /login': return start(url, env)
        case 'POST /login/confirm': return confirm(request, env)
        case 'POST /login/token': return collect(request, url, env)
        default: {
            const provider = url.pathname.slice('/login/'.length)
            return request.method === 'GET' && url.pathname.startsWith('/login/') && isProvider(provider) ? back(provider, request, url, env) : null
        }
    }
}

export interface Player {
    id: number, name: string, admin: boolean, banned: boolean, nameFrom: string
    logins: { provider: string, account: string, name: string }[]
    /** Whether they take part, or null if they haven't said. */
    leaderboards: boolean | null
    chosen: number | null, anonymous: boolean
    /** Whether they have a public page with all their scores. */
    profile: boolean
}

/** Who sent this request. The game sends its token with every one that needs a player. Only what concerns their own data is open to banned players. */
export async function whoSent(request: Request, env: Env, orBanned = false): Promise<Player> {
    const token = await tokenHash(request), now = Date.now()
    const [found, identities] = token ? await env.DB.batch([
        env.DB.prepare('SELECT p.id, p.name, p.banned, p.leaderboards, p.chosen, p.anonymous, p.profile, p.name_from FROM tokens t JOIN players p ON p.id = t.player WHERE t.hash = ?1 AND (t.expires IS NULL OR t.expires > ?2)').bind(token, now),
        env.DB.prepare('SELECT i.provider, i.account, i.name FROM tokens t JOIN identities i ON i.player = t.player WHERE t.hash = ?1 ORDER BY i.provider').bind(token),
    ]) : []
    const row = found?.results[0] as { id: number, name: string, banned: number, leaderboards: number | null, chosen: number | null, anonymous: number, profile: number, name_from: string } | undefined
    if (!row) throw new Refused(401, 'Log in first: aim login')
    if (row.banned && !orBanned) throw new Refused(403, 'This account is banned')
    // Logins from before names were kept with them are all from Discord.
    const logins = (identities!.results as { provider: string, account: string, name: string | null }[]).map(login => ({ ...login, name: login.name ?? row.name }))
    return {
        id: row.id, name: row.name, banned: !!row.banned, anonymous: !!row.anonymous, profile: !!row.profile, chosen: row.chosen, leaderboards: row.leaderboards === null ? null : !!row.leaderboards,
        admin: logins.some(l => l.provider === 'discord' && env.ADMINS.split(/\s+/).includes(l.account)), nameFrom: row.name_from, logins,
    }
}

export async function logout(request: Request, env: Env) {
    await env.DB.prepare('DELETE FROM tokens WHERE hash = ?').bind(await tokenHash(request)).run()
    return json({ logged_in: false })
}
