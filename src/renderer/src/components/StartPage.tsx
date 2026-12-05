import { Search } from 'lucide-react'
import type { ReactNode } from 'react'

export interface StartAction {
  icon: ReactNode
  label: string
  onClick(): void
}

export interface StartItem {
  key: string
  icon: ReactNode
  label: string
  hint?: string
  title?: string
  onClick(): void
}

/** The start screen every side panel tool shares: a search box near the top, a few actions, then a list such as recent items. */
export function StartPage({ placeholder, query, onQuery, onEnter, autoFocus = false, actions = [], listTitle, items, empty }: {
  placeholder: string
  query: string
  onQuery(value: string): void
  onEnter?(): void
  autoFocus?: boolean
  actions?: StartAction[]
  listTitle: string
  items: StartItem[]
  empty: string
}): ReactNode {
  return (
    <div className="flex h-full flex-col items-center overflow-y-auto px-4 pt-[10vh]">
      <div className="w-[85%] min-w-[240px] max-w-[600px]">
        <div className="flex h-9 items-center gap-2 rounded-full border border-line-strong bg-elev px-3.5">
          <Search size={14} className="shrink-0 text-subtle" />
          <input
            autoFocus={autoFocus}
            aria-label={placeholder}
            placeholder={placeholder}
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') onEnter?.() }}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-subtle"
          />
        </div>
        {actions.length > 0 && (
          <div className="mt-4">
            {actions.map((action) => (
              <button key={action.label} type="button" onClick={action.onClick} className="flex h-8 w-full items-center gap-2.5 rounded-lg px-3 text-[13px] text-fg transition-colors hover:bg-hover">
                <span className="flex w-4 shrink-0 justify-center text-muted">{action.icon}</span>
                {action.label}
              </button>
            ))}
          </div>
        )}
        <div className="mt-5 px-3 text-[12px] text-subtle">{listTitle}</div>
        <div className="mt-1">
          {items.length ? items.map((item) => (
            <button key={item.key} type="button" onClick={item.onClick} title={item.title} className="flex h-8 w-full min-w-0 items-center gap-2.5 rounded-lg px-3 text-left text-[13px] text-muted transition-colors hover:bg-hover hover:text-fg">
              <span className="flex w-4 shrink-0 justify-center">{item.icon}</span>
              <span className="truncate">{item.label}</span>
              {item.hint && <span className="ml-auto min-w-0 shrink truncate pl-2 text-[11.5px] text-subtle">{item.hint}</span>}
            </button>
          )) : <div className="px-3 py-1 text-[12px] text-subtle">{empty}</div>}
        </div>
      </div>
    </div>
  )
}
