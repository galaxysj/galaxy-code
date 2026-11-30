import { Bot, LayoutList, SquareTerminal, Camera, File, FileText, GitCommitHorizontal, Globe, ListTodo, Square, Plus } from 'lucide-react'
import { useEffect, useRef, type ReactNode, useCallback, useState } from 'react'
import type { Chat, ToolItem, Item } from '@shared/types'
import { rememberOverviewState, useStore } from '../store'
import { IconButton, Spinner, TabFavicon } from './ui'
import { artifactTitle, isScreenshotArtifact } from '@shared/artifacts'
import { basename } from '../lib/utils'
import { runGitCommand } from '../lib/gitCommands'

const LIVE = ['pending', 'running', 'awaiting']

export const OVERVIEW_WIDTH = 272
/** The widest the timeline and composer get. The chat never resizes for the card, so this decides whether it can slide aside. */
export const CHAT_COLUMN_WIDTH = 780

function CardRow({ icon, label, detail, onClick }: { icon: ReactNode; label: string; detail?: ReactNode; onClick: () => void }): ReactNode {
  return (
    <button type="button" onClick={onClick} className="flex h-8 w-full min-w-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] text-fg hover:bg-hover">
      <span className="flex w-4 shrink-0 justify-center text-subtle">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {detail}
    </button>
  )
}

function CardSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }): ReactNode {
  return (
    <div className="mt-2">
      <div className="flex min-h-6 items-center gap-2 pb-1 pl-2.5 pr-1">
        <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-subtle">{title}</span>
        {action}
      </div>
      {children}
    </div>
  )
}

export function OverviewButton(): ReactNode {
  const open = useStore((s) => s.overviewOpen)
  return (
    <IconButton data-overview-toggle label={open ? 'Hide chat overview' : 'Show chat overview'} active={open} className="no-drag shrink-0" onClick={() => { rememberOverviewState(!open); useStore.setState({ overviewOpen: !open }) }}>
      <LayoutList size={15} />
    </IconButton>
  )
}

/** The card in the top right corner. `docked` means the chat has slid out from under it; otherwise it is a popup over the chat, which a click outside closes. */
export function OverviewCard({ chat, right, docked }: { chat: Chat; right: number; docked: boolean }): ReactNode {
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (docked) return
    const close = (): void => useStore.setState({ overviewOpen: false })
    // Dismissed from outside or with Escape, not by the user's own toggle, so it still opens by default next time.
    const outside = (event: MouseEvent): void => {
      const node = event.target as HTMLElement
      if (!card.current?.contains(node) && !node.closest('[data-overview-toggle]')) close()
    }
    const escape = (event: KeyboardEvent): void => { if (event.key === 'Escape') close() }
    window.addEventListener('mousedown', outside)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('mousedown', outside)
      window.removeEventListener('keydown', escape)
    }
  }, [docked])
  return (
    <div ref={card} className="pop-in fixed top-[60px] z-[60] max-h-[70vh] overflow-y-auto rounded-2xl border-[0.5px] border-line-strong bg-elev" style={{ right, width: OVERVIEW_WIDTH - 7 }}>
      <SessionOverview chat={chat} />
    </div>
  )
}

function FileRow({ onClick, children }: { onClick(): void; children: ReactNode }): ReactNode {
  return (
    <button type="button" onClick={onClick} className="flex h-8 w-full min-w-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-[12.5px] transition-colors hover:bg-hover">
      {children}
    </button>
  )
}

