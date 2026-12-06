import { isDocumentArtifact, isScreenshotArtifact, isVisualArtifact, parseFrontMatter, visualViewName } from '@shared/artifacts'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { nativeImage } from 'electron'
import { basename, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { resolveImageModels } from '@shared/catalog'
import type { AskQuestion, PresentedFile, TaskEntry } from '@shared/types'
import { browser, saveBrowserScreenshot, type BrowserAction } from '../services/browser'
import type { PromptRequest } from '../services/browserLogin'
import { chromeBrowser } from '../services/chromeBrowser'
import { memoryPath, updateMemory, type MemoryAction } from '../services/memory'
import { generateImage } from '../services/openrouter'
import { webFetch, webSearch } from '../services/web'
import { store } from '../store'
import { displayPath, errorMessage, exists, isAbortError, isImagePath, mimeOf, newId, oneLine, resolvePath, slugify, truncateEnd } from '../util'
import { makeDiff } from './diff'
import { num, plural, str, ToolInputError, type ToolDef, type ToolImage } from './types'

export const webSearchTool: ToolDef = {
  name: 'WebSearch',
  kind: 'websearch',
  parallel: true,
  description:
    'Search the web. Returns titles, URLs and snippets. Use it for anything that may have changed recently or that you are unsure about, then WebFetch the most relevant result for detail.',
  parameters: {
    type: 'object',
    properties: { query: { type: 'string', description: 'The search query.' } },
    required: ['query']
  },
  present(input) {
    const query = String(input.query ?? '')
    return { title: `Searched ${JSON.stringify(query)}`, meta: { query } }
  },
  async execute(input, ctx) {
    const query = str(input, 'query', true)
    const response = await webSearch(query, ctx.signal)
    if (response.results.length === 0 && !response.answer) return { text: 'No results found.', meta: { query, results: [] } }
    const list = response.results
      .map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}${r.snippet ? `\n   ${oneLine(r.snippet, 300)}` : ''}`)
      .join('\n')
    return {
      text: [response.answer, list && `Sources:\n${list}`].filter(Boolean).join('\n\n'),
      meta: { query, results: response.results }
    }
  }
}

export const webFetchTool: ToolDef = {
  name: 'WebFetch',
  kind: 'webfetch',
  parallel: true,
  description:
    'Fetch a URL and return its content as markdown. Long pages are returned in chunks; pass `offset` to continue reading from where the previous chunk ended.',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'The URL to fetch.' },
      offset: { type: 'integer', description: 'Character position to continue from.' }
    },
    required: ['url']
  },
  present(input) {
    const url = String(input.url ?? '')
    let label = url
    try {
      const parsed = new URL(/^https?:/i.test(url) ? url : `https://${url}`)
      label = parsed.hostname.replace(/^www\./, '') + (parsed.pathname.length > 1 ? parsed.pathname : '')
    } catch {
      // keep the raw value
    }
    return { title: `Fetched ${oneLine(label, 70)}`, meta: { url } }
  },
  async execute(input, ctx) {
    const page = await webFetch(str(input, 'url', true), ctx.signal)
    const offset = Math.max(0, Math.floor(num(input, 'offset') ?? 0))
    const CHUNK = 40_000
    const chunk = page.text.slice(offset, offset + CHUNK)
    const rest = page.text.length - offset - chunk.length
    const header = `${page.title ? `# ${page.title}\n` : ''}Source: ${page.url}\n\n`
    const footer = rest > 0 ? `\n\n[${rest.toLocaleString()} more characters. Continue with offset=${offset + chunk.length}.]` : ''
    return { text: (offset === 0 ? header : '') + chunk + footer, meta: { url: page.url } }
  }
}

const READ_ONLY_BROWSER = new Set(['snapshot', 'screenshot', 'console', 'wait', 'scroll', 'tabs'])

const hasPoint = (step: Record<string, unknown>): boolean => step.x !== undefined || step.y !== undefined

/** A scroll at a point is real input to the page, unlike scrolling the window. */
const readsOnly = (step: Record<string, unknown>): boolean => READ_ONLY_BROWSER.has(String(step.action)) && !hasPoint(step)

/** Reading goes on after a failed step. A scroll moves the page, so it stops with the rest. */
const runsAfterError = (step: Record<string, unknown>): boolean => readsOnly(step) && step.action !== 'scroll'

function browserSteps(input: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(input.steps) ? input.steps.map((step) => (step ?? {}) as Record<string, unknown>) : []
}

/** What one Browser step did, in the words of the timeline. */
function browserStepTitle(step: Record<string, unknown>): string {
  const action = String(step.action ?? '')
  const target = hasPoint(step) ? `(${String(step.x)}, ${String(step.y)})` : step.ref !== undefined ? `element ${String(step.ref)}` : step.selector ? String(step.selector) : ''
  switch (action) {
    case 'prompt':
      return 'Asked you about the page'
    case 'captcha':
      return 'Asked you to solve a CAPTCHA'
    case 'login':
      return 'Asked you to sign in'
    case 'create':
      return `Opened ${oneLine(String(step.url || 'new browser tab'), 70)}`
    case 'navigate':
      return `Opened ${oneLine(String(step.url ?? ''), 70)}`
    case 'navigate_file':
      return `Opened ${basename(String(step.path ?? ''))}`
    case 'snapshot':
      return 'Read the page'
    case 'click':
      return `Clicked ${target}`
    case 'drag':
      return `Dragged ${target} to (${String(step.toX)}, ${String(step.toY)})`
    case 'type':
      return `Typed ${JSON.stringify(oneLine(String(step.text ?? ''), 40))}${target ? ` into ${target}` : ''}`
    case 'press':
      return `Pressed ${String(step.key ?? '')}`
    case 'scroll':
      return `Scrolled ${String(step.direction ?? 'down')}${hasPoint(step) ? ` at ${target}` : ''}`
    case 'screenshot':
      return 'Took a screenshot'
    case 'resize':
      return step.width || step.height ? `Resized the page to ${String(step.width ?? '')}x${String(step.height ?? '')}` : 'Restored the page size'
    case 'dialog':
      return step.accept === false ? 'Set the next dialog to be dismissed' : 'Set the next dialog to be accepted'
    case 'evaluate':
      return 'Ran a script in the page'
    case 'back':
      return 'Went back'
    case 'forward':
      return 'Went forward'
    case 'reload':
      return 'Reloaded the page'
    case 'wait':
      return step.selector ? `Waited for ${String(step.selector)}` : `Waited ${String(step.seconds ?? 1)}s`
    case 'console':
      return 'Read the console'
    case 'tabs':
      return 'Listed tabs'
    case 'close':
      return 'Closed browser tab'
    default:
      return `Browser ${action}`
  }
}

