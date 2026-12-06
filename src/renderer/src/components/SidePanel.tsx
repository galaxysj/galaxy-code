import { artifactTitle, isDocumentArtifact, isScreenshotArtifact, isTasksArtifact, isVisualArtifact, parseFrontMatter, parseTaskMarkdown, userEditable, visualViewName } from '@shared/artifacts'
import { TaskMark } from './TaskMark'
import { DesktopPane } from './DesktopPane'
import { BrowserDesign } from './BrowserDesign'
import type { NewTabTool } from './NewTabPage'
import { StartPage } from './StartPage'
import { VisualViewBody } from './VisualView'
import hljs from 'highlight.js/lib/common'
import { unavailableAccounts } from '@shared/catalog'
import { ChatMenuDivider, ChatMenuRow } from './ChatMenu'
import { PLAN_FILE, planInfo } from '../lib/plan'
import { BuildButton } from './PlanReview'
import { ModelPicker } from './ModelPicker'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Copy,
  Code,
  ExternalLink,
  Eye,
  FileDiff as FileDiffIcon,
  FileQuestion,
  Camera,
  ChevronRight,
  File as FileIcon,
  FileText,
  FolderOpen,
  Globe,
  Layers,
  ListTodo,
  MessageSquareDiff,
  MessageSquarePlus,
  MessagesSquare,
  GitBranch,
  GitCompare,
  GitMerge,
  GitPullRequestArrow,
  CloudUpload,
  Download,
  GitCommitHorizontal,
  Plus,
  PanelRight,
  SquareCheck,
  SquareDashed,
  SquareTerminal,
  AppWindow,
  RotateCw,
  Scaling,
  Search,
  X,
  Bot,
  Laptop,
  Maximize2,
  Minimize2,
  PanelLeft
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { FileView, FileDiff, ToolItem } from '@shared/types'
import type { ReviewCommit } from '@shared/api'
import { isReviewTextDiff } from '@shared/review'
import { basename, cn, formatBytes, languageForPath, plural, relativeTo } from '../lib/utils'
import { useStore, type OpenFile, type PanelTab } from '../store'
import { LiveMarkdown } from './LiveMarkdown'
import { Markdown } from './Markdown'
import { Button, CopyButton, Dropdown, IconButton, MenuItem, MenuSeparator, Popover, Segmented, Spinner, TabFavicon, usePopoverShown, type DropdownOption } from './ui'
import { DiffView, DiffStat } from './DiffView'
import { AgentTimeline } from './timeline/Timeline'
import { FileIcon as ProjectFileIcon, ProjectFilesPane } from './ProjectFiles'
import { CodeEditor, InlineEditBox } from './CodeEditor'
import { InlineModel, usableUtilityModels } from '@shared/models'
import { CloseSideChatDialog, SideChatPane } from './SideChat'
import { cleanError } from './Settings'
import { addComment, requestSend } from '../lib/comments'
import { MARKUP_TOOLS, PageMarkup, type MarkupTool } from './PageMarkup'
import { CommentBox, CommentableImage, CommentFloat, SelectionComment, type SelectionPoint } from './CommentBox'
import { isInstant, runGitCommand } from '../lib/gitCommands'
import type { BrowserPick, BrowserPin, GitCommand, WorktreeMergeStrategy, WorktreeStatus } from '@shared/types'

// Browser

const BLANK_BROWSER = { url: '', title: '', loading: false, canGoBack: false, canGoForward: false, agentActive: false }

/** Opens the active chat's artifact list in the side panel, reusing an open one. */
export function openArtifactsTab(): void {
  const store = useStore.getState()
  // Before the chat has started there is no chat yet; the tab then shows its empty state.
  const chatId = store.activeChatId ?? ''
  const existing = store.panelTabs.find((tab) => tab.type === 'artifacts' && tab.chatId === chatId)
  if (existing) store.setPanel(true, existing.id)
  else store.addPanelTab({ id: `artifacts:${crypto.randomUUID()}`, type: 'artifacts', title: 'Artifacts', chatId })
}

/** Set just before Browser is picked from a menu, so the next blank tab opens on its search screen and not the tool grid. */
let browseNext = false
export function openBrowserNext(): void { browseNext = true }

const RECENT_PAGES_KEY = 'galaxy.recentPages'
type RecentPage = { url: string; title: string; favicon?: string }

function readRecentPages(): RecentPage[] {
  try { return JSON.parse(localStorage.getItem(RECENT_PAGES_KEY) ?? '[]') as RecentPage[] } catch { return [] }
}

/** Remembers the pages opened in the built-in browser, newest first, for a blank tab to offer again. */
function rememberPage(page: RecentPage): void {
  if (!/^https?:/i.test(page.url)) return
  const next = [page, ...readRecentPages().filter((entry) => entry.url !== page.url)].slice(0, 8)
  localStorage.setItem(RECENT_PAGES_KEY, JSON.stringify(next))
}

/** A blank browser tab: a search box in the middle and the pages opened lately. */
function BlankBrowser({ tabId }: { tabId: string }): ReactNode {
  const [query, setQuery] = useState('')
  const [recent] = useState(readRecentPages)
  const open = (value: string): void => {
    const text = value.trim()
    if (text) void window.galaxy.browser.navigate(text, tabId).catch((error) => useStore.getState().notify(String(error), 'error'))
  }
  return (
    <StartPage
      autoFocus
      placeholder="Type a web address or search"
      query={query}
      onQuery={setQuery}
      onEnter={() => open(query)}
      listTitle="Recently opened"
      items={recent.map((page) => ({ key: page.url, icon: <TabFavicon src={page.favicon} />, label: page.title || page.url, hint: page.url.replace(/^https?:\/\/(www\.)?/i, ''), title: page.url, onClick: () => open(page.url) }))}
      empty="Pages you open here are listed for next time."
    />
  )
}

/** Every artifact of the chat, in the same start layout as the other tools, filtered by the search box. */
function ArtifactsPane({ chatId }: { chatId: string }): ReactNode {
  const openFile = useStore((s) => s.openFile)
  const activity = useStore((s) => s.items[chatId]?.length)
  const [files, setFiles] = useState<{ path: string; title: string | null }[]>([])
  const [query, setQuery] = useState('')
  useEffect(() => { if (chatId) void window.galaxy.files.artifacts(chatId).then(setFiles).catch(() => setFiles([])) }, [chatId, activity])
  const needle = query.trim().toLowerCase()
  const shown = files.filter((file) => !needle || `${file.title ?? ''} ${file.path}`.toLowerCase().includes(needle))
  return (
    <StartPage
      placeholder="Search artifacts…"
      query={query}
      onQuery={setQuery}
      onEnter={() => { if (shown[0]) openFile(shown[0].path) }}
      actions={[{ icon: <MessagesSquare size={14} />, label: 'Ask for a new artifact', onClick: () => document.querySelector<HTMLTextAreaElement>('.composer-input textarea')?.focus() }]}
      listTitle="Artifacts"
      items={shown.map((file) => {
        const kind = artifactTitle(file.path)
        const Icon = kind === 'Plan' ? FileText : kind === 'Task' ? ListTodo : isScreenshotArtifact(file.path) ? Camera : isVisualArtifact(file.path) ? Eye : FileIcon
        return { key: file.path, icon: <Icon size={14} />, label: file.title ?? kind ?? basename(file.path), title: file.path, onClick: () => openFile(file.path) }
      })}
      empty={needle ? 'No artifacts match.' : 'Artifacts the agent makes in this chat appear here.'}
    />
  )
}

/** The notes collected for the next message, numbered as their pins are, with a way to drop them all. */
function EditsList({ onDone }: { onDone(): void }): ReactNode {
  const key = useStore((s) => s.activeChatId ?? 'new')
  const comments = useStore((s) => s.composerComments[key]) ?? []
  const label = (comment: (typeof comments)[number]): string => {
    const selector = /selector ([^;]+)/.exec(comment.detail ?? '')?.[1]
    const name = selector ? (selector.split(' > ').pop() ?? '').replace(/:nth-of-type\(\d+\)/, '') : comment.source
    const text = (comment.quote ?? comment.note).replace(/\s+/g, ' ').trim()
    return text ? `${name} "${text}"` : name
  }
  return (
    <>
      <div className="flex h-8 items-center justify-between px-2 text-[12.5px] text-subtle">
        <span>{plural(comments.length, 'edit')}</span>
        <button type="button" onClick={() => { useStore.getState().setComposerComments(key, []); onDone() }} className="rounded-md px-1.5 py-0.5 transition-colors hover:bg-hover hover:text-fg">Clear All</button>
      </div>
      {comments.map((comment, index) => (
        <div key={comment.id} title={comment.note} className="flex h-8 min-w-0 items-center gap-2 rounded-lg px-2 text-[13px] text-fg hover:bg-hover">
          <span className="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-[5px] bg-[var(--comment)] px-1 text-[11px] font-semibold text-white">{index + 1}</span>
          <span className="min-w-0 truncate">{label(comment)}</span>
        </div>
      ))}
    </>
  )
}

