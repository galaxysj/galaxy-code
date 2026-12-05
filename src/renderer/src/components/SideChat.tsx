import { Laptop } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Item } from '@shared/types'
import { ChatScope, useStore, type PanelTab } from '../store'
import { Composer } from './Composer'
import { SubscriptionPicker } from './SubscriptionPicker'
import { Timeline } from './timeline/Timeline'
import { Button, Modal } from './ui'

const EMPTY: Item[] = []

type SideTab = Extract<PanelTab, { type: 'side' }>

/** A throwaway chat beside the main one, with the same timeline and message box, scoped to its own chat. */
export function SideChatPane({ tab }: { tab: SideTab }): ReactNode {
  const chat = useStore((s) => s.chats[tab.chatId])
  const items = useStore((s) => s.items[tab.chatId]) ?? EMPTY
  const mainTitle = useStore((s) => (s.activeChatId ? s.chats[s.activeChatId]?.title : undefined))
  if (!chat) return null
  const footer = <>
    <SubscriptionPicker plain={items.length > 0} />
    <span className="flex min-w-0 items-center gap-1 px-1 text-[12px] text-subtle"><span className="shrink-0">Side chat</span>{mainTitle && <><span>·</span><span className="truncate">{mainTitle}</span></>}</span>
    <span className="flex shrink-0 items-center gap-1 px-1 text-[12px] text-subtle"><Laptop size={12} />This Mac</span>
  </>
  return (
    <ChatScope.Provider value={chat.id}>
      <div className="flex h-full flex-col">
        {items.length === 0 && !chat.reverted ? (
          // Empty until the first message; the box at the bottom is all a new side chat needs.
          <div className="min-h-0 flex-1" />
        ) : (
          <Timeline chat={chat} items={items} root={tab.root} />
        )}
        <div className="shrink-0">
          <Composer footer={footer} />
        </div>
      </div>
    </ChatScope.Provider>
  )
}

/** Asks before a side chat tab closes, since closing deletes the chat for good. */
export function CloseSideChatDialog(): ReactNode {
  const tabId = useStore((s) => s.closingSideTab)
  const setClosing = useStore((s) => s.setClosingSideTab)
  const closeTab = useStore((s) => s.closePanelTab)
  if (!tabId) return null
  return (
    <Modal onClose={() => setClosing(null)} className="w-[400px] max-w-full p-5">
      <div className="text-[14px] font-semibold text-fg">Close side chat?</div>
      <div className="mt-1.5 text-[12.5px] leading-relaxed text-muted">Side chats are not saved. Closing this tab deletes the conversation and stops any work still running in it.</div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={() => setClosing(null)}>Cancel</Button>
        <Button variant="danger" size="sm" autoFocus onClick={() => closeTab(tabId, true)}>Close and delete</Button>
      </div>
    </Modal>
  )
}
