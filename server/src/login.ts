/**
 * Logging in from a game that has no safe place for a password or a client secret:
 *
 * 1. The game makes up a secret and opens /login with its hash, `code`.
 * 2. After Discord or Steam, the browser delivers a ticket to the desktop listener. CLI users confirm a matching code.
 * 3. The game redeems the secret and ticket together. The CLI polls with the secret alone.
 *
 * Adding a login to an account (`links.ts`) goes the same way, but the game names the player first and redeems it with that player's token.
 */
import { json, readBody, readJson, Refused } from './http'
import { isProvider, PROVIDERS, type Identity, type ProviderName } from './providers'
import { hex, sha256 } from './replay'

export const MINUTES = 10 * 60_000
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)))
export const hash = async (text: string) => hex(await sha256(text))
export const isHash = (text: unknown): text is string => typeof text === 'string' && /^[0-9a-f]{64}$/.test(text)
const escape = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
/** What the player compares. The game shows the same eight characters. */
const short = (code: string) => `${code.slice(0, 4)}-${code.slice(4, 8)}`.toUpperCase()

/** The same bar as in public/*.html. */
const NAV = '<header><nav aria-label="Main"><a class="brand" href="/">BreezyAim</a><a href="/leaderboards">Leaderboards</a><a href="/download">Download</a><a href="/play/">Play in browser</a><a href="https://github.com/mmmatt-dev/BreezyAim" aria-label="Source code on GitHub" title="Source code on GitHub"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg></a></nav></header>'