/** The agent's own wording for what it asks the user, shown above the form. */
function question(step: Record<string, unknown>): { question?: string } {
  const text = typeof step.question === 'string' ? oneLine(step.question.trim(), 200) : ''
  return text ? { question: text } : {}
}

/** The agent's `prompt` step, checked and put into shape. */
function promptRequest(step: Record<string, unknown>): PromptRequest {
  const raw = Array.isArray(step.items) ? (step.items as Record<string, unknown>[]) : []
  if (!raw.length || raw.length > 12) throw new ToolInputError('prompt needs 1 to 12 `items`')
  const items = raw.map((entry, index): PromptRequest['items'][number] => {
    const item = entry ?? {}
    const target = { ...(item.ref !== undefined ? { ref: Number(item.ref) } : {}), ...(item.selector ? { selector: String(item.selector) } : {}) }
    const bound = Object.keys(target).length ? target : undefined
    const label = oneLine(String(item.label ?? '').trim(), 60)
    if (item.type === 'text') return { type: 'text', text: truncateEnd(String(item.text ?? ''), 500) }
    if (item.type === 'image') {
      const [x, y, width, height] = ['x', 'y', 'width', 'height'].map((key) => num(item, key))
      if (!bound && [x, y, width, height].some((value) => value === undefined)) throw new ToolInputError(`Item ${index + 1}: an image needs a ref or selector, or x, y, width and height`)
      return { type: 'image', label: label || undefined, area: bound ?? { x: x!, y: y!, width: width!, height: height! }, live: item.live === true }
    }
    if (!label) throw new ToolInputError(`Item ${index + 1} needs a \`label\``)
    if (item.type === 'input') return { type: 'input', label, target: bound }
    if (item.type === 'button') return { type: 'button', label, target: bound, closes: item.keep_open !== true }
    throw new ToolInputError(`Item ${index + 1}: type must be text, image, input or button`)
  })
  return { title: question(step).question, items }
}

function requireChromeControl(target: 'embedded' | 'chrome'): void {
  if (target === 'chrome' && !store.settings.browserChromeControl) throw new Error('The user turned off Chrome control in Settings. Tell them. Do not drive Chrome another way, and use the embedded browser only if they agree.')
}

function requireBrowserControl(): void {
  if (!store.settings.browserAgentControl) throw new Error('The user turned off agent browser control in Settings. Tell them, and do not try to work around it.')
}

const BROWSER_TARGET = {
  type: 'string',
  enum: ['embedded', 'chrome'],
  description: 'Use embedded (default) for the app sidebar, or chrome for the separate Galaxy Code Chrome profile.'
}

function browserTarget(input: Record<string, unknown>): 'embedded' | 'chrome' {
  if (input.browser === undefined || input.browser === 'embedded') return 'embedded'
  if (input.browser === 'chrome') return 'chrome'
  throw new ToolInputError('browser must be embedded or chrome')
}

export const listTabsTool: ToolDef = {
  name: 'ListTabs',
  kind: 'browser',
  parallel: true,
  description: "List open browser tabs in the current chat's window, including background tabs, with their title, URL and 1-based tabIndex in sidebar order. Each window has its own tab indices. Renamed tab titles are preserved. File preview pages are excluded. Does not open a page, select a tab or change focus. Set browser to \"chrome\" for tabs in the separate Galaxy Code Chrome profile. Pass the same browser and a returned tabIndex to Browser.",
  parameters: { type: 'object', properties: { browser: BROWSER_TARGET }, additionalProperties: false },
  present(input) { return { title: input.browser === 'chrome' ? 'Listed Chrome tabs' : 'Listed tabs' } },
  async execute(input, ctx) {
    requireBrowserControl()
    const target = browserTarget(input)
    requireChromeControl(target)
    const tabs = target === 'chrome' ? chromeBrowser.listTabs() : browser.listTabsForChat(ctx.session.team?.chatId ?? ctx.session.id).map(({ title, url, tabIndex }) => ({ tabIndex, title, url }))
    return {
      text: tabs.length ? JSON.stringify(tabs, null, 2) : `No open ${target === 'chrome' ? 'Chrome' : 'browser'} tabs. Call Browser with browser: "${target}" and a create step using the requested URL.`,
      display: tabs.length ? tabs.map((tab) => `${tab.tabIndex}. ${oneLine(tab.title, 160)}\n   ${tab.url || 'about:blank'}`).join('\n\n') : 'No open browser tabs.'
    }
  }
}

