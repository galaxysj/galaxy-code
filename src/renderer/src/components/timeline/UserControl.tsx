import { AppWindow, ArrowRight } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { ToolItem } from '@shared/types'
import { useStore } from '../../store'
import { Button, Spinner } from '../ui'

/** Tabs the user has opened from a hand-over, with whether the side panel was already open then. Outlives a chat switch. */
const opened = new Map<string, boolean>()

/** Under the agent's last message when it handed over a browser tab: Open Browser, then Continue. */
export function UserControl({ chatId, item }: { chatId: string; item: ToolItem }): ReactNode {
  const control = item.meta!.control!
  const [isOpen, setOpen] = useState(() => opened.has(item.id))
  const [busy, setBusy] = useState(false)
  const notify = useStore((s) => s.notify)
  const fail = (error: unknown): void => notify(error instanceof Error ? error.message : String(error), 'error')

  const open = (): void => {
    const state = useStore.getState()
    const wasOpen = state.panelOpen
    const show = control.browser === 'chrome'
      ? window.galaxy.browser.focusChromeTab(control.tabId)
      : Promise.resolve(state.showBrowser(control.tabId, false))
    void show.then(() => {
      opened.set(item.id, wasOpen)
      setOpen(true)
    }).catch(fail)
  }

  const resume = (): void => {
    setBusy(true)
    // The panel closes again only if opening the tab was what opened it.
    if (control.browser === 'embedded' && opened.get(item.id) === false) useStore.getState().setPanel(false)
    void window.galaxy.chats.continueControl(chatId, item.id).then(() => opened.delete(item.id)).catch(fail).finally(() => setBusy(false))
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" disabled={busy} onClick={isOpen ? resume : open}>
        {busy ? <Spinner size={12} /> : isOpen ? <ArrowRight size={13} /> : <AppWindow size={13} />}
        {isOpen ? 'Continue' : 'Open Browser'}
      </Button>
      {control.message && <span className="min-w-0 break-words text-[12px] text-muted">{control.message}</span>}
    </div>
  )
}
