/** Pages that the Worker makes itself. */

export const escape = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

/** The same bar as in public/*.html. */
const NAV = '<header><nav aria-label="Main"><a class="brand" href="/">BreezyAim</a><a href="/leaderboards">Leaderboards</a><a href="/download">Download</a><a href="/play/">Play in browser</a><a href="https://github.com/mmmatt-dev/BreezyAim" aria-label="Source code on GitHub" title="Source code on GitHub"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg></a></nav></header>'

/** For a page that counts how often it is opened. */
export const COUNTED = '<script type="module" src="/visit.js"></script>'

export const CSP = "default-src 'none'; style-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"

/** For pages with a script of ours. */
export const SCRIPTED = `${CSP}; img-src 'self'; script-src 'self'; connect-src 'self'`

/** `title` and `body` are HTML. */
export function page(title: string, body: string, status = 200, headers: Record<string, string> = {}, head = '') {
    return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><link rel="stylesheet" href="/style.css">${head}${NAV}<main><h1>${title}</h1>${body}</main></html>`, {
        status, headers: {
            'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
            'content-security-policy': head.includes('<script') ? SCRIPTED : CSP, ...headers,
        },
    })
}

/** What chats such as Discord show for a link. `title` and `about` are HTML, and `address` is a path. The picture is the same for all of them, so it costs nothing to serve. */
export const social = (origin: string, address: string, title: string, about: string) => Object.entries({
    'og:site_name': 'BreezyAim', 'og:type': 'website', 'og:title': title, 'og:description': about, 'og:url': escape(origin + address),
    'og:image': `${origin}/img/share.jpg`, 'og:image:width': '1200', 'og:image:height': '630', 'og:image:alt': 'BreezyAim, an aim trainer', 'twitter:card': 'summary_large_image', 'theme-color': '#ff5c9a', description: about,
}).map(([name, content]) => `<meta ${name.startsWith('og:') ? 'property' : 'name'}="${name}" content="${content}">`).join('')