export const browserTool: ToolDef = {
  name: 'Browser',
  kind: 'browser',
  description: `Control a browser: the built-in one (default) or Google Chrome with browser: "chrome". Built-in tabs belong to the current chat's window. tabIndex is scoped to that window; use ListTabs to find its tabs. By default tabs open and actions run in the background without opening the sidebar or changing the user's selected tab or keyboard focus. For navigate, set background:false to open the sidebar and select the target tab so the user can watch. Choose based on the user's intent: show pages they ask to open or see; keep research and implementation checks in the background. Use it to check pages you built, reproduce UI bugs, or work through sites that need interaction.

Set the top-level \`browser\` to "chrome" when the user asks for Google Chrome or picks @Chrome; never drive Chrome with the Computer tool. It launches a regular Chrome window using Galaxy Code's separate profile, which holds none of the user's own tabs or sign-ins. The agent's cursor and a blue glow mark every Chrome tab and window under control, including new ones that pages open. Select Chrome tabs with ListTabs using the same browser value. Chrome indices are in opening order within this profile; use an explicit tabIndex to choose a tab, or omit it to stay on the previous step's tab (most recently opened tab when starting a call). Chrome uses full HTTP(S) URLs or local file URLs, and background:false brings the tab forward in Chrome. Chrome may bring a newly created tab to the foreground.

Each call has a short \`title\` and a list of \`steps\`. Steps run in order. After an error, later steps that act on the page are skipped, including scroll, but snapshot, screenshot, console, tabs and wait still run; the result reports each step's output and what failed or was skipped, and every screenshot comes back. Batch the steps you can already predict into one call, such as navigate then snapshot, or type then press then screenshot. Do not guess what you cannot know yet: refs come from a snapshot and change with the page, so click a ref in a later call, or use a CSS selector you are sure of. Coordinates come from a screenshot, so they belong in a later call too.

Instead of a ref or selector, click, type and scroll accept \`x\` and \`y\`, and drag requires them. Use them for canvases, maps, sliders and anything else a snapshot does not list. They are pixels of the tab's latest screenshot image, with the origin at its top-left, and the screenshot result states the image's size. Galaxy Code converts them for the page's device pixel ratio and any downscaling, so never adjust them yourself. Take a new screenshot after the page or its layout changes.

Actions, each a step with its own fields:
- create: open a new tab, even when ListTabs is empty. Pass the requested url, or omit it for a blank tab (in Chrome, Galaxy Code start page). Never pass tabIndex. Stays in the background by default; set background:false only when the user asked to see the page. In Chrome, a new tab comes forward by default. An empty tab list is not a blocker: create the tab yourself.
- navigate: load \`url\` in \`tabIndex\`. As the first step, omit tabIndex to open a new tab. \`background\` defaults to true; set false to reveal and select the tab in the sidebar, or true to keep the user's current selection. This also works when navigating an existing tab. Returns its tabIndex and page outline.
- navigate_file: load the local file at \`path\` (absolute, or relative to the working directory) the same way navigate loads a url. Use it to view HTML, PDFs and images.
- snapshot: list interactive elements with numeric refs, plus the page text. Take one before clicking or typing by ref, and again after the page changes.
- click: left-click the element with \`ref\` (from the latest snapshot) or a CSS \`selector\`, or the point \`x\`, \`y\`.
- drag: press at \`x\`, \`y\`, move to \`toX\`, \`toY\`, and release.
- type: type \`text\` into the element with \`ref\` or \`selector\`, or click \`x\`, \`y\` first to focus it. \`clear\` empties the field first, \`submit\` presses Enter after.
- press: press \`key\`, e.g. "Enter", "Escape", "Tab", "Meta+A".
- scroll: scroll in \`direction\` (up, down, left, right) by \`amount\` steps. With \`x\` and \`y\`, wheel whatever is under that point, such as a scrollable panel.
- screenshot: capture the target tab's viewport without selecting or revealing it. Use it to judge layout and visual results, and to find coordinates.
- evaluate: run JavaScript \`script\` in the page and return its value.
- back, forward, reload: history navigation.
- wait: pause for \`seconds\`, or until \`selector\` appears.
- console: recent console messages from the page.
- tabs: list browser tabs with title, URL and 1-based tabIndex in sidebar order. ListTabs provides the same list. File preview pages are excluded.
- close: close the tab at tabIndex.
- login (built-in browser only): ask the user to sign in on the tab's page. Snapshot first, then pass \`fields\` (label plus ref or selector for each input, such as email and password) and the sign-in button as the step's \`ref\` or \`selector\`. Set \`question\` to what you want to ask, written in English. The app shows the user a private form, fills the page and presses the button. You never see what they type; never ask for it in chat or type it yourself. Take a snapshot afterwards to see the result. Example step: {"action":"login","fields":[{"label":"Email","ref":2},{"label":"Password","ref":3}],"ref":4}
- prompt (built-in browser only): put your own form about the page in front of the user. Set \`question\` (English) as its title and list \`items\`: {type:"text", text}; {type:"image", ref|selector or x,y,width,height, label?, live?} crops the page, and live:true keeps it updating and lets the user click, drag and scroll the page through it; {type:"input", label, ref|selector?} fills that page field, or without a target its answer comes back to you; {type:"button", label, ref|selector?, keep_open?} fills the bound boxes then presses that element, and keep_open:true leaves the form up (for example to refresh a picture). A form with no closing button gets Submit. Never use it for passwords. Example: {"action":"prompt","question":"Pick the seat","items":[{"type":"image","selector":"#map","live":true},{"type":"button","label":"Next section","selector":"#next","keep_open":true},{"type":"input","label":"Seat number","selector":"#seat"},{"type":"button","label":"Confirm","selector":"#ok"}]}
- captcha (built-in browser only): when a page shows a CAPTCHA answered by typing, ask the user to solve it. Never read or guess it yourself. Pass \`input\` (ref or selector of the answer box) and the picture as \`image\` (ref or selector), or crop it with \`x\`, \`y\`, \`width\`, \`height\` from the latest screenshot. The step never presses a page button such as Continue or Verify, so do not name one: Once the user has finished their part (pressed Submit or Done), take a snapshot or screenshot and press the page's own Confirm, Verify or Continue button right away if it is still waiting; do not ask them whether their answer is right or whether to press it. Then carry on yourself. Set \`question\` to what you want to ask, written in English. The app shows the user the question, the cropped picture and one box and fills in the answer. Add \`live:true\` to mirror that part of the page live, so the user can click, drag and scroll it; then \`input\` is optional, which suits checkbox, slider and image-selection CAPTCHAs in part of a page. A CAPTCHA that takes the whole screen goes to RequestUserControl instead. Example steps: {"action":"captcha","image":{"selector":"#captcha img"},"input":{"ref":3}} and {"action":"captcha","live":true,"image":{"selector":".g-recaptcha"}}
Use tabIndex as the only browser tab selector. A step without tabIndex stays on the previous step's tab; with none before it, it uses the user's current tab, or the newest tab when no browser tab is showing. Navigate without tabIndex opens a new tab instead, and close always needs tabIndex. Pass tabIndex to work on any other tab. Use create to open a second tab in one call. Indices can change when tabs move or close; use ListTabs to refresh them. Controls work even if the user has another tab selected.
Examples: {"title":"Open example.com and read the page","steps":[{"action":"navigate","url":"https://example.com"},{"action":"snapshot"}]} reads a page in a new background tab. {"title":"Show the local app","steps":[{"action":"navigate","url":"http://localhost:5000","background":false},{"action":"screenshot"}]} opens and shows the page to the user. {"title":"Submit the search","steps":[{"action":"type","tabIndex":1,"selector":"input[name=q]","text":"hello","submit":true},{"action":"screenshot"}]} works in tab 1. {"title":"Open the third link","steps":[{"action":"click","tabIndex":1,"ref":3}]} is a single step. {"title":"Drag the slider to the right","steps":[{"action":"drag","tabIndex":1,"x":120,"y":340,"toX":480,"toY":340}]} uses coordinates from a screenshot.`,
  parameters: {
    type: 'object',
    properties: {
      browser: BROWSER_TARGET,
      title: { type: 'string', description: 'Short action title displayed in the tool log, starting with a verb, for example "Open example.com and read the page".', maxLength: 120 },
      steps: {
        type: 'array',
        minItems: 1,
        description: 'Browser actions to run in order. One step is fine; batch the ones you can predict. To see the page, use snapshot (text with element refs) or screenshot (an image); never click just to look.',
        items: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: ['create', 'navigate', 'navigate_file', 'snapshot', 'click', 'drag', 'type', 'press', 'scroll', 'screenshot', 'evaluate', 'back', 'forward', 'reload', 'wait', 'console', 'dialog', 'resize', 'tabs', 'close', 'login', 'captcha', 'prompt']
            },
            url: { type: 'string' },
            live: { type: 'boolean', description: 'captcha only: show a live mirror of the picture that the user can click, drag and scroll.' },
            items: { type: 'array', maxItems: 12, description: 'prompt only: the parts of the form, top to bottom.', items: { type: 'object', properties: { type: { type: 'string', enum: ['text', 'image', 'input', 'button'] }, text: { type: 'string' }, label: { type: 'string' }, ref: { type: 'integer' }, selector: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' }, live: { type: 'boolean' }, keep_open: { type: 'boolean' } }, required: ['type'] } },
            question: { type: 'string', maxLength: 200, description: 'login, captcha and prompt: what to ask the user, written in English, shown above the form.' },
            input: { type: 'object', description: 'captcha only: the box the answer goes into.', properties: { ref: { type: 'integer' }, selector: { type: 'string' } } },
            image: { type: 'object', description: 'captcha only: the CAPTCHA picture element. Instead of it, x, y, width and height crop the latest screenshot.', properties: { ref: { type: 'integer' }, selector: { type: 'string' } } },
            fields: { type: 'array', description: 'login only: the inputs the user fills in, each with a label and its ref or selector.', items: { type: 'object', properties: { label: { type: 'string' }, ref: { type: 'integer' }, selector: { type: 'string' } }, required: ['label'] } },
            path: { type: 'string', description: 'navigate_file only: the local file to open.' },
            background: { type: 'boolean', description: 'Built-in tabs default to true (background); in Chrome, create defaults to false. false reveals the sidebar and selects the tab: use it only when the user asked to open or see a page, never just because a step needs the user.' },
            tabIndex: { type: 'integer', minimum: 1, description: 'The only browser tab selector: 1-based index from ListTabs, create, or navigate. Omit to stay on the previous step\'s tab, or to use the user\'s current tab when there is none. Required for close. Omit for tabs, create, or navigate to a new tab.' },
            ref: { type: 'integer', description: 'Element ref from the latest snapshot.' },
            selector: { type: 'string', description: 'CSS selector, as an alternative to ref.' },
            x: { type: 'number', description: 'Horizontal pixel in the latest screenshot image, as an alternative to ref or selector.' },
            y: { type: 'number', description: 'Vertical pixel in the latest screenshot image, as an alternative to ref or selector.' },
            toX: { type: 'number', description: 'drag only: horizontal pixel where the drag ends.' },
            toY: { type: 'number', description: 'drag only: vertical pixel where the drag ends.' },
            text: { type: 'string' },
            clear: { type: 'boolean' },
            submit: { type: 'boolean' },
            key: { type: 'string' },
            direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
            amount: { type: 'integer' },
            script: { type: 'string' },
            seconds: { type: 'number' },
            width: { type: 'integer', description: 'resize: page width in CSS pixels, such as 390 for a phone or 1440 for a desktop; leave out width and height to go back to the panel size. captcha: crop width in screenshot pixels.' },
            height: { type: 'integer', description: 'resize: page height in CSS pixels. captcha: crop height in screenshot pixels.' },
            accept: { type: 'boolean', description: 'dialog only: accept (default) or dismiss the next alert, confirm or prompt. Put the step before the action that opens it; text answers a prompt. Without it, confirms and prompts are dismissed while you work.' }
          },
          required: ['action']
        }
      }
    },
    required: ['title', 'steps']
  },
  present(input) {
    const steps = browserSteps(input)
    const labels = steps.map(browserStepTitle)
    const title = typeof input.title === 'string' ? oneLine(input.title.trim(), 120) : ''
    const opened = steps.find((step) => (step.action === 'navigate' || step.action === 'create') && step.url)
    const detail = labels.join(' · ')
    return {
      title: title || labels[0] || 'Browser',
      detail: input.browser === 'chrome' ? ['Chrome', detail].filter(Boolean).join(' · ') : detail || undefined,
      meta: opened ? { url: String(opened.url) } : undefined
    }
  },
  approval(input) {
    // The call is about to fail, so there is nothing to approve.
    if (!store.settings.browserAgentControl) return null
    const target = browserTarget(input)
    if (target === 'chrome' && !store.settings.browserChromeControl) return null
    const steps = browserSteps(input)
    if (steps.every(readsOnly)) return null
    // Only the target and steps are judged; the title is the model's own description.
    return {
      action: { tool: 'Browser', browser: target, steps },
      sessionKey: target === 'chrome' ? 'browser:chrome' : 'browser',
      sessionLabel: target === 'chrome' ? 'Allow Chrome control in this chat' : 'Allow browser control in this chat'
    }
  },
  async execute(input, ctx) {
    requireBrowserControl()
    const target = browserTarget(input)
    requireChromeControl(target)
    const run = () => runBrowserSteps(input, ctx, target)
    if (target !== 'chrome') return run()
    ctx.signal.throwIfAborted()
    chromeBrowser.beginRun(ctx.session.team?.chatId ?? ctx.session.id)
    return chromeBrowser.run(run, ctx.signal)
  }
}

