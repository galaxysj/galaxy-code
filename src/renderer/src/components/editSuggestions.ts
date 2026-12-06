import { monaco } from '../lib/monaco'

type Editor = monaco.editor.IStandaloneCodeEditor

const HISTORY_SIZE = 6
const SETTLE_MS = 700
const REQUEST_AGE_MS = 120_000
const SNIPPET_CHARS = 300

interface RecordedEdit {
  at: number
  text: string
}

/** The user's latest edits across every open file, newest last. */
const history: RecordedEdit[] = []

/** Lines that differ between two texts, once the lines they share at both ends are set aside. */
function lineChange(before: string, after: string): { start: number; removed: string[]; added: string[] } | null {
  const a = before.split('\n')
  const b = after.split('\n')
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  if (start === endA && start === endB) return null
  return { start, removed: a.slice(start, endA), added: b.slice(start, endB) }
}

const clip = (lines: string[]): string => lines.join('\n').slice(0, SNIPPET_CHARS)

/** The latest edits as text for the model, oldest first. */
export function recentEditsText(): string {
  return history.map((entry) => entry.text).join('\n\n')
}

/**
 * Watches a model and turns each pause in typing into one recorded edit: the lines that changed since the last
 * pause. onSettled runs after each, so the caller can ask for a follow-up edit.
 */
export function trackEdits(model: monaco.editor.ITextModel, onSettled: () => void): monaco.IDisposable {
  let snapshot = model.getValue()
  let timer: ReturnType<typeof setTimeout> | undefined
  const name = model.uri.path.split('/').pop() ?? 'file'
  const watcher = model.onDidChangeContent(() => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      const now = model.getValue()
      const change = lineChange(snapshot, now)
      snapshot = now
      if (!change) return
      const removed = change.removed.length ? `- ${clip(change.removed).replace(/\n/g, '\n- ')}\n` : ''
      const added = change.added.length ? `+ ${clip(change.added).replace(/\n/g, '\n+ ')}` : ''
      history.push({ at: Date.now(), text: `${name}:${change.start + 1}\n${removed}${added}`.trimEnd() })
      if (history.length > HISTORY_SIZE) history.shift()
      onSettled()
    }, SETTLE_MS)
  })
  return {
    dispose() {
      clearTimeout(timer)
      watcher.dispose()
    }
  }
}

export interface EditSuggestion {
  startLine: number
  endLine: number
  text: string
}

/** True while an edit was made recently enough that a prediction still makes sense. */
function hasRecentEdit(): boolean {
  const last = history.at(-1)
  return !!last && Date.now() - last.at < REQUEST_AGE_MS
}

/** How many characters two strings share at the start, and then at the end. */
function commonEnds(a: string, b: string): { head: number; tail: number } {
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  return { head, tail }
}

/** Drops the lines a suggestion leaves as they are at both ends, so only the real change is shown and applied. Null when nothing changes. */
function trimSuggestion(model: monaco.editor.ITextModel, suggestion: EditSuggestion): EditSuggestion | null {
  let { startLine, endLine } = suggestion
  const lines = suggestion.text === '' ? [] : suggestion.text.split('\n')
  while (startLine <= endLine && lines.length && model.getLineContent(startLine) === lines[0]) {
    startLine++
    lines.shift()
  }
  while (endLine >= startLine && lines.length && model.getLineContent(endLine) === lines[lines.length - 1]) {
    endLine--
    lines.pop()
  }
  if (endLine < startLine && !lines.length) return null
  return { startLine, endLine, text: lines.join('\n') }
}

/**
 * A predicted change to several lines, drawn as the old lines in red with the new text in green beneath them.
 * Tab applies it, Esc or typing drops it.
 */
export class EditSuggestionView {
  private decorations: monaco.editor.IEditorDecorationsCollection
  private zone: string | null = null
  private widget: monaco.editor.IOverlayWidget | null = null
  private overlayWatch: monaco.IDisposable[] = []
  private current: EditSuggestion | null = null
  private requestId = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private applying = false
  readonly key: monaco.editor.IContextKey<boolean>
  private readonly content: monaco.IDisposable
  private readonly cursor: monaco.IDisposable

  constructor(private readonly editor: Editor, private readonly model: monaco.editor.ITextModel, private readonly path: string) {
    this.decorations = editor.createDecorationsCollection()
    this.key = editor.createContextKey<boolean>('galaxyEditSuggestion', false)
    this.content = model.onDidChangeContent(() => {
      if (!this.applying) this.clear()
    })
    this.cursor = editor.onDidChangeCursorPosition((event) => {
      if (this.current && event.source !== 'api' && (event.position.lineNumber < this.current.startLine - 1 || event.position.lineNumber > this.current.endLine + 1)) this.clear()
    })
  }

