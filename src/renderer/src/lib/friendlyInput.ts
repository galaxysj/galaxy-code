import type { ToolItem } from '@shared/types'

/** Plain words for what a tool call does, so no one has to read its raw input. */

interface Step { action?: string; url?: string; path?: unknown; ref?: number | string; selector?: string; x?: number; y?: number; toX?: number; toY?: number; text?: string; key?: string; direction?: string; amount?: number; script?: string; tabIndex?: number; question?: string; value?: string; app?: string; window?: string; button?: string; count?: number; modifiers?: string[]; seconds?: number; reason?: string }

/** Steps that only look at the page or screen. */
const READS = new Set(['snapshot', 'screenshot', 'console', 'tabs', 'wait', 'tree', 'apps'])

const KEY_NAMES: Record<string, string> = { cmd: '⌘', ctrl: '⌃', alt: '⌥', shift: '⇧' }

function site(url: string | undefined): string {
  return (url ?? 'a page').replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
}

function quoted(text: string | undefined, max = 60): string {
  const value = (text ?? '').replace(/\s+/g, ' ').trim()
  return `"${value.length > max ? `${value.slice(0, max - 1)}…` : value}"`
}

function stepsOf(input: unknown): Step[] {
  const steps = (input as { steps?: Step[] } | null)?.steps
  return Array.isArray(steps) ? steps.filter((step) => step && typeof step.action === 'string') : []
}

function pageTarget(step: Step): string {
  if (step.text && step.action === 'click') return quoted(step.text, 40)
  return 'an element on the page'
}

function browserLine(step: Step): string {
  switch (step.action) {
    case 'create': return step.url ? `Open ${site(step.url)} in a new tab` : 'Open a new tab'
    case 'navigate': return `Open ${site(step.url)}`
    case 'navigate_file': return `Open ${typeof step.path === 'string' ? step.path.split('/').pop() : 'a local file'}`
    case 'click': return `Click ${pageTarget(step)}`
    case 'drag': return 'Drag on the page'
    case 'type': return `Type ${quoted(step.text)}`
    case 'press': return `Press ${step.key ?? 'a key'}`
    case 'scroll': return `Scroll ${step.direction ?? 'down'}`
    case 'evaluate': return 'Run a script on the page'
    case 'back': return 'Go back'
    case 'forward': return 'Go forward'
    case 'reload': return 'Reload the page'
    case 'close': return 'Close a tab'
    case 'login': return 'Ask you to sign in'
    case 'prompt': return step.question ? `Ask you: ${step.question}` : 'Ask you a question about the page'
    case 'captcha': return 'Ask you to solve a CAPTCHA'
    case 'snapshot': return 'Read the page'
    case 'screenshot': return 'Take a screenshot'
    case 'console': return 'Check the page console'
    case 'tabs': return 'List the open tabs'
    case 'wait': return 'Wait for the page'
    case 'select': return step.value ? `Choose ${quoted(step.value)}` : 'Choose an option'
    case 'hover': return 'Point at an element'
    case 'upload': return 'Upload a file'
    case 'dialog': return 'Answer a page dialog'
    case 'resize': return 'Resize the page'
    default: return capitalize(words(step.action!))
  }
}

function computerLine(step: Step): string {
  const where = step.app ? ` in ${step.app}` : ''
  switch (step.action) {
    case 'apps': return 'List the open apps'
    case 'open_app': return `Open ${step.app ?? 'an app'}`
    case 'activate': return `Switch to ${step.app ?? 'an app'}`
    case 'tree':
    case 'snapshot': return `Read ${step.app ?? 'the window'}`
    case 'screenshot': return `Take a screenshot${where}`
    case 'request_full_control': return 'Ask for full control of the computer'
    case 'click': return `${step.button === 'right' ? 'Right-click' : step.count === 2 ? 'Double-click' : 'Click'}${where}`
    case 'move': return `Move the pointer${where}`
    case 'drag': return `Drag${where}`
    case 'type': return `Type ${quoted(step.text)}${where}`
    case 'set_value': return `Fill in ${quoted(step.text ?? step.value)}${where}`
    case 'press': return `Press ${[...(step.modifiers ?? []).map((key) => KEY_NAMES[key] ?? key), step.key ?? 'a key'].join('')}${where}`
    case 'scroll': return `Scroll ${step.direction ?? 'down'}${where}`
    case 'wait': return step.seconds ? `Wait ${step.seconds}s` : 'Wait'
    default: return capitalize(words(step.action!)) + where
  }
}

/** One plain line per step of a Browser or Computer call. Without reads, steps that only look are left out. */
export function stepLines(item: Pick<ToolItem, 'tool' | 'input'>, reads = true): string[] {
  const line = item.tool === 'browser' ? browserLine : item.tool === 'computer' ? computerLine : null
  if (!line) return []
  return stepsOf(item.input).filter((step) => reads || !READS.has(step.action!)).map(line)
}

function words(key: string): string {
  return key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase().trim()
}

function capitalize(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text
}

/** A value as a short phrase: text as it is, lists and groups summed up. */
function phrase(value: unknown, depth = 0): string {
  if (value === null || value === undefined || value === '') return ''
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'number') return value.toLocaleString()
  if (typeof value === 'string') return value.length > 400 ? `${value.slice(0, 399)}…` : value
  if (Array.isArray(value)) {
    if (value.length === 0) return ''
    if (value.every((entry) => typeof entry !== 'object' || entry === null)) return value.map((entry) => phrase(entry, depth + 1)).filter(Boolean).join(', ')
    return `${value.length} ${value.length === 1 ? 'item' : 'items'}`
  }
  if (typeof value === 'object') {
    if (depth > 0) return `${Object.keys(value).length} settings`
    return Object.entries(value as Record<string, unknown>).map(([key, entry]) => {
      const text = phrase(entry, depth + 1)
      return text ? `${words(key)}: ${text}` : ''
    }).filter(Boolean).join(' · ')
  }
  return String(value)
}

/** A tool's input as labeled lines, such as "Path: src/app.ts", leaving out empty fields. */
export function inputFields(input: unknown): { label: string; value: string }[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    const value = phrase(input)
    return value ? [{ label: 'Input', value }] : []
  }
  return Object.entries(input as Record<string, unknown>)
    .map(([key, value]) => ({ label: capitalize(words(key)), value: phrase(value) }))
    .filter((field) => field.value)
}

/** A tool's text result: JSON is turned into labeled lines, anything else stays as it is. */
export function resultFields(text: string): { label: string; value: string }[] | null {
  const trimmed = text.trim()
  if (!/^[[{]/.test(trimmed)) return null
  try {
    const value = JSON.parse(trimmed) as unknown
    if (Array.isArray(value)) {
      if (value.every((entry) => typeof entry !== 'object' || entry === null)) return [{ label: 'Result', value: phrase(value) }]
      return value.slice(0, 50).map((entry, index) => ({ label: `${index + 1}`, value: phrase(entry) || '—' }))
    }
    return inputFields(value)
  } catch {
    return null
  }
}