async function runBrowserSteps(
  input: Record<string, unknown>,
  ctx: Parameters<ToolDef['execute']>[1],
  target: 'embedded' | 'chrome'
) {
  const steps = browserSteps(input)
  if (steps.length === 0) throw new ToolInputError('`steps` must be a non-empty array')
  const outputs: string[] = []
  const images: ToolImage[] = []
  const files: string[] = []
  const urls: string[] = []
  const failures: string[] = []
  const notRun: number[] = []
  const finished = () => ({ text: outputs.join('\n\n'), images: images.length ? images : undefined, meta: { urls, ...(files.length ? { images: files } : {}) } })
  const chatId = ctx.session.team?.chatId ?? ctx.session.id
  let tabIndex: number | undefined
  let chromeTabId: string | undefined
  for (const [index, step] of steps.entries()) {
    const label = `Step ${index + 1} of ${steps.length}: ${String(step.action ?? '')}`
    requireBrowserControl()
    try {
      ctx.signal.throwIfAborted()
      // Set before the step runs, so the reads after a failed step still look at its tab.
      tabIndex = num(step, 'tabIndex') ?? tabIndex
      // Later steps assumed the failed one worked, so only what cannot change the page goes on.
      if (failures.length && !runsAfterError(step)) {
        notRun.push(index + 1)
        continue
      }
      if (step.action === 'navigate_file' && !step.path) throw new ToolInputError('`path` is required for navigate_file')
      const normalized = step.action === 'navigate_file' ? { ...step, action: 'navigate', url: pathToFileURL(resolvePath(ctx.cwd, String(step.path))).href } : step
      const action = { ...normalized, tabIndex: target === 'chrome' ? step.tabIndex : tabIndex } as unknown as BrowserAction
      if (action.action as string === 'login') {
        if (target === 'chrome') throw new ToolInputError('login is for the built-in browser. In Chrome, ask the user to sign in in the Chrome window.')
        if (ctx.parentId) throw new ToolInputError('Subagents cannot ask the user to sign in. Report that a sign-in is needed.')
        const fields = Array.isArray(step.fields) ? (step.fields as Record<string, unknown>[]) : []
        if (!fields.length || fields.length > 6) throw new ToolInputError('login needs 1 to 6 `fields`')
        const targetOf = (value: Record<string, unknown>) => ({ ...(value.ref !== undefined ? { ref: Number(value.ref) } : {}), ...(value.selector ? { selector: String(value.selector) } : {}) })
        const button = targetOf(step)
        const result = await browser.signIn(chatId, tabIndex, {
          ...question(step),
          fields: fields.map((field) => ({ ...targetOf(field ?? {}), label: oneLine(String(field?.label ?? 'Field'), 60) })),
          ...(Object.keys(button).length ? { button } : {})
        }, (login) => ctx.session.requestLogin(ctx.itemId, login), ctx.signal)
        tabIndex = result.tabIndex ?? tabIndex
        outputs.push(steps.length > 1 ? `${label}\n${result.text}` : result.text)
        continue
      }
      if (action.action as string === 'prompt') {
        if (target === 'chrome') throw new ToolInputError('prompt is for the built-in browser. In Chrome, use RequestUserControl.')
        if (ctx.parentId) throw new ToolInputError('Subagents cannot prompt the user. Report what is needed.')
        const result = await browser.prompt(chatId, tabIndex, promptRequest(step), {
          show: (prompt, handlers) => ctx.session.requestPrompt(ctx.itemId, prompt, handlers),
          close: () => ctx.session.closePrompt(ctx.itemId)
        }, ctx.signal)
        tabIndex = result.tabIndex ?? tabIndex
        outputs.push(steps.length > 1 ? `${label}\n${result.text}` : result.text)
        continue
      }
      if (action.action as string === 'captcha') {
        if (target === 'chrome') throw new ToolInputError('captcha is for the built-in browser. In Chrome, ask the user to solve it in the Chrome window.')
        if (ctx.parentId) throw new ToolInputError('Subagents cannot ask the user to solve a CAPTCHA. Report that one is needed.')
        const targetOf = (value: unknown) => {
          const { ref, selector } = (value ?? {}) as Record<string, unknown>
          return { ...(ref !== undefined ? { ref: Number(ref) } : {}), ...(selector ? { selector: String(selector) } : {}) }
        }
        const input = targetOf(step.input)
        const picture = targetOf(step.image)
        const numbers = [num(step, 'x'), num(step, 'y'), num(step, 'width'), num(step, 'height')]
        const [x, y, width, height] = numbers
        const live = step.live === true
        // A live CAPTCHA can be solved by pressing on it alone.
        if (!live && !Object.keys(input).length) throw new ToolInputError('captcha needs `input` with a ref or selector, or live:true')
        if (!Object.keys(picture).length && numbers.some((value) => value === undefined)) throw new ToolInputError('captcha needs `image` with a ref or selector, or `x`, `y`, `width` and `height`')
        const area = Object.keys(picture).length ? picture : { x: x!, y: y!, width: width!, height: height! }
        // Live mode is a page prompt: a mirror the user presses on, with the answer box when there is one.
        const result = live
          ? await browser.prompt(chatId, tabIndex, {
              title: question(step).question ?? 'Solve the CAPTCHA',
              items: [
                { type: 'image', area, live: true },
                ...(Object.keys(input).length ? [{ type: 'input' as const, label: 'Characters in the picture', target: input }] : []),
                { type: 'button', label: Object.keys(input).length ? 'Submit' : 'Done', closes: true }
              ]
            }, {
              show: (prompt, handlers) => ctx.session.requestPrompt(ctx.itemId, prompt, handlers),
              close: () => ctx.session.closePrompt(ctx.itemId)
            }, ctx.signal)
          : await browser.captcha(chatId, tabIndex, {
              ...question(step),
              input,
              image: area
            }, (login) => ctx.session.requestLogin(ctx.itemId, login), ctx.signal)
        tabIndex = result.tabIndex ?? tabIndex
        outputs.push(steps.length > 1 ? `${label}\n${result.text}` : result.text)
        continue
      }
      const result = target === 'chrome'
        ? await chromeBrowser.act(action, chromeTabId, (id) => { chromeTabId = id }, ctx.signal)
        : await browser.act(chatId, action, ctx.signal)
      if (target === 'embedded' && action.action === 'close' && result.tabId) ctx.session.emitUi({ type: 'close-panel-tab', tabId: result.tabId })
      // A closed tab leaves nothing to continue on; listing tabs does not move off the current one.
      tabIndex = action.action === 'close' ? undefined : result.tabIndex ?? tabIndex
      if (result.url) urls.push(result.url)
      outputs.push(steps.length > 1 ? `${label}\n${result.text}` : result.text)
      if (result.image) {
        // Keep a copy on disk so the screenshot survives in the timeline.
        const dir = join(tmpdir(), 'galaxy-code', 'screenshots')
        await mkdir(dir, { recursive: true })
        const file = join(dir, `${newId()}.jpg`)
        const jpeg = Buffer.from(result.image.base64, 'base64')
        await writeFile(file, jpeg)
        if (target === 'chrome') {
          const png = await saveBrowserScreenshot(chatId, nativeImage.createFromBuffer(jpeg).toPNG())
          if (png) outputs.push(`Saved as a PNG file: ${png}. Give it to the user with Present.`)
        }
        images.push(result.image)
        files.push(file)
      }
    } catch (err) {
      if (steps.length === 1 || isAbortError(err) || ctx.signal.aborted) throw err
      failures.push(`${label} failed: ${errorMessage(err)}`)
    }
  }
  if (failures.length === 0) return finished()
  // Last, because the timeline shows the last line of a failed call.
  outputs.push(`${failures.join(' ')}${notRun.length ? ` ${plural(notRun.length, 'later step')} not run: ${notRun.join(', ')}.` : ''}`)
  return { ...finished(), isError: true }
}

