import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { dialog, nativeImage, session, WebContentsView, type BrowserWindow, type WebContents } from 'electron'
import type { Rect } from '@shared/api'
import type { LoginFieldType, PagePrompt, PagePromptInput, PagePromptAnswer, PagePromptBlock, ToolMeta, BrowserDataKind, BrowserPick, BrowserPin, BrowserSearchEngine, BrowserState } from '@shared/types'
import { store } from '../store'
import { errorMessage, newId, sleep, truncateEnd } from '../util'
import { formatPageSnapshot, keyEvent, locateScript, SNAPSHOT_SCRIPT, type PageSnapshot } from './browserPage'
import { clearLoginScript, describeLoginScript, elementRectScript, elementTextScript, fillLoginScript, loginReadyScript, submitLoginScript, type LoginPageField, type CaptchaRequest, type CropArea, type LoginRequest, type PromptRequest } from './browserLogin'
import { agentCursorScript, type CursorUpdate } from './browserCursor'

export interface BrowserAction {
  tabIndex?: number
  /** navigate only: true keeps the user's panel selection, false reveals the tab. */
  background?: boolean
  action:
    | 'create'
    | 'tabs'
    | 'close'
    | 'navigate'
    | 'snapshot'
    | 'click'
    | 'drag'
    | 'type'
    | 'press'
    | 'scroll'
    | 'screenshot'
    | 'evaluate'
    | 'back'
    | 'forward'
    | 'reload'
    | 'wait'
    | 'console'
    | 'dialog'
    | 'resize'
  url?: string
  ref?: number
  selector?: string
  /** A point in the pixels of the tab's latest screenshot. */
  x?: number
  y?: number
  /** drag only: where the drag ends, in the same pixels. */
  toX?: number
  toY?: number
  text?: string
  submit?: boolean
  clear?: boolean
  key?: string
  direction?: 'up' | 'down' | 'left' | 'right'
  amount?: number
  script?: string
  seconds?: number
  full_text?: boolean
  /** dialog only: accept (default) or dismiss the next alert, confirm or prompt. `text` answers a prompt. */
  accept?: boolean
  /** resize only: the page size in CSS pixels; leave both out to go back to the panel's size. */
  width?: number
  height?: number
}

export interface BrowserResult {
  text: string
  tabId?: string
  tabIndex?: number
  url?: string
  image?: { mime: string; base64: string }
}

interface LoadFailure {
  url: string
  code: number
  name: string
  description: string
}

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] as string)

/** What went wrong and what to try, in the words a browser would use. */
function failureCopy(failure: LoadFailure): { title: string; hint: string } {
  let host = failure.url
  try {
    host = new URL(failure.url).host || failure.url
  } catch { /* Keep the whole address. */ }
  switch (failure.name) {
    case 'ERR_CONNECTION_REFUSED':
      return { title: `${host} refused to connect.`, hint: 'Check that the server is running, and that the address and port are right. A dev server may need to be started first.' }
    case 'ERR_NAME_NOT_RESOLVED':
      return { title: `${host}'s server IP address could not be found.`, hint: 'Check the address for typos, and that you are online.' }
    case 'ERR_INTERNET_DISCONNECTED':
      return { title: 'There is no internet connection.', hint: 'Check your network cable, modem and router, or reconnect to Wi-Fi.' }
    case 'ERR_CONNECTION_TIMED_OUT':
    case 'ERR_TIMED_OUT':
      return { title: `${host} took too long to respond.`, hint: 'The server may be down or busy. Try again in a moment.' }
    case 'ERR_CONNECTION_RESET':
    case 'ERR_CONNECTION_CLOSED':
      return { title: `The connection to ${host} was interrupted.`, hint: 'Try again. If it keeps happening, the server may be restarting.' }
    case 'ERR_FILE_NOT_FOUND':
      return { title: 'This file could not be found.', hint: 'It may have been moved or deleted.' }
    default:
      return /^ERR_CERT_|^ERR_SSL_/.test(failure.name)
        ? { title: `The connection to ${host} is not private.`, hint: 'The site\'s security certificate could not be verified.' }
        : { title: `${host} could not be reached.`, hint: failure.description || 'Something went wrong while loading the page.' }
  }
}