  /** Asks for a prediction once typing settles, unless it is switched off or nothing was edited lately. force skips the recency check. */
  schedule(enabled: () => boolean, related: () => string, delay = 0, force = false): void {
    clearTimeout(this.timer)
    if (!enabled() || (!force && !hasRecentEdit())) return
    const id = ++this.requestId
    this.timer = setTimeout(() => void this.request(id, related()), delay)
  }

  private async request(id: number, related: string): Promise<void> {
    const position = this.editor.getPosition()
    if (!position) return
    const text = this.model.getValue()
    try {
      const suggestion = await window.galaxy.editor.suggestEdit({ path: this.path, text, offset: this.model.getOffsetAt(position), related, edits: recentEditsText() })
      if (id !== this.requestId || !suggestion || this.model.getValue() !== text) return
      this.show(suggestion)
    } catch {
      // A failed prediction is only a missing suggestion.
    }
  }

  /** A predicted edit is on screen. */
  get active(): boolean {
    return this.current !== null
  }

  /**
   * Picks one of VS Code's next-edit views (src/vs/editor/contrib/inlineCompletions/browser/view/inlineEdits) and draws it:
   * an insertion after the cursor as ghost text, new lines as ghost lines, a deletion struck through, a short change in one
   * line as a word replacement with the new word in a box under the old one, other one-line changes as a line replacement
   * with the new line under it, and anything larger side by side with the new code to the right of the old.
   */
  private show(raw: EditSuggestion): void {
    // One suggestion at a time: ghost text from Tab completion already holds the cursor.
    if (this.editor.getDomNode()?.querySelector('.ghost-text, .ghost-text-decoration, .ghost-text-decoration-preview')) return
    const suggestion = trimSuggestion(this.model, raw)
    if (!suggestion) return
    this.clear()
    this.current = suggestion
    const { startLine, endLine } = suggestion
    const oldLines = endLine >= startLine ? this.model.getValueInRange(new monaco.Range(startLine, 1, endLine, this.model.getLineMaxColumn(endLine))).split('\n') : []
    const newLines = suggestion.text === '' ? [] : suggestion.text.split('\n')
    const cursor = this.editor.getPosition()
    const decorations: monaco.editor.IModelDeltaDecoration[] = []

    if (oldLines.length === 1 && newLines.length === 1) {
      const [before, after] = [oldLines[0], newLines[0]]
      const { head, tail } = commonEnds(before, after)
      const removed = before.slice(head, before.length - tail)
      const inserted = after.slice(head, after.length - tail)
      const at = new monaco.Range(startLine, head + 1, startLine, before.length - tail + 1)
      if (!removed && cursor && cursor.lineNumber === startLine && cursor.column <= head + 1) {
        // InsertionInline: new text after the cursor, as ghost text.
        decorations.push({ range: at, options: { after: { content: inserted, inlineClassName: 'galaxy-nes-ghost' } } })
      } else if (removed.length < 100 && inserted.length < 100 && !/\t/.test(removed + inserted) && removed && !/\s/.test(removed + inserted)) {
        // WordReplacements: the old word boxed in red, the new one in a green box right under it.
        decorations.push({ range: at, options: { inlineClassName: 'galaxy-nes-word-old' } })
        this.overlay((layer, place) => {
          const box = this.codeBox([inserted], 'galaxy-nes-word-new')
          const point = place(startLine, head + 1)
          box.style.left = `${point.x - 3}px`
          box.style.top = `${point.y + this.lineHeight()}px`
          layer.appendChild(box)
        })
      } else {
        // LineReplacement: the old line tinted, the new line in a box under it.
        decorations.push({ range: new monaco.Range(startLine, 1, startLine, 1), options: { isWholeLine: true, className: 'galaxy-nes-line-old' } })
        if (removed) decorations.push({ range: at, options: { inlineClassName: 'galaxy-nes-char-old' } })
        this.overlay((layer, place) => {
          const box = this.codeBox([after], 'galaxy-nes-lines-new', [[head, after.length - tail]])
          const point = place(startLine, 1)
          box.style.left = `${point.x - 1}px`
          const layout = this.editor.getLayoutInfo()
          box.style.maxWidth = `${layout.width - layout.verticalScrollbarWidth - layout.minimap.minimapWidth - point.x + 1}px`
          box.style.overflow = 'hidden'
          box.style.top = `${point.y + this.lineHeight()}px`
          layer.appendChild(box)
        })
      }
    } else if (oldLines.length === 0) {
      // InsertionMultiLine: the new lines pushed in where they go, as ghost lines.
      this.editor.changeViewZones((zones) => {
        const dom = this.codeBlock(newLines, 'galaxy-nes-ghost-lines')
        this.zone = zones.addZone({ afterLineNumber: startLine - 1, heightInLines: newLines.length, domNode: dom })
      })
    } else if (newLines.length === 0) {
      // Deletion: the lines that go, struck through.
      decorations.push({ range: new monaco.Range(startLine, 1, endLine, this.model.getLineMaxColumn(endLine)), options: { inlineClassName: 'galaxy-nes-deleted', className: 'galaxy-nes-line-old', isWholeLine: true } })
    } else {
      // SideBySide: the old lines tinted with their changed text marked, the new code in a box to the right of the widest one.
      decorations.push({ range: new monaco.Range(startLine, 1, endLine, 1), options: { isWholeLine: true, className: 'galaxy-nes-line-old' } })
      const marks: [number, number][] = newLines.map(() => [0, 0])
      oldLines.forEach((line, index) => {
        const paired = newLines[index]
        if (paired === undefined) return
        const { head, tail } = commonEnds(line, paired)
        if (line.length - tail > head) decorations.push({ range: new monaco.Range(startLine + index, head + 1, startLine + index, line.length - tail + 1), options: { inlineClassName: 'galaxy-nes-char-old' } })
        marks[index] = [head, paired.length - tail]
      })
      for (let index = oldLines.length; index < newLines.length; index++) marks[index] = [0, newLines[index].length]
      this.overlay((layer, place) => {
        let right = 0
        for (let line = startLine; line <= endLine; line++) right = Math.max(right, place(line, this.model.getLineMaxColumn(line)).x)
        const top = place(startLine, 1).y
        const frame = document.createElement('div')
        frame.className = 'galaxy-nes-frame'
        frame.style.left = `${place(startLine, 1).x - 4}px`
        frame.style.top = `${top}px`
        frame.style.width = `${right + 20 - place(startLine, 1).x + 4}px`
        frame.style.height = `${(endLine - startLine + 1) * this.lineHeight()}px`
        layer.appendChild(frame)
        const box = this.codeBox(newLines, 'galaxy-nes-side', marks)
        box.style.left = `${right + 20}px`
        box.style.top = `${top}px`
        layer.appendChild(box)
        // Like VS Code, when the box does not fit to the right it goes under the old lines instead (line replacement).
        const layout = this.editor.getLayoutInfo()
        const limit = layout.width - layout.verticalScrollbarWidth - layout.minimap.minimapWidth
        if (box.offsetLeft + box.offsetWidth > limit) {
          const left = place(startLine, 1).x - 1
          box.style.left = `${left}px`
          box.style.top = `${top + (endLine - startLine + 1) * this.lineHeight()}px`
          box.style.maxWidth = `${limit - left}px`
          box.style.overflow = 'hidden'
          frame.classList.add('galaxy-nes-frame-closed')
          frame.style.width = `${Math.min(right + 4, limit) - left}px`
        }
      })
    }
    // The Tab hint sits at the end of the first changed line.
    const hintLine = Math.min(startLine, this.model.getLineCount())
    decorations.push({ range: new monaco.Range(hintLine, this.model.getLineMaxColumn(hintLine), hintLine, this.model.getLineMaxColumn(hintLine)), options: { after: { content: newLines.length ? 'Tab' : 'Tab to delete', inlineClassName: 'galaxy-suggest-tab' } } })
    this.decorations.set(decorations)
    this.key.set(true)
    this.editor.revealLinesInCenterIfOutsideViewport(Math.max(1, startLine - 1), Math.max(endLine, startLine) + Math.max(1, newLines.length))
  }

