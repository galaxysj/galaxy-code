import { nativeImage, type NativeImage } from 'electron'
import { createServer, type RequestListener, type Server } from 'node:http'
import { join } from 'node:path'
import { store } from '../store'
import { SEARCH_URLS } from './browser'

const FIRST_PORT = 20876
const PORTS_TO_TRY = 100

// The colors of the app's chat screen, kept in step with the renderer's styles.css.
const DARK = '--bg:#1a1a1a;--elev:#232323;--fg:#e7e7e5;--muted:#9b9b97;--line:rgba(255,255,255,.08);--strong:rgba(255,255,255,.15);--accent:#ededeb;--on-accent:#141414;--blue:#78aef5;--shadow:0 0 0 1px rgba(255,255,255,.09),0 8px 24px rgba(0,0,0,.22)'

const PAGE = `<!doctype html><html lang="en" data-theme="system" data-new-ui="true"><head><meta charset="utf-8"><title>New Tab</title><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="/icon.png"><style>
:root{color-scheme:light dark;--bg:#fff;--elev:#fff;--fg:#26251e;--muted:#6c6b63;--line:rgba(38,37,30,.1);--strong:rgba(38,37,30,.2);--accent:#26251e;--on-accent:#fbfbf9;--blue:#1f65c1;--shadow:0 0 0 1px rgba(38,37,30,.11),0 6px 20px rgba(38,37,30,.07)}
:root[data-new-ui=true]{--muted:#85847c;--line:rgba(38,37,30,.07);--strong:rgba(38,37,30,.14)}
:root[data-theme=light]{color-scheme:light}
:root:root[data-theme=dark]{color-scheme:dark;${DARK}}
@media (prefers-color-scheme:dark){:root:root[data-theme=system]{${DARK}}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:32px 16px 10vh;font:13px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text",Inter,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--fg)}
main{width:100%;max-width:680px}
header{display:flex;flex-direction:column;align-items:center;gap:14px;margin-bottom:24px}
header img{width:52px;height:52px}
h1{margin:0;font-size:24px;font-weight:600;letter-spacing:-.02em;text-align:center}
.status{display:inline-flex;align-items:center;gap:7px;padding:3px 11px;border:.5px solid var(--strong);border-radius:99px;font-size:12px;color:var(--muted)}
.status i{width:6px;height:6px;border-radius:50%;background:var(--muted);opacity:.6}
.status.working{color:var(--fg)}
.status.working i{background:var(--blue);opacity:1;animation:pulse 1.6s ease-in-out infinite}
@keyframes pulse{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.status.working i{animation:none}}
form{display:flex;align-items:center;gap:8px;padding:10px 10px 10px 18px;background:var(--elev);border-radius:16px;box-shadow:var(--shadow)}
form:focus-within{box-shadow:0 0 0 1px var(--strong),0 8px 24px rgba(0,0,0,.16)}
input{flex:1;min-width:0;height:34px;border:0;background:transparent;color:inherit;font:inherit;font-size:14px;outline:none}
button{display:flex;align-items:center;justify-content:center;width:32px;height:32px;border:0;border-radius:50%;background:var(--accent);color:var(--on-accent);cursor:pointer}
button:hover{opacity:.85}
ul{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:16px 0 0;padding:0;list-style:none}
li{padding:14px 16px;border:.5px solid var(--line);border-radius:14px}
li b{display:block;margin-bottom:3px;font-weight:500}
li span{display:block;font-size:12px;color:var(--muted)}
@media (max-width:560px){ul{grid-template-columns:1fr}}
</style></head><body><main>
<header><img src="/icon.png" alt=""><h1>Where should the agent start?</h1><div class="status" role="status"><i></i><span>Agent is idle</span></div></header>
<form action="/search"><input name="q" aria-label="Search or enter a URL" placeholder="Search or enter a URL" autocomplete="off" spellcheck="false" autofocus required><button aria-label="Go"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button></form>
<ul>
<li><b>Ask in Galaxy Code</b><span>Mention @Chrome in a chat and the agent browses, clicks and types here.</span></li>
<li><b>Sign in once</b><span>Sign in to the sites a task needs. The sign-ins stay for later tasks.</span></li>
<li><b>Separate profile</b><span>Your own Chrome tabs, bookmarks and passwords are not in this one.</span></li>
</ul>
</main><script>
const form = document.querySelector('form')
form.addEventListener('submit', (event) => {
  const value = form.q.value.trim()
  const address = /^https?:/i.test(value) ? value : /^(localhost|127[.]0[.]0[.]1)([:/]|$)/i.test(value) ? 'http://' + value : /^[^ /]+[.][a-z]{2,}([:/]|$)/i.test(value) ? 'https://' + value : null
  if (!address) return
  event.preventDefault()
  location.href = address
})
const status = document.querySelector('.status')
const refresh = async () => {
  if (document.hidden) return
  const state = await fetch('/status').then((response) => response.json()).catch(() => null)
  // Follows the theme picked in Galaxy Code's settings while the page is open.
  if (state) Object.assign(document.documentElement.dataset, { theme: state.theme, newUi: String(state.newUi) })
  const working = state ? state.working : null
  status.classList.toggle('working', working === true)
  status.lastElementChild.textContent = working === null ? 'Galaxy Code is not running' : working ? 'Agent is working in Chrome' : 'Agent is idle'
}
refresh()
setInterval(refresh, 1500)
document.addEventListener('visibilitychange', refresh)
</script></body></html>`

