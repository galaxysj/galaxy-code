import { AppWindow, Bot, File, FolderOpen, GitCompare, Globe, Layers, MessagesSquare, SquareTerminal } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import type { Chat } from '@shared/types'
import { useStore, type PanelTab } from '../store'
import { TabFavicon } from './ui'
import { cn } from '../lib/utils'
import { openArtifactsTab, openBrowserNext } from './SidePanel'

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
    <div ref={card} className={cn('pop-in fixed top-[52px] z-[60] max-h-[70vh] overflow-y-auto', docked ? 'bg-transparent' : 'rounded-2xl border-[0.5px] border-line-strong bg-elev shadow-pop')} style={{ right, width: OVERVIEW_WIDTH - 7 }}>
      <SessionOverview chat={chat} />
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
export function SessionOverview({ chat }: { chat: Chat }): ReactNode {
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
  return (
    <div className="p-2">
      {tabs.length > 0 && (
        <div className="mb-3">
          <div className="truncate px-2.5 pb-1 pt-1 text-[12px] text-subtle">Open Tabs</div>
          {tabs.map((tab) => <CardRow key={tab.id} icon={tabIcon(tab, browserStates[tab.id]?.favicon)} label={tab.customTitle ?? (tab.type === 'browser' ? browserStates[tab.id]?.title || tab.title : tab.title)} onClick={() => setPanel(true, tab.id)} />)}
        </div>
      )}
      <div className="truncate px-2.5 pb-1 pt-1 text-[12px] text-subtle" title={root ?? undefined}>
        On {project?.name ?? 'No project'}{chat.worktree ? ` · ${chat.worktree.branch}` : ''}
      </div>
      <div>
        {root && <CardRow icon={<FolderOpen size={14} />} label="Files" onClick={() => openTool('file')} />}
        <CardRow icon={<GitCompare size={14} />} label="Changes" onClick={() => openTool('review')} />
        <CardRow icon={<SquareTerminal size={14} />} label="Terminal" onClick={() => openTool('terminal')} />
        <CardRow icon={<AppWindow size={14} />} label="Desktop Apps" onClick={() => useStore.getState().addPanelTab({ id: `desktop:${crypto.randomUUID()}`, type: 'desktop', title: 'Desktop Apps' })} />
        <CardRow icon={<Globe size={14} />} label="Browser" onClick={() => openTool('browser')} />
        <CardRow icon={<MessagesSquare size={14} />} label="Side chat" onClick={() => void useStore.getState().openSideChat()} />
        <CardRow icon={<Layers size={14} />} label="Artifacts" onClick={openArtifactsTab} />
      </div>
    </div>
  )
}
