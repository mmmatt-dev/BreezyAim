// Logins of the browser version, which live in cookies (`src/sessions.ts`).
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, beforeEach, test } from 'node:test'
import { base, call, logIn, nextAddress, publish, run, sha, start, steamAnswer, stop, stored } from './local.ts'

before(start)
after(stop)
beforeEach(nextAddress)

/** A browser with cookies of its own, and what the game in it does. */
function browser() {
    const jar = new Map<string, string>()
    const ask = async (method: string, where: string, session = '', body?: object | Buffer) => {
        const answer = await fetch(new URL(where, base), { method, redirect: 'manual', body: body && (Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body)),
            headers: { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '), ...session && { 'x-breezyaim-session': session } } })
        for (const line of answer.headers.getSetCookie()) {
            const [, name, value] = line.match(/^([^=]+)=([^;]*)/)!
            assert.match(line, /; HttpOnly; SameSite=(Lax|Strict); Path=\//)
            if (line.includes('Max-Age=0')) jar.delete(name!); else jar.set(name!, value!)
        }
        return answer
    }
    /** Through the provider and back. Returns the page that the window ends on. */
    const visit = async (code: string, account: string, more = '') => {
        const away = new URL((await ask('GET', `/login/web?code=${code}${more}`)).headers.get('location')!)
        return ask('GET', more.includes('steam') ? steamAnswer(away, account) : `/login/discord?code=${account}&state=${away.searchParams.get('state')}`)
    }
    const logIn = async (account: string) => {
        const secret = randomBytes(32).toString('hex')
        assert.equal((await visit(sha(secret).toString('hex'), account)).status, 200)
        return (await (await ask('POST', '/login/token', '', { secret })).json() as any).session as string
    }
    return { jar, ask, visit, logIn }
}

test('a browser logs in without its page ever seeing the token', async () => {
    const mine = browser(), secret = randomBytes(32).toString('hex'), code = sha(secret).toString('hex')
    const page = await mine.visit(code, '90'), html = await page.text()
    assert.match(html, new RegExp(`<meta name="login" content="${code}.done">`))
    assert.match(page.headers.get('content-security-policy')!, /script-src 'self'/)
    const ticket = mine.jar.get('ticket')!
    assert.match(ticket, /^[0-9a-f]{64}$/)
    assert.ok(!html.includes(ticket))

    // Whoever made the link has the secret, but not this browser's ticket. The other ways to log in don't take it either.
    assert.deepEqual((await call('POST', '/login/token', '', { secret })).body, { waiting: true })
    assert.deepEqual((await call('POST', '/login/token', '', { secret, ticket })).body, { waiting: true })
    assert.equal((await fetch(`${base}/login/confirm`, { method: 'POST', body: new URLSearchParams({ code, ticket }) })).status, 400)

    const got = await mine.ask('POST', '/login/token', '', { secret }), body = await got.json() as any, token = mine.jar.get('session')!
    assert.deepEqual([body.waiting, body.player, 'token' in body], [false, 'Player 90', false])
    assert.match(got.headers.getSetCookie().find(line => line.startsWith('session='))!, /SameSite=Strict/)
    assert.ok(!JSON.stringify(body).includes(token) && token !== body.session)
    assert.ok(!mine.jar.has('ticket'))
    assert.deepEqual(await (await mine.ask('POST', '/login/token', '', { secret })).json(), { waiting: true }, 'only once')

    // Logging in joins nothing.
    const me = await (await mine.ask('GET', '/api/me', body.session)).json() as any
    assert.deepEqual([me.player, me.leaderboards], ['Player 90', null])
    await publish()
    assert.equal((await mine.ask('POST', '/api/runs', body.session, run(41, 9000))).status, 403)
    assert.equal((await mine.ask('PATCH', '/api/me', body.session, { leaderboards: true })).status, 200)
    assert.equal((await mine.ask('POST', '/api/runs', body.session, run(41, 9000))).status, 200)
})

test('a session needs its cookie and its ID, and ends when it should', async () => {
    const mine = browser(), session = await mine.logIn('91'), status = async (id: string) => (await mine.ask('GET', '/api/me', id)).status
    assert.equal(await status(session), 200)
    // Another website can make the browser send only the cookie. The ID alone is no login either.
    for (const [method, where] of [['GET', '/api/me'], ['PATCH', '/api/me'], ['POST', '/api/runs'], ['DELETE', '/api/scores'], ['DELETE', '/api/account']] as const) assert.equal((await mine.ask(method, where, '', method === 'GET' ? undefined : {})).status, 401)
    assert.equal(await status('0'.repeat(64)), 401)
    assert.equal((await fetch(`${base}/api/me`, { headers: { 'x-breezyaim-session': session } })).status, 401)

    // A tab left over from an earlier login can't act for the new one, or end it.
    const later = await mine.logIn('92')
    assert.deepEqual([await status(session), await status(later)], [401, 200])
    await mine.ask('DELETE', '/api/me', session)
    assert.equal(await status(later), 200)
    assert.equal(await stored(async env => (await env.DB.prepare("SELECT count(*) AS n FROM tokens t JOIN identities i ON i.player = t.player WHERE i.account = '91'").first<number>('n'))), 0, 'the replaced login is gone')

    // Its time starts over when the game opens, but not on every request.
    const key = sha(mine.jar.get('session')!).toString('hex'), DAY = 86_400_000
    const expires = (to?: number) => stored(async env => {
        if (to) await env.DB.prepare('UPDATE tokens SET expires = ? WHERE hash = ?').bind(to, key).run()
        return (await env.DB.prepare('SELECT expires FROM tokens WHERE hash = ?').bind(key).first<number>('expires'))!
    })
    const first = await expires()
    assert.ok(Math.abs(first - Date.now() - 90 * DAY) < 60_000)
    assert.equal((await mine.ask('GET', '/api/me', later)).headers.getSetCookie().length, 0)
    await expires(Date.now() + 5 * DAY)
    assert.match((await mine.ask('GET', '/api/me', later)).headers.getSetCookie()[0]!, /^session=.*Max-Age=7776000/)
    assert.ok(await expires() > Date.now() + 89 * DAY)
    await expires(Date.now() - 1)
    assert.equal(await status(later), 401)

    // Logging out takes the cookie away, and so does deleting the account.
    const third = await mine.logIn('92')
    assert.equal(await expires(), null, 'the next login clears what has expired')
    assert.equal((await mine.ask('DELETE', '/api/me', third)).status, 200)
    assert.ok(!mine.jar.has('session'))
    const fourth = await mine.logIn('92'), { player_id } = await (await mine.ask('GET', '/api/me', fourth)).json() as any
    assert.equal((await mine.ask('DELETE', '/api/account', fourth, { player_id })).status, 200)
    assert.ok(!mine.jar.has('session'))
    // The installed game's logins don't run out.
    const token = await logIn('93')
    assert.equal(await stored(async env => env.DB.prepare('SELECT expires FROM tokens WHERE hash = ?').bind(sha(token).toString('hex')).first('expires')), null)
})

test('a browser can add a login, but nobody can add one to their account from another browser', async () => {
    const mine = browser(), session = await mine.logIn('94'), steam = '76561190000000094'
    const secret = randomBytes(32).toString('hex'), code = sha(secret).toString('hex')
    assert.equal((await mine.ask('POST', '/api/link', session, { code, provider: 'steam' })).status, 200)
    // Someone else follows the link. Their login waits in their own browser, and the one who sent it can't redeem it.
    const theirs = browser()
    assert.match(await (await theirs.visit(code, steam, '&with=steam&link=1')).text(), /\.done"/)
    assert.deepEqual(await (await mine.ask('POST', '/api/links', session, { secret })).json(), { waiting: true })

    const again = randomBytes(32).toString('hex')
    await mine.ask('POST', '/api/link', session, { code: sha(again).toString('hex'), provider: 'steam' })
    await mine.visit(sha(again).toString('hex'), steam, '&with=steam&link=1')
    assert.deepEqual((await (await mine.ask('POST', '/api/links', session, { secret: again })).json() as any).providers, ['discord', 'steam'])

    // A login that fails says so to the game that waits for it.
    const lost = sha(randomBytes(32)).toString('hex')
    assert.match(await (await mine.visit(lost, 'bad')).text(), new RegExp(`${lost}\\.failed`))
})
