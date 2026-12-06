import { ChevronDown } from 'lucide-react'
import { useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { availableSubscriptions } from '@shared/catalog'
import { cn } from '../lib/utils'
import { AgentScope, useActiveChat, useChatId, useRunConfig, useStore } from '../store'
import { SUBSCRIPTION_LABELS } from './ModelPicker'
import { SubscriptionIcon } from './SubscriptionIcon'
import { MenuItem, MenuSeparator, Popover, Spinner } from './ui'

/** Picks the harness. Once the chat has started it reads as plain text, like the workspace beside it (`plain`). */
export function SubscriptionPicker({ plain = false }: { plain?: boolean }): ReactNode {
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const { subscription } = useRunConfig()
  const chat = useActiveChat()
  const settings = useStore((s) => s.settings)
  const statuses = useStore((s) => s.accountStatuses)
  const loading = useStore((s) => s.accountsLoading)
  const models = useStore((s) => s.models)
  const pickSubscription = useStore((s) => s.pickSubscription)
  const chatId = useChatId()
  const refresh = useStore((s) => s.refreshAccounts)
  const agentId = useContext(AgentScope)
  const pickAgentSubscription = useStore((s) => s.pickAgentSubscription)
  // A running subagent keeps its engine, so only the providers Galaxy Code runs itself are offered for it.
  const subscriptions = availableSubscriptions(settings, statuses).filter((entry) => !agentId || entry === 'Default' || entry === 'Codex')
  // A chat can move to another harness between turns; the next turn hands it the conversation so far.
  const busy = !agentId && (chat?.status === 'running' || chat?.status === 'awaiting')
  const close = useCallback(() => setOpen(false), [])
  const label = subscription ? (SUBSCRIPTION_LABELS[subscription] ?? subscription) : 'Subscription'

  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-label="Subscription"
        aria-haspopup="menu"
        aria-expanded={open}
        title={busy ? 'Switch providers once this turn ends' : 'Choose a subscription'}
        disabled={busy}
        onClick={() => {
          setOpen(!open)
          if (!open) void refresh()
        }}
        className={cn('flex min-w-0 max-w-[180px] shrink-0 items-center gap-1.5 text-[12.5px]', plain ? 'h-6 rounded-md px-1.5' : 'h-6.5 rounded-full border border-line-strong px-2.5', 'text-muted transition-colors hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-60', open && 'bg-active text-fg')}
      >
        <SubscriptionIcon subscription={subscription} />
        <span className="truncate">{label}</span>
        <ChevronDown size={12} className={cn('picker-chevron shrink-0 opacity-60', open && 'rotate-180')} />
      </button>
      <Popover open={open} onClose={close} anchor={anchor} placement="bottom-start" className="w-[244px] p-1">
        <div className="flex h-7 items-center justify-between px-2 text-[11px] font-medium text-subtle">
          <span className={cn(loading && 'shimmer')}>Subscription</span>
          {loading && <Spinner size={11} />}
        </div>
        <div role="menu" aria-label="Subscriptions">
          {subscriptions.map((entry) => {
            const local = entry === 'Default'
            const hasModels = models.some((model) => model.enabled && model.subscription === entry)
            return (
              <div key={entry}>
                {!local && entry === subscriptions[1] && <MenuSeparator />}
                <MenuItem
                  icon={<SubscriptionIcon subscription={entry} />}
                  label={SUBSCRIPTION_LABELS[entry] ?? entry}
                  selected={entry === subscription}
                  disabled={!hasModels}
                  onClick={() => {
                    if (agentId && chatId) pickAgentSubscription(chatId, agentId, entry)
                    else pickSubscription(entry, chatId)
                    close()
                  }}
                />
              </div>
            )
          })}
        </div>
        {!loading && subscriptions.length === 1 && (
          <div className="border-t border-line px-2 pb-1.5 pt-2 text-[11.5px] leading-snug text-subtle">Signed-in AI accounts appear here.</div>
        )}
      </Popover>
    </>
  )
}