/** The files this conversation changed, folder in faint small text after the name, +added -removed at the right end. */
function DiffCard({ root, items, dirty }: { root: string | null; items: Item[] | undefined; dirty: Set<string> | null }): ReactNode {
  const openFile = useStore((s) => s.openFile)
  const totals = new Map<string, { added: number; removed: number }>()
  for (const item of items ?? []) {
    if (item.kind !== 'tool' || item.status !== 'done') continue
    for (const diff of item.meta?.diffs ?? []) {
      // Committed files are no longer changes: in a git project only the files still uncommitted are listed.
      if (artifactTitle(diff.path) || (dirty && !dirty.has(diff.path))) continue
      const sum = totals.get(diff.path) ?? { added: 0, removed: 0 }
      totals.set(diff.path, { added: sum.added + diff.added, removed: sum.removed + diff.removed })
    }
  }
  const rows = [...totals]
  // Inside the project: the folder from the project root, left out for a file at the root. Outside: the whole folder path.
  const folderOf = (path: string): string => {
    const dir = path.slice(0, path.lastIndexOf('/'))
    if (root && path.startsWith(`${root}/`)) return dir === root ? '' : dir.slice(root.length + 1)
    return dir
  }
  if (rows.length === 0) return <div className="px-2.5 py-1.5 text-[12px] text-subtle">No changes in this conversation yet.</div>
  return (
    <>
      {rows.map(([path, sum]) => (
        <FileRow key={path} onClick={() => openFile(path)}>
          <span className="min-w-0 flex-1 truncate">
            <span className="font-medium text-fg">{basename(path)}</span>
            {folderOf(path) && <span className="ml-2 text-[11px] text-subtle">{folderOf(path)}</span>}
          </span>
          <span className="shrink-0 font-mono text-[11.5px] tabular-nums">
            <span className="text-ok">+{sum.added}</span> <span className="text-danger">-{sum.removed}</span>
          </span>
        </FileRow>
      ))}
    </>
  )
}

type ShellRow = { id: string; name: string; log: string; exited: boolean; code: number | null }

/** The agent's background commands. Clicking one opens its output in the side panel, read-only; Stop ends it. */
function ProcessCard({ chatId, shells, stoppingAll }: { chatId: string; shells: ShellRow[] | null; stoppingAll: boolean }): ReactNode {
  const openFile = useStore((s) => s.openFile)
  const [stopping, setStopping] = useState<Set<string>>(new Set())
  if (!shells) return <div className="flex justify-center py-2"><Spinner size={14} className="text-subtle" /></div>
  if (shells.length === 0) return <div className="px-2.5 py-1.5 text-[12px] text-subtle">No background processes.</div>
  return (
    <>
      {shells.map((shell) => (
        <div key={shell.id} className="flex h-8 w-full min-w-0 items-center rounded-lg transition-colors hover:bg-hover">
          <button type="button" onClick={() => { openFile(shell.log); useStore.getState().updatePanelTab(shell.log, { customTitle: shell.name }) }} className="flex h-full min-w-0 flex-1 items-center gap-2 pl-2 text-left text-[12.5px]">
            <SquareTerminal size={13.5} className="shrink-0 text-subtle" />
            <span className="min-w-0 flex-1 truncate text-fg">{shell.name}</span>
          </button>
          <span className="flex w-7 shrink-0 justify-end pr-1">
            {!shell.exited && (
              <IconButton label="Stop" size="sm" disabled={stopping.has(shell.id) || stoppingAll} onClick={() => { setStopping((current) => new Set(current).add(shell.id)); void window.galaxy.files.stopShells(chatId, shell.id) }}>
                {stopping.has(shell.id) || stoppingAll ? <Spinner size={12} /> : <Square size={11} fill="currentColor" />}
              </IconButton>
            )}
          </span>
        </div>
      ))}
    </>
  )
}

/** Every artifact of the conversation; clicking opens it in the side panel. */
function ArtifactCard({ chat }: { chat: Chat }): ReactNode {
  const openFile = useStore((s) => s.openFile)
  const [files, setFiles] = useState<{ path: string; title: string | null }[] | null>(null)
  const activity = useStore((s) => s.items[chat.id]?.length)
  useEffect(() => { void window.galaxy.files.artifacts(chat.id).then(setFiles).catch(() => setFiles([])) }, [chat.id, chat.status, activity])
  if (!files) return <div className="flex justify-center py-2"><Spinner size={14} className="text-subtle" /></div>
  if (files.length === 0) return <div className="px-2.5 py-1.5 text-[12px] text-subtle">No artifacts yet.</div>
  return (
    <>
      {files.map((file) => {
        const label = file.title ?? artifactTitle(file.path) ?? basename(file.path)
        const Icon = artifactTitle(file.path) === 'Plan' ? FileText : artifactTitle(file.path) === 'Task' ? ListTodo : isScreenshotArtifact(file.path) ? Camera : File
        return (
          <FileRow key={file.path} onClick={() => openFile(file.path)}>
            <Icon size={13.5} className="shrink-0 text-subtle" />
            <span className="min-w-0 flex-1 truncate text-fg">{label}</span>
          </FileRow>
        )
      })}
    </>
  )
}