function BrowserPane({ visible, tabId, root }: { visible: boolean; tabId: string; root: string | null }): ReactNode {
  const state = useStore((s) => s.browserStates[tabId] ?? BLANK_BROWSER)
  const host = useRef<HTMLDivElement>(null)
  const [address, setAddress] = useState(state.url)
  const [editing, setEditing] = useState(false)
  const hasPage = state.url !== ''
  useEffect(() => { if (hasPage && !state.loading) rememberPage({ url: state.url, title: state.title, favicon: state.favicon }) }, [hasPage, state.url, state.title, state.favicon, state.loading])
  // A blank tab shows the tool grid until Browser is picked there, which brings up the address bar.
  const [browsing, setBrowsing] = useState(() => { const value = browseNext; browseNext = false; return value })
  const showNewTabPage = !hasPage && !browsing
  const popoverShown = usePopoverShown()
  // A still of the page, shown in place of the native view while a popover needs to sit above it.
  const [frame, setFrame] = useState<string | null>(null)
  // Comment mode: the user marks something on the page; the note is written over a still of the page.
  const [commenting, setCommenting] = useState(false)
  const [editsOpen, setEditsOpen] = useState(false)
  const editsAnchor = useRef<HTMLDivElement>(null)
  // The note box for the final Comment button sits over the page, so the native view steps aside for a still while it is open.
  const covered = popoverShown
  const pendingComments = useStore((s) => s.composerComments[s.activeChatId ?? 'new']?.length ?? 0)
  const [picked, setPicked] = useState<{ pick: BrowserPick; frame: string } | null>(null)
  const [tool, setTool] = useState<MarkupTool>('pen')
  // Elements on this page that already have a note waiting, numbered in order; dragged areas get no pin.
  const waiting = useStore((s) => s.composerComments[s.activeChatId ?? 'new'])
  const pins = useMemo<BrowserPin[]>(() => (waiting ?? []).flatMap((comment) => comment.area?.pin && comment.area.group.startsWith(`${state.url}:`) ? [{ ...comment.area.pin, x: comment.area.rect.x, y: comment.area.rect.y, width: comment.area.rect.width }] : []), [waiting, state.url])
  // The pins stay on the page while their notes wait, and leave once the notes are sent or removed.
  useEffect(() => { void window.galaxy.browser.setPins(tabId, pins).catch(() => {}) }, [tabId, pins])
  // Design mode: a still of the page to draw on with a pen.
  const [designing, setDesigning] = useState<string | null>(null)
  const stepAside = (covered && !!frame) || !!picked || !!designing
  // Responsive mode, as in Chrome's device toolbar: the page lays out at this size, scaled to fit, and its edges drag.
  const [responsive, setResponsive] = useState<{ width: number; height: number } | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [space, setSpace] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = stage.current
    if (!el) return
    const measure = (): void => setSpace({ width: el.clientWidth, height: el.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [showNewTabPage])
  const scale = responsive && space.width > 0 ? Math.min(1, (space.width - RESPONSIVE_MARGIN * 2) / responsive.width, (space.height - RESPONSIVE_MARGIN * 2) / responsive.height) : 1
  const responsiveKey = responsive ? `${responsive.width}x${responsive.height}` : ''
  // A size the agent sets turns responsive mode on too, so the page always shows whole and the glow and cursor sit on it.
  const agentSize = state.pageSize ? `${state.pageSize.width}x${state.pageSize.height}` : ''
  useEffect(() => {
    if (!dragging.current && agentSize !== responsiveKey) setResponsive(state.pageSize ?? null)
  // Only a change from the browser side should move the toolbar.
  }, [agentSize])
  useEffect(() => {
    if (!hasPage) return
    void window.galaxy.browser.resize(responsive?.width ?? null, responsive?.height ?? null, tabId)
  }, [responsiveKey, hasPage, tabId])
  const dragging = useRef(false)
  const dragEdge = (edge: 'right' | 'bottom' | 'corner') => (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!responsive) return
    dragging.current = true
    event.preventDefault()
    const start = { x: event.clientX, y: event.clientY, ...responsive, scale }
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    const move = (next: PointerEvent): void => {
      // The page is centered, so a side edge moves half as far as the width changes.
      const width = edge === 'bottom' ? start.width : Math.round(start.width + ((next.clientX - start.x) * 2) / start.scale)
      const height = edge === 'right' ? start.height : Math.round(start.height + (next.clientY - start.y) / start.scale)
      setResponsive({ width: Math.max(200, Math.min(3840, width)), height: Math.max(200, Math.min(2400, height)) })
    }
    const end = (): void => {
      // Sizes still on their way back from the drag must not pull the toolbar back.
      window.setTimeout(() => { dragging.current = false }, 300)
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', end)
      handle.removeEventListener('pointercancel', end)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
  }

  useEffect(() => {
    if (!editing) setAddress(state.url)
  }, [state.url, editing])

  useEffect(() => {
    if (covered && visible && hasPage) {
      let alive = true
      void window.galaxy.browser.frame(tabId).then((image) => { if (alive) setFrame(image) }).catch(() => {})
      return () => { alive = false }
    }
    // The still stays a moment so the page does not blink while the native view comes back.
    const timer = window.setTimeout(() => setFrame(null), 150)
    return () => window.clearTimeout(timer)
  }, [covered, visible, hasPage, tabId])

  // The page is a native view layered over the window; keep it glued to this placeholder.
  const sync = useCallback(() => {
    const el = host.current
    if (!el || !visible || !hasPage || stepAside) {
      void window.galaxy.browser.setBounds(null, tabId)
      return
    }
    const rect = el.getBoundingClientRect()
    void window.galaxy.browser.setBounds({ x: rect.left, y: rect.top, width: rect.width, height: rect.height }, tabId)
  }, [visible, hasPage, stepAside, tabId])

  useLayoutEffect(() => {
    sync()
    const el = host.current
    if (!el) return
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    window.addEventListener('resize', sync)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', sync)
    }
  }, [sync])

  useEffect(() => () => void window.galaxy.browser.setBounds(null, tabId), [tabId])

  const marking = commenting || !!picked
  const stopMarking = (): void => {
    if (commenting) void window.galaxy.browser.cancelPick(tabId)
    setPicked(null)
  }
  const toggleComment = (): void => {
    if (commenting) {
      void window.galaxy.browser.cancelPick(tabId)
      return
    }
    if (designing) {
      setDesigning(null)
      return
    }
    startPick()
  }
  const startPick = (): void => {
    setCommenting(true)
    void window.galaxy.browser.pick(tabId).then(async (pick) => {
      setCommenting(false)
      if (!pick) return
      const image = await window.galaxy.browser.frame(tabId)
      if (image) setPicked({ pick, frame: image })
    }).catch(() => setCommenting(false))
  }
  useEffect(() => () => void window.galaxy.browser.cancelPick(tabId), [tabId])
  useEffect(() => { if (!visible && commenting) void window.galaxy.browser.cancelPick(tabId) }, [visible, commenting, tabId])
  useEffect(() => { if (!visible) setDesigning(null) }, [visible])

  const go = (): void => {
    const value = address.trim()
    if (value) void window.galaxy.browser.navigate(value, tabId).catch((error) => useStore.getState().notify(String(error), 'error'))
    setEditing(false)
  }

  if (showNewTabPage) {
    return (
      <div className={cn('flex h-full items-center justify-center overflow-y-auto p-5', !visible && 'hidden')}>
        <NewTabTools tabId={tabId} root={root} onBrowse={() => setBrowsing(true)} />
      </div>
    )
  }

  return (
    <div className={cn('flex h-full flex-col', !visible && 'hidden', marking && 'rounded-[inherit] shadow-[inset_0_0_0_2px_var(--comment)]')}>
      <div className={cn('flex h-10 shrink-0 items-center gap-0.5 border-b px-2', marking ? 'border-[color-mix(in_srgb,var(--comment)_35%,transparent)] bg-[color-mix(in_srgb,var(--comment)_9%,var(--bg))]' : 'border-line')}>
        {marking ? <>
          <IconButton label="Stop commenting" onClick={stopMarking} className="text-[var(--comment)]!"><X size={14.5} /></IconButton>
          <span className="min-w-0 truncate text-[12.5px] text-[var(--comment)]">
            {state.usingPage ? <>Using this page · release <b className="font-medium">Space</b> to keep marking</> : picked ? (picked.pick.kind === 'region' ? <><b className="font-medium">Esc</b> to cancel</> : <>Hold <b className="font-medium">Space</b> to use page · <b className="font-medium">Esc</b> to cancel</>) : <><b className="font-medium">Click</b> or <b className="font-medium">drag</b> to select · Hold <b className="font-medium">Space</b> to use page · <b className="font-medium">↑↓</b> to adjust</>}
          </span>
          {picked?.pick.kind === 'region' && (
            <div className="mx-auto flex items-center gap-0.5">
              {MARKUP_TOOLS.map(({ tool: value, label, Icon }) => (
                <IconButton key={value} label={label} active={tool === value} onClick={() => setTool(value)} className="text-[var(--comment)]!"><Icon size={14} /></IconButton>
              ))}
            </div>
          )}
          <div className={cn(picked?.pick.kind !== 'region' && 'ml-auto')} />
        </> : <>
        <IconButton label="Back" disabled={!state.canGoBack} onClick={() => void window.galaxy.browser.back(tabId)}>
          <ArrowLeft size={14.5} />
        </IconButton>
        <IconButton label="Forward" disabled={!state.canGoForward} onClick={() => void window.galaxy.browser.forward(tabId)}>
          <ArrowRight size={14.5} />
        </IconButton>
        <IconButton label={state.loading ? 'Stop' : 'Reload'} disabled={!hasPage} onClick={() => void (state.loading ? window.galaxy.browser.stop(tabId) : window.galaxy.browser.reload(tabId))}>
          {state.loading ? <X size={14.5} /> : <RotateCw size={13.5} />}
        </IconButton>
        {/* The address reads as plain text, the site dark and the rest faint; clicking it turns it into a field. */}
        <div className="relative mx-1 flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 transition-colors hover:bg-hover focus-within:bg-inset focus-within:shadow-[0_0_0_1px_var(--border)]">
          {state.loading && <Spinner size={12} className="text-subtle" />}
          {!editing && hasPage && (() => {
            const match = /^(?:https?:\/\/)?(?:www\.)?([^/?#]*)(.*)$/i.exec(state.url)
            return <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1.5 right-1.5 flex items-center truncate whitespace-pre text-[12.5px]" style={state.loading ? { left: 28 } : undefined}><span className="text-fg">{match?.[1]}</span><span className="text-subtle">{match?.[2]}</span></span>
          })()}
          <input
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            onFocus={(event) => {
              setEditing(true)
              event.target.select()
            }}
            onBlur={() => setEditing(false)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                go()
                event.currentTarget.blur()
              }
              if (event.key === 'Escape') {
                setAddress(state.url)
                event.currentTarget.blur()
              }
            }}
            placeholder="Search or enter a URL"
            className={cn('h-full min-w-0 flex-1 bg-transparent text-[12.5px] placeholder:text-subtle', !editing && hasPage && 'text-transparent')}
          />
          {state.agentActive && <span className="shimmer shrink-0 text-[11px]">Agent is browsing</span>}
        </div>
        <button type="button" title={commenting ? 'Cancel commenting' : designing ? 'Leave design mode' : 'Comment on the page: click an element or drag an area'} disabled={!hasPage} onClick={toggleComment} className={cn('flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12.5px] transition-colors hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-40', commenting || designing ? 'bg-active text-fg' : 'text-muted')}>
          <MessageSquarePlus size={14} />
          Comment
        </button>
        </>}
        {/* Notes collected on the page: send them all now, or open a box to add a message first. */}
        {pendingComments > 0 && (
          <div ref={editsAnchor} className="mx-1 flex h-7 shrink-0 items-center rounded-full bg-[var(--comment)] text-white">
            <button type="button" title="Send the collected notes" onClick={() => requestSend()} className="flex h-full items-center gap-1.5 pl-1 pr-2.5 text-[12.5px] font-medium">
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-white/25 px-1 text-[11px] tabular-nums">{pendingComments}</span>
              Send
            </button>
            <span className="h-4 w-px bg-white/35" />
            <button type="button" title="Show the collected edits" aria-label="Show the collected edits" aria-expanded={editsOpen} onClick={() => setEditsOpen((open) => !open)} className="flex h-full w-7 items-center justify-center">
              <ChevronDown size={13} />
            </button>
          </div>
        )}
        {!marking && <span className="mx-1 h-4 w-px shrink-0 bg-line-strong" />}
        <Popover open={editsOpen && pendingComments > 0} onClose={() => setEditsOpen(false)} anchor={editsAnchor} placement="bottom-end" className="w-[300px] p-1.5">
          <EditsList onDone={() => setEditsOpen(false)} />
        </Popover>
        <IconButton label={responsive ? 'Exit responsive mode' : 'Responsive mode: drag the page edges to resize it'} active={!!responsive} disabled={!hasPage} onClick={() => setResponsive(responsive ? null : { width: 390, height: 844 })}>
          <Scaling size={13.5} />
        </IconButton>
        <IconButton label="Open in default browser" disabled={!/^https?:/.test(state.url)} onClick={() => void window.galaxy.files.openExternal(state.url)}>
          <ExternalLink size={13.5} />
        </IconButton>
      </div>
      {responsive && (
        <div className="flex h-8 shrink-0 items-center justify-center gap-1.5 border-b border-line text-[11.5px] text-muted">
          <Dropdown<string>
            label="Device size"
            value={RESPONSIVE_SIZES.find((size) => size.width === responsive.width && size.height === responsive.height)?.label ?? 'Custom'}
            options={[...RESPONSIVE_SIZES.map((size) => ({ value: size.label, label: size.label, hint: `${size.width}×${size.height}` })), { value: 'Custom', label: 'Custom' }]}
            onChange={(value) => { const size = RESPONSIVE_SIZES.find((entry) => entry.label === value); if (size) setResponsive({ width: size.width, height: size.height }) }}
          />
          <SizeInput value={responsive.width} onChange={(width) => setResponsive({ ...responsive, width })} label="Width" />
          <span>×</span>
          <SizeInput value={responsive.height} onChange={(height) => setResponsive({ ...responsive, height })} label="Height" />
          <span className="tabular-nums text-subtle">{Math.round(scale * 100)}%</span>
        </div>
      )}
      <div ref={stage} className={cn('relative min-h-0 flex-1', responsive && 'flex items-center justify-center bg-inset')}>
        <div ref={host} className={cn('relative overflow-hidden', !responsive && 'h-full w-full')} style={responsive ? { width: Math.round(responsive.width * scale), height: Math.round(responsive.height * scale) } : undefined}>
          {(picked?.frame ?? frame) && hasPage && <img src={picked?.frame ?? frame ?? ''} alt="" draggable={false} className="h-full w-full" />}
          {designing && hasPage && <BrowserDesign frame={designing} url={state.url} title={state.title} onClose={() => setDesigning(null)} onPickElement={() => { setDesigning(null); startPick() }} />}
          {picked && <PageMarkup key={`${picked.pick.rect.x}:${picked.pick.rect.y}:${picked.frame.length}`} pins={pins} pick={picked.pick} frame={picked.frame} tool={tool} onClose={() => setPicked(null)} onNext={() => { setPicked(null); startPick() }} />}
          {!hasPage && (
            <BlankBrowser tabId={tabId} />
          )}
        </div>
        {responsive && (
          <div className="pointer-events-none absolute" style={{ width: Math.round(responsive.width * scale) + 2 * RESPONSIVE_HANDLE, height: Math.round(responsive.height * scale) + 2 * RESPONSIVE_HANDLE }}>
            <div onPointerDown={dragEdge('right')} title="Drag to change the width" className="pointer-events-auto absolute right-0 top-1/2 flex h-10 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded bg-line-strong hover:bg-fg/40" style={{ width: RESPONSIVE_HANDLE - 4 }} />
            <div onPointerDown={dragEdge('bottom')} title="Drag to change the height" className="pointer-events-auto absolute bottom-0 left-1/2 w-10 -translate-x-1/2 cursor-ns-resize rounded bg-line-strong hover:bg-fg/40" style={{ height: RESPONSIVE_HANDLE - 4 }} />
            <div onPointerDown={dragEdge('corner')} title="Drag to resize" className="pointer-events-auto absolute bottom-0 right-0 cursor-nwse-resize rounded bg-line-strong hover:bg-fg/40" style={{ width: RESPONSIVE_HANDLE - 4, height: RESPONSIVE_HANDLE - 4 }} />
          </div>
        )}
      </div>
    </div>
  )
}

