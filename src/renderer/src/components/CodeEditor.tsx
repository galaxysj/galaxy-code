import { diffLines } from 'diff'
import { isDocumentArtifact, parseFrontMatter } from '@shared/artifacts'
import { unavailableAccounts } from '@shared/catalog'
import { CornerDownLeft, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { InlineModel, usableUtilityModels, utilityModelLabel } from '@shared/models'
import { applyMonacoTheme, monaco } from '../lib/monaco'
import { useStore } from '../store'
import { EditSuggestionView, recentEditsText, trackEdits } from './editSuggestions'
import { Dropdown, Spinner } from './ui'

type Editor = monaco.editor.IStandaloneCodeEditor

interface InlineEditState {
  start: number
  end: number
  instruction: string
  busy: boolean
  error: string
}

/** A model's answer, shown in place until the user approves or declines it. */
interface Proposal {
  requestId: string
  start: number
  end: number
  text: string
  done: boolean
}

/** What each open editor needs from the shared completion provider and accept command. */
interface EditorHooks {
  editor: Editor
  path: string
  onCompleting(completing: boolean): void
  onAccepted(start: number, text: string, next: string | null): void
  /** The completion came back with nothing, so a predicted edit may fill the gap. */
  onEmpty(): void
  /** A predicted multi-line edit is showing, so ghost text waits. */
  editShowing(): boolean
}

const hooks = new Map<string, EditorHooks>()
let completionsOn = true
const COMPLETION_DELAY = 200

function sleep(ms: number, token: monaco.CancellationToken): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(!token.isCancellationRequested), ms)
    token.onCancellationRequested(() => {
      clearTimeout(timer)
      resolve(false)
    })
  })
}

const WORD = /[A-Za-z_$][\w$]{2,}/g
const WINDOW_LINES = 40
const NEIGHBOR_LIMIT = 3
const NEIGHBOR_CHARS = 1500

function words(text: string): Set<string> {
  return new Set(text.match(WORD) ?? [])
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let shared = 0
  for (const word of a) if (b.has(word)) shared++
  return shared / (a.size + b.size - shared)
}

/**
 * Snippets from the other open files that read most like the code around the cursor, found the way Copilot picks
 * neighboring tabs: slide a window over each file of the same language and keep the best matches by shared words.
 */
function neighborContext(current: monaco.editor.ITextModel, position: monaco.Position): string {
  const near = words(current.getValueInRange(new monaco.Range(Math.max(1, position.lineNumber - 25), 1, Math.min(current.getLineCount(), position.lineNumber + 15), 1)))
  const found: { path: string; text: string; score: number }[] = []
  for (const other of monaco.editor.getModels()) {
    if (other === current || other.uri.scheme !== 'file' || other.getLanguageId() !== current.getLanguageId() || other.getValueLength() > 400_000) continue
    const lines = other.getLineCount()
    let best: { start: number; score: number } | null = null
    for (let start = 1; start <= Math.max(1, lines - WINDOW_LINES / 2); start += WINDOW_LINES / 2) {
      const score = jaccard(near, words(other.getValueInRange(new monaco.Range(start, 1, Math.min(lines, start + WINDOW_LINES - 1), 1))))
      if (!best || score > best.score) best = { start, score }
    }
    if (best && best.score >= 0.1) {
      const endLine = Math.min(lines, best.start + WINDOW_LINES - 1)
      const text = other.getValueInRange(new monaco.Range(best.start, 1, endLine, other.getLineMaxColumn(endLine))).slice(0, NEIGHBOR_CHARS)
      found.push({ path: other.uri.fsPath, text, score: best.score })
    }
  }
  return found
    .sort((a, b) => b.score - a.score)
    .slice(0, NEIGHBOR_LIMIT)
    .map((snippet) => `File: ${snippet.path.split('/').pop()}\n${snippet.text}`)
    .join('\n\n---\n\n')
}

let registered = false
/** A glob such as `*.md` or `generated/**` (any depth) as a test on a full path. */
function globTest(glob: string): RegExp {
  const body = glob.trim().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\u0000').replace(/\*\*/g, '\u0001').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '(?:.*/)?').replace(/\u0001/g, '.*')
  return new RegExp(`(^|/)${body}$`)
}

/** Top-level and member definitions by name: `def`, `class`, `function` and exported consts. */
function definitions(text: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const match of text.matchAll(/^[ \t]*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:def|class|function\*?|const|let)\s+([A-Za-z_$][\w$]*)(.*)$/gm)) {
    if (!found.has(match[1])) found.set(match[1], match[2].trim())
  }
  return found
}

