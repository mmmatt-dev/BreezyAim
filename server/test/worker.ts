// Only the local test runner uses this entry point. Keep exercising account merges with a second provider.
import { PROVIDERS } from '../src/providers'
export { default } from '../src/index'

Object.assign(PROVIDERS, {
    other: {
        ...PROVIDERS.discord,
        label: 'Other',
        async whoIs(url: URL) {
            const account = url.searchParams.get('code')
            return account ? { account, name: `Gamer ${Number(account.slice(-6))}` } : null
        },
    },
})