function parseQuestions(input: Record<string, unknown>): AskQuestion[] {
  const raw = input.questions
  if (!Array.isArray(raw) || raw.length === 0) throw new ToolInputError('`questions` must be a non-empty array')
  return raw.slice(0, 4).map((entry, index) => {
    const q = (entry ?? {}) as Record<string, unknown>
    const question = typeof q.question === 'string' ? q.question.trim() : ''
    if (!question) throw new ToolInputError(`questions[${index}].question is required`)
    const options = Array.isArray(q.options)
      ? q.options
          .map((o) => {
            if (typeof o === 'string') return { label: o }
            const option = (o ?? {}) as Record<string, unknown>
            return { label: String(option.label ?? '').trim(), description: option.description ? String(option.description) : undefined }
          })
          .filter((o) => o.label)
          .slice(0, 6)
      : []
    return {
      header: typeof q.header === 'string' ? q.header.slice(0, 24) : undefined,
      question,
      options,
      multiSelect: q.multiSelect === true || q.multi_select === true
    }
  })
}

export const userControlTool: ToolDef = {
  name: 'RequestUserControl',
  kind: 'browser',
  description: 'Full hand-off. Whenever the user asks to take over, control the browser or do something themselves, call it right away with userRequested:true. Otherwise it is the last resort: hand a browser tab to the user for work no form can cover, such as a payment page or a long manual task. In the built-in browser do not use it for sign-ins (Browser login step), CAPTCHAs that fill only part of a page (captcha step, with live:true for clicking or dragging). Do use it for a CAPTCHA or challenge that takes the whole screen. Make it your last tool call, then end your turn with a short reply saying what to do. Under that reply the user gets an Open Browser button, which becomes Continue; pressing Continue resumes you. ',
  parameters: {
    type: 'object',
    properties: {
      browser: BROWSER_TARGET,
      tabIndex: { type: 'integer', minimum: 1, description: 'The tab to hand over, from ListTabs. Defaults to the current tab (in Chrome, the newest).' },
      message: { type: 'string', maxLength: 200, description: 'What the user needs to do, in English, shown with the button.' },
      userRequested: { type: 'boolean', description: 'True when the user asked to take over. Set it only then.' }
    },
    additionalProperties: false
  },
  present(input) { return { title: 'Asked you to take over the browser', detail: typeof input.message === 'string' ? oneLine(input.message, 120) : undefined } },
  async execute(input, ctx) {
    requireBrowserControl()
    const target = browserTarget(input)
    requireChromeControl(target)
    if (ctx.parentId) throw new ToolInputError('Subagents cannot hand over the browser. Report what the user needs to do.')
    const index = num(input, 'tabIndex')
    let tabId: string
    if (target === 'chrome') {
      const tabs = chromeBrowser.openTabs()
      const tab = index === undefined ? tabs.at(-1) : tabs[index - 1]
      if (!tab) throw new Error('That Chrome tab is not open. Use ListTabs with browser: "chrome".')
      tabId = tab.id
    } else {
      const chatId = ctx.session.team?.chatId ?? ctx.session.id
      if (input.userRequested !== true) await browser.checkHandOver(chatId, index)
      tabId = browser.handOver(chatId, index)
    }
    const message = typeof input.message === 'string' ? oneLine(input.message.trim(), 200) : ''
    return {
      text: 'The user will get an Open Browser button under your reply. End your turn now: reply briefly with what they should do, and call no more tools. You are resumed when they press Continue.',
      meta: { control: { browser: target, tabId, ...(message ? { message } : {}) } }
    }
  }
}

