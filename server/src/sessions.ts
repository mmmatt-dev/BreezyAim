/**
 * Logins of the browser version. The token is in a cookie that no script can read. The game only knows the session's ID, which it
 * sends as a header with every request that needs the player:
 *
 * - Other websites can make a browser send the cookie, but not the header. So the cookie alone does nothing.
 * - A tab that still has the ID of an earlier login can't act for the one that replaced it.
 */
import { hash, isHash } from './login'

const DAY = 86_400_000
/** How long a login lasts without opening the game. */
export const STAY = 90 * DAY
export const SESSION_HEADER = 'x-breezyaim-session'

/** Browsers only take a __Host- cookie over HTTPS. */
const cookieName = (url: URL, name: string) => url.protocol === 'https:' ? `__Host-${name}` : name

export function readCookie(request: Request, name: string) {
    const start = `${cookieName(new URL(request.url), name)}=`
    return request.headers.get('cookie')?.split('; ').find(c => c.startsWith(start))?.slice(start.length)
}

/** `Lax` is for a login, which comes back from another website. Nothing for `seconds` takes the cookie away. */
export const cookie = (url: URL, name: string, value: string, seconds = 0, sameSite: 'Lax' | 'Strict' = 'Lax') =>
    `${cookieName(url, name)}=${value}; HttpOnly; SameSite=${sameSite}; Path=/; Max-Age=${seconds}${url.protocol === 'https:' ? '; Secure' : ''}`

const sessionCookie = (request: Request, token: string, seconds: number) => cookie(new URL(request.url), 'session', token, seconds, 'Strict')
const sessionId = (token: string) => hash(`session:${token}`)

/** The hash of the token that came with a request, from the installed game or from a browser. */
export async function tokenHash(request: Request): Promise<string | null> {
    const sent = request.headers.get('authorization')?.match(/^Bearer ([0-9a-f]{64})$/)?.[1]
    if (sent) return hash(sent)
    const token = readCookie(request, 'session'), id = request.headers.get(SESSION_HEADER)
    return id && isHash(token) && await sessionId(token) === id ? hash(token) : null
}

/** Turn a new token into this browser's login. It takes the place of the one before. */
export async function startSession(request: Request, token: string, player: number, env: Env) {
    const now = Date.now(), old = readCookie(request, 'session')
    await env.DB.batch([
        env.DB.prepare('DELETE FROM tokens WHERE expires < ?1 OR hash = ?2').bind(now, old ? await hash(old) : ''),
        env.DB.prepare('INSERT INTO tokens (hash, player, created, expires) VALUES (?, ?, ?, ?)').bind(await hash(token), player, now, now + STAY),
    ])
    return { session: await sessionId(token), cookie: sessionCookie(request, token, STAY / 1000) }
}

/** Start the time over, at most once a day. The game asks who is logged in whenever it opens. */
export async function keepSession(request: Request, answer: Response, env: Env) {
    const token = readCookie(request, 'session'), key = !request.headers.has('authorization') && await tokenHash(request)
    if (!key || !token) return answer
    const until = Date.now() + STAY
    const { meta } = await env.DB.prepare('UPDATE tokens SET expires = ? WHERE hash = ? AND expires < ?').bind(until, key, until - DAY).run()
    if (meta.changes) answer.headers.append('set-cookie', sessionCookie(request, token, STAY / 1000))
    return answer
}

/** After a request that ended this browser's login. */
export async function endSession(request: Request, done: Promise<Response>) {
    // A tab with an earlier login must not take away the cookie of the newer one.
    const ours = !request.headers.has('authorization') && await tokenHash(request)
    const answer = await done
    if (ours) answer.headers.append('set-cookie', sessionCookie(request, '', 0))
    return answer
}