let smallIcon: NativeImage | undefined

/** The Galaxy Code logo at tab icon size. */
function icon(): NativeImage {
  smallIcon ??= nativeImage.createFromPath(join(__dirname, '../../resources/icon.png')).resize({ width: 128, height: 128, quality: 'best' })
  return smallIcon
}

function handler(agentWorking: () => boolean): RequestListener {
  return (request, response) => {
    const url = URL.parse(request.url ?? '/', 'http://localhost')
    if (request.method !== 'GET') response.writeHead(405).end()
    else if (url?.pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(PAGE.replace('data-theme="system" data-new-ui="true"', `data-theme="${store.settings.theme}" data-new-ui="${store.settings.newUi}"`))
    } else if (url?.pathname === '/status') {
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ working: agentWorking(), theme: store.settings.theme, newUi: store.settings.newUi }))
    } else if (url?.pathname === '/icon.png') {
      response.writeHead(200, { 'content-type': 'image/png' }).end(icon().toPNG())
    } else if (url?.pathname === '/search') {
      const query = encodeURIComponent(url.searchParams.get('q') ?? '')
      response.writeHead(302, { location: `${SEARCH_URLS[store.settings.browserSearchEngine]}${query}` }).end()
    } else response.writeHead(404).end()
  }
}

function listen(handle: RequestListener, port: number, host: string): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer(handle)
    server.once('error', reject)
    server.listen(port, host, () => resolve(server))
  })
}

/** Serves the start page of the agent's Chrome, to this computer only. */
class StartPage {
  private servers: Server[] = []
  private starting: Promise<string> | null = null
  private address = ''
  /** Whether an agent is using Chrome now, which the page shows. */
  agentWorking: () => boolean = () => false

  url(): Promise<string> {
    this.starting ??= this.start().catch((err) => {
      this.starting = null
      throw err
    })
    return this.starting
  }

  private async start(): Promise<string> {
    for (let port = FIRST_PORT; port < FIRST_PORT + PORTS_TO_TRY; port++) {
      const opened: Server[] = []
      try {
        // localhost can mean either address, so the port has to be free on both.
        for (const host of ['127.0.0.1', '::1']) {
          try {
            opened.push(await listen(handler(() => this.agentWorking()), port, host))
          } catch (err) {
            // A computer without IPv6 serves on IPv4 alone.
            const code = (err as NodeJS.ErrnoException).code
            if (host !== '::1' || (code !== 'EADDRNOTAVAIL' && code !== 'EAFNOSUPPORT')) throw err
          }
        }
        this.servers = opened
        this.address = `http://localhost:${port}/`
        return this.address
      } catch (err) {
        for (const server of opened) server.close()
        const code = (err as NodeJS.ErrnoException).code
        if (code !== 'EADDRINUSE' && code !== 'EACCES') throw err
      }
    }
    throw new Error(`No free port for the Chrome start page from ${FIRST_PORT}.`)
  }

  /** Whether a tab is on this page. */
  shows(url: string): boolean {
    return !!this.address && url.split(/[?#]/)[0] === this.address
  }

  iconData(): string {
    return icon().toDataURL()
  }

  close(): void {
    for (const server of this.servers) server.close()
    this.servers = []
    this.starting = null
    this.address = ''
  }
}

export const startPage = new StartPage()
