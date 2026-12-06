import { AppWindow, Bot, ChevronsLeft, ChevronsRight, File, FolderOpen, GitCompare, Globe, Layers, MessagesSquare, SquareTerminal } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Chat } from '@shared/types'
import { useStore, type PanelTab } from '../store'
import { TabFavicon } from './ui'
import { cn } from '../lib/utils'
import { openArtifactsTab, openBrowserNext } from './SidePanel'

export const OVERVIEW_WIDTH = 272
/** The widest the timeline and composer get. The chat never resizes for the card, so this decides whether it can slide aside. */
export const CHAT_COLUMN_WIDTH = 780

function CardRow({ icon, label, detail, onClick, rail }: { icon: ReactNode; label: string; detail?: ReactNode; onClick: () => void; rail?: boolean }): ReactNode {
  if (rail) return <button type="button" title={label} aria-label={label} onClick={onClick} className="flex h-8 w-8 items-center justify-center rounded-lg text-subtle hover:bg-hover hover:text-fg">{icon}</button>
  return (
    <button type="button" onClick={onClick} className="flex h-8 w-full min-w-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] text-fg hover:bg-hover">
      <span className="flex w-4 shrink-0 justify-center text-subtle">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {detail}
    </button>
  )
}

/** The card in the top right corner. `docked` means the chat has slid out from under it; otherwise it is a popup over the chat, which a click outside closes. */
export function OverviewCard({ chat, right, docked }: { chat: Chat; right: number; docked: boolean }): ReactNode {
  const card = useRef<HTMLDivElement>(null)
  const [collapsed, setCollapsed] = useState(false)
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
    <div ref={card} data-overview-card className={cn('pop-in fixed top-[52px] z-[60] max-h-[70vh] overflow-y-auto', collapsed ? 'rounded-2xl border border-line bg-elev' : docked ? 'bg-transparent' : 'rounded-2xl border-[0.5px] border-line-strong bg-elev shadow-pop')} style={{ right, width: collapsed ? undefined : OVERVIEW_WIDTH - 7 }}>
      <SessionOverview chat={chat} collapsed={collapsed} onCollapse={setCollapsed} />
    </div>
  )
}

/** The icon for an open side panel tab, by its kind. */
function tabIcon(tab: PanelTab, favicon?: string): ReactNode {
  if (tab.type === 'browser') return <TabFavicon src={favicon} />
  if (tab.type === 'files') return <FolderOpen size={14} />
  if (tab.type === 'review') return <GitCompare size={14} />
  if (tab.type === 'terminal') return <SquareTerminal size={14} />
  if (tab.type === 'desktop') return tab.icon ? <img src={tab.icon} alt="" className="h-3.5 w-3.5" /> : <AppWindow size={14} />
  if (tab.type === 'side') return <MessagesSquare size={14} />
  if (tab.type === 'agent') return <Bot size={14} />
  if (tab.type === 'artifacts') return <Layers size={14} />
  return <File size={14} />
}

/** The chat's shortcuts: the open side panel tabs, the side panel's tools and the chat's artifacts, with the project it works in. */
export function SessionOverview({ chat, collapsed = false, onCollapse }: { chat: Chat; collapsed?: boolean; onCollapse?: (collapsed: boolean) => void }): ReactNode {
  const project = useStore((s) => s.projects.find((entry) => entry.id === chat.projectId))
  const tabs = useStore((s) => s.panelTabs)
  const setPanel = useStore((s) => s.setPanel)
  const createPanelTab = useStore((s) => s.createPanelTab)
  const browserStates = useStore((s) => s.browserStates)
  const root = chat.worktree?.path ?? project?.path ?? null
  /** Opens a tool in the side panel, reusing an open tab of that kind for this chat. */
  const openTool = (type: 'file' | 'review' | 'terminal' | 'browser'): void => {
    const kind = type === 'file' ? 'files' : type
    const existing = tabs.find((tab) => tab.type === kind && (kind === 'browser' || !('chatId' in tab) || tab.chatId === chat.id))
    if (existing) setPanel(true, existing.id)
    else { if (type === 'browser') openBrowserNext(); void createPanelTab(type, root) }
  }
  const tools = (rail: boolean): ReactNode => (
    <>
      {root && <CardRow rail={rail} icon={<FolderOpen size={14} />} label="Files" onClick={() => openTool('file')} />}
      <CardRow rail={rail} icon={<GitCompare size={14} />} label="Changes" onClick={() => openTool('review')} />
      <CardRow rail={rail} icon={<SquareTerminal size={14} />} label="Terminal" onClick={() => openTool('terminal')} />
      <CardRow rail={rail} icon={<AppWindow size={14} />} label="Desktop Apps" onClick={() => useStore.getState().addPanelTab({ id: `desktop:${crypto.randomUUID()}`, type: 'desktop', title: 'Desktop Apps' })} />
      <CardRow rail={rail} icon={<Globe size={14} />} label="Browser" onClick={() => openTool('browser')} />
      <CardRow rail={rail} icon={<MessagesSquare size={14} />} label="Side chat" onClick={() => void useStore.getState().openSideChat()} />
      <CardRow rail={rail} icon={<Layers size={14} />} label="Artifacts" onClick={openArtifactsTab} />
    </>
  )
  const rail = collapsed
  const collapse = onCollapse && <button type="button" title="Collapse" aria-label="Collapse" onClick={() => onCollapse(true)} className="-my-1 ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-subtle hover:bg-hover hover:text-fg"><ChevronsRight size={16} /></button>
  if (rail) return (
    <div className="flex flex-col items-center gap-0.5 p-1.5">
      <button type="button" title="Expand" aria-label="Expand" onClick={() => onCollapse?.(false)} className="flex h-8 w-8 items-center justify-center rounded-lg bg-hover text-subtle hover:text-fg"><ChevronsLeft size={16} /></button>
      {tools(true)}
    </div>
  )
  return (
    <div className="p-2">
      {tabs.length > 0 && (
        <div className="mb-3">
          <div className="flex items-center truncate px-2.5 pb-1 pt-1 text-[12px] text-subtle">Open Tabs{collapse}</div>
          {tabs.map((tab) => <CardRow key={tab.id} icon={tabIcon(tab, browserStates[tab.id]?.favicon)} label={tab.customTitle ?? (tab.type === 'browser' ? browserStates[tab.id]?.title || tab.title : tab.title)} onClick={() => setPanel(true, tab.id)} />)}
        </div>
      )}
      <div className="flex items-center px-2.5 pb-1 pt-1 text-[12px] text-subtle" title={root ?? undefined}>
        <span className="min-w-0 truncate">On {project?.name ?? 'No project'}{chat.worktree ? ` · ${chat.worktree.branch}` : ''}</span>{!tabs.length && collapse}
      </div>
      <div>{tools(false)}</div>
    </div>
  )
}