// Files

const LINE_HEIGHT = 19

function SourceView({ content, path, line }: { content: string; path: string; line?: number }): ReactNode {
  const scroller = useRef<HTMLDivElement>(null)
  const language = languageForPath(path)
  const lines = useMemo(() => content.replace(/\n$/, '').split('\n'), [content])
  const html = useMemo(() => {
    if (!language || !hljs.getLanguage(language) || content.length > 400_000) return null
    try {
      return hljs.highlight(content, { language, ignoreIllegals: true }).value
    } catch {
      return null
    }
  }, [content, language])
  const width = String(lines.length).length

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    el.scrollTop = line ? Math.max(0, (line - 1) * LINE_HEIGHT - el.clientHeight / 3) : 0
  }, [line, path])

  return (
    <div ref={scroller} className="selectable h-full overflow-auto font-mono text-[12px]" style={{ lineHeight: `${LINE_HEIGHT}px` }}>
      <div className="relative flex min-w-max py-2">
        {line && line <= lines.length && (
          <div className="pointer-events-none absolute inset-x-0 bg-warn/15" style={{ top: 8 + (line - 1) * LINE_HEIGHT, height: LINE_HEIGHT }} />
        )}
        <div className="sticky left-0 z-10 shrink-0 select-none bg-bg pl-3 pr-3 text-right text-subtle" style={{ width: `calc(${width}ch + 24px)` }}>
          {lines.map((_, index) => (
            <div key={index} className={cn(index + 1 === line && 'text-fg')}>
              {index + 1}
            </div>
          ))}
        </div>
        <pre className="relative pr-6">{html !== null ? <code dangerouslySetInnerHTML={{ __html: html }} /> : <code>{content}</code>}</pre>
      </div>
    </div>
  )
}

function FilePane({ file, visible, root }: { file: OpenFile; visible: boolean; root: string | null }): ReactNode {
  const homeDir = useStore((s) => s.homeDir)
  const [view, setView] = useState<FileView | null>(null)
  const [mode, setMode] = useState<'preview' | 'source'>('preview')
  const [reload, setReload] = useState(0)
  const [dirty, setDirty] = useState(false)
  const savedText = useRef('')
  const liveText = useRef('')
  const [completing, setCompleting] = useState(false)
  const [codeSelection, setCodeSelection] = useState<SelectionPoint | null>(null)

  // Reload when the agent finishes an edit to this file.
  const editStamp = useStore((s) => {
    const items = s.activeChatId ? s.items[s.activeChatId] : undefined
    if (!items) return 0
    let count = 0
    for (const item of items) {
      if (item.kind === 'tool' && item.status === 'done' && item.meta?.diffs?.some((d) => d.path === file.path)) count++
    }
    return count
  })

  const shownPath = useRef(file.path)
  useEffect(() => {
    let cancelled = false
    // A reload of the same file keeps the editor mounted, so unsaved edits survive it.
    if (shownPath.current !== file.path) {
      shownPath.current = file.path
      setView(null)
      setDirty(false)
    }
    void window.galaxy.files.read(file.path).then((result) => {
      if (cancelled) return
      setView(result)
      savedText.current = liveText.current = result.content ?? ''
    })
    return () => {
      cancelled = true
    }
  }, [file.path, file.nonce, reload, editStamp])

  const editLive = (text: string): void => {
    liveText.current = text
    setDirty(text !== savedText.current)
    // Source view opens from this too, so unsaved edits carry over.
    setView((current) => (current ? { ...current, content: text } : current))
  }
  const savedLive = (text: string): void => {
    savedText.current = text
    setDirty(liveText.current !== text)
  }
  const saveLive = (text: string): void => {
    liveText.current = text
    window.galaxy.files.write(file.path, text).then(() => savedLive(text)).catch((error: unknown) => useStore.getState().notify(String(error), 'error'))
  }

  const isMarkdown = /\.(md|mdx|markdown)$/i.test(file.path)
  /** A file in the chat's artifacts folder: shown by its name, with its own set of buttons. */
  const artifact = !!artifactTitle(file.path)
  const [commenting, setCommenting] = useState<{ x: number; y: number } | null>(null)
  const [sending, setSending] = useState<{ x: number; y: number } | null>(null)
  const isSvg = view?.mime === 'image/svg+xml'
  /** A background process's output: shown read-only and kept current while it runs. */
  const processLog = /[/\\]galaxy-code[/\\]bg-[^/\\]+\.log$/.test(file.path)
  useEffect(() => {
    if (!processLog) return
    const timer = window.setInterval(() => setReload((n) => n + 1), 1500)
    return () => window.clearInterval(timer)
  }, [processLog])
  /** The agent's task list: shown as it is, never editable here. */
  const tasksFile = isTasksArtifact(file.path)
  /** A document the agent wrote: its front matter is hidden, and `user-editable: false` makes it read-only. */
  const document = isDocumentArtifact(file.path) && view?.kind === 'text'
  /** The plan from Plan mode: its front matter is hidden too, and its header leads to Build. */
  const planFile = PLAN_FILE.test(file.path) && view?.kind === 'text'
  const front = document || planFile ? parseFrontMatter(view?.content ?? '') : null
  const projectName = useStore((s) => s.projects.find((project) => project.id === s.chats[s.activeChatId ?? '']?.projectId)?.name ?? null)
  const locked = document && !userEditable(view?.content ?? '')
  /** A Visual View: an HTML page the agent wrote, shown in the app's Chromium view. Its name comes from the galaxy-artifact-name meta tag. */
  const visual = isVisualArtifact(file.path) && view?.kind === 'text'
  const visualName = visual ? visualViewName(view?.content ?? '') : null
  /** Continuous Comment on a Visual View: picking goes on, one comment after another, until it is turned off. */
  const [picking, setPicking] = useState(false)
  const hasPreview = (isMarkdown || isSvg || visual) && !tasksFile && !locked
  // The document's or Visual View's name is its tab title.
  useEffect(() => {
    const name = front?.meta.name || visualName
    if (name) useStore.getState().updatePanelTab(file.path, { customTitle: name })
  }, [front?.meta.name, visualName, file.path])

  return (
    <div className={cn('flex h-full flex-col', !visible && 'hidden')}>
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line pl-3 pr-2">
        {planFile ? (
          <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-muted">
            {projectName && <><span className="shrink-0">{projectName}</span><ChevronRight size={12} className="shrink-0 text-subtle" /></>}
            <span className="shrink-0">Plans</span>
            <ChevronRight size={12} className="shrink-0 text-subtle" />
            <span className="min-w-0 truncate text-fg">{planInfo(view?.content ?? '').name}</span>
          </span>
        ) : artifact ? (
          <span className="min-w-0 truncate text-[12.5px] font-medium text-fg">{front?.meta.name || visualName || artifactTitle(file.path)}</span>
        ) : (
          <span className="min-w-0 truncate font-mono text-[11.5px] text-muted" title={file.path}>
            {relativeTo(root, file.path, homeDir)}
          </span>
        )}
        {completing && (
          <span className="flex shrink-0 items-center px-1 text-subtle" title="Generating a suggestion">
            <Spinner size={11} />
          </span>
        )}
        {dirty && <span className="shrink-0 px-1 text-[11px] text-muted" title="Unsaved changes. Press Ctrl+S to save.">Edited</span>}
        <span className="flex-1" />
        {!planFile && view && view.kind !== 'missing' && <span className="shrink-0 px-1 text-[11px] text-subtle">{formatBytes(view.size)}</span>}
        {!planFile && hasPreview && view?.content !== undefined && (
          <Segmented<'preview' | 'source'>
            size="sm"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'preview', label: <Eye size={12} />, title: 'Preview' },
              { value: 'source', label: <Code size={12} />, title: 'Source' }
            ]}
          />
        )}
        {!planFile && view?.content !== undefined && <CopyButton text={view.content} label="Copy contents" />}
        {!planFile && <IconButton label="Reload" size="sm" onClick={() => setReload((n) => n + 1)}>
          <RotateCw size={12.5} />
        </IconButton>}
        {planFile ? null : artifact ? (
          <>
            <IconButton label="Save a copy" size="sm" onClick={() => void window.galaxy.files.saveCopy(file.path, basename(file.path)).then((saved) => { if (saved) useStore.getState().notify(`Saved a copy to ${saved}`, 'info') }).catch((error: unknown) => useStore.getState().notify(String(error), 'error'))}>
              <Download size={13} />
            </IconButton>
            <IconButton label={visual && mode === 'preview' ? (picking ? 'Stop Continuous Comment' : 'Continuous Comment: click an element or drag an area, again and again') : 'Comment: add a note to send with your next message'} size="sm" active={visual && mode === 'preview' ? picking : !!commenting} onClick={(event) => { if (visual && mode === 'preview') { setPicking(!picking); return } const box = event.currentTarget.getBoundingClientRect(); setCommenting((current) => current ? null : { x: box.right - 300, y: box.bottom + 6 }) }}>
              <MessageSquarePlus size={13} />
            </IconButton>
          </>
        ) : (
          <>
            <IconButton label="Show in folder" size="sm" onClick={() => void window.galaxy.files.reveal(file.path)}>
              <FolderOpen size={13} />
            </IconButton>
            <IconButton label="Open with default app" size="sm" onClick={() => void window.galaxy.files.openExternal(file.path)}>
              <ExternalLink size={13} />
            </IconButton>
          </>
        )}
        {artifact && !planFile && (
          <Button size="sm" className="ml-0.5" title="Write the message and send it with your comments" onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setSending((current) => current ? null : { x: box.right - 300, y: box.bottom + 6 }) }}>
            Comment
          </Button>
        )}
        {sending && <CommentBox send x={sending.x} y={sending.y} title="Message" onClose={() => setSending(null)} onSubmit={(note) => { const state = useStore.getState(); const key = state.activeChatId ?? 'new'; const current = state.composerText[key] ?? ''; state.setComposerText(key, current ? `${current.replace(/\s+$/, '')}\n${note.trim()}` : note.trim()) }} />}
        {commenting && <CommentBox x={commenting.x} y={commenting.y} title={`Comment on ${front?.meta.name || visualName || artifactTitle(file.path)}`} onClose={() => setCommenting(null)} onSubmit={(note) => addComment({ source: front?.meta.name || visualName || artifactTitle(file.path) || basename(file.path), note })} />}
        {planFile && <span className="plan-model flex min-w-0 items-center"><ModelPicker /></span>}
        {planFile && <span className={cn('ml-1', dirty && 'pointer-events-none opacity-50')} title={dirty ? 'Save the plan before building' : undefined}><BuildButton path={file.path} root={root} size="sm" openable={false} square /></span>}
      </div>
      <div className="min-h-0 flex-1">
        {!view ? (
          <div className="flex h-full items-center justify-center"><Spinner className="text-subtle" /></div>
        ) : view.kind === 'missing' ? (
          <Placeholder icon={<FileQuestion size={22} />} title="File not found" detail="It may have been moved or deleted." />
        ) : view.kind === 'binary' ? (
          <Placeholder icon={<FileText size={22} />} title="No preview for this file" detail="Open it with its default app instead." />
        ) : view.kind === 'image' && !(isSvg && mode === 'source') ? (
          <div className="flex h-full items-center justify-center overflow-auto p-6" style={{ background: 'repeating-conic-gradient(var(--bg-hover) 0% 25%, transparent 0% 50%) 50% / 18px 18px' }}>
            <CommentableImage src={view.dataUrl ?? ''} source={artifactTitle(file.path) ?? view.name} alt={view.name} className="rounded shadow-pop" />
          </div>
        ) : visual && mode === 'preview' && !view.truncated ? (
          <VisualViewBody path={file.path} name={visualName ?? 'Visual View'} visible={visible} reloadKey={`${file.nonce}:${reload}`} picking={picking} onPickingChange={setPicking} covered={!!sending || !!commenting} />
        ) : tasksFile && view.kind === 'text' ? (
          <SelectionComment source={artifactTitle(file.path) ?? basename(file.path)} content={view.content} className="h-full overflow-y-auto px-6 py-5">
            <div className="space-y-2">
              {parseTaskMarkdown(view.content ?? '').map((task, index) => (
                <div key={index} className="flex items-start gap-2.5 text-[13.5px] leading-[1.5]" style={{ paddingLeft: (task.depth ?? 0) * 20 }}>
                  <TaskMark status={task.status} className="mt-[3px]" />
                  <span className={cn('selectable min-w-0', task.status === 'completed' ? 'text-subtle line-through decoration-line-strong' : task.status === 'in_progress' ? 'font-medium text-fg' : 'text-muted')}>{task.content}</span>
                </div>
              ))}
            </div>
          </SelectionComment>
        ) : document && locked ? (
          <SelectionComment source={front?.meta.name || basename(file.path)} content={front?.body} className="h-full overflow-y-auto px-6 py-5">
            <Markdown text={front?.body ?? ''} root={file.path.slice(0, file.path.lastIndexOf('/'))} html />
          </SelectionComment>
        ) : isMarkdown && mode === 'preview' && view.kind === 'text' && !view.truncated ? (
          <SelectionComment source={front?.meta.name || artifactTitle(file.path) || basename(file.path)} content={front ? front.body : view.content ?? ''} className="flex h-full flex-col">
            <LiveMarkdown key={`${file.path}:${file.nonce}:${reload}:${editStamp}`} initial={front ? front.body : view.content ?? ''} onChange={(text) => editLive((front?.raw ?? '') + text)} onSave={(text) => saveLive((front?.raw ?? '') + text)} />
          </SelectionComment>
        ) : isMarkdown && mode === 'preview' ? (
          <SelectionComment source={artifactTitle(file.path) || basename(file.path)} content={view.content} className="h-full overflow-y-auto px-6 py-5">
            <Markdown text={view.content ?? ''} root={file.path.slice(0, file.path.lastIndexOf('/'))} html />
          </SelectionComment>
        ) : visual ? (
          // A Visual View is the agent's page: its source can be read and copied here but not edited.
          <SelectionComment source={visualName ?? 'Visual View'} content={view.content} className="h-full"><SourceView content={view.content ?? ''} path={file.path} line={file.line} /></SelectionComment>
        ) : processLog && view.kind === 'text' ? (
          <SelectionComment source={relativeTo(root, file.path, homeDir)} content={view.content} className="h-full"><SourceView content={view.content ?? ''} path={file.path} line={file.line} /></SelectionComment>
        ) : view.kind === 'text' && !view.truncated ? (
          <CodeEditor onSelect={(selection) => setCodeSelection(selection)} path={file.path} initial={view.content ?? ''} line={file.line} onDirtyChange={isMarkdown ? undefined : setDirty} onTextChange={isMarkdown ? editLive : undefined} onSaved={isMarkdown ? savedLive : undefined} onCompletingChange={setCompleting} />
        ) : (
          <SelectionComment source={relativeTo(root, file.path, homeDir)} content={view.content} className="h-full"><SourceView content={view.content ?? ''} path={file.path} line={file.line} /></SelectionComment>
        )}
        {codeSelection && <CommentFloat key={`${codeSelection.x}:${codeSelection.y}:${codeSelection.quote.length}`} point={codeSelection} source={relativeTo(root, file.path, homeDir)} onClose={() => setCodeSelection(null)} />}
        {view?.truncated && <div className="border-t border-line px-3 py-1 text-[11px] text-subtle">Showing the first 1.5 MB of this file.</div>}
      </div>
    </div>
  )
}

