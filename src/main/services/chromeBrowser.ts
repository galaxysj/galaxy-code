import { app, net } from 'electron'
import { access, mkdir, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { which } from '../util'
import type { BrowserAction, BrowserResult } from './browser'
import { ChromeCdp, type CdpParameters } from './chromeCdp'
import { ChromePage, chromePageUrl } from './chromePage'
import { startPage } from './startPage'

interface TargetInfo {
  targetId: string
  type: string
  title: string
  url: string
  subtype?: string
}

async function chromeExecutable(): Promise<string> {
  if (process.platform === 'darwin') {
    for (const directory of ['/Applications', join(homedir(), 'Applications')]) {
      const path = join(directory, 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome')
      if (await access(path).then(() => true, () => false)) return path
    }
  }
  if (process.platform === 'linux') {
    for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
      const path = await which(name)
      if (path) return path
    }
  }
  throw new Error('Google Chrome was not found. Install it to use Chrome control.')
}

function profilePath(): string {
  return join(app.getPath('userData'), 'agent-chrome-profile')
}

function navigationUrl(input: string): string {
  const value = input.trim()
  const url = URL.parse(/^(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/i.test(value) ? `http://${value}` : value)
  if (!url || !chromePageUrl(url.href)) throw new Error('Use an http:// or https:// URL, a local file URL, or about:blank in Chrome.')
  return url.href
}

/** An icon address as a data URL, or empty when it holds no usable image. */
async function loadIcon(url: string): Promise<string> {
  if (url.startsWith('data:image/')) return url.length <= 1_000_000 ? url : ''
  if (!/^https?:/i.test(url)) return ''
  try {
    const response = await net.fetch(url, { signal: AbortSignal.timeout(5000) })
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? ''
    // Some servers send favicon.ico without an image type.
    const mime = type.startsWith('image/') ? type : /\.ico(?:[?#]|$)/i.test(url) && (!type || type === 'application/octet-stream') ? 'image/x-icon' : ''
    if (!response.ok || !mime) return ''
    const data = Buffer.from(await response.arrayBuffer())
    return data.length && data.length <= 750_000 ? `data:${mime};base64,${data.toString('base64')}` : ''
  } catch {
    return ''
  }
}

class ChromeBrowser {
  private connection: ChromeCdp | null = null
  private readonly tabs = new Map<string, TargetInfo>()
  private readonly pages = new Map<string, ChromePage>()
  private readonly sessions = new Map<string, ChromePage>()
  private readonly attaching = new Map<string, Promise<ChromePage>>()
  private queue: Promise<unknown> = Promise.resolve()
  private stopped = false
  private readonly redirecting = new Set<string>()
  private readonly favicons = new Map<string, { data: string; title: string; tries: number; nextTry: number }>()
  /** Chats whose agents have used Chrome in a run that is still going. */
  private readonly working = new Set<string>()

  constructor() {
    startPage.agentWorking = () => this.working.size > 0
  }

  /** Keep tool batches ordered so another agent cannot change a tab between dependent steps. */
  run<T>(operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const cancel = (): void => reject(new DOMException('Chrome action cancelled', 'AbortError'))
      if (signal?.aborted) return cancel()
      signal?.addEventListener('abort', cancel, { once: true })
      this.queue = this.queue.then(async () => {
        signal?.removeEventListener('abort', cancel)
        if (signal?.aborted) return
        try {
          resolve(await operation())
        } catch (err) {
          reject(err)
        }
      })
    })
  }

  beginRun(owner: string): void {
    this.working.add(owner)
  }

  /** Takes the cursor and glow off every page once no agent is working in Chrome. */
  finishRun(owner: string): void {
    if (!this.working.delete(owner) || this.working.size > 0) return
    for (const page of this.pages.values()) void page.removeCursor()
  }

  private async start(signal?: AbortSignal): Promise<ChromeCdp> {
    const executable = await chromeExecutable()
    const profile = profilePath()
    await mkdir(profile, { recursive: true, mode: 0o700 })
    signal?.throwIfAborted()
    if (this.stopped) throw new Error('Galaxy Code is closing.')
    const connection = new ChromeCdp(executable, profile)
    this.connection = connection
    this.tabs.clear()
    this.pages.clear()
    this.sessions.clear()
    connection.onEvent = (method, params, sessionId) => this.onEvent(method, params, sessionId)
    try {
      await connection.send('Browser.getVersion', undefined, undefined, signal)
      await connection.send('Target.setDiscoverTargets', { discover: true }, undefined, signal)
      return connection
    } catch (err) {
      connection.close()
      throw err
    }
  }

  private onEvent(method: string, params: CdpParameters, sessionId?: string): void {
    if (sessionId) {
      this.sessions.get(sessionId)?.event(method, params)
      return
    }
    if (method === 'Target.targetCreated' || method === 'Target.targetInfoChanged') {
      const info = params.targetInfo as TargetInfo
      if (info.type === 'page' && !info.subtype) {
        const isNew = !this.tabs.has(info.targetId)
        this.tabs.set(info.targetId, info)
        // A window or tab that opens while the agent works gets the cursor and glow too, whoever opened it.
        if (isNew && method === 'Target.targetCreated' && this.connection?.alive) void this.attach(this.connection, info.targetId).then((page) => page.showCursor()).catch(() => {})
      }
      // A new tab the user opens by hand shows the start page too, in place of Chrome's own.
      if (/^chrome:\/\/(?:newtab|new-tab-page)\b/.test(info.url)) void this.showStartPage(info.targetId).catch(() => {})
    } else if (method === 'Target.targetDestroyed') {
      const id = String(params.targetId)
      this.tabs.delete(id)
      this.removePage(id)
    } else if (method === 'Target.detachedFromTarget') {
      const detached = this.sessions.get(String(params.sessionId))
      if (detached) for (const [id, page] of this.pages) if (page === detached) this.removePage(id)
    }
  }

  private async showStartPage(id: string): Promise<void> {
    if (this.redirecting.has(id) || !this.connection?.alive) return
    const connection = this.connection
    this.redirecting.add(id)
    try {
      const url = await startPage.url()
      const page = await this.attach(connection, id)
      await connection.send('Page.navigate', { url }, page.sessionId)
    } finally {
      this.redirecting.delete(id)
    }
  }

  private removePage(id: string): void {
    const page = this.pages.get(id)
    if (page) this.sessions.delete(page.sessionId)
    this.pages.delete(id)
  }

  private attach(connection: ChromeCdp, id: string): Promise<ChromePage> {
    const attached = this.pages.get(id)
    if (attached) return Promise.resolve(attached)
    // Opening a tab ourselves and the targetCreated event for it both attach; they share one attempt.
    const pending = this.attaching.get(id)
    if (pending) return pending
    const attempt = this.attachNew(connection, id).finally(() => this.attaching.delete(id))
    this.attaching.set(id, attempt)
    return attempt
  }

  private async attachNew(connection: ChromeCdp, id: string): Promise<ChromePage> {
    const { sessionId } = await connection.send<{ sessionId: string }>('Target.attachToTarget', { targetId: id, flatten: true }, undefined, undefined, 5000)
    const page = new ChromePage(connection, sessionId, () => this.working.size > 0)
    this.sessions.set(sessionId, page)
    this.pages.set(id, page)
    try {
      await page.initialize()
      return page
    } catch (err) {
      this.removePage(id)
      void connection.send('Target.detachFromTarget', { sessionId }).catch(() => {})
      throw err
    }
  }

  private controllableTabs(): TargetInfo[] {
    return [...this.tabs.values()].filter((tab) => chromePageUrl(tab.url))
  }

  listTabs(): { tabIndex: number; title: string; url: string }[] {
    if (!this.connection?.alive) return []
    return this.controllableTabs().map((tab, index) => ({ tabIndex: index + 1, title: tab.title, url: tab.url || 'about:blank' }))
  }

  async act(action: BrowserAction, previousTabId: string | undefined, selectTab: (id: string | undefined) => void, signal?: AbortSignal): Promise<BrowserResult> {
    if (action.action === 'tabs') {
      return { text: JSON.stringify(this.listTabs(), null, 2) }
    }
    const newTab = action.action === 'create' || (action.action === 'navigate' && !previousTabId && action.tabIndex === undefined)
    const url = action.action === 'navigate' || action.action === 'create'
      ? navigationUrl(action.action === 'create' ? action.url || await startPage.url() : action.url ?? '')
      : undefined
    let connection = this.connection
    if (!connection?.alive) {
      if (!newTab) throw new Error('There are no connected Chrome tabs. Use Browser with browser: "chrome" and a create step.')
      connection = await this.start(signal)
    }
    const tabs = this.controllableTabs()
    if (action.tabIndex !== undefined && (!Number.isInteger(action.tabIndex) || action.tabIndex < 1)) throw new Error('tabIndex must be a positive integer.')
    if (action.background !== undefined && typeof action.background !== 'boolean') throw new Error('background must be true or false.')
    const background = action.background ?? (action.action !== 'create')
    let id: string
    if (newTab) {
      const { targetId } = await connection.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank', background: tabs.length > 0 && background }, undefined, signal)
      id = targetId
      // Keep the new tab addressable before its targetCreated notification reaches us.
      if (!this.tabs.has(id)) this.tabs.set(id, { targetId: id, type: 'page', title: '', url: 'about:blank' })
    } else {
      if (action.action === 'close' && action.tabIndex === undefined) throw new Error('tabIndex is required to close a Chrome tab.')
      const target = action.tabIndex === undefined
        ? previousTabId ? tabs.find((tab) => tab.targetId === previousTabId) : tabs.at(-1)
        : tabs[action.tabIndex - 1]
      if (!target) throw new Error('The Chrome tab is unavailable. Use ListTabs with browser: "chrome" to refresh the indices.')
      id = target.targetId
    }
    selectTab(id)
    if (action.action === 'close') {
      await connection.send('Target.closeTarget', { targetId: id }, undefined, signal)
      const deadline = Date.now() + 3000
      while (connection.alive && this.tabs.has(id) && Date.now() < deadline) await delay(100, undefined, { signal })
      if (connection.alive && this.tabs.has(id)) throw new Error('Chrome still has this tab open. Check for a pending dialog.')
      selectTab(undefined)
      return { text: `Closed Chrome tab ${action.tabIndex}.` }
    }

    const page = await this.attach(connection, id)
    signal?.throwIfAborted()
    const result = await page.act(url === undefined ? action : { ...action, action: 'navigate', url, background }, signal)
    const tabIndex = this.controllableTabs().findIndex((tab) => tab.targetId === id) + 1
    return {
      ...result,
      tabId: id,
      tabIndex: tabIndex || undefined,
      url: this.tabs.get(id)?.url || url,
      text: `Chrome tab${tabIndex ? ` index: ${tabIndex}` : ' closed or unavailable'}\n${result.text}`
    }
  }

  /** The open tabs, for the user to pick one in the app. */
  openTabs(): { id: string; title: string; url: string; favicon: string }[] {
    if (!this.connection?.alive) return []
    return this.controllableTabs().map((tab) => {
      const home = startPage.shows(tab.url)
      return { id: tab.targetId, title: home ? 'New Tab' : tab.title, url: tab.url || 'about:blank', favicon: home ? startPage.iconData() : this.favicon(this.connection!, tab) }
    })
  }

  /** The tab's icon as a data URL, which the app can show. Empty while it loads, so a later listing has it. */
  private favicon(connection: ChromeCdp, tab: TargetInfo): string {
    let entry = this.favicons.get(tab.url)
    if (!entry) {
      entry = { data: '', title: tab.title, tries: 0, nextTry: 0 }
      this.favicons.set(tab.url, entry)
      if (this.favicons.size > 200) this.favicons.delete(this.favicons.keys().next().value!)
    }
    // A new title means the page changed, which gives an icon named late another look.
    if (entry.title !== tab.title) Object.assign(entry, { title: tab.title, tries: 0, nextTry: 0 })
    // A page still loading may not name its icon yet, so a miss is tried again a few times.
    if (entry.tries < (entry.data ? 1 : 5) && Date.now() >= entry.nextTry) {
      const current = entry
      current.tries++
      current.nextTry = Date.now() + 3000
      void (async () => {
        const page = await this.attach(connection, tab.targetId)
        const data = await loadIcon(await page.iconUrl()) || (/^https?:/i.test(tab.url) ? await loadIcon(new URL('/favicon.ico', tab.url).href) : '')
        if (data) current.data = data
      })().catch(() => {})
    }
    return entry.data
  }

  /** Brings a tab and its window to the front. */
  async focus(id: string): Promise<void> {
    if (!this.connection?.alive || !this.tabs.has(id)) throw new Error('That Chrome tab is no longer open.')
    await this.connection.send('Target.activateTarget', { targetId: id })
  }

  /** Opens a tab for the user, such as to sign in to a site ahead of a task. */
  async open(): Promise<void> {
    await this.run(() => this.act({ action: 'create', background: false }, undefined, () => {}))
  }

  /** Closes the agent's Chrome and deletes its profile, with every sign-in kept in it. */
  async clearProfile(): Promise<void> {
    await this.run(async () => {
      const connection = this.connection
      if (connection) {
        connection.close()
        await connection.exited
        this.connection = null
      }
      this.favicons.clear()
      await rm(profilePath(), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    })
  }

  close(): void {
    this.stopped = true
    this.connection?.close()
    startPage.close()
  }
}

export const chromeBrowser = new ChromeBrowser()