  private lineHeight(): number {
    return this.editor.getOption(monaco.editor.EditorOption.lineHeight)
  }

  /**
   * A layer over the editor for boxes placed by line and column, redrawn on scroll and resize.
   * `place` gives the top left of a column in the layer's pixels.
   */
  private overlay(draw: (layer: HTMLDivElement, place: (line: number, column: number) => { x: number; y: number }) => void): void {
    const layer = document.createElement('div')
    layer.className = 'galaxy-nes-layer'
    const place = (line: number, column: number): { x: number; y: number } => {
      const layout = this.editor.getLayoutInfo()
      return {
        x: layout.contentLeft + this.editor.getOffsetForColumn(line, column) - this.editor.getScrollLeft(),
        y: this.editor.getTopForLineNumber(line) - this.editor.getScrollTop()
      }
    }
    const render = (): void => {
      layer.replaceChildren()
      const layout = this.editor.getLayoutInfo()
      layer.style.width = `${layout.width}px`
      layer.style.height = `${layout.height}px`
      draw(layer, place)
    }
    this.widget = { getId: () => 'galaxy.nextEdit', getDomNode: () => layer, getPosition: () => null }
    this.editor.addOverlayWidget(this.widget)
    render()
    this.overlayWatch = [this.editor.onDidScrollChange(render), this.editor.onDidLayoutChange(render)]
  }

