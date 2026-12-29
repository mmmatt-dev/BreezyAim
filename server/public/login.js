// The end of a login of the browser version, in a window that the game opened. The game can't see this window, because its page is
// isolated from others, so this says that it's time to look. It names the login by its public code, and the rest is in cookies.
const [code, how] = document.querySelector('meta[name="login"]').content.split('.')
const channel = new BroadcastChannel('breezyaim-login')
channel.postMessage({ code, how })
channel.close()
// If it didn't work, the page says why.
if (how === 'done') setTimeout(close, 300)