export const askTool: ToolDef = {
  name: 'Ask',
  kind: 'ask',
  description:
    'Ask the user one to four questions and wait for the answers. Use it only when a decision is genuinely theirs to make and you cannot resolve it from the request, the code, or a sensible default. Offer two to four concrete options per question, put the one you recommend first. The user can always type their own answer.',
  parameters: {
    type: 'object',
    properties: {
      questions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            header: { type: 'string', description: 'Very short label, at most 12 characters.' },
            question: { type: 'string', description: 'The full question.' },
            options: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string', description: 'Short choice text.' },
                  description: { type: 'string', description: 'What choosing this means.' }
                },
                required: ['label']
              }
            },
            multiSelect: { type: 'boolean', description: 'Allow more than one option to be chosen.' }
          },
          required: ['question', 'options']
        }
      }
    },
    required: ['questions']
  },
  present(input) {
    const first = Array.isArray(input.questions) ? (input.questions[0] as { question?: string } | undefined) : undefined
    return { title: oneLine(first?.question ?? 'Question', 90) }
  },
  async execute(input, ctx) {
    const questions = parseQuestions(input)
    const answers = await ctx.session.ask(ctx.itemId, questions)
    if (!answers) {
      return { text: 'The user dismissed the question without answering. Proceed with your best judgment or stop and wait for direction.', meta: { questions }, isError: true }
    }
    const text = questions.map((q) => `Q: ${q.question}\nA: ${answers[q.question] ?? '(no answer)'}`).join('\n\n')
    return { text, meta: { questions, answers } }
  }
}

