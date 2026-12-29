// Wrangler only finds this in .dev.vars, which isn't in the repository, so `npm run check` would fail without one.
interface Env { DISCORD_CLIENT_SECRET: string, STEAM_API_KEY?: string }