  /** Lines of code in the editor's own font. `marks` are [start, end) columns per line shown as changed. */
  private codeBox(lines: string[], className: string, marks?: [number, number][]): HTMLDivElement {
    const box = this.codeBlock([], className)
    lines.forEach((line, index) => {
      const row = document.createElement('div')
      const [start, end] = marks?.[index] ?? [0, 0]
      if (end > start) {
        const changed = document.createElement('span')
        changed.className = 'galaxy-nes-char-new'
        changed.textContent = line.slice(start, end)
        row.append(line.slice(0, start), changed, line.slice(end))
      } else row.textContent = line === '' ? ' ' : line
      box.appendChild(row)
    })
    return box
  }

  /** Lines of code in the editor's own font and size. */
  private codeBlock(lines: string[], className: string): HTMLDivElement {
    const font = this.editor.getOption(monaco.editor.EditorOption.fontInfo)
    const dom = document.createElement('div')
    dom.className = className
    dom.style.fontFamily = font.fontFamily
    dom.style.fontSize = `${font.fontSize}px`
    dom.style.lineHeight = `${this.lineHeight()}px`
    dom.style.tabSize = String(this.model.getOptions().tabSize)
    for (const line of lines) {
      const row = document.createElement('div')
      row.textContent = line === '' ? ' ' : line
      dom.appendChild(row)
    }
    return dom
  }

  /** Applies the suggestion. Returns whether there was one, so the caller can ask for the one that follows. */
  accept(): boolean {
    const suggestion = this.current
    if (!suggestion) return false
    this.applying = true
    try {
      const { startLine, endLine, text } = suggestion
      const lastLine = this.model.getLineCount()
      const maxColumn = (line: number): number => this.model.getLineMaxColumn(line)
      let range: monaco.Range
      let insert = text
      if (endLine < startLine) {
        // Only new lines: after the last line they follow a line break, anywhere else they sit before the line that follows.
        if (startLine > lastLine) {
          range = new monaco.Range(lastLine, maxColumn(lastLine), lastLine, maxColumn(lastLine))
          insert = `\n${text}`
        } else {
          range = new monaco.Range(startLine, 1, startLine, 1)
          insert = `${text}\n`
        }
      } else if (text !== '') {
        range = new monaco.Range(startLine, 1, endLine, maxColumn(endLine))
      } else if (endLine < lastLine) {
        range = new monaco.Range(startLine, 1, endLine + 1, 1)
      } else if (startLine > 1) {
        range = new monaco.Range(startLine - 1, maxColumn(startLine - 1), endLine, maxColumn(endLine))
      } else {
        range = new monaco.Range(1, 1, endLine, maxColumn(endLine))
      }
      this.editor.executeEdits('galaxy-edit-suggestion', [{ range, text: insert }])
      const count = text === '' ? 0 : text.split('\n').length
      const line = Math.min(Math.max(1, (endLine < startLine && startLine > lastLine ? lastLine + 1 : startLine) + count - 1), this.model.getLineCount())
      this.editor.setPosition({ lineNumber: line, column: maxColumn(line) })
    } finally {
      this.applying = false
      this.clear()
    }
    return true
  }

  clear(): void {
    clearTimeout(this.timer)
    this.requestId++
    this.current = null
    this.decorations.clear()
    for (const watch of this.overlayWatch) watch.dispose()
    this.overlayWatch = []
    if (this.widget) {
      this.editor.removeOverlayWidget(this.widget)
      this.widget = null
    }
    if (this.zone) {
      const zone = this.zone
      this.zone = null
      this.editor.changeViewZones((zones) => zones.removeZone(zone))
    }
    this.key.set(false)
  }

  dispose(): void {
    this.clear()
    this.content.dispose()
    this.cursor.dispose()
  }
}