function Placeholder({ icon, title, detail }: { icon: ReactNode; title: string; detail: string }): ReactNode {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-subtle">
      {icon}
      <div className="text-[13px] text-muted">{title}</div>
      <div className="text-[12px]">{detail}</div>
    </div>
  )
}

type WorkspaceTab = Extract<PanelTab, { cwd: string }>

function TerminalPane({ tab, visible }: { tab: WorkspaceTab; visible: boolean }): ReactNode {
  const output = useStore((s) => s.terminalOutput[tab.id])
  const notify = useStore((s) => s.notify)
  const host = useRef<HTMLDivElement>(null)
  const terminal = useRef<Terminal | null>(null)
  const fitAddon = useRef<FitAddon | null>(null)
  const showBrowser = useStore((s) => s.showBrowser)
  const inlineModelId = useStore((s) => s.settings.inlineModelId)
  const updateSettings = useStore((s) => s.updateSettings)
  const [ask, setAsk] = useState<{ instruction: string; busy: boolean; error: string } | null>(null)
  const [answer, setAnswer] = useState<{ requestId: string; text: string; done: boolean } | null>(null)
  const queueMention = useStore((s) => s.queueMention)
  const [selection, setSelection] = useState('')
  const addSelection = useRef<() => void>(() => {})
  addSelection.current = () => {
    const text = terminal.current?.getSelection() ?? ''
    if (!text.trim()) return
    const lines = text.replace(/\n$/, '').split('\n').length
    queueMention({ kind: 'terminal', name: `${tab.customTitle || tab.title} (${lines} ${lines === 1 ? 'line' : 'lines'})`, tabId: tab.id, cwd: tab.cwd, selection: text })
    terminal.current?.clearSelection()
  }
  const openAsk = useRef<() => void>(() => {})
  const stoppedAsk = useRef<string | null>(null)
  openAsk.current = () => {
    if (!output?.exited) setAsk((current) => current ?? { instruction: '', busy: false, error: '' })
  }
  const accounts = useStore((s) => s.settings.accounts)
  const removedAccounts = useStore((s) => s.settings.removedAccounts)
  const acpEnabled = useStore((s) => s.settings.acpEnabled)
  const modelId = usableUtilityModels(InlineModel, accounts, unavailableAccounts({ acpEnabled, removedAccounts })).some((m) => m.ID === inlineModelId) ? (inlineModelId as string) : InlineModel[0].ID

  const generate = async (): Promise<void> => {
    if (!ask || !ask.instruction.trim() || ask.busy) return
    const requestId = crypto.randomUUID()
    setAsk({ ...ask, busy: true, error: '' })
    setAnswer({ requestId, text: '', done: false })
    const stop = window.galaxy.onUiEvent((event) => {
      if (event.type === 'inline-edit-delta' && event.requestId === requestId) setAnswer((current) => (current?.requestId === requestId ? { ...current, text: event.text } : current))
    })
    try {
      // The end of the output, without color codes, tells the model what just happened.
      const recent = (useStore.getState().terminalOutput[tab.id]?.text ?? '').slice(-6000).replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07]*\x07/g, '')
      const command = await window.galaxy.editor.terminalCommand({ instruction: ask.instruction.trim(), cwd: tab.cwd, output: recent, modelId, requestId })
      setAnswer((current) => (current?.requestId === requestId ? { ...current, text: command, done: true } : current))
      setAsk((current) => (current ? { ...current, busy: false } : current))
    } catch (error) {
      if (stoppedAsk.current === requestId) return
      setAnswer((current) => (current?.requestId === requestId ? null : current))
      setAsk((current) => (current ? { ...current, busy: false, error: String(error instanceof Error ? error.message : error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') } : current))
    } finally {
      stop()
    }
  }

  const closeAsk = (): void => {
    if (answer && !answer.done) {
      stoppedAsk.current = answer.requestId
      void window.galaxy.editor.cancelInlineEdit(answer.requestId)
    }
    setAnswer(null)
    setAsk(null)
    terminal.current?.focus()
  }

  /** Types the command at the prompt without running it; Enter in the terminal runs it. */
  const insertCommand = (): void => {
    if (!answer?.done || !answer.text) return
    void window.galaxy.terminal.write(tab.id, answer.text).catch((error) => notify(String(error), 'error'))
    setAnswer(null)
    setAsk(null)
    terminal.current?.focus()
  }

  useEffect(() => {
    if (!host.current) return
    const term = new Terminal({
      cursorBlink: true, cursorStyle: 'bar', cursorWidth: 2, cursorInactiveStyle: 'bar', fontSize: 12, fontFamily: 'Menlo, Monaco, monospace',
      scrollback: 10000, allowProposedApi: false
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    // Cmd+click (Ctrl+click elsewhere) opens a link in the built-in browser.
    term.loadAddon(
      new WebLinksAddon((event, uri) => {
        if (!(event.metaKey || event.ctrlKey)) return
        const tabId = `terminal-link:${crypto.randomUUID()}`
        showBrowser(tabId)
        void window.galaxy.browser.navigate(uri, tabId).catch((error) => notify(String(error), 'error'))
      })
    )
    // Cmd+I asks for a command. Ctrl+I stays Tab for the shell on macOS.
    const mac = navigator.platform.toLowerCase().includes('mac')
    term.attachCustomKeyEventHandler((event) => {
      if (event.type === 'keydown' && event.key.toLowerCase() === 'i' && (mac ? event.metaKey : event.ctrlKey && event.shiftKey)) {
        event.preventDefault()
        openAsk.current()
        return false
      }
      // Cmd+L adds the selected text to the chat. Ctrl+L still clears the screen in the shell.
      if (event.type === 'keydown' && event.key.toLowerCase() === 'l' && (mac ? event.metaKey : event.ctrlKey && event.shiftKey) && term.hasSelection()) {
        event.preventDefault()
        addSelection.current()
        return false
      }
      return true
    })
    const selected = term.onSelectionChange(() => setSelection(term.getSelection()))
    term.open(host.current)
    terminal.current = term
    fitAddon.current = fit
    const initial = useStore.getState().terminalOutput[tab.id]
    if (initial?.text) term.write(initial.text)
    term.options.disableStdin = initial?.exited ?? false
    const unsubscribe = window.galaxy.onUiEvent((event) => {
      if (event.type !== 'terminal-output' || event.tabId !== tab.id) return
      term.write(event.text)
      if (event.exited) term.options.disableStdin = true
    })
    const input = term.onData((data) => {
      void window.galaxy.terminal.write(tab.id, data).catch((error) => notify(String(error), 'error'))
    })
    const resize = term.onResize(({ cols, rows }) => {
      void window.galaxy.terminal.resize(tab.id, cols, rows).catch((error) => notify(String(error), 'error'))
    })
    const update = (): void => {
      const light = document.documentElement.dataset.theme === 'light'
      // The padding around the canvas takes the same color, so the terminal reads as one surface.
      if (host.current) host.current.style.background = light ? '#ffffff' : '#1a1a1a'
      term.options.theme = {
        background: light ? '#ffffff' : '#1a1a1a',
        foreground: light ? '#26251e' : '#e7e7e5',
        cursor: light ? '#26251e' : '#e7e7e5',
        selectionBackground: light ? '#b8d6f5' : '#354b66'
      }
      if (host.current?.clientWidth && host.current.clientHeight) fit.fit()
    }
    const observer = new ResizeObserver(update)
    observer.observe(host.current)
    const themeObserver = new MutationObserver(update)
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    update()
    return () => {
      unsubscribe()
      observer.disconnect()
      themeObserver.disconnect()
      input.dispose()
      resize.dispose()
      selected.dispose()
      term.dispose()
      terminal.current = null
      fitAddon.current = null
    }
  }, [tab.id, notify, showBrowser, queueMention])
  useEffect(() => {
    if (!visible) return
    const frame = requestAnimationFrame(() => {
      fitAddon.current?.fit()
      terminal.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [visible])
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted" title={tab.cwd}>{tab.cwd}</span>
        <CopyButton text={output?.text ?? ''} label="Copy terminal output" />
        <button type="button" disabled={output?.exited} onClick={() => void window.galaxy.terminal.interrupt(tab.id).catch((error) => notify(String(error), 'error'))} className="rounded-md px-2 py-1 text-[11px] text-muted hover:bg-hover disabled:opacity-40">Interrupt</button>
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={host} aria-label="Live terminal" className="h-full overflow-hidden p-3" />
        {selection.trim() && (
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => addSelection.current()}
            className="absolute right-3 top-2 z-10 flex h-6.5 items-center gap-1.5 rounded-md border border-line-strong bg-elev px-2 text-[12px] text-fg shadow-pop hover:bg-hover"
          >
            Add to Chat <span className="text-[11px] text-subtle">{navigator.platform.toLowerCase().includes('mac') ? '⌘L' : 'Ctrl+Shift+L'}</span>
          </button>
        )}
        {ask && (
          <InlineEditBox
            bottom={12}
            placeholder="Describe a command to run"
            preview={answer ? answer.text : undefined}
            proposal={answer}
            onApprove={insertCommand}
            onStop={() => {
              if (answer) {
                stoppedAsk.current = answer.requestId
                void window.galaxy.editor.cancelInlineEdit(answer.requestId)
              }
              setAnswer(null)
              setAsk({ ...ask, busy: false, error: '' })
            }}
            state={ask}
            modelId={modelId}
            onModel={(id) => void updateSettings({ inlineModelId: id })}
            onChange={(instruction) => setAsk({ ...ask, instruction })}
            onSubmit={() => void generate()}
            onClose={closeAsk}
          />
        )}
      </div>
    </div>
  )
}

type ReviewMode = 'last-turn' | 'branch' | 'uncommitted' | 'unstaged' | 'staged' | 'commit'

const REVIEW_MODES: DropdownOption<ReviewMode>[] = [
  { value: 'last-turn', label: 'Last turn', icon: <MessageSquareDiff size={13.5} /> },
  { value: 'uncommitted', label: 'Uncommitted', icon: <FileDiffIcon size={13.5} /> },
  { value: 'unstaged', label: 'Unstaged', icon: <SquareDashed size={13.5} /> },
  { value: 'staged', label: 'Staged', icon: <SquareCheck size={13.5} /> },
  { value: 'commit', label: 'Commit…', icon: <GitCommitHorizontal size={13.5} /> }
]

/** A worktree chat's branch against its base: where it stands, and the actions that land it. */
function WorktreeBar({ chatId, status, running, onChanged }: { chatId: string; status: WorktreeStatus; running: boolean; onChanged(): void }): ReactNode {
  const [busy, setBusy] = useState<WorktreeMergeStrategy | 'update' | null>(null)
  const [menu, setMenu] = useState(false)
  const [conflicts, setConflicts] = useState<string[]>([])
  const anchor = useRef<HTMLDivElement>(null)
  const { branch, baseBranch: base, ahead, behind, dirty, projectBranch } = status
  const run = async (action: WorktreeMergeStrategy | 'update'): Promise<void> => {
    setBusy(action)
    setConflicts([])
    const { notify } = useStore.getState()
    try {
      const result = action === 'update' ? await window.galaxy.worktree.update(chatId) : await window.galaxy.worktree.merge(chatId, action)
      if (result.merged) notify(action === 'update' ? `Updated from ${base}` : `Merged into ${base} (${result.hash})`, 'info')
      else setConflicts(result.conflicts)
      onChanged()
    } catch (error) {
      notify(cleanError(error), 'error')
      onChanged()
    } finally {
      setBusy(null)
    }
  }
  const askAgent = (): void => {
    const files = conflicts.join(', ')
    setConflicts([])
    void useStore.getState().send(`Merge ${base} into this branch and resolve the conflicts in ${files}. Commit the result.`, [], undefined, false, undefined, undefined, chatId)
  }
  const blocked = !base
    ? 'This worktree has no base branch.'
    : running ? 'Wait for the chat to finish.'
    : projectBranch !== base ? `The project folder is on ${projectBranch ?? 'a detached HEAD'}. Switch it to ${base} to merge.`
    : !ahead && !dirty ? `Nothing to merge into ${base}.`
    : undefined
  const facts = [ahead ? `${plural(ahead, 'commit')} ahead` : '', behind ? `${behind} behind` : '', dirty ? 'uncommitted changes' : ''].filter(Boolean)
  return (
    <div className="shrink-0 border-b border-line px-3 py-1.5 text-[12px]">
      <div className="flex min-h-7 items-center gap-2">
        <GitBranch size={13} className="shrink-0 text-subtle" />
        <span className="min-w-0 flex-1 truncate text-muted" title={`${branch} → ${base ?? '?'}`}>
          {branch} → {base ?? '?'}{facts.length ? ` · ${facts.join(' · ')}` : ' · up to date'}
        </span>
        {behind > 0 && (
          <Button size="sm" disabled={busy !== null || running} title={`Bring ${base}'s new commits into this branch.`} onClick={() => void run('update')}>
            {busy === 'update' ? <Spinner size={12} /> : <GitPullRequestArrow size={13} />} Update
          </Button>
        )}
        <div ref={anchor} className="flex shrink-0 items-center">
          <Button size="sm" variant="primary" disabled={busy !== null || !!blocked} title={blocked ?? `Merge ${branch} into ${base}, committing uncommitted changes first.`} onClick={() => void run('merge')} className="rounded-r-none">
            {busy === 'merge' || busy === 'squash' ? <Spinner size={12} /> : <GitMerge size={13} />} Merge
          </Button>
          <Button size="sm" variant="primary" aria-label="More merge actions" disabled={busy !== null || !!blocked} onClick={() => setMenu((open) => !open)} className="w-4 rounded-l-none border-l border-white/20 px-0!">
            <ChevronDown size={12} />
          </Button>
          <Popover open={menu} onClose={() => setMenu(false)} anchor={anchor} placement="bottom-end" className="w-48 p-1">
            <MenuItem icon={<GitMerge size={13} />} label="Squash and merge" onClick={() => { setMenu(false); void run('squash') }} />
          </Popover>
        </div>
      </div>
      {conflicts.length > 0 && (
        <div role="alert" className="mt-1.5 flex items-start gap-2 rounded-lg bg-inset px-2.5 py-2">
          <div className="min-w-0 flex-1 text-muted">
            <div>This conflicts with {base}, so nothing was changed.</div>
            <div className="mt-0.5 break-all font-mono text-[11.5px] text-subtle">{conflicts.join(', ')}</div>
          </div>
          <Button size="sm" disabled={running} onClick={askAgent}>Ask the agent to resolve</Button>
        </div>
      )}
    </div>
  )
}

function ReviewPane({ tab, visible }: { tab: WorkspaceTab; visible: boolean }): ReactNode {
  const chatId = useStore((s) => tab.chatId ?? s.activeChatId)
  const items = useStore((s) => chatId ? s.items[chatId] : undefined)
  const chatStatus = useStore((s) => chatId ? s.chats[chatId]?.status : undefined)
  const worktree = useStore((s) => chatId ? s.chats[chatId]?.worktree ?? null : null)
  const [worktreeStatus, setWorktreeStatus] = useState<WorktreeStatus | null>(null)
  const [git, setGit] = useState<{ isRepo: boolean; dirty: boolean; hasRemote: boolean } | null>(null)
  const [gitMenu, setGitMenu] = useState(false)
  // An action picked from the menu takes the main button until it finishes.
  const [chosen, setChosen] = useState<'commit' | 'commit-push' | 'push' | null>(null)
  const [committing, setCommitting] = useState<GitCommand | null>(null)
  const commitStarted = useRef(false)
  const gitMenuAnchor = useRef<HTMLDivElement>(null)
  const [mode, setMode] = useState<ReviewMode>(worktree?.baseBranch ? 'branch' : 'last-turn')
  const modes: DropdownOption<ReviewMode>[] = worktree?.baseBranch ? [{ value: 'branch', label: 'Branch', icon: <GitBranch size={13.5} />, title: `Everything this branch adds to ${worktree.baseBranch}` }, ...REVIEW_MODES] : REVIEW_MODES
  const [commits, setCommits] = useState<ReviewCommit[] | null>(null)
  const [commitError, setCommitError] = useState('')
  const [commit, setCommit] = useState('')
  const [review, setReview] = useState<Awaited<ReturnType<typeof window.galaxy.review.read>> | null>(null)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [isRepo, setIsRepo] = useState<boolean | null>(null)
  const [repoError, setRepoError] = useState('')
  const [initError, setInitError] = useState('')
  const [initializing, setInitializing] = useState(false)
  useEffect(() => {
    if (!visible || mode !== 'commit') return
    let cancelled = false
    setIsRepo(null)
    setRepoError('')
    setInitError('')
    void window.galaxy.review.status(tab.cwd).then((value) => {
      if (!cancelled) setIsRepo(value.isRepo)
    }).catch((error) => { if (!cancelled) setRepoError(cleanError(error)) })
    return () => { cancelled = true }
  }, [tab.cwd, visible, reload, tab.nonce, mode])
  // The Git buttons follow the folder, whichever view is picked, and recheck when the agent finishes a turn.
  useEffect(() => {
    if (!visible) return
    let cancelled = false
    void window.galaxy.review.state(tab.cwd).then((value) => { if (!cancelled) setGit(value) }).catch(() => { if (!cancelled) setGit(null) })
    return () => { cancelled = true }
  }, [tab.cwd, visible, reload, tab.nonce, chatStatus])
  useEffect(() => {
    if (!visible || !chatId || !worktree) {
      setWorktreeStatus(null)
      return
    }
    let cancelled = false
    void window.galaxy.worktree.status(chatId).then((value) => { if (!cancelled) setWorktreeStatus(value) }).catch(() => { if (!cancelled) setWorktreeStatus(null) })
    return () => { cancelled = true }
  }, [chatId, worktree, visible, reload, tab.nonce, chatStatus])
  // A commit is loading until the agent's turn for it ends.
  useEffect(() => {
    if (!committing) return
    if (chatStatus === 'running' || chatStatus === 'awaiting') commitStarted.current = true
    else if (commitStarted.current) {
      setCommitting(null)
      setChosen(null)
    }
  }, [committing, chatStatus])
  // Without a chat the command starts a new one.
  const askAgent = async (command: GitCommand): Promise<void> => {
    if (committing) return
    setCommitting(command)
    commitStarted.current = false
    if (isInstant(command)) {
      // No agent turn: loading ends when the commit or push does.
      await runGitCommand(command, chatId ?? null, tab.cwd)
      setCommitting(null)
      setChosen(null)
      setReload((value) => value + 1)
      return
    }
    await runGitCommand(command, chatId ?? null, tab.cwd).catch(() => {})
    // The message may not have started a turn, for example with no model chosen.
    setTimeout(() => {
      if (commitStarted.current) return
      setCommitting(null)
      setChosen(null)
    }, 5000)
  }
  const initialize = async (): Promise<void> => {
    if (initializing) return
    setInitializing(true)
    setInitError('')
    try {
      await window.galaxy.review.init(tab.cwd)
      setMode('uncommitted')
      setReload((value) => value + 1)
    } catch (error) {
      setInitError(cleanError(error))
    } finally {
      setInitializing(false)
    }
  }
  const diffs = useMemo(() => {
    const timeline = items ?? []
    const end = timeline.findLastIndex((item) => item.kind === 'turn' && !item.parentId)
    const previousTurn = end < 0 ? -1 : timeline.slice(0, end).findLastIndex((item) => item.kind === 'turn' && !item.parentId)
    // Use the agent's recorded diffs from its last completed turn. A new
    // user message must not replace this review before the agent finishes.
    const turnItems = end < 0 ? timeline : timeline.slice(previousTurn + 1, end)
    const files = new Map<string, FileDiff>()
    for (const item of turnItems) {
      if (item.kind !== 'tool' || item.status !== 'done' || item.tool !== 'edit' && item.tool !== 'create') continue
      for (const diff of item.meta?.diffs ?? []) {
        if (!isReviewTextDiff(diff)) continue
        files.set(diff.path, diff)
      }
    }
    return [...files.values()]
  }, [items])
  useEffect(() => {
    if (!visible || mode !== 'commit') return
    let cancelled = false
    setCommits(null)
    setCommitError('')
    void window.galaxy.review.commits(tab.cwd).then((list) => {
      if (cancelled) return
      setCommits(list)
      setCommit((selected) => list.some((entry) => entry.hash === selected) ? selected : list[0]?.hash ?? '')
    }).catch((error) => { if (!cancelled) setCommitError(cleanError(error)) })
    return () => { cancelled = true }
  }, [tab.cwd, visible, mode, reload, tab.nonce])
  useEffect(() => {
    if (!visible || mode === 'last-turn' || mode === 'commit' && !commit) return
    let cancelled = false
    setIsRepo(null)
    setRepoError('')
    setInitError('')
    setReview(null)
    setError('')
    void window.galaxy.review.read(tab.cwd, { mode, ...(mode === 'commit' ? { commit } : {}), ...(mode === 'branch' ? { base: worktree?.baseBranch ?? '' } : {}) }).then((value) => {
      if (!cancelled) {
        setReview(value)
        setIsRepo(value.isRepo)
      }
    }).catch((error) => { if (!cancelled) setError(cleanError(error)) })
    return () => { cancelled = true }
  }, [tab.cwd, visible, reload, tab.nonce, mode, commit, worktree?.baseBranch])
  // Main action: Commit & Push, Commit when there is no remote, Push once everything is committed.
  const gitBusy = committing !== null
  const gitActions = {
    'commit-push': { label: 'Commit & Push', icon: committing === 'commit-push' ? <Spinner size={12} /> : <GitCommitHorizontal size={13} />, run: () => void askAgent('commit-push') },
    commit: { label: 'Commit', icon: committing === 'commit' ? <Spinner size={12} /> : <GitCommitHorizontal size={13} />, run: () => void askAgent('commit') },
    push: { label: 'Push', icon: committing === 'push' ? <Spinner size={12} /> : <CloudUpload size={13} />, run: () => void askAgent('push') }
  }
  // Committing needs uncommitted changes, and pushing needs a remote.
  const gitDisabled = (action: keyof typeof gitActions): boolean =>
    action !== 'push' && !git?.dirty || action !== 'commit' && !git?.hasRemote || gitBusy
  // With nothing to commit and no remote, all three are off and Commit shows.
  const primaryAction: keyof typeof gitActions = chosen ?? committing ?? (git?.dirty ? (git.hasRemote ? 'commit-push' : 'commit') : git?.hasRemote ? 'push' : 'commit')
  const lastTurn = mode === 'last-turn'
  const displayError = lastTurn ? '' : repoError || (mode === 'commit' ? commitError : '') || error
  const needsRepository = !lastTurn && isRepo === false
  const noCommits = mode === 'commit' && commits?.length === 0
  const loading = !lastTurn && !displayError && !needsRepository && (
    isRepo === null || (mode === 'commit' && commits === null) || (!noCommits && !review)
  )
  const displayedDiffs = lastTurn ? diffs : review?.diffs ?? []
  const centered = !!displayError || needsRepository || loading || noCommits || displayedDiffs.length === 0
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-line px-2.5">
        <Dropdown<ReviewMode> label="Review changes" value={mode} options={modes} onChange={setMode} className="shrink-0" />
        {displayedDiffs.length > 0 && <DiffStat added={displayedDiffs.reduce((sum, diff) => sum + diff.added, 0)} removed={displayedDiffs.reduce((sum, diff) => sum + diff.removed, 0)} />}
        <IconButton label="Refresh changes" onClick={() => setReload((value) => value + 1)}><RotateCw size={13} /></IconButton>
        {mode === 'commit' && isRepo === true && !!commits?.length && !commitError && (
          <Dropdown
            label="Select commit"
            value={commit}
            options={commits.map((entry) => ({ value: entry.hash, label: entry.subject, hint: entry.shortHash, title: `${entry.shortHash} · ${entry.subject} · ${entry.author}` }))}
            onChange={setCommit}
            className="w-0 flex-1"
            menuClassName="w-[360px]"
          />
        )}
        {git?.isRepo && (
          <div ref={gitMenuAnchor} className="ml-auto flex shrink-0 items-center">
            <Button size="sm" variant="primary" disabled={gitDisabled(primaryAction)} title={gitBusy || !gitDisabled(primaryAction) ? undefined : !git?.dirty ? 'There are no changes to commit.' : 'This repository has no remote.'} onClick={gitActions[primaryAction].run} className={cn('h-[22px]! gap-1! rounded-r-none rounded-l-md px-2! text-[12.5px]!', gitBusy && 'disabled:opacity-100!')}>{gitActions[primaryAction].icon} {gitActions[primaryAction].label}</Button>
            <Button size="sm" variant="primary" aria-label="More Git actions" onClick={() => setGitMenu((open) => !open)} className={cn('h-[22px]! w-4 rounded-l-none rounded-r-md border-l border-white/20 px-0!', gitDisabled(primaryAction) && !gitBusy && 'opacity-45')}><ChevronDown size={12} /></Button>
            <Popover open={gitMenu} onClose={() => setGitMenu(false)} anchor={gitMenuAnchor} placement="bottom-end" className="w-48 p-1">
              {(Object.keys(gitActions) as (keyof typeof gitActions)[]).filter((action) => action !== primaryAction).map((action) => (
                <MenuItem key={action} icon={gitActions[action].icon} label={gitActions[action].label} disabled={gitDisabled(action)} onClick={() => { setGitMenu(false); setChosen(action); gitActions[action].run() }} />
              ))}
            </Popover>
          </div>
        )}
      </div>
      {worktreeStatus && chatId && <WorktreeBar chatId={chatId} status={worktreeStatus} running={chatStatus === 'running' || chatStatus === 'awaiting'} onChanged={() => setReload((value) => value + 1)} />}
      <div className={cn('selectable min-h-0 flex-1 overflow-auto', centered && 'flex items-center justify-center px-4 py-3 text-center')}>
        {displayError ? <div role="alert" className="max-w-md whitespace-pre-wrap break-words text-[12px] text-danger">{displayError}</div>
          : needsRepository ? <div className="flex max-w-md flex-col items-center gap-3">
            <div className="text-[12px] text-subtle">This folder is not a Git repository.</div>
            {initError && <div role="alert" className="whitespace-pre-wrap break-words text-[12px] text-danger">{initError}</div>}
            <Button size="sm" disabled={initializing} onClick={() => void initialize()}>{initializing ? <><Spinner size={12} /> Initializing…</> : 'Initialize Repository'}</Button>
          </div>
          : loading ? <Spinner className="text-subtle" />
          : noCommits ? <div className="text-[12px] text-subtle">No commits yet.</div>
          : displayedDiffs.length ? displayedDiffs.map((diff) => <div key={diff.path} className="overflow-clip border-b border-line">
              <div className="sticky top-0 z-10 flex h-10 items-center gap-2 border-b border-line bg-bg px-3 text-[12.5px]">
                <FileIcon size={13} className="shrink-0 text-subtle" />
                <button type="button" onClick={() => useStore.getState().openFile(diff.path)} className="min-w-0 flex-1 truncate text-left hover:text-link" title={artifactTitle(diff.path) ? undefined : diff.path}>{relativeTo(tab.cwd, diff.path, '')}</button>
                {diff.created && <span className="text-[11px] text-ok">new</span>}
                {diff.deleted && <span className="text-[11px] text-danger">deleted</span>}
                <DiffStat added={diff.added} removed={diff.removed} />
              </div>
              <DiffView diff={diff} maxHeight={null} />
            </div>) : <div className="flex flex-col items-center">
              <div className="mb-3 flex h-6 w-6 items-center justify-center rounded-md border border-line text-subtle"><GitCompare size={12} /></div>
              <div className="text-[13px] font-medium text-fg">Nothing to review</div>
              <div className="mt-0.5 text-[12px] text-muted">{lastTurn ? 'Files the agent edits in a turn show up here.' : 'This view has no file changes.'}</div>
            </div>}
      </div>
    </div>
  )
}

/** A file cut or copied from a tab's menu, waiting for Paste. */
let fileClipboard: { projectId: string; path: string; relativePath: string; cut: boolean } | null = null
const REVEAL_LABEL = /Mac/i.test(navigator.platform) ? 'Reveal in Finder' : 'Show in Folder'

export function SidePanel({ root, covered }: { root: string | null; covered: boolean }): ReactNode {
  const tab = useStore((s) => s.panelTab)
  const newUi = useStore((s) => s.settings.newUi)
  const tabs = useStore((s) => s.panelTabs)
  const browserStates = useStore((s) => s.browserStates)
  const openFiles = useStore((s) => s.openFiles)
  const closeTab = useStore((s) => s.closePanelTab)
  const createTab = useStore((s) => s.createPanelTab)
  const setPanel = useStore((s) => s.setPanel)
  const updateTab = useStore((s) => s.updatePanelTab)
  const duplicateTab = useStore((s) => s.duplicatePanelTab)
  const reloadTab = useStore((s) => s.reloadPanelTab)
  const chats = useStore((s) => s.chats)
  const strip = useRef<HTMLDivElement>(null)
  const maximized = useStore((s) => s.panelMaximized)
  const sidebarOpen = useStore((s) => s.sidebarOpen)
  const chatTabActive = useStore((s) => s.chatTabActive)
  const activeChat = useStore((s) => (s.activeChatId ? s.chats[s.activeChatId] : undefined))
  const mainAgent = useStore((s) => s.mainAgent)
  const chatItems = useStore((s) => (s.activeChatId ? s.items[s.activeChatId] : undefined))
  // While maximized, each of the chat's subagents is a tab after the chat's own.
  const subagentTabs = useMemo(() => (chatItems ?? []).filter((item): item is ToolItem => item.kind === 'tool' && item.tool === 'agent' && !item.parentId), [chatItems])
  const reorderTab = useStore((s) => s.reorderPanelTab)
  // Dragging a tab, as in Cursor: the tab lifts with a shadow and follows the pointer, and the others slide aside to show where it lands.
  const [drag, setDrag] = useState<{ id: string; dx: number; to: number } | null>(null)
  const dragMoved = useRef(false)
  const dragGeometry = useRef<{ from: number; width: number; centers: number[]; min: number; max: number }>({ from: 0, width: 0, centers: [], min: 0, max: 0 })
  const startTabDrag = (event: ReactPointerEvent<HTMLDivElement>, id: string): void => {
    if (event.button !== 0 || renaming === id || (event.target as HTMLElement).closest('[aria-label^="Close"]')) return
    const nodes = [...(strip.current?.querySelectorAll<HTMLElement>('[data-tab-id]:not([data-tab-id="chat"])') ?? [])]
    const from = nodes.findIndex((node) => node.dataset.tabId === id)
    if (from < 0) return
    const boxes = nodes.map((node) => node.getBoundingClientRect())
    const gap = boxes[1] ? boxes[1].left - boxes[0].right : 2
    dragGeometry.current = { from, width: boxes[from].width + gap, centers: boxes.map((box) => box.left + box.width / 2), min: boxes[0].left - boxes[from].left, max: boxes[boxes.length - 1].right - boxes[from].right }
    const startX = event.clientX
    dragMoved.current = false
    let current: { id: string; dx: number; to: number } | null = null
    const move = (moveEvent: PointerEvent): void => {
      const raw = moveEvent.clientX - startX
      if (!dragMoved.current && Math.abs(raw) < 4) return
      dragMoved.current = true
      const { centers, min, max } = dragGeometry.current
      const dx = Math.max(min, Math.min(max, raw))
      const center = centers[from] + dx
      // Where it lands among the other tabs: before the first whose middle is right of the dragged tab's middle.
      const to = centers.filter((value, index) => index !== from && value < center).length
      current = { id, dx, to }
      setDrag(current)
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (current) {
        const others = tabs.filter((tab) => tab.id !== id)
        reorderTab(id, others[current.to]?.id ?? null)
      }
      setDrag(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  // `translate`, not `transform`: the tab-enter animation keeps holding `transform` after it ends.
  /** The dragged tab follows the pointer; the tabs it passes slide one slot the other way. */
  const tabShift = (id: string): CSSProperties => {
    if (!drag) return {}
    const { from, width } = dragGeometry.current
    if (id === drag.id) return { translate: `${drag.dx}px 0`, transition: 'none' }
    const index = tabs.findIndex((tab) => tab.id === id)
    const shift = from < drag.to && index > from && index <= drag.to ? -width : from > drag.to && index >= drag.to && index < from ? width : 0
    return { translate: `${shift}px 0`, transition: 'translate 150ms ease' }
  }
  const platform = useStore((s) => s.platform)
  // ⌘⇧Enter toggles the panel filling the window.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (covered || !(event.metaKey || event.ctrlKey) || !event.shiftKey || event.key !== 'Enter') return
      event.preventDefault()
      useStore.setState((s) => ({ panelMaximized: !s.panelMaximized }))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [covered])
  const contextAnchor = useRef<HTMLDivElement>(null)
  const [context, setContext] = useState<{ id: string; x: number; y: number } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  useEffect(() => { if (covered) { setContext(null); setRenaming(null) } }, [covered])
  const activeTab = tabs.some((entry) => entry.id === tab) ? tab : undefined
  useEffect(() => {
    const browserTabs = tabs.filter((entry) => entry.type === 'browser')
    const titles = Object.fromEntries(browserTabs.filter((entry) => entry.customTitle).map((entry) => [entry.id, entry.customTitle!]))
    void window.galaxy.browser.setTabOrder(browserTabs.map((entry) => entry.id), titles).catch(() => {})
  }, [tabs])
  const icons = { desktop: AppWindow, browser: Globe, file: FileText, files: FolderOpen, terminal: SquareTerminal, review: GitCompare, agent: PanelRight, side: MessagesSquare, artifacts: Layers }
  const contextTab = tabs.find((entry) => entry.id === context?.id)
  const titleFor = (entry: PanelTab): string => (entry.type === 'file' && (['Plan', 'Task'].includes(artifactTitle(entry.path) ?? '') || isScreenshotArtifact(entry.path)) ? artifactTitle(entry.path) : null) ?? entry.customTitle ?? (entry.type === 'browser' ? browserStates[entry.id]?.title || (browserStates[entry.id]?.url ? browserStates[entry.id].url : 'New tab') : entry.type === 'side' && chats[entry.chatId] && chats[entry.chatId].title !== 'New chat' ? chats[entry.chatId].title : entry.type === 'files' && entry.path ? entry.path.split('/').pop() ?? entry.title : entry.title)
  /** The file a tab shows: a file tab's own, or the one open in a Files tab. Project actions need it inside a project. */
  type TabFile = { tab: PanelTab; path: string; projectId: string | null; chatId: string | null; relativePath: string | null }
  const tabFile = (entry: PanelTab): TabFile | null => {
    const inside = (path: string, base: string | null | undefined): string | null => base && path.startsWith(`${base}/`) ? path.slice(base.length + 1) : null
    if (entry.type === 'files') return entry.path ? { tab: entry, path: entry.path, projectId: entry.projectId, chatId: entry.chatId, relativePath: inside(entry.path, entry.root) } : null
    if (entry.type !== 'file') return null
    const projectId = activeChat?.projectId ?? null
    return { tab: entry, path: entry.path, projectId, chatId: activeChat?.id ?? null, relativePath: projectId ? inside(entry.path, root) : null }
  }
  const fileError = (error: unknown): void => useStore.getState().notify(cleanError(error), 'error')
  /** Points the tab at a new path, or at none when the file is gone. A Files tab keeps its tree and reloads it. */
  const retarget = (file: TabFile, path: string | null): void => {
    if (file.tab.type === 'files') updateTab(file.tab.id, { path: path ?? undefined, nonce: (file.tab.nonce ?? 0) + 1 })
    else { closeTab(file.tab.id); if (path) useStore.getState().openFile(path) }
  }
  const renameFile = async (file: TabFile, name: string): Promise<void> => {
    if (!file.relativePath || !file.projectId) return
    try {
      const renamed = await window.galaxy.files.renameEntry(file.projectId, file.relativePath, name, file.chatId ?? undefined)
      if (renamed.path !== file.path) retarget(file, renamed.path)
    } catch (error) { fileError(error) }
  }
  const deleteFile = async (file: TabFile): Promise<void> => {
    if (!file.relativePath || !file.projectId) return
    try {
      await window.galaxy.files.trashEntry(file.projectId, file.relativePath, file.chatId ?? undefined)
      retarget(file, null)
      useStore.getState().notify(`Moved ${file.path.split('/').pop()} to the Trash.`)
    } catch (error) { fileError(error) }
  }
  /** Pastes the cut or copied file next to `file`. A cut file is moved: copied, then the original goes to the Trash. */
  const pasteFile = async (file: TabFile): Promise<void> => {
    const clip = fileClipboard
    if (!clip || file.relativePath === null || !file.projectId || clip.projectId !== file.projectId) return
    const folder = file.relativePath.includes('/') ? file.relativePath.slice(0, file.relativePath.lastIndexOf('/')) : ''
    try {
      const [copied] = await window.galaxy.files.copyEntries(file.projectId, [clip.relativePath], folder, file.chatId ?? undefined)
      if (clip.cut) {
        await window.galaxy.files.trashEntry(file.projectId, clip.relativePath, file.chatId ?? undefined)
        fileClipboard = null
        const old = tabs.find((item) => item.type === 'file' && item.path === clip.path)
        if (old) closeTab(old.id)
      }
      if (copied) {
        if (file.tab.type === 'files') updateTab(file.tab.id, { path: copied.path, nonce: (file.tab.nonce ?? 0) + 1 })
        else useStore.getState().openFile(copied.path)
      }
    } catch (error) { fileError(error) }
  }
  const copyText = (text: string): void => {
    void navigator.clipboard.writeText(text).then(() => useStore.getState().notify('Copied to the clipboard.'), () => useStore.getState().notify('Could not copy to the clipboard.', 'error'))
  }
  const commitRename = (): void => {
    const entry = tabs.find((item) => item.id === renaming)
    const value = renameValue.trim()
    const file = entry ? tabFile(entry) : null
    if (entry && value) {
      if (file?.relativePath) void renameFile(file, value)
      else updateTab(entry.id, { customTitle: value })
    }
    setRenaming(null)
  }
  const act = (action: () => void): void => { setContext(null); action() }
  useEffect(() => {
    const el = strip.current
    if (!el) return
    const wheel = (event: WheelEvent): void => {
      const amount = event.shiftKey ? event.deltaX || event.deltaY : event.deltaX
      if (!amount) return
      event.preventDefault()
      const scale = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? el.clientWidth : 1
      el.scrollLeft += amount * scale
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])
  useLayoutEffect(() => {
    const el = strip.current
    const selected = el ? [...el.children].find((node) => (node as HTMLElement).dataset.tabId === activeTab) as HTMLElement | undefined : undefined
    if (!el || !selected) return
    if (selected.offsetLeft < el.scrollLeft) el.scrollLeft = selected.offsetLeft
    else if (selected.offsetLeft + selected.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = selected.offsetLeft + selected.offsetWidth - el.clientWidth
  }, [activeTab, tabs.length])

  return (
    <div className={cn('flex h-full min-w-0 flex-col bg-bg', newUi && 'chat-surface')}>
      <div className={cn('relative flex h-[46px] shrink-0 items-center gap-1 border-b border-line bg-bg px-2', maximized && !sidebarOpen && platform === 'darwin' && 'pl-[80px]')}>
        {/* Maximized, the chat header is hidden, so its Show sidebar button moves here, clear of the traffic lights. */}
        {maximized && !sidebarOpen && (
          <IconButton label="Show sidebar" className="no-drag shrink-0" onClick={() => useStore.setState({ sidebarOpen: true })}>
            <PanelLeft size={15} />
          </IconButton>
        )}
        <div ref={strip} className="panel-tab-strip no-drag relative flex min-w-0 items-center gap-0.5 overflow-x-auto py-1.5 px-px">
          {maximized && activeChat && (
            <div data-tab-id="chat" className={cn('tab-enter flex h-8 shrink-0 items-center rounded-lg px-2.5 text-[13px] transition-colors', chatTabActive && !mainAgent ? 'bg-hover text-fg' : 'text-muted hover:bg-hover/60 hover:text-fg')} style={{ flex: '0 1 auto', width: 140, minWidth: 72 }}>
              <button type="button" onClick={() => useStore.setState({ chatTabActive: true, mainAgent: null })} className="flex h-full min-w-0 flex-1 items-center gap-2" title={activeChat.title}>
                {activeChat.worktree ? <GitBranch size={14} className="shrink-0" /> : <Laptop size={14} className="shrink-0" />}
                <span className="min-w-0 truncate">{activeChat.title}</span>
              </button>
            </div>
          )}
          {maximized && activeChat && subagentTabs.map((agent) => (
            <div key={agent.id} data-tab-id="chat" className={cn('tab-enter flex h-8 items-center rounded-lg px-2.5 text-[13px] transition-colors', chatTabActive && mainAgent === agent.id ? 'bg-hover text-fg' : 'text-muted hover:bg-hover/60 hover:text-fg')} style={{ flex: '0 1 auto', width: 140, minWidth: 72 }}>
              <button type="button" onClick={() => useStore.setState({ chatTabActive: true, mainAgent: agent.id })} className="flex h-full min-w-0 flex-1 items-center gap-2" title={agent.title}>
                <Bot size={14} className={cn('shrink-0', agent.status === 'running' && 'animate-pulse')} />
                <span className="min-w-0 truncate">{agent.title}</span>
              </button>
            </div>
          ))}
          {tabs.map((entry) => {
            const Icon = entry.type === 'file' && /[/\\]galaxy-code[/\\]bg-[^/\\]+\.log$/.test(entry.path) ? SquareTerminal : entry.type === 'file' && artifactTitle(entry.path) ? (artifactTitle(entry.path) === 'Plan' ? FileText : artifactTitle(entry.path) === 'Task' ? ListTodo : isScreenshotArtifact(entry.path) ? Camera : isVisualArtifact(entry.path) ? Eye : FileIcon) : icons[entry.type]
            const title = titleFor(entry)
            const active = activeTab === entry.id && !(maximized && chatTabActive)
            return (
            <div
              key={entry.id}
              data-tab-id={entry.id}
              onPointerDown={(event) => startTabDrag(event, entry.id)}
              onClickCapture={(event) => { if (dragMoved.current) { event.stopPropagation(); event.preventDefault(); dragMoved.current = false } }}
              onContextMenu={(event) => { event.preventDefault(); setContext({ id: entry.id, x: event.clientX, y: event.clientY }) }}
              className={cn('tab-enter group/tab flex h-8 items-center rounded-lg px-2.5 text-[13px] transition-colors', active ? 'relative bg-hover text-fg' : 'text-muted hover:bg-hover/60 hover:text-fg', drag?.id === entry.id && 'relative z-10 bg-elev text-fg shadow-[0_4px_14px_rgb(0_0_0/0.18)]')}
              data-dragging={drag?.id === entry.id || undefined}
              style={{ flex: '0 1 auto', width: 140, minWidth: 72, ...tabShift(entry.id) }}
            >
              {renaming === entry.id ? <input autoFocus value={renameValue} aria-label="Tab name" onChange={(event) => setRenameValue(event.target.value)} onBlur={commitRename} onKeyDown={(event) => { if (event.key === 'Enter') commitRename(); if (event.key === 'Escape') setRenaming(null) }} className="min-w-0 flex-1 rounded border border-line-strong bg-elev px-1 text-[12px] text-fg" /> : <button type="button" onClick={() => setPanel(true, entry.id)} className="flex h-full min-w-0 flex-1 items-center gap-2" title={title}>
                {entry.type === 'browser' ? <TabFavicon src={browserStates[entry.id]?.favicon} /> : entry.type === 'desktop' && entry.icon ? <img src={entry.icon} alt="" className="h-[14px] w-[14px] shrink-0" /> : entry.type === 'files' && entry.path ? <ProjectFileIcon name={entry.path.split('/').pop() ?? ''} /> : <Icon size={14} className="shrink-0" />}
                <span className="min-w-0 truncate">{title}</span>
              </button>}
              <button
                type="button"
                title="Close tab"
                aria-label={`Close ${title}`}
                onClick={() => closeTab(entry.id)}
                className="ml-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-subtle opacity-0 transition-opacity hover:bg-active hover:text-fg group-hover/tab:opacity-100"
              >
                <X size={11} />
              </button>
            </div>
          )})}
        </div>
        <NewTabMenu root={root} />
        <div className="ml-auto flex items-center"><IconButton label={maximized ? 'Restore panel (⌘⇧Enter)' : 'Maximize panel (⌘⇧Enter)'} onClick={() => useStore.setState({ panelMaximized: !maximized })}>
          {maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </IconButton>{!maximized && <IconButton label="Hide side panel" onClick={() => { useStore.setState({ panelMaximized: false }); setPanel(false) }}>
          <PanelRight size={15} />
        </IconButton>}</div>
        {/* In the body, since the transform of the sliding pane would make `fixed` count from the pane and not the window. */}
        {createPortal(<div ref={contextAnchor} className="no-drag pointer-events-none fixed h-px w-px" style={{ left: context?.x ?? 0, top: context?.y ?? 0 }} />, document.body)}
        <Popover open={!!contextTab} onClose={() => setContext(null)} anchor={contextAnchor} placement="bottom-start" offset={0} className="w-[230px] p-1.5">
          {contextTab && <>
            {(() => {
              const index = tabs.findIndex((tab) => tab.id === contextTab.id)
              const file = tabFile(contextTab)
              const relativePath = file?.relativePath ?? null
              const canPaste = !!fileClipboard && relativePath !== null && fileClipboard.projectId === file?.projectId
              return <>
                <ChatMenuRow label="Close" onClick={() => act(() => closeTab(contextTab.id))} />
                <ChatMenuRow label="Close Others" disabled={tabs.length < 2} onClick={() => act(() => { for (const tab of tabs) if (tab.id !== contextTab.id) closeTab(tab.id) })} />
                <ChatMenuRow label="Close to the Right" disabled={index === tabs.length - 1} onClick={() => act(() => { for (const tab of tabs.slice(index + 1)) closeTab(tab.id) })} />
                <ChatMenuRow label="Close All" onClick={() => act(() => { for (const tab of tabs) closeTab(tab.id) })} />
                {file ? <>
                  <ChatMenuDivider />
                  <ChatMenuRow label="Add to Chat" onClick={() => act(() => useStore.getState().queueMention({ kind: 'file', name: file.path.split('/').pop() ?? file.path, path: file.path }))} />
                  <ChatMenuDivider />
                  <ChatMenuRow label={REVEAL_LABEL} onClick={() => act(() => void window.galaxy.files.reveal(file.path))} />
                  <ChatMenuDivider />
                  <ChatMenuRow label="Copy Path" onClick={() => act(() => copyText(file.path))} />
                  <ChatMenuRow label="Copy Relative Path" disabled={relativePath === null} onClick={() => act(() => { if (relativePath) copyText(relativePath) })} />
                  <ChatMenuDivider />
                  <ChatMenuRow label="Cut" disabled={relativePath === null} onClick={() => act(() => { if (relativePath && file.projectId) fileClipboard = { projectId: file.projectId, path: file.path, relativePath, cut: true } })} />
                  <ChatMenuRow label="Copy" disabled={relativePath === null} onClick={() => act(() => { if (relativePath && file.projectId) fileClipboard = { projectId: file.projectId, path: file.path, relativePath, cut: false } })} />
                  <ChatMenuRow label="Paste" disabled={!canPaste} onClick={() => act(() => void pasteFile(file))} />
                  <ChatMenuDivider />
                  <ChatMenuRow label="Rename" disabled={relativePath === null} onClick={() => act(() => { setPanel(true, file.tab.id); setRenameValue(file.path.split('/').pop() ?? ''); setRenaming(file.tab.id) })} />
                  <ChatMenuRow label="Delete" disabled={relativePath === null} onClick={() => act(() => void deleteFile(file))} />
                </> : <>
                  <ChatMenuDivider />
                  <ChatMenuRow label="New Tab to the Right" onClick={() => act(() => { void createTab('browser', root, undefined, contextTab.id) })} />
                  <ChatMenuRow label="Reload" disabled={contextTab.type === 'terminal'} onClick={() => act(() => { void reloadTab(contextTab.id).catch((error) => useStore.getState().notify(String(error), 'error')) })} />
                  <ChatMenuRow label="Duplicate" disabled={contextTab.type === 'side'} onClick={() => act(() => { void duplicateTab(contextTab.id) })} />
                  <ChatMenuDivider />
                  <ChatMenuRow label="Rename" onClick={() => act(() => { setPanel(true, contextTab.id); setRenameValue(titleFor(contextTab)); setRenaming(contextTab.id) })} />
                </>}
              </>
            })()}
          </>}
        </Popover>
      </div>
      <div className="chat-surface min-h-0 flex-1">
        {tabs.map((entry) => {
          if (entry.type === 'browser') return <BrowserPane key={entry.id} tabId={entry.id} root={root} visible={activeTab === entry.id && !covered && !contextTab} />
          if (entry.type === 'files') return <div key={entry.id} className={cn('h-full', activeTab !== entry.id && 'hidden')}><ProjectFilesPane tab={entry} available={!!root} renderFile={(file) => <FilePane file={file} visible={activeTab === entry.id} root={entry.root} />} /></div>
          if (entry.type === 'file') { const file = openFiles.find((file) => file.path === entry.path); return file ? <FilePane key={entry.id} file={file} visible={activeTab === entry.id} root={root} /> : null }
          return <div key={entry.id} className={cn('h-full', activeTab !== entry.id && 'hidden')}>
            {entry.type === 'desktop' ? <DesktopPane tabId={entry.id} visible={activeTab === entry.id} /> : entry.type === 'side' ? <SideChatPane tab={entry} /> : entry.type === 'artifacts' ? <ArtifactsPane chatId={entry.chatId} /> : entry.type === 'terminal' ? <TerminalPane tab={entry} visible={activeTab === entry.id} /> : entry.type === 'review' ? <ReviewPane tab={entry} visible={activeTab === entry.id} /> : <AgentTimeline chatId={entry.chatId} agentId={entry.agentId} root={entry.root} panel shown={activeTab === entry.id} />}
          </div>
        })}
        {!activeTab && <Placeholder icon={<Plus size={22} />} title="Open a tab" detail="Select a tab above, or use + to open a new tab." />}
      </div>
      <CloseSideChatDialog />
    </div>
  )
}


const NEW_TAB_MENU = [
  { type: 'file', label: 'Files', Icon: FolderOpen },
  { type: 'review', label: 'Changes', Icon: GitCompare },
  { type: 'terminal', label: 'Terminal', Icon: SquareTerminal },
  { type: 'browser', label: 'Browser', Icon: Globe },
  { type: 'desktop', label: 'Desktop Apps', Icon: AppWindow },
  { type: 'side', label: 'Side chat', Icon: MessagesSquare },
  { type: 'artifacts', label: 'Artifacts', Icon: Layers }
] as const

const URL_LIKE = /^(https?:\/\/|localhost\b|[\w-]+(\.[\w-]+)+(:\d+)?(\/|$))/i

/** The + button beside the tabs: a search field that opens a URL or a file, then the tools. */
function NewTabMenu({ root }: { root: string | null }): ReactNode {
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const close = useCallback(() => { setOpen(false); setQuery('') }, [])
  const text = query.trim()
  const items = NEW_TAB_MENU.filter((item) => !text || item.label.toLowerCase().includes(text.toLowerCase()))
  const run = (type: (typeof NEW_TAB_MENU)[number]['type']): void => {
    close()
    const store = useStore.getState()
    if (type === 'artifacts') openArtifactsTab()
    else if (type === 'side') void store.openSideChat()
    else if (type === 'desktop') store.addPanelTab({ id: `desktop:${crypto.randomUUID()}`, type: 'desktop', title: 'Desktop Apps' })
    else { if (type === 'browser') openBrowserNext(); void store.createPanelTab(type, root) }
  }
  const submit = async (): Promise<void> => {
    if (!text) return
    const store = useStore.getState()
    if (URL_LIKE.test(text)) {
      close()
      try {
        const id = await window.galaxy.browser.create()
        store.addPanelTab({ id, type: 'browser', title: 'New tab' })
        await window.galaxy.browser.navigate(/^https?:/i.test(text) ? text : `http${/^localhost/i.test(text) ? '' : 's'}://${text}`, id)
      } catch (error) { store.notify(String(error), 'error') }
      return
    }
    if (root && /[/\\.]/.test(text)) { close(); store.openFile(text.startsWith('/') ? text : `${root}/${text}`); return }
    if (items[0]) run(items[0].type)
  }
  return (
    <>
      <button ref={anchor} type="button" aria-label="New tab" title="New tab" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))} className={cn('no-drag flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-fg', open && 'bg-hover text-fg')}><Plus size={15} /></button>
      <Popover open={open} onClose={close} anchor={anchor} placement="bottom-end" className="w-[280px] p-0">
        <div className="flex h-10 items-center gap-2 border-b border-line px-3">
          <Search size={14} className="shrink-0 text-subtle" />
          <input
            autoFocus
            value={query}
            aria-label="Open file or URL"
            placeholder="Open file, URL…"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void submit() } if (event.key === 'Escape') close() }}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-subtle"
          />
        </div>
        <div role="menu" className="p-1">
          {items.map(({ type, label, Icon }) => <MenuItem key={type} icon={<Icon size={14} />} label={label} disabled={type === 'file' && !root} onClick={() => run(type)} />)}
          {!items.length && <div className="px-2 py-1.5 text-[12px] text-subtle">Press Enter to open “{text}”</div>}
        </div>
      </Popover>
    </>
  )
}

const RESPONSIVE_MARGIN = 16
const RESPONSIVE_HANDLE = 12
const RESPONSIVE_SIZES = [
  { label: 'Phone', width: 390, height: 844 },
  { label: 'Tablet', width: 768, height: 1024 },
  { label: 'Laptop', width: 1280, height: 800 },
  { label: 'Desktop', width: 1440, height: 900 }
]

/** A page dimension in the responsive toolbar; takes effect on Enter or when it loses focus. */
function SizeInput({ value, label, onChange }: { value: number; label: string; onChange(value: number): void }): ReactNode {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const commit = (): void => {
    const next = Number.parseInt(draft, 10)
    if (Number.isFinite(next)) onChange(Math.max(200, Math.min(3840, next)))
    else setDraft(String(value))
  }
  return (
    <input
      aria-label={label}
      value={draft}
      onChange={(event) => setDraft(event.target.value.replace(/[^0-9]/g, ''))}
      onBlur={commit}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
      className="h-6 w-14 rounded-md bg-inset px-1.5 text-center tabular-nums text-fg shadow-[0_0_0_1px_var(--border)]"
    />
  )
}

const NEW_TAB_TOOLS = [
  { type: 'file', label: 'Files', Icon: FolderOpen },
  { type: 'review', label: 'Changes', Icon: GitCompare },
  { type: 'terminal', label: 'Terminal', Icon: SquareTerminal },
  { type: 'browser', label: 'Browser', Icon: Globe },
  { type: 'desktop', label: 'Desktop Apps', Icon: AppWindow },
  { type: 'side', label: 'Side chat', Icon: MessagesSquare },
  { type: 'artifacts', label: 'Artifacts', Icon: Layers }
] as const

function openNewTabTool(type: NewTabTool, tabId: string, root: string | null): void {
  const store = useStore.getState()
  if (type === 'side') { store.closePanelTab(tabId); void store.openSideChat() }
  else if (type === 'desktop') { store.closePanelTab(tabId); store.addPanelTab({ id: `desktop:${crypto.randomUUID()}`, type: 'desktop', title: 'Desktop Apps' }) }
  else void store.createPanelTab(type, root, tabId)
}

/** A blank tab's start screen: every tool as a card, three to a row. */
function NewTabTools({ tabId, root, onBrowse }: { tabId: string; root: string | null; onBrowse(): void }): ReactNode {
  return (
    <div className="grid w-full max-w-[384px] grid-cols-3 gap-3">
      {NEW_TAB_TOOLS.map(({ type, label, Icon }) => (
        <button
          key={type}
          type="button"
          disabled={type === 'file' && !root}
          title={type === 'file' && !root ? 'Select a project to browse files' : label}
          onClick={() => (type === 'browser' ? onBrowse() : type === 'artifacts' ? (useStore.getState().closePanelTab(tabId), openArtifactsTab()) : openNewTabTool(type, tabId, root))}
          className="flex h-[95px] min-w-0 flex-col items-center justify-center gap-2.5 rounded-xl border border-line text-[13px] text-fg transition-colors hover:bg-hover disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
        >
          <Icon size={16} className="text-muted" />
          <span className="max-w-full truncate px-2">{label}</span>
        </button>
      ))}
    </div>
  )
}