type ChromeTab = { id: string; title: string; url: string; favicon: string }

/** The tabs open in the agent's Google Chrome; clicking one brings it forward. */
function ChromeCard({ tabs }: { tabs: ChromeTab[] }): ReactNode {
  const notify = useStore((s) => s.notify)
  return (
    <>
      {tabs.map((tab) => (
        <CardRow key={tab.id} icon={<TabFavicon src={tab.favicon} />} label={tab.title || tab.url} onClick={() => void window.galaxy.browser.focusChromeTab(tab.id).catch((error) => notify(String(error), 'error'))} />
      ))}
    </>
  )
}

/** What the chat has going on: its changes, processes, artifacts, browsers, terminals and subagents. */
export function SessionOverview({ chat }: { chat: Chat }): ReactNode {
  const project = useStore((s) => s.projects.find((entry) => entry.id === chat.projectId))
  const tabs = useStore((s) => s.panelTabs)
  const browserStates = useStore((s) => s.browserStates)
  const items = useStore((s) => s.items[chat.id])
  const setPanel = useStore((s) => s.setPanel)
  const openAgent = useStore((s) => s.openAgent)
  const createPanelTab = useStore((s) => s.createPanelTab)

  const root = chat.worktree?.path ?? project?.path ?? null
  const browsers = tabs.filter((tab) => tab.type === 'browser')
  const terminals = tabs.filter((tab) => tab.type === 'terminal')
  const agents = (items ?? []).filter((item): item is ToolItem => item.kind === 'tool' && item.tool === 'agent' && !item.parentId)
  // Files still uncommitted in the project, to drop a change once it is committed. Null outside a git project.
  const [dirty, setDirty] = useState<Set<string> | null>(null)
  const refreshDirty = useCallback((): void => {
    if (!root) return
    void window.galaxy.review.read(root).then((review) => setDirty(review.isRepo ? new Set(review.diffs.map((diff) => (diff.path.startsWith('/') ? diff.path : `${root}/${diff.path}`))) : null)).catch(() => setDirty(null))
  }, [root])
  useEffect(refreshDirty, [refreshDirty, chat.status, items?.length])
  // Commits made outside the chat remove their files from the list, so it is read again while the card is open.
  useEffect(() => {
    const timer = window.setInterval(refreshDirty, 2000)
    return () => window.clearInterval(timer)
  }, [refreshDirty])
  // Files this conversation changed, from the edits already in the chat, that are still uncommitted; artifacts do not count.
  const changes = new Set((items ?? []).flatMap((item) => (item.kind === 'tool' && item.status === 'done' ? item.meta?.diffs?.map((diff) => diff.path).filter((path) => !artifactTitle(path) && (!dirty || dirty.has(path))) ?? [] : []))).size
  const [committing, setCommitting] = useState(false)
  // Background commands and Chrome change outside the chat, so both are read again while the card is open.
  const [shells, setShells] = useState<ShellRow[] | null>(null)
  const [stoppingAll, setStoppingAll] = useState(false)
  const [chromeTabs, setChromeTabs] = useState<ChromeTab[]>([])
  const [openingChrome, setOpeningChrome] = useState(false)
  const loadChrome = useCallback((): void => void window.galaxy.browser.chromeTabs().then(setChromeTabs).catch(() => setChromeTabs([])), [])
  useEffect(() => {
    // A process that has exited is not listed.
    const load = (): void => {
      void window.galaxy.files.shells(chat.id).then((list) => setShells(list.filter((shell) => !shell.exited))).catch(() => {})
      loadChrome()
    }
    load()
    const timer = window.setInterval(load, 1500)
    return () => window.clearInterval(timer)
  }, [chat.id, loadChrome])
  const running = shells?.length ?? 0
  useEffect(() => { if (running === 0) setStoppingAll(false) }, [running])
  const openChrome = (): void => {
    setOpeningChrome(true)
    void window.galaxy.browser.openChrome()
      .then(loadChrome)
      .catch((error) => useStore.getState().notify(String(error), 'error'))
      .finally(() => setOpeningChrome(false))
  }
  return (
    <div className="p-2">
      <div className="truncate px-2.5 pb-1 pt-1 text-[13px] text-muted" title={root ?? undefined}>
        {project?.name ?? 'No project'}{chat.worktree ? ` · ${chat.worktree.branch}` : ''}
      </div>
      {changes > 0 && (
        <CardSection
          title="Changed files"
          action={root && (
            <IconButton
              label="Commit"
              size="sm"
              disabled={committing}
              onClick={() => {
                setCommitting(true)
                void runGitCommand('commit', chat.id, root).finally(() => { setCommitting(false); refreshDirty() })
              }}
            >
              {committing ? <Spinner size={12} /> : <GitCommitHorizontal size={14} />}
            </IconButton>
          )}
        >
          <DiffCard root={root} items={items} dirty={dirty} />
        </CardSection>
      )}
      {running > 0 && (
        <CardSection
          title="Background processes"
          action={
            <IconButton label={stoppingAll ? 'Stopping...' : 'Stop all'} size="sm" disabled={stoppingAll} onClick={() => { setStoppingAll(true); void window.galaxy.files.stopShells(chat.id) }}>
              {stoppingAll ? <Spinner size={12} /> : <Square size={11} fill="currentColor" />}
            </IconButton>
          }
        >
          <ProcessCard chatId={chat.id} shells={shells} stoppingAll={stoppingAll} />
        </CardSection>
      )}
      <CardSection title="Artifacts">
        <ArtifactCard chat={chat} />
      </CardSection>
      {/* The agent's Google Chrome first, then the built-in browser. */}
      <CardSection
        title="Browser"
        action={
          <div className="flex items-center">
            <IconButton label="Open Chrome" size="sm" disabled={openingChrome} onClick={openChrome}>
              {openingChrome ? <Spinner size={12} /> : <Globe size={14} />}
            </IconButton>
            <IconButton label="New browser tab" size="sm" onClick={() => void createPanelTab('browser', null)}>
              <Plus size={14} />
            </IconButton>
          </div>
        }
      >
        {chromeTabs.length === 0 && browsers.length === 0 && <div className="px-2.5 py-1.5 text-[12px] text-subtle">No browser tabs open.</div>}
        <ChromeCard tabs={chromeTabs} />
        {chromeTabs.length > 0 && browsers.length > 0 && <div role="separator" className="mx-2.5 my-1 border-t-[0.5px] border-line-strong" />}
        {browsers.map((tab) => <CardRow key={tab.id} icon={<TabFavicon src={browserStates[tab.id]?.favicon} />} label={tab.customTitle ?? (browserStates[tab.id]?.title || tab.title)} onClick={() => setPanel(true, tab.id)} />)}
      </CardSection>
      {terminals.length > 0 && (
        <CardSection title="Terminals">
          {terminals.map((tab) => <CardRow key={tab.id} icon={<SquareTerminal size={14} />} label={tab.customTitle ?? tab.title} onClick={() => setPanel(true, tab.id)} />)}
        </CardSection>
      )}
      {agents.length > 0 && (
        <CardSection title="Subagents">
          {agents.map((agent) => <CardRow key={agent.id} icon={<Bot size={14} />} label={agent.title} detail={LIVE.includes(agent.status) ? <Spinner size={12} /> : null} onClick={() => openAgent(chat.id, agent.id, agent.title, root)} />)}
        </CardSection>
      )}
    </div>
  )
}