export const presentTool: ToolDef = {
  name: 'Present',
  kind: 'present',
  description:
    'Hand finished deliverables to the user. Call it once at the end of work that produces files the user asked for, such as a report, a document, a generated image, a built page. The files appear as cards the user can open. Do not use it for source files changed along the way.',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Short name for what is being delivered.' },
      files: { type: 'array', items: { type: 'string' }, description: 'Paths of the finished files.' },
      summary: { type: 'string', description: 'One or two sentences on what was made.' }
    },
    required: ['files']
  },
  present(input) {
    const files = Array.isArray(input.files) ? input.files : []
    return { title: input.title ? String(input.title) : `Presented ${plural(files.length, 'file')}` }
  },
  async execute(input, ctx) {
    const paths = Array.isArray(input.files) ? input.files.map(String) : []
    if (paths.length === 0) throw new ToolInputError('`files` must list at least one path')
    const files: PresentedFile[] = []
    const missing: string[] = []
    for (const p of paths) {
      const abs = resolvePath(ctx.cwd, p)
      const info = await stat(abs).catch(() => null)
      if (!info || !info.isFile()) missing.push(p)
      else {
        // A document artifact is presented under the name in its front matter.
        const title = isDocumentArtifact(abs) ? parseFrontMatter(await readFile(abs, 'utf8').catch(() => '')).meta.name?.trim() : isVisualArtifact(abs) ? visualViewName(await readFile(abs, 'utf8').catch(() => '')) : ''
        files.push({ path: abs, name: isScreenshotArtifact(abs) ? 'Screenshot' : title || basename(abs), mime: mimeOf(abs), size: info.size })
      }
    }
    if (files.length === 0) throw new Error(`None of the files exist: ${missing.join(', ')}`)
    return {
      text: `Presented ${plural(files.length, 'file')} to the user.${missing.length ? ` Not found: ${missing.join(', ')}` : ''}`,
      meta: { files, summary: input.summary ? String(input.summary) : undefined }
    }
  }
}

export const openTool: ToolDef = {
  name: 'Open',
  kind: 'open',
  description:
    'Open a tab beside the chat. type=file (default) opens path at line. type=review opens workspace changes. It never runs commands; use Bash for anything the user asks to run in a terminal. Existing tabs stay open. It does not return file content; use Read for that.',
  parameters: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['file', 'review'] },
      path: { type: 'string', description: 'File to open.' },
      line: { type: 'integer', description: 'Line to scroll to.' }
    },
    required: []
  },
  present(input, ctx) {
    if (input.type === 'review') return { title: 'Opened review' }
    const abs = resolvePath(ctx.cwd, String(input.path ?? ''))
    return { title: `Opened ${basename(abs)}`, detail: displayPath(ctx.cwd, abs) }
  },
  async execute(input, ctx) {
    if (input.type === 'terminal') throw new ToolInputError('Open cannot open terminals. Run the command with Bash instead.')
    if (input.type === 'review') {
      const tabId = `review:${ctx.session.team?.chatId ?? ctx.session.id}`
      ctx.session.emitUi({ type: 'open-panel', chatId: ctx.session.id, pane: 'review', cwd: ctx.cwd, tabId })
      return { text: `Opened review tab ${tabId}.` }
    }
    const abs = resolvePath(ctx.cwd, str(input, 'path', true))
    if (!(await exists(abs))) throw new Error(`File not found: ${abs}`)
    const line = num(input, 'line')
    ctx.session.emitUi({ type: 'open-file', chatId: ctx.session.id, path: abs, line: line ? Math.floor(line) : undefined })
    return { text: `Opened ${abs} beside the chat.`, meta: { files: [{ path: abs, name: basename(abs), mime: mimeOf(abs), size: 0 }] } }
  }
}

export const memoryTool: ToolDef = {
  name: 'Memory',
  kind: 'memory',
  description:
    'Update the persistent memory file (~/.galaxy/MEMORY.md), which is loaded into every future chat, across all projects. Save actively, without being asked, whenever something could help a later chat: how the user wants you to work, corrections they gave, preferences, project conventions and decisions that are not obvious from the code. Do not save what the code or git history already records, or details that only matter to this chat. The file is a list of topics, each a `# Topic` heading followed by Markdown. Actions: "add" appends `content` under `topic`, creating the topic if needed, "replace" swaps `old_text` for `content`, "remove" deletes `old_text`, "rewrite" replaces the whole file with `content`.',
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['add', 'replace', 'remove', 'rewrite'] },
      topic: { type: 'string', description: 'add only: the topic heading to file this under, without the #. Reuse an existing topic when one fits.' },
      content: { type: 'string', description: 'The memory to store as Markdown, written so it makes sense on its own later.' },
      old_text: { type: 'string', description: 'Existing text to replace or remove.' }
    },
    required: ['action']
  },
  present(input) {
    const action = String(input.action ?? 'add')
    return { title: action === 'remove' ? 'Removed memory' : 'Saved memory', detail: oneLine(String(input.content ?? input.old_text ?? ''), 160) }
  },
  async execute(input, ctx) {
    const action = str(input, 'action', true)
    let change: MemoryAction
    if (action === 'add') change = { action, content: str(input, 'content', true), topic: typeof input.topic === 'string' ? input.topic : undefined }
    else if (action === 'replace') change = { action, old_text: str(input, 'old_text', true), content: str(input, 'content', true) }
    else if (action === 'remove') change = { action, old_text: str(input, 'old_text', true) }
    else if (action === 'rewrite') change = { action, content: str(input, 'content', true) }
    else throw new ToolInputError(`Unknown action: ${action}`)

    const result = await updateMemory(ctx.session.projectPath, change)
    return {
      text: `Memory updated at ${result.path}.`,
      meta: { diffs: [makeDiff(memoryPath(ctx.session.projectPath), result.before || null, result.after)] }
    }
  }
}

/** The image model chosen in Settings, or the first built-in one. */
function activeImageModel(): { id: string; name: string } {
  const key = store.settings.imageModelKey
  const models = resolveImageModels(store.settings)
  const chosen = models.find((m) => m.key === key) ?? models[0]
  if (!chosen) throw new Error('No image model is configured')
  return { id: chosen.id, name: chosen.name }
}

