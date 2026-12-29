/** Who players can log in with. Each sends the browser away and later says who came back. */
const WAIT = 10 * 60_000

export interface Identity { account: string, name: string }
interface Provider {
    label: string
    ready(env: Env): boolean
    /** Where the browser goes. `state` has to come back with it. */
    away(url: URL, state: string, env: Env): URL
    /** Null if they can't be believed or didn't answer. */
    whoIs(url: URL, state: string, env: Env): Promise<Identity | null>
}

const text = (value: unknown) => typeof value === 'string' ? value : ''

const discord: Provider = {
    label: 'Discord',
    ready: env => !!env.DISCORD_CLIENT_ID && !!env.DISCORD_CLIENT_SECRET,
    away(url, state, env) {
        const to = new URL('/oauth2/authorize', env.DISCORD_URL)
        to.search = new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, response_type: 'code', redirect_uri: `${url.origin}/login/discord`, scope: 'identify', state }).toString()
        return to
    },
    async whoIs(url, _state, env) {
        const code = url.searchParams.get('code')
        if (!code) return null
        const granted = await fetch(new URL('/api/v10/oauth2/token', env.DISCORD_URL), {
            method: 'POST', headers: { authorization: `Basic ${btoa(`${env.DISCORD_CLIENT_ID}:${env.DISCORD_CLIENT_SECRET}`)}` },
            body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: `${url.origin}/login/discord` }),
        })
        if (!granted.ok) return null
        const { access_token } = await granted.json<{ access_token?: string }>()
        const asked = await fetch(new URL('/api/v10/users/@me', env.DISCORD_URL), { headers: { authorization: `Bearer ${access_token}` } })
        if (!asked.ok) return null
        const user = await asked.json<{ id?: unknown, username?: unknown, global_name?: unknown }>()
        if (!text(user.id) || !text(user.username)) return null
        return { account: text(user.id), name: (text(user.global_name) || text(user.username)).slice(0, 32) }
    },
}

const OPENID = 'http://specs.openid.net/auth/2.0'
const backFromSteam = (url: URL, state: string) => `${url.origin}/login/steam?state=${state}`

/** Steam speaks OpenID 2.0, which has no client ID or secret. Anyone can send a browser here with an answer, so Steam is asked about each one. */
const steam: Provider = {
    label: 'Steam',
    ready: env => !!env.STEAM_API_KEY,
    away(url, state, env) {
        const to = new URL('/openid/login', env.STEAM_URL)
        to.search = new URLSearchParams({
            'openid.ns': OPENID, 'openid.mode': 'checkid_setup', 'openid.return_to': backFromSteam(url, state), 'openid.realm': url.origin,
            'openid.identity': `${OPENID}/identifier_select`, 'openid.claimed_id': `${OPENID}/identifier_select`,
        }).toString()
        return to
    },
    async whoIs(url, state, env) {
        const said = new URLSearchParams([...url.searchParams].filter(([key]) => key.startsWith('openid.')))
        // Steam and this code could each read another one of two values.
        if (new Set(said.keys()).size !== [...said.keys()].length) return null
        const get = (key: string) => said.get(`openid.${key}`) ?? ''
        const id = get('claimed_id'), prefix = `${env.STEAM_URL}/openid/id/`
        const account = id.startsWith(prefix) ? id.slice(prefix.length) : ''
        if (get('ns') !== OPENID || get('mode') !== 'id_res' || get('op_endpoint') !== `${env.STEAM_URL}/openid/login` || get('identity') !== id || !/^7656\d{13}$/.test(account)) return null
        // An answer meant for another website, or for another login here.
        if (get('return_to') !== backFromSteam(url, state)) return null
        const signed = get('signed').split(',')
        if (!['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce'].every(key => signed.includes(key))) return null
        const age = Date.now() - Date.parse(get('response_nonce').slice(0, 20))
        if (!(Math.abs(age) < WAIT)) return null
        said.set('openid.mode', 'check_authentication')
        const checked = await fetch(new URL('/openid/login', env.STEAM_URL), { method: 'POST', body: said, redirect: 'manual' })
        if (!checked.ok || !(await checked.text()).split('\n').includes('is_valid:true')) return null
        const ask = new URL('/ISteamUser/GetPlayerSummaries/v2/', env.STEAM_API_URL)
        ask.search = new URLSearchParams({ key: env.STEAM_API_KEY!, steamids: account }).toString()
        const asked = await fetch(ask, { redirect: 'manual' })
        if (!asked.ok) return null
        const { response } = await asked.json<{ response?: { players?: { steamid?: unknown, personaname?: unknown }[] } }>()
        const user = response?.players?.find(player => player.steamid === account)
        const name = text(user?.personaname).trim().slice(0, 32)
        return name ? { account, name } : null
    },
}

export const PROVIDERS = { discord, steam }
export type ProviderName = keyof typeof PROVIDERS
export const isProvider = (name: unknown): name is ProviderName => typeof name === 'string' && Object.hasOwn(PROVIDERS, name)