/** The page shown in place of one that failed to load. It keeps the address in view and offers a retry. */
function failurePageUrl(failure: LoadFailure): string {
  const { title, hint } = failureCopy(failure)
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Can't reach this page</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>
:root{color-scheme:light dark}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#fff;color:#202124}
.box{max-width:480px;padding:32px}
.icon{width:44px;height:44px;border-radius:50%;border:2px solid currentColor;opacity:.55;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:600;margin-bottom:20px}
h1{font-size:20px;font-weight:600;margin:0 0 10px}
p{margin:0 0 8px;color:#5f6368}
code{font:12px ui-monospace,Menlo,monospace;color:#5f6368;word-break:break-all}
button{margin-top:18px;padding:7px 16px;border-radius:8px;border:0;background:#1a73e8;color:#fff;font:inherit;font-weight:500;cursor:pointer}
button:hover{background:#1765cc}
@media (prefers-color-scheme:dark){body{background:#202124;color:#e8eaed}p,code{color:#9aa0a6}button{background:#8ab4f8;color:#202124}button:hover{background:#aecbfa}}
</style></head><body><div class="box"><div class="icon">!</div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(hint)}</p><p><code>${escapeHtml(failure.name)} (${failure.code})</code></p><p><code>${escapeHtml(failure.url)}</code></p><button id="retry">Try again</button></div><script>document.getElementById('retry').onclick=()=>location.replace(${JSON.stringify(failure.url).replace(/</g, '\\u003c')})</script></body></html>`
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

const HOME_URL = 'about:blank'
const SCREENSHOT_WIDTH = 1400

// Comment mode, run inside the page: hover marks an element, a click picks it, a drag picks a rectangle.
// Holding Space hands the page back for scrolling and clicking; Up and Down widen the mark to a parent or narrow it back.
const PICK_SCRIPT = `new Promise((resolve) => {
  window.__galaxyPickCancel?.();
  const cover = document.createElement('div');
  const mark = document.createElement('div');
  cover.style.cssText = 'position:fixed;inset:0;z-index:2147483647;cursor:crosshair;background:transparent';
  mark.style.cssText = 'position:fixed;display:none;pointer-events:none;border:2px solid #4a8fe3;background:rgba(74,143,227,.14);border-radius:3px;box-sizing:border-box';
  cover.append(mark);
  // Numbered pins on the spots already noted, so collecting several notes shows where each one is.
  // While Space is held the page is in use: the marks hide, and the app's bar says so.
  const setPassing = (on) => { passing = on; start = null; dragged = false; cover.style.pointerEvents = on ? 'none' : ''; mark.style.display = 'none'; console.log('__galaxy_space:' + (on ? 1 : 0)); window.__galaxyPinsHidden = on; window.__galaxyPinsMove?.(); };
  document.documentElement.append(cover);
  let start = null, dragged = false, hovered = null, chain = [], passing = false;
  const current = () => chain[chain.length - 1] || hovered;
  const at = (x, y) => { cover.style.pointerEvents = 'none'; const el = document.elementFromPoint(x, y); cover.style.pointerEvents = ''; return el; };
  const show = (r) => Object.assign(mark.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  const spanOf = (a, b) => ({ left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });
  const selectorOf = (el) => {
    const parts = [];
    for (let node = el; node && node.nodeType === 1 && parts.length < 5; node = node.parentElement) {
      if (node.id) { parts.unshift('#' + CSS.escape(node.id)); break; }
      let part = node.tagName.toLowerCase();
      const cls = [...node.classList].slice(0, 2).map((c) => '.' + CSS.escape(c)).join('');
      part += cls;
      const same = node.parentElement ? [...node.parentElement.children].filter((c) => c.tagName === node.tagName) : [];
      if (!cls && same.length > 1) part += ':nth-of-type(' + (same.indexOf(node) + 1) + ')';
      parts.unshift(part);
    }
    return parts.join(' > ');
  };
  const describe = (el) => el ? { selector: selectorOf(el), tag: el.tagName.toLowerCase(), text: (el.innerText || el.getAttribute('alt') || el.getAttribute('aria-label') || '').trim().slice(0, 240), html: el.outerHTML.slice(0, 400) } : null;
  const finish = (result) => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('keypress', onKeyPress, true);
    window.removeEventListener('wheel', block, { capture: true });
    window.removeEventListener('touchmove', block, { capture: true });
    window.__galaxyPinsHidden = false; window.__galaxyPinsMove?.();
    if (passing) console.log('__galaxy_space:0');
    cover.remove();
    delete window.__galaxyPickCancel;
    resolve(result);
  };
  // Outside Space the page takes no input at all: no wheel or touch scrolling, no scroll keys.
  const block = (event) => { if (!passing) { event.preventDefault(); event.stopPropagation(); } };
  const SCROLL_KEYS = ['PageUp', 'PageDown', 'Home', 'End', 'ArrowLeft', 'ArrowRight', 'Tab', 'Enter'];
  const onKey = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); finish(null); return; }
    if (!passing && SCROLL_KEYS.includes(event.key)) { event.preventDefault(); event.stopPropagation(); return; }
    // Space belongs to comment mode, held or repeating: the page never sees it.
    if (event.key === ' ') { event.preventDefault(); event.stopImmediatePropagation(); if (!passing) setPassing(true); return; }
    const el = current();
    if (event.key === 'ArrowUp' && el && el.parentElement && el.parentElement !== document.documentElement) { event.preventDefault(); chain.push(el.parentElement); show(current().getBoundingClientRect()); }
    if (event.key === 'ArrowDown' && chain.length) { event.preventDefault(); chain.pop(); const next = current(); if (next) show(next.getBoundingClientRect()); }
  };
  const onKeyUp = (event) => { if (event.key !== ' ') return; event.preventDefault(); event.stopImmediatePropagation(); if (passing) setPassing(false); };
  const onKeyPress = (event) => { if (event.key === ' ') { event.preventDefault(); event.stopImmediatePropagation(); } };
  const done = (kind, box, el) => finish({ kind, scroll: { x: scrollX, y: scrollY }, rect: { x: box.left, y: box.top, width: box.width, height: box.height }, viewport: { width: innerWidth, height: innerHeight }, url: location.href, title: document.title, element: describe(el) });
  cover.addEventListener('mousemove', (event) => {
    if (passing) return;
    if (start) {
      const box = spanOf(start, { x: event.clientX, y: event.clientY });
      if (box.width > 4 || box.height > 4) dragged = true;
      if (dragged) show(box);
      return;
    }
    const el = at(event.clientX, event.clientY);
    if (el !== hovered) { hovered = el; chain = []; }
    if (el) show(current().getBoundingClientRect());
  });
  cover.addEventListener('mousedown', (event) => { event.preventDefault(); if (passing) return; start = { x: event.clientX, y: event.clientY }; dragged = false; });
  cover.addEventListener('mouseup', (event) => {
    event.preventDefault();
    if (passing || !start) return;
    const end = { x: event.clientX, y: event.clientY };
    if (dragged) {
      const box = spanOf(start, end);
      done('region', box, at(box.left + box.width / 2, box.top + box.height / 2));
    } else {
      const el = chain.length ? current() : at(end.x, end.y);
      if (el) done('element', el.getBoundingClientRect(), el);
      else finish(null);
    }
  });
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('keypress', onKeyPress, true);
  window.addEventListener('wheel', block, { capture: true, passive: false });
  window.addEventListener('touchmove', block, { capture: true, passive: false });
  window.__galaxyPickCancel = () => finish(null);
})`
// Numbered pins on the elements that have a note waiting. Each follows its element as the page scrolls or resizes,
// or keeps its place on the page when the element cannot be found. Comment mode hides them while Space is held.
const pinScript = (pins: BrowserPin[]): string => `((pins) => {
  document.getElementById('__galaxy_pins')?.remove();
  if (window.__galaxyPinsMove) { removeEventListener('scroll', window.__galaxyPinsMove, true); removeEventListener('resize', window.__galaxyPinsMove); delete window.__galaxyPinsMove; }
  if (!pins.length) return;
  const layer = document.createElement('div');
  layer.id = '__galaxy_pins';
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646';
  const dots = pins.map((pin, index) => {
    const dot = document.createElement('div');
    dot.textContent = String(index + 1);
    dot.style.cssText = 'position:fixed;width:22px;height:22px;border-radius:11px 11px 11px 3px;background:#4a8fe3;color:#fff;font:600 12px/22px system-ui,sans-serif;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.22)';
    // Off screen, the pin becomes a pill at the top or bottom edge saying which way it is.
    const edge = document.createElement('div');
    edge.style.cssText = 'position:fixed;display:none;height:22px;padding:0 9px;border-radius:11px;background:#dce9fb;color:#3577cf;font:600 12px/22px system-ui,sans-serif;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,.12)';
    layer.append(dot, edge);
    return { dot, edge, index };
  });
  const find = (selector) => { try { return selector ? document.querySelector(selector) : null; } catch { return null; } };
  const move = () => {
    layer.style.display = window.__galaxyPinsHidden ? 'none' : '';
    pins.forEach((pin, index) => {
      const el = find(pin.selector);
      const box = el ? el.getBoundingClientRect() : { right: pin.x + pin.width + pin.scrollX - scrollX, top: pin.y + pin.scrollY - scrollY };
      const { dot, edge } = dots[index];
      // Always at the element's top right corner, however wide it is.
      const left = Math.max(2, Math.min(innerWidth - 24, box.right - 11));
      const top = box.top - 11;
      const above = top < -11, below = top > innerHeight - 11;
      dot.style.display = above || below ? 'none' : 'block';
      dot.style.left = left + 'px';
      dot.style.top = Math.max(2, top) + 'px';
      edge.style.display = above || below ? 'block' : 'none';
      edge.textContent = (above ? '\u2191 ' : '\u2193 ') + (index + 1);
      edge.style.left = Math.max(4, Math.min(innerWidth - 48, left - 10)) + 'px';
      edge.style.top = above ? '6px' : '';
      edge.style.bottom = below ? '6px' : '';
    });
  };
  window.__galaxyPinsMove = move;
  addEventListener('scroll', move, true);
  addEventListener('resize', move);
  (document.body || document.documentElement).append(layer);
  move();
})(${JSON.stringify(pins)})`

const PARTITION = 'persist:galaxy-browser'
/** How far outside the window a background tab sits while an agent works in it. */
const OFFSCREEN_GAP = 200

export const SEARCH_URLS: Record<BrowserSearchEngine, string> = {
  duckduckgo: 'https://duckduckgo.com/?q=',
  google: 'https://www.google.com/search?q=',
  bing: 'https://www.bing.com/search?q=',
  brave: 'https://search.brave.com/search?q='
}

function hasPoint(action: BrowserAction): boolean {
  return action.x !== undefined || action.y !== undefined
}

/** Rejects when a page call does not answer in time, as one on a tab that never painted or loaded. */
function withTimeout<T>(promise: Promise<T>, ms: number, message: string, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error(message)) }, ms)
    const onAbort = (): void => { cleanup(); reject(new Error('Aborted')) }
    const cleanup = (): void => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort) }
    if (signal?.aborted) return onAbort()
    signal?.addEventListener('abort', onAbort, { once: true })
    promise.then((v) => { cleanup(); resolve(v) }, (e) => { cleanup(); reject(e) })
  })
}

export interface AskPage {
  show(prompt: PagePrompt, handlers: { frames(): Promise<(string | null)[]>; input(index: number, input: PagePromptInput): Promise<void> }): Promise<PagePromptAnswer | null>
  close(): void
}

class BrowserService {
  private window: BrowserWindow | null = null
  private view: WebContentsView | null = null
  private bounds: Rect | null = null
  private viewport = { x: 0, y: 0, width: 1280, height: 800 }
  private agentActive = false
  /** Space is held in comment mode: the page is being used, not marked. */
  private usingPage = false
  private cursorPosition: { x: number; y: number } | null = null
  private cursorWaitingAtCenter = false
  /** Called with the cursor on its target, just before a click, drag or scroll reaches the page. */
  beforeInput: ((kind: string) => Promise<void>) | null = null
  private consoleLog: string[] = []
  /** Counts page loads. */
  private documents = 0
  /** Set after a sign-in that stayed on its page, whose scripts may still hold what was typed. Ends with the next load. */
  private sealed = false
  private favicon = ''
  private failure: LoadFailure | null = null
  private dialogLog: string[] = []
  private dialogReply: { accept: boolean; text?: string } | null = null
  private faviconVersion = 0
  private listeners = new Set<(state: BrowserState) => void>()
  requestNewTab: (url: string, openedByAgent: boolean) => void = () => {}

  private detach: () => void = () => {}
  attach(window: BrowserWindow): void {
    this.window = window
    // Reloading the app (Cmd+R) rebuilds the interface but leaves this native page where it was, so it is hidden until the interface places it again.
    const hide = (): void => { if (!window.isDestroyed()) this.setBounds(null) }
    window.webContents.on('did-start-loading', hide)
    this.detach = () => { if (!window.isDestroyed()) window.webContents.off('did-start-loading', hide) }
    window.on('closed', () => {
      this.window = null
      this.view = null
    })
  }

  close(): void {
    this.detach()
    if (this.view && this.window && !this.window.isDestroyed()) this.window.contentView.removeChildView(this.view)
    this.view?.webContents.close()
    this.view = null
    this.listeners.clear()
  }

  onState(listener: (state: BrowserState) => void): void {
    this.listeners.add(listener)
  }

  private emit(): void {
    const state = this.state()
    for (const listener of this.listeners) listener(state)
  }

  private ensureView(): WebContentsView {
    if (this.view) return this.view
    if (!this.window) throw new Error('The app window is not available')
    const view = new WebContentsView({
      webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, backgroundThrottling: false }
    })
    view.setBackgroundColor('#ffffff')
    view.setBorderRadius(0)
    // A tab never shown in the panel still needs a real size: at 0x0 it never paints, and the live view captures only white.
    view.setBounds(this.viewport)
    view.setVisible(false)
    this.window.contentView.addChildView(view)
    this.view = view

    const wc = view.webContents
    wc.on('did-finish-load', () => {
      if (this.pins.length) void wc.executeJavaScript(pinScript(this.pins), true).catch(() => {})
      if (this.cursorWaitingAtCenter) void this.updateCursor({ action: 'center' })
      else if (this.agentActive && this.cursorPosition) void this.updateCursor({ action: 'show', ...this.cursorPosition })
    })
    wc.on('did-start-navigation', (_event, url, inPlace, mainFrame) => {
      if (!mainFrame || inPlace) return
      if (!url.startsWith('data:')) this.failure = null
      this.favicon = ''
      this.faviconVersion++
      this.emit()
    })
    wc.on('did-navigate', () => {
      this.documents++
      this.sealed = false
    })
    wc.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      // A superseded or redirected load reports ERR_ABORTED; the page still arrives.
      if (isMainFrame && code !== -3 && !url.startsWith('data:')) this.showFailure({ url, code, name: description, description })
    })
    this.watchDialogs(wc)
    wc.on('page-favicon-updated', (_event, urls) => {
      const url = urls.find((url) => /^(https?:|data:image\/)/i.test(url))
      if (!url) return
      const version = ++this.faviconVersion
      void (async () => {
        try {
          const response = await wc.session.fetch(url, { signal: AbortSignal.timeout(5000) })
          const mime = (response.headers.get('content-type') ?? '').split(';')[0]
          if (!response.ok || !mime.startsWith('image/')) return
          const data = Buffer.from(await response.arrayBuffer())
          if (version !== this.faviconVersion || data.length > 1_000_000) return
          this.favicon = `data:${mime};base64,${data.toString('base64')}`
          this.emit()
        } catch { /* Keep the fallback icon when the site has no usable favicon. */ }
      })()
    })
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (disposition === 'new-window' && store.settings.browserBlockPopups) return { action: 'deny' }
      if (/^https?:/i.test(url)) this.requestNewTab(url, this.agentActive)
      return { action: 'deny' }
    })
    for (const event of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated'] as const) {
      wc.on(event as never, () => this.emit())
    }
    wc.on('console-message', (details) => {
      const event = details as unknown as { level?: string; message?: string }
      // Comment mode reports Space through the console, so the app's bar can say the page is in use.
      const space = /^__galaxy_space:([01])$/.exec(event.message ?? '')
      if (space) {
        this.usingPage = space[1] === '1'
        this.emit()
        return
      }
      this.consoleLog.push(`[${event.level ?? 'log'}] ${event.message ?? ''}`)
      if (this.consoleLog.length > 200) this.consoleLog.splice(0, this.consoleLog.length - 200)
    })
    this.applyBounds()
    return view
  }

  private get wc(): WebContents {
    return this.ensureView().webContents
  }

  private applyBounds(): void {
    if (!this.view) return
    if (!this.bounds || this.bounds.width < 4 || this.bounds.height < 4) {
      // A hidden view stops painting, so input sent to it stalls and captures come back empty.
      // While an agent works in a background tab it stays shown, but outside the window, where no one sees it.
      const { width, height } = this.viewport
      if (this.agentActive) {
        this.view.setBounds({ x: -width - OFFSCREEN_GAP, y: -height - OFFSCREEN_GAP, width, height })
        this.view.setVisible(true)
      } else {
        this.view.setVisible(false)
        this.view.setBounds(this.viewport)
      }
      return
    }
    this.viewport = {
      x: Math.round(this.bounds.x),
      y: Math.round(this.bounds.y),
      width: Math.round(this.bounds.width),
      height: Math.round(this.bounds.height)
    }
    this.view.setBounds(this.viewport)
    this.view.setVisible(true)
    // A resized page scales again to fit the panel's new size.
    if (this.pageSize) void this.command('Emulation.setDeviceMetricsOverride', { ...this.pageSize, deviceScaleFactor: 0, mobile: this.pageSize.width < 600, scale: this.fitScale(this.pageSize) }).catch(() => {})
  }

  setBounds(rect: Rect | null): void {
    this.bounds = rect
    if (rect) this.ensureView()
    this.applyBounds()
  }

  /** Lays the page out at this size, as on a device of that size, whatever the panel's size. No size goes back to the panel's. */
  async resize(width?: number | null, height?: number | null): Promise<{ width: number; height: number } | null> {
    if (!width && !height) {
      this.pageSize = null
      this.emit()
      await this.command('Emulation.clearDeviceMetricsOverride', {})
      return null
    }
    const size = {
      width: Math.round(Math.max(200, Math.min(3840, width || this.viewport.width))),
      height: Math.round(Math.max(200, Math.min(2400, height || this.viewport.height)))
    }
    const changed = this.pageSize?.width !== size.width || this.pageSize?.height !== size.height
    this.pageSize = size
    if (changed) this.emit()
    await this.command('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 0, mobile: size.width < 600, scale: this.fitScale(size) })
    return size
  }

  /** A page size set by resize. However large, the user sees it scaled down to fit the panel. */
  private pageSize: { width: number; height: number } | null = null
  private fitScale(size: { width: number; height: number }): number {
    return Math.min(1, this.viewport.width / size.width, this.viewport.height / size.height)
  }

  /** The page as it looks now, to stand in for the native view while something covers it. */
  async frame(): Promise<string | null> {
    if (!this.view) return null
    // Capturing shows a hidden tab to the renderer for that moment, so it paints a picture instead of an empty one.
    const image = await this.view.webContents.capturePage(undefined, { stayHidden: false, stayAwake: true })
    return image.isEmpty() ? null : `data:image/jpeg;base64,${image.toJPEG(80).toString('base64')}`
  }

  /** Comment mode. Resolves when the user clicks an element or drags a rectangle; null on Escape, a cancel or a navigation. */
  /** The pins shown on this tab's page, kept to draw them again after a reload. */
  private pins: BrowserPin[] = []
  setPins(pins: BrowserPin[]): void {
    this.pins = pins
    const wc = this.view?.webContents
    if (wc && !wc.isLoading()) void wc.executeJavaScript(pinScript(pins), true).catch(() => {})
  }

  async pick(): Promise<BrowserPick | null> {
    try {
      const wc = this.ensureView().webContents
      // The keys (Space, Esc, Up and Down) are read inside the page, so it needs the keyboard.
      wc.focus()
      return (await wc.executeJavaScript(PICK_SCRIPT, true)) as BrowserPick | null
    } catch {
      return null
    }
  }

  cancelPick(): void {
    void this.view?.webContents.executeJavaScript('window.__galaxyPickCancel?.()', true).catch(() => {})
  }

  state(): BrowserState {
    const wc = this.view?.webContents
    const current = wc?.getURL() ?? ''
    // The error page stands in for the address that failed, which stays in the address bar.
    const url = this.failure && current.startsWith('data:text/html') ? this.failure.url : current
    return {
      favicon: this.favicon,
      url: url === HOME_URL ? '' : url,
      title: wc?.getTitle() ?? '',
      loading: wc?.isLoading() ?? false,
      canGoBack: wc?.navigationHistory.canGoBack() ?? false,
      canGoForward: wc?.navigationHistory.canGoForward() ?? false,
      agentActive: this.agentActive,
      usingPage: this.usingPage,
      pageSize: this.pageSize
    }
  }

  isVisible(): boolean { return !!this.bounds }

  /** Image pixels per CSS pixel in this tab's latest screenshot, and the image's size. */
  private shot: { x: number; y: number; width: number; height: number } | null = null

  private async command(method: string, params: Record<string, unknown>): Promise<void> {
    // Dispatch to this page directly without focusing its native view or the app window.
    const debuggerApi = this.wc.debugger
    if (!debuggerApi.isAttached()) debuggerApi.attach('1.3')
    await debuggerApi.sendCommand(method, params)
  }

  private normalizeUrl(input: string): string {
    const value = input.trim()
    if (!value) return HOME_URL
    if (/^(https?|file|about|data):/i.test(value)) return value
    if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(value)) return `http://${value}`
    if (/^[^\s]+\.[^\s]{2,}$/.test(value)) return `https://${value}`
    return `${SEARCH_URLS[store.settings.browserSearchEngine]}${encodeURIComponent(value)}`
  }

  /** Replaces a page that failed to load with the error page. */
  private showFailure(failure: LoadFailure): void {
    if (this.failure?.url === failure.url && this.wc.getURL().startsWith('data:text/html')) return
    this.failure = failure
    void this.wc.loadURL(failurePageUrl(failure)).catch(() => {})
  }

  /**
   * JavaScript alert, confirm and prompt boxes, answered through the DevTools protocol. While the agent works, an
   * alert is accepted and a confirm or prompt is dismissed unless the agent said otherwise with the dialog action.
   * Otherwise the user answers in a sheet on the app window.
   */
  private watchDialogs(wc: WebContents): void {
    const api = wc.debugger
    try {
      if (!api.isAttached()) api.attach('1.3')
    } catch {
      return
    }
    api.on('message', (_event, method, params) => {
      if (method === 'Page.javascriptDialogOpening') void this.answerDialog(wc, params as { type: string; message: string; url?: string; defaultPrompt?: string })
    })
    void api.sendCommand('Page.enable').catch(() => {})
  }

  private async answerDialog(wc: WebContents, opening: { type: string; message: string; url?: string; defaultPrompt?: string }): Promise<void> {
    const kind = opening.type
    let reply = this.dialogReply
    this.dialogReply = null
    if (!reply) {
      if (this.agentActive) {
        reply = { accept: kind === 'alert' || kind === 'beforeunload' }
      } else {
        let host = ''
        try {
          host = new URL(opening.url ?? '').host
        } catch { /* The dialog has no usable address. */ }
        const ask = kind === 'confirm' || kind === 'prompt' || kind === 'beforeunload'
        const options = {
          type: 'info' as const,
          message: host ? `${host} says` : 'This page says',
          detail: kind === 'beforeunload' ? 'Leave this page? Changes you made may not be saved.' : kind === 'prompt' ? `${opening.message}\n\nDefault answer: ${opening.defaultPrompt ?? ''}` : opening.message,
          buttons: ask ? [kind === 'beforeunload' ? 'Leave' : 'OK', 'Cancel'] : ['OK'],
          defaultId: 0,
          cancelId: ask ? 1 : 0
        }
        try {
          const result = this.window && !this.window.isDestroyed() ? await dialog.showMessageBox(this.window, options) : await dialog.showMessageBox(options)
          reply = { accept: result.response === 0, ...(kind === 'prompt' ? { text: opening.defaultPrompt ?? '' } : {}) }
        } catch {
          reply = { accept: false }
        }
      }
    }
    const shown = `${kind}: ${truncateEnd(opening.message, 300)}`
    if (this.agentActive) {
      const accepted = reply.accept
      this.dialogLog.push(`A ${shown} was ${accepted ? 'accepted' : 'dismissed'}.${!accepted && (kind === 'confirm' || kind === 'prompt') ? ' Add a dialog step with accept before the action to accept it.' : ''}`)
    }
    try {
      await wc.debugger.sendCommand('Page.handleJavaScriptDialog', { accept: reply.accept, ...(reply.text !== undefined ? { promptText: reply.text } : {}) })
    } catch { /* The dialog already went away, for example when the page navigated. */ }
  }

  async navigate(url: string, openedByAgent = false): Promise<void> {
    this.cursorWaitingAtCenter = openedByAgent || this.agentActive
    this.cursorPosition = null
    if (!this.cursorWaitingAtCenter) void this.updateCursor({ action: 'hide' })
    try {
      await this.wc.loadURL(this.normalizeUrl(url))
    } catch (err) {
      // ERR_ABORTED fires on redirects and superseded loads, the page still arrives.
      const message = errorMessage(err)
      if (/ERR_ABORTED|\(-3\)/.test(message)) { /* Fine. */ }
      else {
        // A page that cannot load shows the error page instead of raising an error.
        const failed = /(ERR_[A-Z_]+) \((-?\d+)\) loading '([^']*)'/.exec(message)
        if (!failed) throw err
        this.showFailure({ url: failed[3], code: Number(failed[2]), name: failed[1], description: failed[1] })
      }
    }
    if (this.cursorWaitingAtCenter) await this.updateCursor({ action: 'center' })
  }

  back(): void {
    if (this.view?.webContents.navigationHistory.canGoBack()) this.view.webContents.navigationHistory.goBack()
  }

  forward(): void {
    if (this.view?.webContents.navigationHistory.canGoForward()) this.view.webContents.navigationHistory.goForward()
  }

  reload(): void {
    this.view?.webContents.reload()
  }

  stop(): void {
    this.view?.webContents.stop()
  }

  // Agent control

  setAgentActive(active: boolean): void {
    if (this.agentActive !== active) {
      this.agentActive = active
      // A background tab keeps painting only while the agent works in it.
      this.applyBounds()
      this.emit()
    }
    if (!active) {
      this.cursorWaitingAtCenter = false
      void this.updateCursor({ action: 'hide' })
    } else if (this.cursorWaitingAtCenter) void this.updateCursor({ action: 'center' })
    else if (this.cursorPosition) void this.updateCursor({ action: 'show', ...this.cursorPosition })
  }

  private async updateCursor(update: CursorUpdate): Promise<number> {
    const wc = this.view?.webContents
    if (!wc || wc.isDestroyed()) return 0
    try {
      return Number(await wc.executeJavaScriptInIsolatedWorld(1001, [{ code: agentCursorScript({ ...update, glow: true }) }])) || 0
    } catch {
      // Navigation may replace the page during an animation; cursor visuals must not fail the tool.
      return 0
    }
  }

  private async settle(signal?: AbortSignal, maxMs = 15000): Promise<void> {
    const wc = this.wc
    const start = Date.now()
    await sleep(150, signal)
    while (wc.isLoading() && Date.now() - start < maxMs) await sleep(120, signal)
    await sleep(250, signal)
  }

  private async describe(includeText: boolean): Promise<string> {
    const snap = (await withTimeout(this.wc.executeJavaScript(SNAPSHOT_SCRIPT, true), 10000, 'The page did not answer the snapshot in 10 seconds. It may still be loading or blank; navigate it or try again.')) as PageSnapshot
    return formatPageSnapshot(snap, includeText)
  }

  /** Converts a point on the screenshot to the CSS pixels page input uses. */
  private async pagePoint(x: number | undefined, y: number | undefined): Promise<{ x: number; y: number }> {
    const px = Number(x)
    const py = Number(y)
    if (!Number.isFinite(px) || !Number.isFinite(py)) throw new Error('Provide both `x` and `y`')
    const page = (await this.wc.executeJavaScript('({ width: innerWidth, height: innerHeight, ratio: devicePixelRatio })', true)) as { width: number; height: number; ratio: number }
    // Before any screenshot, use the size one would have, so a point means the same either way.
    const fitted = Math.min(SCREENSHOT_WIDTH, page.width * page.ratio) / page.width
    const scale = this.shot ?? { x: fitted, y: fitted }
    const width = Math.round(page.width * scale.x)
    const height = Math.round(page.height * scale.y)
    if (px < 0 || py < 0 || px >= width || py >= height) throw new Error(`Point (${px}, ${py}) is outside the ${width}x${height} screenshot frame`)
    return { x: px / scale.x, y: py / scale.y }
  }

  private async moveCursor(point: { x: number; y: number }, signal?: AbortSignal): Promise<void> {
    this.cursorWaitingAtCenter = false
    const duration = await this.updateCursor({ action: 'move', ...point })
    if (duration) await sleep(duration, signal)
  }

  private async locate(action: BrowserAction): Promise<{ x: number; y: number; hit: boolean; tag: string }> {
    if (hasPoint(action)) return { ...(await this.pagePoint(action.x, action.y)), hit: true, tag: '' }
    if (action.ref === undefined && !action.selector) throw new Error('Provide `ref` (from a snapshot), `selector`, or `x` and `y`')
    const point = (await this.wc.executeJavaScript(locateScript(action), true)) as {
      x: number
      y: number
      hit: boolean
      tag: string
    } | null
    if (!point) {
      throw new Error(
        action.ref !== undefined
          ? `No element with ref ${action.ref}. The page may have changed, take a new snapshot.`
          : `No element matches selector ${action.selector}`
      )
    }
    return point
  }

  private async clickAt(action: BrowserAction, signal?: AbortSignal): Promise<void> {
    // A click in the top left corner is a guess at "show me the page", which only snapshot and screenshot do.
    if (action.ref === undefined && !action.selector && hasPoint(action) && action.x! <= 2 && action.y! <= 2) {
      throw new Error('Clicking at (0, 0) does not show the page. Use a snapshot step to read it or a screenshot step to see it, then click an element by ref or a point from that screenshot.')
    }
    let point = await this.locate(action)
    await this.moveCursor({ x: point.x, y: point.y }, signal)
    // Hover handlers or a layout update can move the target during the cursor animation.
    point = await this.locate(action)
    this.cursorPosition = { x: point.x, y: point.y }
    await this.updateCursor({ action: 'click', ...this.cursorPosition })
    await this.beforeInput?.('click')
    await sleep(60, signal)
    if (point.hit) {
      await this.command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
      await this.command('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 })
      await this.command('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 })
    } else {
      // Something overlaps the element, fall back to a synthetic click.
      const find =
        action.ref !== undefined
          ? `document.querySelector('[data-gx-ref="${Number(action.ref)}"]')`
          : `document.querySelector(${JSON.stringify(action.selector)})`
      await this.wc.executeJavaScript(`(() => { const el = ${find}; if (el) { el.focus?.(); el.click(); } })()`, true)
    }
  }

  private async drag(action: BrowserAction, signal?: AbortSignal): Promise<void> {
    if (action.toX === undefined || action.toY === undefined) throw new Error('`drag` needs `x`, `y`, `toX` and `toY`')
    const from = await this.pagePoint(action.x, action.y)
    const to = await this.pagePoint(action.toX, action.toY)
    await this.moveCursor(from, signal)
    await this.updateCursor({ action: 'press', ...from })
    await this.beforeInput?.('drag')
    await this.command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...from })
    await this.command('Input.dispatchMouseEvent', { type: 'mousePressed', ...from, button: 'left', buttons: 1, clickCount: 1 })
    let last = from
    try {
      const duration = await this.updateCursor({ action: 'move', ...to })
      const moves = 12
      for (let move = 1; move <= moves; move++) {
        last = { x: from.x + ((to.x - from.x) * move) / moves, y: from.y + ((to.y - from.y) * move) / moves }
        await this.command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...last, button: 'left', buttons: 1 })
        await sleep(Math.max(16, duration / moves), signal)
      }
    } finally {
      // A stopped drag must not leave the page holding the button down.
      await this.command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...last, button: 'left', buttons: 0, clickCount: 1 })
      await this.updateCursor({ action: 'release' })
      this.cursorPosition = last
    }
  }

  private async pressKey(key: string): Promise<void> {
    const { params, text } = keyEvent(key)
    await this.command('Input.dispatchKeyEvent', { ...params, type: text ? 'keyDown' : 'rawKeyDown', ...(text ? { text, unmodifiedText: text } : {}) })
    await this.command('Input.dispatchKeyEvent', { ...params, type: 'keyUp' })
  }

  /** The page at full size as a PNG, with the agent cursor and glow it shows. */
  async capturePng(): Promise<Buffer | null> {
    if (this.pageSize) {
      const debuggerApi = this.wc.debugger
      if (!debuggerApi.isAttached()) debuggerApi.attach('1.3')
      const shot = (await withTimeout(debuggerApi.sendCommand('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, ...this.pageSize, scale: 1 } }), 8000, 'Capture timed out')) as { data: string }
      return Buffer.from(shot.data, 'base64')
    }
    const image = await withTimeout(this.ensureView().webContents.capturePage(undefined, { stayHidden: false, stayAwake: true }), 8000, 'Capture timed out')
    return image.isEmpty() ? null : image.toPNG()
  }

  private async capture(): Promise<{ mime: string; base64: string }> {
    const view = this.ensureView()
    // A resized page is shot whole at its own size, not as it shows scaled down in the panel with space around it.
    if (this.pageSize) {
      const { width, height } = this.pageSize
      const scale = Math.min(1, SCREENSHOT_WIDTH / width)
      const debuggerApi = this.wc.debugger
      if (!debuggerApi.isAttached()) debuggerApi.attach('1.3')
      const shot = (await withTimeout(debuggerApi.sendCommand('Page.captureScreenshot', { format: 'jpeg', quality: 72, clip: { x: 0, y: 0, width, height, scale } }), 10000, 'The screenshot timed out after 10 seconds.')) as { data: string }
      const image = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'))
      const size = image.getSize()
      this.shot = { x: size.width / width, y: size.height / height, width: size.width, height: size.height }
      return { mime: 'image/jpeg', base64: shot.data }
    }
    let image = await withTimeout(view.webContents.capturePage(undefined, { stayHidden: false, stayAwake: true }), 10000, 'The screenshot timed out after 10 seconds. The tab may not have painted yet; navigate it or try again.')
    if (image.getSize().width > SCREENSHOT_WIDTH) image = image.resize({ width: SCREENSHOT_WIDTH, quality: 'good' })
    const jpeg = image.toJPEG(72)
    if (jpeg.length === 0) throw new Error('The page has not painted yet')
    const size = image.getSize()
    const page = (await withTimeout(view.webContents.executeJavaScript('({ width: innerWidth, height: innerHeight })', true), 5000, 'The page did not answer in 5 seconds')) as { width: number; height: number }
    this.shot = { x: size.width / page.width, y: size.height / page.height, width: size.width, height: size.height }
    return { mime: 'image/jpeg', base64: jpeg.toString('base64') }
  }

  private isolated<T>(code: string): Promise<T> {
    return withTimeout(this.wc.executeJavaScriptInIsolatedWorld(1002, [{ code }]) as Promise<T>, 10000, 'The page did not answer.')
  }

  /** Has the user fill the page's sign-in form. The result says what happened, never what was typed. */
  async signIn(request: LoginRequest, ask: (login: NonNullable<ToolMeta['login']>) => Promise<string[] | null>, signal?: AbortSignal): Promise<BrowserResult> {
    this.ensureView()
    this.setAgentActive(true)
    const wc = this.wc
    const address = wc.getURL()
    const page = URL.parse(address)
    const local = !!page && /^(localhost|.*\.localhost|127\.0\.0\.1|\[::1\])$/i.test(page.hostname)
    if (!page || (page.protocol !== 'https:' && !(page.protocol === 'http:' && local))) throw new Error('Sign-in needs an https page, or a page on this computer.')
    const found = await this.isolated<{ error?: string; fields: LoginPageField[]; button: string | null }>(describeLoginScript(request))
    if (found.error) throw new Error(found.error)
    const values = await ask({ origin: page.origin, question: request.question, fields: found.fields.map((field, index) => ({ label: request.fields[index].label, type: field.type })) })
    signal?.throwIfAborted()
    if (!values || values.length !== found.fields.length) return { text: 'The user did not sign in. Ask them how to continue.' }
    try {
      // A fresh load drops any script put into the page before the user typed.
      await withTimeout(wc.loadURL(address), 30000, 'The page did not reload.', signal).catch(() => {})
      await this.settle(signal)
      const deadline = Date.now() + 10000
      while (!(await this.isolated<boolean>(loginReadyScript(found.fields, found.button)))) {
        if (Date.now() > deadline) throw new Error('missing')
        await sleep(200, signal)
      }
      if (URL.parse(wc.getURL())?.origin !== page.origin) throw new Error('moved')
    } catch {
      signal?.throwIfAborted()
      return { text: 'The sign-in form was not there after reloading the page, so nothing was filled in. Take a snapshot and try again.' }
    }
    const before = this.documents
    let failed = false
    try {
      await this.isolated(fillLoginScript(found.fields, values))
      await this.isolated(submitLoginScript(found.fields, found.button))
      await sleep(600, signal)
      await this.settle(signal)
      await sleep(900, signal)
    } catch {
      // The error may quote the script, which holds what was typed, so it goes no further.
      failed = true
    } finally {
      values.fill('')
      const cleared = await this.isolated(clearLoginScript(found.fields)).then(() => true, () => false)
      this.sealed = !cleared || this.documents === before
      this.consoleLog = []
      this.dialogLog = []
      this.dialogReply = null
    }
    signal?.throwIfAborted()
    const now = URL.parse(wc.getURL())
    return { text: `${failed ? 'The sign-in could not be completed.' : 'The user filled in the sign-in form and it was submitted.'} The page is now ${now ? now.origin + now.pathname : 'unknown'}. Take a snapshot to see whether it worked.${this.sealed ? ' evaluate and console are off for this tab until it loads another page.' : ''}` }
  }

  /** Where a crop is now, in the viewport's CSS pixels. An element is scrolled into view first. */
  private async areaRect(image: CropArea): Promise<Rect> {
    let rect: Rect
    if ('width' in image) {
      const from = await this.pagePoint(image.x, image.y)
      const to = await this.pagePoint(image.x + image.width - 1, image.y + image.height - 1)
      rect = { x: from.x, y: from.y, width: to.x - from.x + 1, height: to.y - from.y + 1 }
    } else {
      const found = await this.isolated<Rect | null>(elementRectScript(image))
      if (!found) throw new Error('The CAPTCHA picture was not found. Take a new snapshot or screenshot.')
      rect = found
    }
    rect = { x: Math.max(0, Math.floor(rect.x)), y: Math.max(0, Math.floor(rect.y)), width: Math.ceil(rect.width), height: Math.ceil(rect.height) }
    return rect
  }

  /** A PNG data URL of part of the page. */
  private async crop(image: CropArea, live = false, limit = { width: 800, height: 600 }): Promise<string> {
    const rect = await this.areaRect(image)
    // Only the part that is asked about, not a copy of the whole page.
    if (!(rect.width >= 10 && rect.height >= 10 && rect.width <= limit.width && rect.height <= limit.height)) throw new Error(`The picture must be between 10x10 and ${limit.width}x${limit.height} CSS pixels.`)
    // The agent's cursor and glow must not cover the picture. A live prompt hides them once, for all its frames.
    if (!live) {
      await this.updateCursor({ action: 'hide' })
      await sleep(300)
    }
    // Never a clipped DevTools capture: it lays the view out as the clip while it shoots, so the tab and its
    // thumbnail flash between the crop and the whole page. The whole view is shot and cut here instead.
    const view = await this.isolated<{ width: number; height: number }>('({ width: innerWidth, height: innerHeight })')
    let whole = this.pageSize ? null : await withTimeout(this.wc.capturePage(undefined, { stayHidden: false, stayAwake: true }), 8000, 'Capture timed out').catch(() => null)
    if (!whole || whole.isEmpty()) {
      // A resized page shows scaled down in the panel, so its own pixels come from DevTools.
      if (!this.wc.debugger.isAttached()) this.wc.debugger.attach('1.3')
      const shot = (await withTimeout(this.wc.debugger.sendCommand('Page.captureScreenshot', live ? { format: 'jpeg', quality: 70, optimizeForSpeed: true } : { format: 'png' }), live ? 1000 : 8000, 'The picture could not be captured. Show the tab with navigate and background:false, then try again.')) as { data: string }
      whole = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'))
    }
    // crop() counts in the units getSize() reports.
    const size = whole.getSize()
    const scale = { x: size.width / view.width, y: size.height / view.height }
    const left = Math.round(rect.x * scale.x)
    const top = Math.round(rect.y * scale.y)
    const part = { x: left, y: top, width: Math.min(size.width - left, Math.round(rect.width * scale.x)), height: Math.min(size.height - top, Math.round(rect.height * scale.y)) }
    if (part.width < 1 || part.height < 1) throw new Error('The picture is outside the visible page.')
    // A live mirror sends many frames a second, so they go as JPEG, which encodes far faster.
    const cut = whole.crop(part)
    const picture = live ? `data:image/jpeg;base64,${cut.toJPEG(75).toString('base64')}` : cut.toDataURL()
    if (!live) this.showCursor()
    return picture
  }

  private async userInput(rect: Rect, event: PagePromptInput): Promise<void> {
    // Kept inside the picture, so a press cannot reach a part of the page the user was not shown.
    const along = (start: number, size: number, part: number): number => start + Math.max(0, Math.min(size - 1, (Number(part) || 0) * size))
    const point = { x: along(rect.x, rect.width, event.x), y: along(rect.y, rect.height, event.y) }
    const mouse = (type: string, at: { x: number; y: number }, extra: Record<string, unknown> = {}) => this.command('Input.dispatchMouseEvent', { type, ...at, ...extra })
    if (event.type === 'scroll') return mouse('mouseWheel', point, { deltaX: Number(event.deltaX) || 0, deltaY: Number(event.deltaY) || 0 })
    const end = event.type === 'drag' ? { x: along(rect.x, rect.width, event.toX), y: along(rect.y, rect.height, event.toY) } : point
    await mouse('mouseMoved', point)
    await mouse('mousePressed', point, { button: 'left', buttons: 1, clickCount: 1 })
    if (event.type === 'drag') {
      for (let move = 1; move <= 12; move++) {
        await mouse('mouseMoved', { x: point.x + ((end.x - point.x) * move) / 12, y: point.y + ((end.y - point.y) * move) / 12 }, { button: 'left', buttons: 1 })
        await sleep(16)
      }
    }
    await mouse('mouseReleased', end, { button: 'left', buttons: 0, clickCount: 1 })
  }

  /** Why a tab should go to one of the private forms instead of being handed over, or null. */
  async formFor(): Promise<string | null> {
    return this.isolated<string | null>(`(() => {
      const seen = (el) => { const r = el.getBoundingClientRect(); return r.width > 4 && r.height > 4 && getComputedStyle(el).visibility !== 'hidden'; };
      const any = (selector) => [...document.querySelectorAll(selector)].some(seen);
      if (any('input[name*="captcha" i], input[id*="captcha" i]')) return 'This page has a typed CAPTCHA. Use the Browser captcha step.';
      if (any('input[type=password]')) return 'This page asks for a sign-in. Use the Browser login step.';
      return null;
    })()`).catch(() => null)
  }

  private showCursor(): void {
    void this.updateCursor(this.cursorPosition ? { action: 'show', ...this.cursorPosition } : { action: 'center' })
  }

  /**
   * Runs a form the agent composed about this page: crops of it, boxes bound to its fields and buttons that press its
   * elements, until the user closes it. Passwords are refused, since the page is kept as it is.
   */
  async prompt(request: PromptRequest, ask: AskPage, signal?: AbortSignal): Promise<BrowserResult> {
    this.ensureView()
    this.setAgentActive(true)
    const page = URL.parse(this.wc.getURL())
    if (!page || !/^(https?|file):$/.test(page.protocol)) throw new Error('There is no web page in this tab to ask about.')
    const blocks: PagePromptBlock[] = []
    const fields = new Map<number, LoginPageField>()
    const buttons = new Map<number, string>()
    const areas = new Map<number, { area: CropArea; live: boolean; last: string | null }>()
    for (const [index, item] of request.items.entries()) {
      if (item.type === 'text') blocks.push(item)
      else if (item.type === 'image') {
        areas.set(index, { area: item.area, live: item.live, last: null })
        blocks.push({ type: 'image', label: item.label, live: item.live })
      } else if (item.type === 'input') {
        let type: LoginFieldType = 'text'
        if (item.target) {
          const found = await this.isolated<{ error?: string; fields: LoginPageField[] }>(describeLoginScript({ fields: [{ ...item.target, label: item.label }] }))
          if (found.error) throw new Error(`Item ${index + 1}: ${found.error}`)
          if (found.fields[0].type === 'password') throw new Error('A prompt cannot fill a password field. Use login for passwords.')
          fields.set(index, found.fields[0])
          type = found.fields[0].type
        }
        blocks.push({ type: 'input', label: item.label, inputType: type, bound: !!item.target })
      } else {
        let text: string | undefined
        if (item.target) {
          const found = await this.isolated<{ error?: string; button: string | null }>(describeLoginScript({ fields: [], button: item.target }))
          if (found.error || !found.button) throw new Error(`Item ${index + 1}: the element to press was not found. Take a new snapshot.`)
          buttons.set(index, found.button)
          text = await this.isolated<string>(elementTextScript(found.button))
        }
        blocks.push({ type: 'button', label: item.label, target: text, closes: item.closes })
      }
    }
    // One capture at a time; a picture that cannot be taken keeps its last frame.
    let capturing: Promise<(string | null)[]> | null = null
    const frames = (): Promise<(string | null)[]> => {
      capturing ??= (async () => {
        const out: (string | null)[] = blocks.map(() => null)
        for (const [index, entry] of areas) {
          if (entry.live || !entry.last) entry.last = await this.crop(entry.area, true, { width: 1400, height: 1000 }).catch(() => entry.last)
          out[index] = entry.last
        }
        return out
      })().finally(() => { capturing = null })
      return capturing
    }
    // The user's presses on a live picture reach the page one after another.
    let used = false
    let queue: Promise<void> = Promise.resolve()
    const input = (index: number, event: PagePromptInput): Promise<void> => {
      queue = queue.then(async () => {
        const entry = areas.get(index)
        if (!entry?.live || URL.parse(this.wc.getURL())?.origin !== page.origin) return
        await this.userInput(await this.areaRect(entry.area), event)
        used = true
      }).catch(() => {})
      return queue
    }
    const said: string[] = []
    await this.updateCursor({ action: 'hide' })
    try {
      await sleep(300, signal)
      await frames()
      for (;;) {
        const answer = await ask.show({ origin: page.origin, title: request.title, blocks }, { frames, input })
        await queue
        signal?.throwIfAborted()
        if (used) said.push('The user worked the page through the live picture.')
        used = false
        if (!answer) return { text: [...said, 'The user cancelled the prompt. Ask them how to continue.'].join('\n') }
        const pressed = answer.button === undefined ? undefined : blocks[answer.button]
        if (pressed && pressed.type !== 'button') throw new Error('The prompt answer did not match its buttons.')
        const inputs = blocks.flatMap((block, index) => (block.type === 'input' ? [{ index, label: block.label }] : []))
        const bound = inputs.flatMap(({ index }, at) => {
          const field = fields.get(index)
          return field && answer.values[at] ? [{ field, value: answer.values[at] }] : []
        })
        for (const [at, input] of inputs.entries()) if (!fields.has(input.index) && answer.values[at]) said.push(`The user answered "${input.label}": ${answer.values[at]}`)
        const button = answer.button === undefined ? undefined : buttons.get(answer.button)
        if (bound.length || button) {
          const targets = bound.map((entry) => entry.field)
          if (URL.parse(this.wc.getURL())?.origin !== page.origin || !(await this.isolated<boolean>(loginReadyScript(targets, button ?? null)))) {
            return { text: [...said, 'The page changed while the prompt was open, so nothing more was entered or pressed. Take a snapshot.'].join('\n') }
          }
          if (targets.length) await this.isolated(fillLoginScript(targets, bound.map((entry) => entry.value)))
          if (targets.length) said.push(`Filled ${targets.length} page field(s).`)
          if (button) {
            await this.isolated(submitLoginScript([], button))
            await sleep(500, signal)
            await this.settle(signal, 8000)
          }
        }
        if (pressed) said.push(`The user pressed "${pressed.label}".`)
        if (!pressed || pressed.closes) return { text: [...said, 'The prompt is closed: the user has done their part. Take a snapshot; if the page still waits for a Confirm, Verify or Continue press, press it now without asking.'].join('\n') }
      }
    } finally {
      ask.close()
      this.showCursor()
    }
  }

  /** Shows the user the CAPTCHA with one box and enters their answer into the page. The agent never solves it. */
  async captcha(request: CaptchaRequest, ask: Parameters<BrowserService['signIn']>[1], signal?: AbortSignal): Promise<BrowserResult> {
    this.ensureView()
    this.setAgentActive(true)
    const page = URL.parse(this.wc.getURL())
    if (!page || !/^(https?|file):$/.test(page.protocol)) throw new Error('There is no web page with a CAPTCHA in this tab.')
    const found = await this.isolated<{ error?: string; fields: LoginPageField[]; button: string | null }>(describeLoginScript({ fields: [{ ...request.input, label: 'CAPTCHA' }] }))
    if (found.error) throw new Error(found.error)
    // This prompt keeps the page as it is, so it must never be a way to ask for a password.
    if (found.fields[0].type === 'password') throw new Error('A CAPTCHA answer cannot go into a password field. Use login for passwords.')
    const picture = await this.crop(request.image)
    const values = await ask({ origin: page.origin, question: request.question, fields: [{ label: 'Characters in the picture', type: found.fields[0].type }], image: picture })
    signal?.throwIfAborted()
    if (!values || values.length !== 1) return { text: 'The user did not answer the CAPTCHA. Ask them how to continue.' }
    if (this.wc.getURL() !== page.href || !(await this.isolated<boolean>(loginReadyScript(found.fields, null)))) return { text: 'The page changed while the user was answering, so nothing was filled in. Take a screenshot and ask again.' }
    await this.isolated(fillLoginScript(found.fields, values))
    return { text: "The user answered the CAPTCHA and it was filled in. Check the page with a snapshot and press its Confirm or Verify button right away if it is still waiting; the user has done their part, so do not ask them first." }
  }

  async act(action: BrowserAction, signal?: AbortSignal): Promise<BrowserResult> {
    // No step may spin forever: a page that never answers fails the step instead.
    const limit = action.action === 'wait' ? 40000 : 60000
    const result = await withTimeout(this.run(action, signal), limit, `The browser step "${action.action}" did not finish in ${limit / 1000} seconds.`, signal)
    // Dialogs that opened while the step ran are reported with its result.
    const dialogs = this.dialogLog.splice(0)
    return dialogs.length ? { ...result, text: `${result.text}\n\nBrowser dialogs:\n${dialogs.join('\n')}` } : result
  }

  private async run(action: BrowserAction, signal?: AbortSignal): Promise<BrowserResult> {
    this.ensureView()
    this.setAgentActive(true)
    const wc = this.wc

    switch (action.action) {
      case 'navigate': {
        if (!action.url) throw new Error('`url` is required')
        await this.navigate(action.url, true)
        await this.settle(signal)
        const failure = this.failure
        const prefix = failure ? `The page failed to load: ${failure.name} (${failure.code}) for ${failure.url}. The browser shows an error page with a Try again button.\n\n` : ''
        return { text: `${prefix}${await this.describe(true)}` }
      }
      case 'snapshot':
        return { text: await this.describe(action.full_text !== false) }
      case 'click': {
        await this.clickAt(action, signal)
        await this.settle(signal, 8000)
        return { text: `Clicked.\n\n${await this.describe(false)}` }
      }
      case 'drag': {
        await this.drag(action, signal)
        await this.settle(signal, 8000)
        return { text: `Dragged.\n\n${await this.describe(false)}` }
      }
      case 'type': {
        if (action.text === undefined) throw new Error('`text` is required')
        if (action.ref !== undefined || action.selector || hasPoint(action)) {
          await this.clickAt(action, signal)
          await sleep(80, signal)
        } else await this.beforeInput?.('type')
        if (action.clear) {
          await wc.executeJavaScript(
            `(() => { const el = document.activeElement; if (!el) return; if ('value' in el) { el.select?.(); } else { document.execCommand('selectAll'); } })()`,
            true
          )
          await this.pressKey('Backspace')
        }
        await this.command('Input.insertText', { text: action.text })
        if (action.submit) {
          await sleep(60, signal)
          await this.pressKey('Enter')
          await this.settle(signal, 8000)
        }
        return { text: `Typed ${JSON.stringify(action.text.length > 80 ? action.text.slice(0, 80) + '…' : action.text)}${action.submit ? ' and pressed Enter' : ''}.\n\n${await this.describe(false)}` }
      }
      case 'press': {
        if (!action.key) throw new Error('`key` is required, for example "Enter" or "Meta+A"')
        await this.beforeInput?.('press')
        await this.pressKey(action.key)
        await this.settle(signal, 5000)
        return { text: `Pressed ${action.key}.` }
      }
      case 'scroll': {
        const amount = Math.max(1, Math.min(20, action.amount ?? 3)) * 240
        const dx = action.direction === 'left' ? -amount : action.direction === 'right' ? amount : 0
        const dy = action.direction === 'up' ? -amount : action.direction === 'down' || !action.direction ? amount : 0
        // A point wheels whatever is under it, such as a scrollable panel, rather than the window.
        if (hasPoint(action)) {
          const at = await this.pagePoint(action.x, action.y)
          await this.moveCursor(at, signal)
          await this.beforeInput?.('scroll')
          await this.command('Input.dispatchMouseEvent', { type: 'mouseWheel', ...at, deltaX: dx, deltaY: dy })
        } else {
          await this.beforeInput?.('scroll')
          await wc.executeJavaScript(`window.scrollBy({ left: ${dx}, top: ${dy}, behavior: 'instant' })`, true)
        }
        await sleep(200, signal)
        return { text: await this.describe(false) }
      }
      case 'resize': {
        const size = await this.resize(action.width, action.height)
        await sleep(150, signal)
        return { text: `${size ? `Resized the page to ${size.width}x${size.height}.` : 'Restored the page size to the panel.'}\n\n${await this.describe(false)}` }
      }
      case 'screenshot': {
        const image = await this.capture()
        return { text: `Screenshot of ${wc.getURL()}, ${this.shot?.width}x${this.shot?.height} pixels. Use x and y in these pixels.`, image }
      }
      case 'evaluate': {
        if (this.sealed) throw new Error('evaluate is off for this tab after a sign-in. It works again once the tab loads another page.')
        if (!action.script) throw new Error('`script` is required')
        const value = await wc.executeJavaScript(
          `(async () => { const __r = await (async () => { ${/\breturn\b/.test(action.script) ? action.script : `return (${action.script.replace(/;\s*$/, '')})`} })(); try { return JSON.stringify(__r, null, 2) ?? String(__r); } catch { return String(__r); } })()`,
          true
        )
        return { text: truncateEnd(String(value), 20000) }
      }
      case 'back':
        this.back()
        await this.settle(signal)
        return { text: await this.describe(false) }
      case 'forward':
        this.forward()
        await this.settle(signal)
        return { text: await this.describe(false) }
      case 'reload':
        this.reload()
        await this.settle(signal)
        return { text: await this.describe(false) }
      case 'wait': {
        if (action.selector) {
          const deadline = Date.now() + Math.min(30, action.seconds ?? 10) * 1000
          while (Date.now() < deadline) {
            const found = await wc.executeJavaScript(`!!document.querySelector(${JSON.stringify(action.selector)})`, true)
            if (found) return { text: `Found ${action.selector}.` }
            await sleep(200, signal)
          }
          throw new Error(`Timed out waiting for ${action.selector}`)
        }
        await sleep(Math.min(30, Math.max(0.1, action.seconds ?? 1)) * 1000, signal)
        return { text: 'Done waiting.' }
      }
      case 'dialog': {
        this.dialogReply = { accept: action.accept !== false, ...(action.text !== undefined ? { text: action.text } : {}) }
        return { text: `The next dialog will be ${action.accept === false ? 'dismissed' : 'accepted'}${action.text !== undefined ? ` with ${JSON.stringify(action.text)}` : ''}.` }
      }
      case 'console':
        if (this.sealed) return { text: 'Console messages are off for this tab after a sign-in, until it loads another page.' }
        return { text: this.consoleLog.length ? this.consoleLog.slice(-60).join('\n') : 'No console messages.' }
      default:
        throw new Error(`Unknown browser action: ${String((action as BrowserAction).action)}`)
    }
  }
}

class BrowserTabs {
  private windows = new Map<number, BrowserWindow>()
  private tabs = new Map<string, BrowserService>()
  private tabWindows = new Map<string, number>()
  private active = new Map<number, string>()
  private order = new Map<number, string[]>()
  private titles: Record<string, string> = {}
  private agentOwners = new Map<string, Set<string>>()
  /** While the user signs in, no agent may act in the built-in browser. */
  private signingIn = false
  private listeners = new Set<(state: BrowserState, tabId: string) => void>()
  windowForChat: (chatId: string) => BrowserWindow | null = () => null
  registerTab: (chatId: string, tabId: string, background: boolean) => void = () => {}
  requestNewTab: (tabId: string) => void = () => {}

  attach(window: BrowserWindow): void {
    this.windows.set(window.id, window)
    window.on('closed', () => {
      for (const [id, windowId] of this.tabWindows) if (windowId === window.id) this.close(id)
      this.windows.delete(window.id)
      this.active.delete(window.id)
      this.order.delete(window.id)
    })
  }
  private windowFor(id?: string, preferred?: BrowserWindow): BrowserWindow {
    const ownerId = id ? this.tabWindows.get(id) : undefined
    if (ownerId !== undefined && preferred && ownerId !== preferred.id) throw new Error('This browser tab belongs to another window.')
    const window = (ownerId !== undefined ? this.windows.get(ownerId) : preferred) ?? [...this.windows.values()].find((entry) => !entry.isDestroyed())
    if (!window || window.isDestroyed()) throw new Error('The app window is not available')
    return window
  }
  windowIdForTab(id: string): number | undefined { return this.tabWindows.get(id) }
  private get(id?: string, preferred?: BrowserWindow): BrowserService {
    const window = this.windowFor(id, preferred)
    const tabId = id ?? this.active.get(window.id) ?? `browser:${window.id}`
    let tab = this.tabs.get(tabId)
    if (!tab) {
      tab = new BrowserService()
      this.tabWindows.set(tabId, window.id)
      tab.attach(window)
      tab.requestNewTab = (url, openedByAgent) => {
        if (window.isDestroyed()) return
        const newTabId = this.create(window)
        if (openedByAgent) {
          this.agentOwners.set(newTabId, new Set(this.agentOwners.get(tabId) ?? []))
          this.get(newTabId, window).setAgentActive(true)
        }
        this.requestNewTab(newTabId)
        void this.get(newTabId, window).navigate(url, openedByAgent).catch(() => {})
      }
      tab.onState((state) => { for (const listener of this.listeners) listener(state, tabId) })
      this.tabs.set(tabId, tab)
    }
    return tab
  }
  create(window?: BrowserWindow): string { const id = newId('browser_'); this.get(id, window); return id }
  close(id: string, window?: BrowserWindow): void {
    if (window && this.tabWindows.has(id)) this.windowFor(id, window)
    this.tabs.get(id)?.close()
    this.tabs.delete(id)
    const ownerId = this.tabWindows.get(id)
    this.tabWindows.delete(id)
    this.agentOwners.delete(id)
    if (ownerId !== undefined) {
      this.order.set(ownerId, (this.order.get(ownerId) ?? []).filter((entry) => entry !== id))
      if (this.active.get(ownerId) === id) this.active.delete(ownerId)
    }
    delete this.titles[id]
  }
  finishRun(chatId: string): void {
    for (const [id, owners] of this.agentOwners) {
      owners.delete(chatId)
      if (owners.size === 0) {
        this.agentOwners.delete(id)
        this.tabs.get(id)?.setAgentActive(false)
      }
    }
  }
  setTabOrder(ids: string[], titles: Record<string, string> = {}, preferred?: BrowserWindow): void {
    const window = this.windowFor(undefined, preferred)
    const ordered = [...new Set(ids)].filter((id) => this.tabWindows.get(id) === window.id && !id.startsWith('preview:'))
    this.order.set(window.id, ordered)
    for (const id of ordered) {
      if (titles[id]) this.titles[id] = titles[id]
      else delete this.titles[id]
    }
  }
  private tabIds(window: BrowserWindow): string[] {
    const ids = [...this.tabs.keys()].filter((id) => this.tabWindows.get(id) === window.id && !id.startsWith('preview:'))
    const order = this.order.get(window.id) ?? []
    return [...order.filter((id) => ids.includes(id)), ...ids.filter((id) => !order.includes(id))]
  }
  /** The tab the user has open, or the newest tab when no browser tab is showing. */
  private currentTab(window: BrowserWindow): string {
    const ids = this.tabIds(window)
    const active = this.active.get(window.id)
    const id = active && ids.includes(active) ? active : ids.at(-1)
    if (!id) throw new Error('No open browser tabs. Use Browser with action "create" and the requested url to open one.')
    return id
  }
  listTabs(window?: BrowserWindow): (BrowserState & { tabIndex: number; tabId: string; visible: boolean })[] {
    if (this.windows.size === 0) return []
    return this.tabIds(this.windowFor(undefined, window)).map((tabId, index) => {
      const tab = this.tabs.get(tabId)!
      const state = tab.state()
      return { ...state, title: this.titles[tabId] || state.title || state.url || 'New tab', tabIndex: index + 1, tabId, visible: tab.isVisible() }
    })
  }
  listTabsForChat(chatId: string): ReturnType<BrowserTabs['listTabs']> { return this.listTabs(this.windowForChat(chatId) ?? undefined) }
  onState(listener: (state: BrowserState, tabId: string) => void): void { this.listeners.add(listener) }
  setBounds(rect: Rect | null, id?: string, preferred?: BrowserWindow): void {
    const window = this.windowFor(id, preferred)
    const tabId = id ?? this.active.get(window.id) ?? `browser:${window.id}`
    if (rect) {
      for (const [otherId, tab] of this.tabs) if (otherId !== tabId && this.tabWindows.get(otherId) === window.id) tab.setBounds(null)
      this.active.set(window.id, tabId)
      this.get(tabId, window).setBounds(rect)
    } else this.tabs.get(tabId)?.setBounds(null)
  }
  pick(id?: string, window?: BrowserWindow): Promise<BrowserPick | null> {
    return this.get(id, window).pick()
  }
  setPins(pins: BrowserPin[], id?: string, window?: BrowserWindow): void {
    this.get(id, window).setPins(pins)
  }
  cancelPick(id?: string, window?: BrowserWindow): void {
    this.get(id, window).cancelPick()
  }
  frame(id?: string, window?: BrowserWindow): Promise<string | null> {
    return this.get(id, window).frame()
  }

  state(id?: string, window?: BrowserWindow): BrowserState {
    if (id) return this.get(id, window).state()
    const owner = this.windowFor(undefined, window)
    const activeId = this.active.get(owner.id)
    const tab = activeId ? this.tabs.get(activeId) : undefined
    // Reading initial state should not insert an invisible tab into ListTabs.
    return tab?.state() ?? { url: '', title: '', favicon: '', loading: false, canGoBack: false, canGoForward: false, agentActive: false }
  }
  navigate(url: string, id?: string, window?: BrowserWindow): Promise<void> { return this.get(id, window).navigate(url) }
  back(id?: string, window?: BrowserWindow): void { this.get(id, window).back() }
  forward(id?: string, window?: BrowserWindow): void { this.get(id, window).forward() }
  reload(id?: string, window?: BrowserWindow): void { this.get(id, window).reload() }
  async resize(width: number | null, height: number | null, id?: string, window?: BrowserWindow): Promise<void> { await this.get(id, window).resize(width, height) }
  stop(id?: string, window?: BrowserWindow): void { this.get(id, window).stop() }
  async clearData(kind: BrowserDataKind): Promise<void> {
    const data = session.fromPartition(PARTITION)
    if (kind === 'cache') await data.clearCache()
    else await data.clearStorageData()
  }
  /** Keeps a PNG of the page after an action in the chat's artifacts folder, when Settings asks for it. Never fails the action. */
  private async saveShot(chatId: string, tab: BrowserService, action: string): Promise<string | null> {
    // The copies taken as a click, drag or scroll happens follow Settings; a screenshot the agent asked for is always kept.
    if (store.settings.saveBrowserScreenshots === false && action !== 'screenshot') return null
    try {
      const png = await tab.capturePng()
      return png ? await saveBrowserScreenshot(chatId, png) : null
    } catch {
      // A screenshot is a record for the user, not part of the action.
      return null
    }
  }

  signIn(chatId: string, tabIndex: number | undefined, request: LoginRequest, ask: Parameters<BrowserService['signIn']>[1], signal?: AbortSignal): Promise<BrowserResult> {
    return this.withUser(chatId, tabIndex, (tab) => tab.signIn(request, ask, signal))
  }

  captcha(chatId: string, tabIndex: number | undefined, request: CaptchaRequest, ask: Parameters<BrowserService['signIn']>[1], signal?: AbortSignal): Promise<BrowserResult> {
    return this.withUser(chatId, tabIndex, (tab) => tab.captcha(request, ask, signal))
  }

  prompt(chatId: string, tabIndex: number | undefined, request: PromptRequest, ask: AskPage, signal?: AbortSignal): Promise<BrowserResult> {
    return this.withUser(chatId, tabIndex, (tab) => tab.prompt(request, ask, signal))
  }

  private readonly advised = new Set<string>()

  /** Refuses a hand-over once for a page a private form can handle; asked again, it goes through. */
  async checkHandOver(chatId: string, tabIndex: number | undefined): Promise<void> {
    const window = this.windowFor(undefined, this.windowForChat(chatId) ?? undefined)
    const id = tabIndex === undefined ? this.currentTab(window) : this.tabIds(window)[tabIndex - 1]
    if (!id) return
    const tab = this.get(id, window)
    const key = `${id} ${tab.state().url}`
    if (this.advised.has(key)) return
    const advice = await tab.formFor()
    if (!advice) return
    this.advised.add(key)
    throw new Error(`${advice} Hand the tab over only if that step fails or the user asked to do it by hand; calling this again then works.`)
  }

  /** The tab to hand to the user, kept in the background until they open it. */
  handOver(chatId: string, tabIndex: number | undefined): string {
    const window = this.windowFor(undefined, this.windowForChat(chatId) ?? undefined)
    const id = tabIndex === undefined ? this.currentTab(window) : this.tabIds(window)[tabIndex - 1]
    if (!id) throw new Error(`No browser tab at index ${tabIndex}. Use ListTabs to find it.`)
    this.registerTab(chatId, id, true)
    return id
  }

  /** Shows a tab and keeps agents off the browser while the user completes something on it. */
  private async withUser(chatId: string, tabIndex: number | undefined, run: (tab: BrowserService) => Promise<BrowserResult>): Promise<BrowserResult> {
    if (this.signingIn) throw new Error('Another request is waiting for the user.')
    const window = this.windowFor(undefined, this.windowForChat(chatId) ?? undefined)
    const id = tabIndex === undefined ? this.currentTab(window) : this.tabIds(window)[tabIndex - 1]
    if (!id) throw new Error(`No browser tab at index ${tabIndex}. Use ListTabs to find it.`)
    const tab = this.get(id, window)
    const owners = this.agentOwners.get(id) ?? new Set<string>()
    owners.add(chatId)
    this.agentOwners.set(id, owners)
    // The user answers in the message box, so the tab stays where it is and nothing opens on its own.
    this.registerTab(chatId, id, true)
    this.signingIn = true
    try {
      const result = await run(tab)
      return { ...result, tabId: id, tabIndex: this.tabIds(window).indexOf(id) + 1 }
    } finally {
      this.signingIn = false
    }
  }

  async act(chatId: string, action: BrowserAction, signal?: AbortSignal): Promise<BrowserResult> {
    if (this.signingIn) throw new Error('The user is filling in the page. The built-in browser is unavailable to agents until they finish.')
    if (action.action === 'create') {
      action = { ...action, action: 'navigate', url: action.url || 'about:blank', tabIndex: undefined, background: action.background ?? true }
    }
    const window = this.windowFor(undefined, this.windowForChat(chatId) ?? undefined)
    if (action.action === 'tabs') {
      const tabs = this.listTabs(window).map(({ title, url, tabIndex }) => ({ tabIndex, title, url }))
      return { text: tabs.length ? JSON.stringify(tabs) : 'No open browser tabs. Call Browser with action "create" and the requested url to open one now. Use background:false only if the user asked to see it.' }
    }
    if (action.action === 'navigate' && !action.url) throw new Error('url is required for navigate.')
    if (action.background !== undefined && typeof action.background !== 'boolean') throw new Error('background must be true or false.')
    let id: string
    if (action.tabIndex !== undefined) {
      if (!Number.isInteger(action.tabIndex) || action.tabIndex < 1) throw new Error('tabIndex must be a positive integer (1-based).')
      const selected = this.tabIds(window)[action.tabIndex - 1]
      if (!selected) {
        if (action.action === 'navigate' && this.tabIds(window).length === 0) id = this.create(window)
        else throw new Error(`No browser tab at index ${action.tabIndex}. Use Browser with action "create" and a url to open a new tab, or ListTabs to find an existing tab.`)
      } else id = selected
    } else {
      // Closing is the one action not worth guessing at: it would take the tab the user is on.
      if (action.action === 'close') throw new Error('tabIndex is required to close a tab. Use ListTabs to find it.')
      id = action.action === 'navigate' ? this.create(window) : this.currentTab(window)
    }
    if (action.action === 'close') {
      this.close(id, window)
      return { tabId: id, text: `Closed browser tab ${action.tabIndex}.` }
    }
    const tab = this.get(id, window)
    const owners = this.agentOwners.get(id) ?? new Set<string>()
    owners.add(chatId)
    this.agentOwners.set(id, owners)
    const background = action.action !== 'navigate' || action.background !== false
    this.registerTab(chatId, id, background)
    tab.beforeInput = async (kind) => { await this.saveShot(chatId, tab, kind) }
    let result: BrowserResult
    try {
      result = await tab.act(action, signal)
    } finally {
      tab.beforeInput = null
    }
    const saved = action.action === 'screenshot' ? await this.saveShot(chatId, tab, 'screenshot') : null
    const tabIndex = this.tabIds(window).indexOf(id) + 1
    const savedNote = saved && action.action === 'screenshot' ? `\nSaved as a PNG file: ${saved}. Give it to the user with Present.` : ''
    return { ...result, tabId: id, tabIndex, url: tab.state().url, text: `Tab index: ${tabIndex}\n${action.action === 'navigate' ? `Background: ${background}\n` : ''}${result.text}${savedNote}` }
  }
}

export const browser = new BrowserTabs()

let shotCount = 0

export async function saveBrowserScreenshot(chatId: string, png: Buffer): Promise<string | null> {
  try {
    const dir = join(homedir(), '.galaxy', chatId, 'artifacts')
    await mkdir(dir, { recursive: true })
    const file = join(dir, `browser-${new Date().toISOString().replace(/[:.]/g, '-')}-${String(++shotCount).padStart(3, '0')}.png`)
    await writeFile(file, png)
    return file
  } catch {
    return null
  }
}
