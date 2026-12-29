/** Pages that the Worker makes itself. */

export const escape = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

/** The same bar as in public/*.html. */
const NAV = '<header><nav aria-label="Main"><a class="brand" href="/">BreezyAim</a><a href="/leaderboards">Leaderboards</a><a href="/download">Download</a><a href="/play/">Play in browser</a></nav></header>'

/** `title` and `body` are HTML. */
export function page(title: string, body: string, status = 200, headers: Record<string, string> = {}, head = '') {
    return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>${head}<link rel="stylesheet" href="/style.css">${NAV}<main><h1>${title}</h1>${body}</main></html>`, {
        status, headers: {
            'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
            'content-security-policy': "default-src 'none'; style-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'", ...headers,
        },
    })
}
