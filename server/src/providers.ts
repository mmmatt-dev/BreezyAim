/** Who players can log in with. Each sends the browser away and later says who came back. */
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

export const PROVIDERS = { discord }
export type ProviderName = keyof typeof PROVIDERS
export const isProvider = (name: unknown): name is ProviderName => typeof name === 'string' && Object.hasOwn(PROVIDERS, name)