function page(title: string, body: string, status = 200, headers: Record<string, string> = {}) {
    return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><link rel="stylesheet" href="/style.css">${NAV}<main><h1>${title}</h1>${body}</main></html>`, {
        status, headers: {
            'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
            'content-security-policy': "default-src 'none'; style-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'", ...headers,
        },
    })
}
const again = (why: string, status = 400) => page('Login didn’t work', `<p>${escape(why)}</p><p>Run <code>aim login</code> again.</p>`, status)

/** Browsers only take a __Host- cookie over HTTPS. */
const cookieName = (url: URL) => url.protocol === 'https:' ? '__Host-login' : 'login'

const validPort = (port: string) => /^[1-9][0-9]{3,4}$/.test(port) && Number(port) >= 1024 && Number(port) <= 65535

function start(url: URL, env: Env) {
    const desktop = url.pathname === '/login/desktop'
    const port = url.searchParams.get('port') ?? ''
    if (desktop && !validPort(port)) return again('Invalid game port.')
    const code = url.searchParams.get('code')
    if (!isHash(code)) return again('This link is incomplete.')
    // Versions from before Steam don't say.
    const name = url.searchParams.get('with') ?? 'discord'
    if (!isProvider(name)) return again('This link is incomplete.')
    const provider = PROVIDERS[name]
    if (!provider.ready(env)) return again(`${provider.label} login is not set up on this server.`, 503)
    const state = random(), link = url.searchParams.get('link') === '1'
    const secure = url.protocol === 'https:' ? '; Secure' : ''
    return new Response(null, { status: 302, headers: {
        location: provider.away(url, state, env).href, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
        'set-cookie': `${cookieName(url)}=${state}.${code}.${desktop ? port : ''}.${link ? 'link' : ''}; HttpOnly; SameSite=Lax; Path=/; Max-Age=600${secure}`,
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
    const cookie = request.headers.get('cookie')?.split('; ').find(c => c.startsWith(`${cookieName(url)}=`))
    const [state, code, port, link] = cookie?.slice(cookieName(url).length + 1).split('.') ?? []
    if (!isHash(state) || !isHash(code) || url.searchParams.get('state') !== state) return again('This login has expired or was started in another browser.')
    if (port && !validPort(port)) return again('Invalid game port.')
    const user = await provider.whoIs(url, state, env)
    if (!user) return again(`${provider.label} didn’t log you in.`, 502)
    const ticket = random()
    const now = Date.now()
    // Keep desktop tickets out of the CLI confirmation flow.
    const digest = (port ? 'desktop:' : '') + await hash(ticket)
    let owner = ''
    if (link) {
        // Nothing is added to the account until the game that asked for this redeems it.
        const found = await env.DB.prepare(`UPDATE logins SET ticket = ?2, account = ?3, name = ?4 WHERE code = ?1 AND link = 1 AND provider = ?5 AND account IS NULL AND expires > ?6
            RETURNING (SELECT name FROM players WHERE id = logins.player) AS owner`).bind(code, digest, user.account, user.name, name, now).first<{ owner: string }>()
        if (!found) return again('This login has expired.')
        owner = found.owner
    } else {
        const player = await playerFor(env.DB, name, user)
        await env.DB.batch([
            env.DB.prepare('DELETE FROM logins WHERE expires < ? OR player = ? AND link = 0').bind(now, player),
            env.DB.prepare('INSERT OR REPLACE INTO logins (code, ticket, player, expires) VALUES (?, ?, ?, ?)').bind(code, digest, player, now + MINUTES),
        ])
    }
    const clear = `${cookieName(url)}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${url.protocol === 'https:' ? '; Secure' : ''}`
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

async function collect(request: Request, env: Env) {
    const { secret, ticket } = await readJson(request)
    if (!isHash(secret)) throw new Refused(400, 'Expected a secret of 64 hex digits')
    if (ticket !== undefined && !isHash(ticket)) throw new Refused(400, 'Invalid login ticket')
    const digest = ticket ? 'desktop:' + await hash(ticket) : ''
    // Taking the row away means that only one asker can ever get a token for it.
    const player = await env.DB.prepare('DELETE FROM logins WHERE code = ? AND link = 0 AND (confirmed = 1 OR ticket = ?) AND expires > ? RETURNING player').bind(await hash(secret), digest, Date.now()).first<number>('player')
    if (player === null) return json({ waiting: true })
    const token = random()
    await env.DB.prepare('INSERT INTO tokens (hash, player, created) VALUES (?, ?, ?)').bind(await hash(token), player, Date.now()).run()
    const name = await env.DB.prepare('SELECT name FROM players WHERE id = ?').bind(player).first<string>('name')
    return json({ waiting: false, token, player: name })
}

export async function login(request: Request, url: URL, env: Env): Promise<Response | null> {
    switch (`${request.method} ${url.pathname}`) {
        case 'GET /login/desktop':
        case 'GET /login': return start(url, env)
        case 'GET /login/discord': return back('discord', request, url, env)
        case 'GET /login/steam': return back('steam', request, url, env)
        case 'POST /login/confirm': return confirm(request, env)
        case 'POST /login/token': return collect(request, env)
        default: return null
    }
}

export interface Player {
    id: number, name: string, admin: boolean, banned: boolean, nameFrom: string
    logins: { provider: string, account: string, name: string }[]
    /** Whether they take part, or null if they haven't said. */
    leaderboards: boolean | null
    chosen: number | null, anonymous: boolean
}

/** Who sent this request. The game sends its token with every one that needs a player. Only what concerns their own data is open to banned players. */
export async function whoSent(request: Request, env: Env, orBanned = false): Promise<Player> {
    const token = request.headers.get('authorization')?.match(/^Bearer ([0-9a-f]{64})$/)?.[1]
    const [found, identities] = token ? await env.DB.batch([
        env.DB.prepare('SELECT p.id, p.name, p.banned, p.leaderboards, p.chosen, p.anonymous, p.name_from FROM tokens t JOIN players p ON p.id = t.player WHERE t.hash = ?1').bind(await hash(token)),
        env.DB.prepare('SELECT i.provider, i.account, i.name FROM tokens t JOIN identities i ON i.player = t.player WHERE t.hash = ?1 ORDER BY i.provider').bind(await hash(token)),
    ]) : []
    const row = found?.results[0] as { id: number, name: string, banned: number, leaderboards: number | null, chosen: number | null, anonymous: number, name_from: string } | undefined
    if (!row) throw new Refused(401, 'Log in first: aim login')
    if (row.banned && !orBanned) throw new Refused(403, 'This account is banned')
    // Logins from before names were kept with them are all from Discord.
    const logins = (identities!.results as { provider: string, account: string, name: string | null }[]).map(login => ({ ...login, name: login.name ?? row.name }))
    return {
        id: row.id, name: row.name, banned: !!row.banned, anonymous: !!row.anonymous, chosen: row.chosen, leaderboards: row.leaderboards === null ? null : !!row.leaderboards,
        admin: logins.some(l => l.provider === 'discord' && env.ADMINS.split(/\s+/).includes(l.account)), nameFrom: row.name_from, logins,
    }
}

export async function logout(request: Request, env: Env) {
    const token = request.headers.get('authorization')?.slice('Bearer '.length) ?? ''
    await env.DB.prepare('DELETE FROM tokens WHERE hash = ?').bind(await hash(token)).run()
    return json({ logged_in: false })
}