export const imageGenerationTool: ToolDef = {
  name: 'ImageGeneration',
  kind: 'image',
  description:
    'Generate an image from a text prompt, or edit existing images by passing them as `reference_images`. The result is saved to disk and shown to the user and to you. Describe subject, composition, style, lighting and any exact text to render. Give `path` to choose where it is saved, otherwise it goes to a generated-images folder in the working directory.',
  parameters: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'What to generate, in detail.' },
      path: { type: 'string', description: 'Where to save the image.' },
      aspect_ratio: { type: 'string', description: 'For example "1:1", "16:9", "9:16", "4:3".' },
      reference_images: { type: 'array', items: { type: 'string' }, description: 'Paths of images to edit or use as reference.' }
    },
    required: ['prompt']
  },
  present(input) {
    return { title: 'Generated an image', detail: oneLine(String(input.prompt ?? ''), 200) }
  },
  approval(input) {
    return {
      action: { tool: 'ImageGeneration', prompt: String(input.prompt ?? '').slice(0, 1000), note: 'Calls a paid image model and writes one image file.' },
      sessionKey: 'image',
      sessionLabel: 'Allow image generation in this chat'
    }
  },
  async execute(input, ctx) {
    const prompt = str(input, 'prompt', true)
    const model = activeImageModel()

    const references: string[] = []
    if (Array.isArray(input.reference_images)) {
      for (const ref of input.reference_images.slice(0, 6)) {
        const abs = resolvePath(ctx.cwd, String(ref))
        if (!isImagePath(abs)) throw new ToolInputError(`${ref} is not an image file`)
        const data = await readFile(abs).catch(() => null)
        if (!data) throw new Error(`Reference image not found: ${abs}`)
        references.push(`data:${mimeOf(abs)};base64,${data.toString('base64')}`)
      }
    }

    const images = await generateImage(model.id, prompt, { aspectRatio: str(input, 'aspect_ratio'), references, signal: ctx.signal })
    const saved: string[] = []
    for (let i = 0; i < images.length; i++) {
      const image = images[i]
      const ext = image.mime.includes('jpeg') ? '.jpg' : image.mime.includes('webp') ? '.webp' : '.png'
      let target: string
      const requested = str(input, 'path')
      if (requested) {
        const abs = resolvePath(ctx.cwd, requested)
        const base = extname(abs) ? abs.slice(0, -extname(abs).length) : abs
        target = `${base}${i > 0 ? `-${i + 1}` : ''}${extname(abs) || ext}`
      } else {
        target = join(ctx.cwd, 'generated-images', `${slugify(prompt, 40)}-${newId().slice(0, 4).toLowerCase()}${i > 0 ? `-${i + 1}` : ''}${ext}`)
      }
      await mkdir(join(target, '..'), { recursive: true })
      await writeFile(target, image.data)
      saved.push(target)
    }
    return {
      text: `Generated with ${model.name} and saved to:\n${saved.join('\n')}`,
      images: images.slice(0, 2).map((image) => ({ mime: image.mime, base64: image.data.toString('base64') })),
      meta: { images: saved, summary: truncateEnd(prompt, 400) }
    }
  }
}

function parseTodos(input: Record<string, unknown>): TaskEntry[] {
  const raw = input.todos
  if (!Array.isArray(raw)) throw new ToolInputError('`todos` must be an array')
  return raw.map((entry) => {
    const todo = (entry ?? {}) as Record<string, unknown>
    const status = todo.status === 'completed' || todo.status === 'in_progress' ? todo.status : 'pending'
    return { content: String(todo.content ?? todo.title ?? '').trim(), status } as TaskEntry
  }).filter((todo) => todo.content)
}

/** The to-do list the user sees above the chat input. */
export const todoTool: ToolDef = {
  name: 'TodoWrite',
  kind: 'task',
  description:
    'Create or update the to-do list for the current work. The user sees it above the chat input. Each call replaces the whole list, so always send every item with its current status. Use it for work with three or more steps: write the list before starting, keep exactly one item in_progress, and mark each item completed as soon as it is done. Skip it for simple requests.',
  parameters: {
    type: 'object',
    properties: {
      todos: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            content: { type: 'string', description: 'What needs doing, in the imperative.' },
            status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] }
          },
          required: ['content', 'status']
        }
      }
    },
    required: ['todos']
  },
  present(input) {
    const todos = Array.isArray(input.todos) ? (input.todos as { status?: string }[]) : []
    const done = todos.filter((todo) => todo.status === 'completed').length
    return { title: done === 0 ? `Planned ${plural(todos.length, 'task')}` : `Updated tasks (${done}/${todos.length} done)` }
  },
  async execute(input) {
    const tasks = parseTodos(input)
    const done = tasks.filter((task) => task.status === 'completed').length
    return { text: `To-do list updated: ${done} of ${tasks.length} completed.`, meta: { tasks } }
  }
}

/** Finds earlier chats by title and message text, so the agent can pick up past work. */
export const searchChatsTool: ToolDef = {
  name: 'SearchConversations',
  kind: 'grep',
  parallel: true,
  description: 'Search the user\'s earlier chats in Galaxy Code by words in their titles and messages. Returns matching chats with their ID, title, date and the matching lines. Use it when the user refers to something from a past conversation.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Words to look for, case-insensitive.' },
      limit: { type: 'integer', description: 'Most chats to return, default 10.' }
    },
    required: ['query']
  },
  present(input) {
    return { title: `Searched chats for "${str(input, 'query') ?? ''}"`, meta: { query: str(input, 'query') } }
  },
  async execute(input, ctx) {
    const words = str(input, 'query', true).toLowerCase().split(/\s+/).filter(Boolean)
    const limit = Math.min(50, Math.max(1, num(input, 'limit') ?? 10))
    const self = ctx.session.team?.chatId ?? ctx.session.id
    const results: string[] = []
    for (const chat of store.chatList()) {
      if (chat.id === self || results.length >= limit) continue
      const lines: string[] = []
      for (const item of store.doc(chat.id).items) {
        if (item.kind !== 'user' && item.kind !== 'assistant') continue
        for (const line of item.text.split('\n')) {
          const lower = line.toLowerCase()
          if (words.every((word) => lower.includes(word))) lines.push(`${item.kind === 'user' ? 'User' : 'Agent'}: ${line.trim().slice(0, 200)}`)
          if (lines.length >= 3) break
        }
        if (lines.length >= 3) break
      }
      const titleHit = words.every((word) => chat.title.toLowerCase().includes(word))
      if (!titleHit && !lines.length) continue
      results.push(`- ${chat.title} (id ${chat.id}, ${new Date(chat.updatedAt).toISOString().slice(0, 10)})${lines.length ? '\n' + lines.map((line) => `  ${line}`).join('\n') : ''}`)
    }
    return { text: results.length ? results.join('\n') : 'No earlier chat matches.', meta: { matches: results.length } }
  }
}

/** Gives the chat a clearer title. */
export const renameChatTool: ToolDef = {
  name: 'RenameChat',
  kind: 'other',
  description: 'Rename this chat in the sidebar. Use it when the user asks, or when the conversation has clearly moved to a subject its title no longer describes.',
  parameters: {
    type: 'object',
    properties: { title: { type: 'string', description: 'A short title, a few words.' } },
    required: ['title']
  },
  present(input) {
    return { title: 'Renamed chat', detail: str(input, 'title') }
  },
  async execute(input, ctx) {
    const title = str(input, 'title', true).trim().slice(0, 120)
    // Imported here: the chat manager imports the tools.
    const { manager } = await import('../agent/manager')
    manager.update(ctx.session.team?.chatId ?? ctx.session.id, { title })
    return { text: `Renamed the chat to "${title}".` }
  }
}