/** Names whose definition was renamed away or whose signature line changed since `before`. Renamed-away names come first. */
function changedDefinitions(before: string, after: string): string[] {
  const old = definitions(before)
  const now = definitions(after)
  const gone = [...old.keys()].filter((name) => !now.has(name))
  const edited = [...old.keys()].filter((name) => now.has(name) && now.get(name) !== old.get(name))
  return [...gone, ...edited].filter((name) => name.length > 2).slice(0, 4)
}

/** Settings > AI Features > Ignored Files. */
function tabIgnored(path: string): boolean {
  return (useStore.getState().settings.tabIgnoredFiles ?? '').split(',').map((glob) => glob.trim()).filter(Boolean).some((glob) => globTest(glob).test(path))
}

/** One inline completion provider for every editor; it asks the main process and shows the answer as ghost text. */
function registerCompletions(): void {
  if (registered) return
  registered = true
  monaco.editor.registerCommand('galaxy.completionAccepted', (_accessor, uri: string, start: number, text: string, next: string | null) => {
    hooks.get(uri)?.onAccepted(start, text, next)
  })
  monaco.languages.registerInlineCompletionsProvider({ pattern: '**' }, {
    async provideInlineCompletions(model, position, _context, token) {
      const hook = hooks.get(model.uri.toString())
      if (!hook || !completionsOn || hook.editor.getOption(monaco.editor.EditorOption.readOnly)) return { items: [] }
      const tabSettings = useStore.getState().settings
      if (tabIgnored(hook.path)) return { items: [] }
      if (hook.editShowing()) return { items: [] }
      // Comment lines: line comments and the body of block comments.
      if (tabSettings.tabInComments === false && /(^\s*(\/\/|#|\*|\/\*|<!--|--)|\s\/\/)/.test(model.getLineContent(position.lineNumber).slice(0, position.column - 1))) return { items: [] }
      if (!(await sleep(COMPLETION_DELAY, token))) return { items: [] }
      const text = model.getValue()
      const offset = model.getOffsetAt(position)
      hook.onCompleting(true)
      try {
        const result = await window.galaxy.editor.complete({ path: hook.path, prefix: text.slice(0, offset), suffix: text.slice(offset), related: neighborContext(model, position), edits: recentEditsText() })
        if (token.isCancellationRequested || model.getValue() !== text || hook.editShowing()) return { items: [] }
        if (!result.text || (!tabSettings.tabWhitespaceOnly && !result.text.trim())) {
          hook.onEmpty()
          return { items: [] }
        }
        // Ghost text must start at the cursor, so an addition further on carries the text in between.
        const at = offset + result.offset
        const insert = text.slice(offset, at) + result.text
        const end = model.getPositionAt(at)
        return {
          items: [
            {
              insertText: insert,
              range: new monaco.Range(position.lineNumber, position.column, end.lineNumber, end.column),
              command: { id: 'galaxy.completionAccepted', title: '', arguments: [model.uri.toString(), offset, insert, result.next] }
            }
          ]
        }
      } finally {
        hook.onCompleting(false)
      }
    },
    freeInlineCompletions() {}
  })
}

/**
 * The file editor, built on Monaco. Ghost-text completions accept with Tab, and a second Tab
 * jumps to where the model expects the next edit. Ctrl+I opens an inline edit, Ctrl+S saves.
 */
export function CodeEditor({ path, initial, line, onDirtyChange, onTextChange, onSaved, onCompletingChange, onSelect }: { path: string; initial: string; line?: number; onSelect?(selection: { x: number; y: number; quote: string; detail: string; edit(): void } | null): void; onDirtyChange?(dirty: boolean): void; onTextChange?(text: string): void; onSaved?(text: string): void; onCompletingChange?(completing: boolean): void }): ReactNode {
  const host = useRef<HTMLDivElement>(null)
  const editorRef = useRef<Editor | null>(null)
  const selectRef = useRef(onSelect)
  selectRef.current = onSelect
  const savedVersion = useRef(0)
  /** Text sent to onTextChange. It comes back as `initial` and must not overwrite newer typing. */
  const reported = useRef(new Set<string>())
  const [edit, setEdit] = useState<InlineEditState | null>(null)
  const [proposal, setProposal] = useState<Proposal | null>(null)
  const [boxTop, setBoxTop] = useState<number | null>(null)
  const tabCompletion = useStore((s) => s.settings.tabCompletion !== false)
  const inlineModelId = useStore((s) => s.settings.inlineModelId)
  const update = useStore((s) => s.updateSettings)
  const notify = useStore((s) => s.notify)
  const latest = useRef({ path, onDirtyChange, onTextChange, onSaved, onCompletingChange, notify })
  latest.current = { path, onDirtyChange, onTextChange, onSaved, onCompletingChange, notify }
  /** Things the inline edit needs to put back or clean up. */
  const inline = useRef<{ zone: string | null; decorations: monaco.editor.IEditorDecorationsCollection | null; original: string; shownLength: number; stopped: string | null; proposalKey: monaco.editor.IContextKey<boolean> | null }>({
    zone: null,
    decorations: null,
    original: '',
    shownLength: 0,
    stopped: null,
    proposalKey: null
  })
  const openInlineEdit = useRef<() => void>(() => {})
  const declineRef = useRef<() => void>(() => {})

  useEffect(() => {
    completionsOn = tabCompletion
  }, [tabCompletion])

  // Create the editor once per file.
  useEffect(() => {
    if (!host.current) return
    registerCompletions()
    applyMonacoTheme()
    const uri = monaco.Uri.file(path)
    const model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(initial, undefined, uri)
    if (model.getValue() !== initial) model.setValue(initial)
    const editor = monaco.editor.create(host.current, {
      model,
      automaticLayout: true,
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'Menlo, monospace',
      fontSize: 12,
      lineHeight: 19,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      renderLineHighlight: 'line',
      padding: { top: 8, bottom: 8 },
      inlineSuggest: { enabled: true, mode: 'subwordSmart' },
      tabSize: 2,
      detectIndentation: true,
      smoothScrolling: true,
      stickyScroll: { enabled: false },
      overviewRulerLanes: 0,
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 }
    })
    editorRef.current = editor
    savedVersion.current = model.getAlternativeVersionId()
    // A selected passage can be commented on: report where it ends on screen.
    const selecting = editor.onDidChangeCursorSelection((event) => {
      const selection = event.selection
      const report = selectRef.current
      if (!report) return
      if (selection.isEmpty()) { report(null); return }
      const place = editor.getScrolledVisiblePosition(selection.getEndPosition())
      const box = editor.getDomNode()?.getBoundingClientRect()
      if (!place || !box) { report(null); return }
      const start = selection.startLineNumber
      const end = selection.endColumn === 1 && selection.endLineNumber > start ? selection.endLineNumber - 1 : selection.endLineNumber
      report({ x: box.left + place.left, y: box.top + place.top + place.height, quote: model.getValueInRange(selection), detail: end > start ? `lines ${start}-${end}` : `line ${start}`, edit: () => { editor.focus(); openInlineEdit.current?.() } })
    })

    // A predicted next edit spot, offered after a completion is accepted.
    const jumpKey = editor.createContextKey<boolean>('galaxyJump', false)
    inline.current.proposalKey = editor.createContextKey<boolean>('galaxyProposal', false)
    const jumpMark = editor.createDecorationsCollection()
    let jump: number | null = null
    /** The next edit is in another file: Tab opens it there. */
    let fileJump: { path: string; line: number } | null = null
    const clearJump = (): void => {
      jump = null
      fileJump = null
      jumpKey.set(false)
      jumpMark.clear()
    }
    // A predicted change to several lines, drawn in the file and applied with Tab.
    const suggestions = new EditSuggestionView(editor, model, path)
    const editSuggestionsOn = (): boolean => useStore.getState().settings.tabCompletion !== false && !tabIgnored(path) && !editor.getOption(monaco.editor.EditorOption.readOnly)
    const askForEdit = (force = false): void =>
      suggestions.schedule(editSuggestionsOn, () => { const position = editor.getPosition(); return position ? neighborContext(model, position) : '' }, 0, force)
    /** The file as last opened or saved; definitions changed since then point Tab at other files. */
    let baseline = model.getValue()
    const tracker = trackEdits(model, () => askForEdit())
    // Settings > AI Features > Imports: after a suggestion lands, import the names it uses from where the project exports them.
    const addImports = async (inserted: string): Promise<void> => {
      const settings = useStore.getState().settings
      const python = /\.py$/.test(path)
      if (python ? settings.tabPythonImports !== true : settings.tabImports === false) return
      const lines = await window.galaxy.editor.autoImports({ path, content: model.getValue(), inserted, python }).catch(() => [] as string[])
      const value = model.getValue()
      const missing = lines.filter((line) => !value.includes(line))
      if (!missing.length || model.isDisposed()) return
      // After the last import at the top, or at the very top.
      let last = 0
      for (let line = 1; line <= Math.min(model.getLineCount(), 200); line++) {
        if (/^(import |from \S+ import |const \w+ = require\()/.test(model.getLineContent(line))) last = line
      }
      const at = last ? new monaco.Range(last + 1, 1, last + 1, 1) : new monaco.Range(1, 1, 1, 1)
      model.pushEditOperations([], [{ range: at, text: `${missing.join('\n')}\n${last ? '' : '\n'}` }], () => null)
    }
    hooks.set(uri.toString(), {
      editor,
      path,
      onEmpty: () => askForEdit(true),
      editShowing: () => suggestions.active,
      onCompleting: (completing) => latest.current.onCompletingChange?.(completing),
      onAccepted(start, text, next) {
        clearJump()
        void addImports(text)
        // Left alone after accepting: ask for the next suggestion where the cursor now is.
        // Typing or moving the cursor cancels it; added imports do not.
        let touched = false
        // onDidType runs in Monaco but is missing from its public typings.
        const typing = (editor as unknown as { onDidType(listener: () => void): { dispose(): void } }).onDidType(() => { touched = true })
        const moving = editor.onDidChangeCursorPosition((event) => { if (event.source === 'mouse' || event.source === 'keyboard') touched = true })
        setTimeout(() => {
          typing.dispose()
          moving.dispose()
          // A jump to another file keeps Tab; a jump in this file gives way to a fresh suggestion.
          if (touched || model.isDisposed() || fileJump) return
          if (!editor.hasTextFocus() || !completionsOn) return
          editor.trigger('galaxy', 'editor.action.inlineSuggest.trigger', {})
        }, 900)
        const value = model.getValue()
        const after = start + text.length
        const found = next ? value.indexOf(next, after) : -1
        const showJump = (): void => {
          if (jump === null) return
          const at = model.getPositionAt(jump)
          jumpKey.set(true)
          jumpMark.set([{ range: new monaco.Range(at.lineNumber, at.column, at.lineNumber, at.column), options: { afterContentClassName: 'galaxy-jump-mark', stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges } }])
        }
        const nextLineJump = (): number | null => {
          // The model named no spot, or one the file does not have: go to the end of the next line with code on it.
          const lineEnd = value.indexOf('\n', after)
          if (lineEnd === -1) return null
          const target = /\S/.exec(value.slice(lineEnd + 1))
          if (!target) return null
          const nextStart = lineEnd + 1 + target.index
          const nextEnd = value.indexOf('\n', nextStart)
          return nextEnd === -1 ? value.length : nextEnd
        }
        const missing = !!next && found === -1
        // In-file jump first; a hit in another file replaces it below.
        if (!missing) {
          jump = found !== -1 ? found + next!.length : nextLineJump()
          showJump()
        }
        // A function or class whose name or signature changed is used elsewhere: those uses are the next edit.
        const changed = changedDefinitions(baseline, value)
        if (!changed.length && !missing) return
        void (async () => {
          let hit: { path: string; line: number } | null = null
          for (const name of changed) {
            hit = await window.galaxy.editor.findInProject(path, name, true).catch(() => null)
            if (hit) break
          }
          if (!hit && missing) hit = await window.galaxy.editor.findInProject(path, next!).catch(() => null)
          if (model.isDisposed() || fileJump) return
          if (!hit) {
            if (missing && jump === null) { jump = nextLineJump(); showJump() }
            return
          }
          clearJump()
          fileJump = hit
          jumpKey.set(true)
          const cursor = editor.getPosition()
          if (!cursor) return
          jumpMark.set([{ range: new monaco.Range(cursor.lineNumber, model.getLineMaxColumn(cursor.lineNumber), cursor.lineNumber, model.getLineMaxColumn(cursor.lineNumber)), options: { after: { content: `⇥ Jump to ${hit.path.split('/').pop()}`, inlineClassName: 'galaxy-jump-file' } } }])
        })()
      }
    })
    // The next change often follows from the one just accepted, so ask for it at once.
    // Partial Accepts: Cmd+Right takes the next word of the ghost text.
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.RightArrow, () => { if (useStore.getState().settings.tabPartialAccepts === true) void editor.getAction('editor.action.inlineSuggest.acceptNextWord')?.run(); else editor.trigger('keyboard', 'cursorEnd', null) }, 'inlineSuggestionVisible')
    editor.addCommand(monaco.KeyCode.Tab, () => { if (suggestions.accept()) suggestions.schedule(editSuggestionsOn, () => '', 150, true) }, 'galaxyEditSuggestion && !inlineSuggestionVisible && !suggestWidgetVisible')
    editor.addCommand(monaco.KeyCode.Escape, () => suggestions.clear(), 'galaxyEditSuggestion && !inlineSuggestionVisible && !suggestWidgetVisible')
    editor.addCommand(monaco.KeyCode.Tab, () => {
      if (fileJump) {
        const target = fileJump
        clearJump()
        useStore.getState().openFile(target.path, target.line)
        return
      }
      if (jump === null) return
      const at = model.getPositionAt(Math.min(jump, model.getValueLength()))
      clearJump()
      editor.setPosition(at)
      editor.revealPositionInCenterIfOutsideViewport(at)
      editor.trigger('galaxy', 'editor.action.inlineSuggest.trigger', {})
    }, 'galaxyJump && !galaxyEditSuggestion && !inlineSuggestionVisible && !suggestWidgetVisible')
    // A document the agent wrote keeps its `user-editable` line: an edit that changes or removes it is undone at once.
    const lockedLine = isDocumentArtifact(path) ? /^user-editable\s*:.*$/im.exec(parseFrontMatter(initial).raw)?.[0] ?? null : null
    let restoring = false
    const guard = model.onDidChangeContent(() => {
      if (!lockedLine || restoring) return
      if (/^user-editable\s*:.*$/im.exec(parseFrontMatter(model.getValue()).raw)?.[0] === lockedLine) return
      restoring = true
      try {
        editor.trigger('galaxy', 'undo', null)
      } finally {
        restoring = false
      }
      useStore.getState().notify('The user-editable line is set by the agent and cannot be changed.', 'info')
    })
    const keys = editor.onKeyDown((event) => {
      if (event.keyCode !== monaco.KeyCode.Tab && event.keyCode !== monaco.KeyCode.Shift) clearJump()
    })
    const mouse = editor.onMouseDown(clearJump)

    const save = async (): Promise<void> => {
      const text = model.getValue()
      const version = model.getAlternativeVersionId()
      try {
        await window.galaxy.files.write(latest.current.path, text)
        savedVersion.current = version
        latest.current.onDirtyChange?.(model.getAlternativeVersionId() !== savedVersion.current)
        latest.current.onSaved?.(text)
      } catch (error) {
        latest.current.notify(`Could not save: ${String(error)}`, 'error')
      }
    }
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => void save())
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyI, () => openInlineEdit.current())
    editor.addCommand(monaco.KeyMod.WinCtrl | monaco.KeyCode.KeyI, () => openInlineEdit.current())
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyZ, () => declineRef.current(), 'galaxyProposal')
    const changes = model.onDidChangeContent(() => {
      latest.current.onDirtyChange?.(model.getAlternativeVersionId() !== savedVersion.current)
      if (!latest.current.onTextChange) return
      const text = model.getValue()
      reported.current.add(text)
      if (reported.current.size > 20) reported.current.delete(reported.current.values().next().value!)
      latest.current.onTextChange(text)
    })

    return () => {
      guard.dispose()
      keys.dispose()
      tracker.dispose()
      selecting.dispose()
      suggestions.dispose()
      mouse.dispose()
      changes.dispose()
      hooks.delete(uri.toString())
      editor.dispose()
      model.dispose()
      editorRef.current = null
    }
    // The editor lives as long as the file; text updates are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path])

  // A reload from disk replaces the text only when there are no unsaved changes.
  useEffect(() => {
    const model = editorRef.current?.getModel()
    if (!model || model.getValue() === initial || reported.current.delete(initial)) return
    if (model.getAlternativeVersionId() !== savedVersion.current) return
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text: initial }], () => null)
    savedVersion.current = model.getAlternativeVersionId()
  }, [initial])

  // Follow the app's light and dark theme.
  useEffect(() => {
    const observer = new MutationObserver(applyMonacoTheme)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const editor = editorRef.current
    if (!editor || !line) return
    editor.revealLineInCenter(line)
    editor.setPosition({ lineNumber: line, column: 1 })
    const mark = editor.createDecorationsCollection([{ range: new monaco.Range(line, 1, line, 1), options: { isWholeLine: true, className: 'galaxy-target-line' } }])
    return () => mark.clear()
  }, [line, path])

  // Inline edit

  const accounts = useStore((s) => s.settings.accounts)
  const removedAccounts = useStore((s) => s.settings.removedAccounts)
  const acpEnabled = useStore((s) => s.settings.acpEnabled)
  const modelId = usableUtilityModels(InlineModel, accounts, unavailableAccounts({ acpEnabled, removedAccounts })).some((m) => m.ID === inlineModelId) ? (inlineModelId as string) : InlineModel[0].ID

  /** Puts the code back to how it was before the edit started and removes everything the edit drew. */
  const restore = (): void => {
    const editor = editorRef.current
    const model = editor?.getModel()
    const state = inline.current
    if (!editor || !model) return
    if (proposal) {
      const start = model.getPositionAt(proposal.start)
      const end = model.getPositionAt(proposal.start + state.shownLength)
      model.applyEdits([{ range: monaco.Range.fromPositions(start, end), text: state.original }])
    }
    state.shownLength = 0
    clearDrawn()
    editor.updateOptions({ readOnly: false })
    state.proposalKey?.set(false)
  }

  const clearDrawn = (): void => {
    const editor = editorRef.current
    inline.current.decorations?.clear()
    editor?.changeViewZones((zones) => {
      for (const id of diffZones.current) zones.removeZone(id)
    })
    diffZones.current = []
  }
  const diffZones = useRef<string[]>([])

  const placeBox = (afterOffset: number): void => {
    const editor = editorRef.current
    const model = editor?.getModel()
    if (!editor || !model) return
    const lineNumber = model.getPositionAt(afterOffset).lineNumber
    editor.changeViewZones((zones) => {
      if (inline.current.zone) zones.removeZone(inline.current.zone)
      const dom = document.createElement('div')
      inline.current.zone = zones.addZone({ afterLineNumber: lineNumber, heightInPx: 104, domNode: dom, onDomNodeTop: (top) => setBoxTop(top) })
    })
  }

  const closeBox = (): void => {
    const editor = editorRef.current
    editor?.changeViewZones((zones) => {
      if (inline.current.zone) zones.removeZone(inline.current.zone)
    })
    inline.current.zone = null
    setBoxTop(null)
    setEdit(null)
  }

  openInlineEdit.current = () => {
    const editor = editorRef.current
    const model = editor?.getModel()
    if (!editor || !model || proposal) return
    const selection = editor.getSelection()
    if (!selection) return
    let start = model.getOffsetAt(selection.getStartPosition())
    let end = model.getOffsetAt(selection.getEndPosition())
    // Without a selection, new code goes on the lines below the cursor's line.
    if (start === end) start = end = model.getOffsetAt({ lineNumber: selection.endLineNumber, column: model.getLineMaxColumn(selection.endLineNumber) })
    inline.current.decorations?.clear()
    if (start !== end) inline.current.decorations = editor.createDecorationsCollection([{ range: selection, options: { className: 'galaxy-edit-selection' } }])
    setEdit({ start, end, instruction: edit?.instruction ?? '', busy: false, error: '' })
    placeBox(end)
  }

  /** The text that goes into the file for an answer: new code without a selection becomes its own lines. */
  const insertedText = (p: Proposal): string => (p.start === p.end ? `\n${p.text.replace(/^\n+|\n+$/g, '')}` : p.text)

  /** Shows the answer in place: plain while it streams. */
  const showText = (p: Proposal): void => {
    const model = editorRef.current?.getModel()
    if (!model) return
    const text = insertedText(p)
    const start = model.getPositionAt(p.start)
    const end = model.getPositionAt(p.start + inline.current.shownLength)
    model.applyEdits([{ range: monaco.Range.fromPositions(start, end), text }])
    inline.current.shownLength = text.length
    placeBox(p.start + text.length)
  }

  /** Once the answer is complete: added lines in green, removed lines in red above them. */
  const showDiff = (p: Proposal): void => {
    const editor = editorRef.current
    const model = editor?.getModel()
    if (!editor || !model) return
    clearDrawn()
    const text = insertedText(p)
    const value = model.getValue()
    const regionStart = value.lastIndexOf('\n', p.start - 1) + 1
    const after = value.indexOf('\n', p.start + text.length)
    const regionEnd = after === -1 ? value.length : after
    const original = value.slice(0, p.start) + inline.current.original + value.slice(p.start + text.length)
    const oldEnd = regionEnd - text.length + inline.current.original.length
    const oldBlock = original.slice(regionStart, oldEnd)
    const newBlock = value.slice(regionStart, regionEnd)
    let lineNumber = model.getPositionAt(regionStart).lineNumber
    const added: monaco.editor.IModelDeltaDecoration[] = []
    const removed: { after: number; lines: string[] }[] = []
    for (const part of diffLines(`${oldBlock}\n`, `${newBlock}\n`)) {
      const lines = part.value.replace(/\n$/, '').split('\n')
      if (part.removed) removed.push({ after: lineNumber - 1, lines })
      else {
        if (part.added) added.push({ range: new monaco.Range(lineNumber, 1, lineNumber + lines.length - 1, 1), options: { isWholeLine: true, className: 'galaxy-diff-add', linesDecorationsClassName: 'galaxy-diff-add-gutter' } })
        lineNumber += lines.length
      }
    }
    inline.current.decorations = editor.createDecorationsCollection(added)
    const language = model.getLanguageId()
    editor.changeViewZones((zones) => {
      for (const block of removed) {
        const dom = document.createElement('div')
        dom.className = 'galaxy-diff-del'
        void monaco.editor.colorize(block.lines.join('\n'), language, { tabSize: 2 }).then((html) => (dom.innerHTML = html))
        diffZones.current.push(zones.addZone({ afterLineNumber: block.after, heightInLines: block.lines.length, domNode: dom }))
      }
    })
    placeBox(regionEnd)
  }

  const runInlineEdit = async (): Promise<void> => {
    const editor = editorRef.current
    const model = editor?.getModel()
    if (!editor || !model || !edit || !edit.instruction.trim() || edit.busy) return
    const text = model.getValue()
    const requestId = crypto.randomUUID()
    const start = { requestId, start: edit.start, end: edit.end, text: '', done: false }
    inline.current.original = text.slice(edit.start, edit.end)
    inline.current.shownLength = edit.end - edit.start
    inline.current.decorations?.clear()
    editor.updateOptions({ readOnly: true })
    inline.current.proposalKey?.set(true)
    setEdit({ ...edit, busy: true, error: '' })
    setProposal(start)
    // The selected code disappears while the answer streams in its place.
    showText(start)
    let current = start
    const stop = window.galaxy.onUiEvent((event) => {
      if (event.type !== 'inline-edit-delta' || event.requestId !== requestId || inline.current.stopped === requestId) return
      current = { ...current, text: event.text }
      showText(current)
      setProposal(current)
    })
    try {
      const replacement = await window.galaxy.editor.inlineEdit({
        path,
        before: text.slice(0, edit.start),
        selection: text.slice(edit.start, edit.end),
        after: text.slice(edit.end),
        instruction: edit.instruction.trim(),
        modelId,
        requestId
      })
      if (inline.current.stopped === requestId) return
      current = { ...current, text: replacement, done: true }
      showText(current)
      showDiff(current)
      setProposal(current)
      setEdit((state) => (state ? { ...state, busy: false } : state))
    } catch (error) {
      if (inline.current.stopped === requestId) return
      restoreFor(current)
      setProposal(null)
      setEdit((state) => (state ? { ...state, busy: false, error: String(error instanceof Error ? error.message : error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') } : state))
      placeBox(edit.end)
    } finally {
      stop()
    }
  }

  /** restore() for a proposal that is not in state yet. */
  const restoreFor = (p: Proposal): void => {
    const model = editorRef.current?.getModel()
    if (!model) return
    model.applyEdits([{ range: monaco.Range.fromPositions(model.getPositionAt(p.start), model.getPositionAt(p.start + inline.current.shownLength)), text: inline.current.original }])
    inline.current.shownLength = 0
    clearDrawn()
    editorRef.current?.updateOptions({ readOnly: false })
    inline.current.proposalKey?.set(false)
  }

  /** Stopping a running edit goes back to the instruction, so it can be changed and sent again. */
  const stopInlineEdit = (): void => {
    if (!proposal || !edit) return
    inline.current.stopped = proposal.requestId
    void window.galaxy.editor.cancelInlineEdit(proposal.requestId)
    restore()
    setProposal(null)
    setEdit({ ...edit, busy: false, error: '' })
    placeBox(edit.end)
  }

  const decline = (): void => {
    const editor = editorRef.current
    if (proposal && !proposal.done) {
      inline.current.stopped = proposal.requestId
      void window.galaxy.editor.cancelInlineEdit(proposal.requestId)
    }
    restore()
    inline.current.decorations?.clear()
    setProposal(null)
    closeBox()
    if (editor && edit) {
      const model = editor.getModel()!
      editor.focus()
      editor.setSelection(monaco.Range.fromPositions(model.getPositionAt(edit.start), model.getPositionAt(edit.end)))
    }
  }
  declineRef.current = decline

  /** Puts the answer in for real, as one step that Ctrl+Z undoes. */
  const approve = (): void => {
    const editor = editorRef.current
    const model = editor?.getModel()
    if (!editor || !model || !proposal?.done) return
    const text = insertedText(proposal)
    restore()
    setProposal(null)
    closeBox()
    const range = monaco.Range.fromPositions(model.getPositionAt(proposal.start), model.getPositionAt(proposal.end))
    editor.pushUndoStop()
    editor.executeEdits('inline-edit', [{ range, text }])
    editor.pushUndoStop()
    editor.focus()
    const from = proposal.start + (proposal.start === proposal.end ? 1 : 0)
    editor.setSelection(monaco.Range.fromPositions(model.getPositionAt(from), model.getPositionAt(proposal.start + text.length)))
  }

  return (
    <div className="relative h-full">
      <div ref={host} className="h-full" />
      {edit && boxTop !== null && (
        <InlineEditBox
          top={boxTop + 6}
          proposal={proposal}
          onApprove={approve}
          onStop={stopInlineEdit}
          state={edit}
          modelId={modelId}
          onModel={(id) => void update({ inlineModelId: id })}
          onChange={(instruction) => setEdit({ ...edit, instruction })}
          onSubmit={() => void runInlineEdit()}
          onClose={decline}
        />
      )}
    </div>
  )
}

export function InlineEditBox({
  top,
  bottom,
  placeholder,
  preview,
  proposal,
  onApprove,
  onStop,
  state,
  modelId,
  onModel,
  onChange,
  onSubmit,
  onClose
}: {
  top?: number
  /** Places the box from the bottom instead, as in the terminal. */
  bottom?: number
  placeholder?: string
  /** The answer shown inside the box, when there is no editor to show it in. */
  preview?: string
  proposal: Pick<Proposal, 'done'> | null
  onApprove(): void
  onStop(): void
  state: Pick<InlineEditState, 'instruction' | 'busy' | 'error'> & Partial<Pick<InlineEditState, 'start' | 'end'>>
  modelId: string
  onModel(id: string): void
  onChange(instruction: string): void
  onSubmit(): void
  onClose(): void
}): ReactNode {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!proposal) input.current?.focus()
  }, [proposal])
  const accounts = useStore((s) => s.settings.accounts)
  const removedAccounts = useStore((s) => s.settings.removedAccounts)
  const acpEnabled = useStore((s) => s.settings.acpEnabled)
  const models = usableUtilityModels(InlineModel, accounts, unavailableAccounts({ acpEnabled, removedAccounts }))
  const model = models.find((m) => m.ID === modelId) ?? InlineModel[0]
  return (
    <div
      className="absolute inset-x-3 z-20 mx-auto max-w-[560px] rounded-xl border border-line-strong bg-elev px-3.5 pb-3 pt-2.5 font-sans shadow-pop"
      style={{ top, bottom }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="flex items-start gap-2">
        <input
          ref={input}
          value={state.instruction}
          readOnly={state.busy || !!proposal}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && proposal) {
              event.preventDefault()
              onClose()
              return
            }
            if (event.key === 'Enter') {
              event.preventDefault()
              if (proposal?.done) onApprove()
              else if (!proposal) onSubmit()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              if (proposal && !proposal.done) onStop()
              else onClose()
            }
          }}
          placeholder={placeholder ?? (state.start === state.end ? 'Enter instruction to write code here' : 'Enter instruction')}
          className="min-w-0 flex-1 bg-transparent py-0.5 text-[13px] text-fg outline-none placeholder:text-subtle"
        />
        <button type="button" aria-label="Close" onClick={onClose} className="mt-1 text-subtle hover:text-fg">
          <X size={14} />
        </button>
      </div>
      {preview !== undefined && (preview || !proposal?.done) && (
        <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md bg-inset px-2.5 py-1.5 font-mono text-[12px] text-fg">{preview || ' '}</pre>
      )}
      {state.error && <div className="mt-1 text-[12px] text-danger">{state.error}</div>}
      <div className="mt-2.5 flex items-center justify-between gap-3">
        <Dropdown
          label="Inline edit model"
          value={model.ID as string}
          disabled={state.busy}
          onChange={onModel}
          options={models.map((entry) => ({ value: entry.ID, label: utilityModelLabel(entry) }))}
          placement="top-start"
          className="h-auto! gap-1! bg-transparent! px-0! text-muted! hover:text-fg!"
        />
        {proposal ? (
          <div className="flex shrink-0 items-center gap-1.5">
            {!proposal.done && (
              <span className="flex items-center gap-1.5 pr-1 text-[12px] text-muted">
                <Spinner size={12} /> <span className="shimmer">Generating</span>
              </span>
            )}
            <button type="button" onClick={proposal.done ? onClose : onStop} className="flex h-6.5 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted hover:bg-hover hover:text-fg">
              {proposal.done ? 'Decline' : 'Stop'} <span className="text-[11px] text-subtle">Esc</span>
            </button>
            <button
              type="button"
              disabled={!proposal.done}
              onClick={onApprove}
              className="flex h-6.5 items-center gap-1.5 rounded-md bg-accent px-2 text-[12px] font-medium text-on-accent hover:opacity-90 disabled:opacity-40"
            >
              Approve <CornerDownLeft size={12.5} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={!state.instruction.trim()}
            onClick={onSubmit}
            className="flex h-6.5 shrink-0 items-center gap-1.5 rounded-md bg-accent px-2 text-[12px] font-medium text-on-accent hover:opacity-90 disabled:opacity-40"
          >
            Submit <CornerDownLeft size={12.5} />
          </button>
        )}
      </div>
    </div>
  )
}
