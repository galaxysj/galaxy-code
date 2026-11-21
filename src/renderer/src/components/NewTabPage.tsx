import { AppWindow, Ellipsis, FileDiff, FileText, FolderOpen, Globe, MessageCirclePlus, Pin, Search, SquareTerminal, type LucideIcon } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { ProjectFileEntry } from '@shared/types'
import { cn } from '../lib/utils'
import { useStore } from '../store'
import { IconButton, Popover } from './ui'

export type NewTabTool = 'terminal' | 'side' | 'review' | 'file' | 'desktop'

const TOOLS: { type: NewTabTool; label: string; Icon: LucideIcon }[] = [
  { type: 'terminal', label: 'Terminal', Icon: SquareTerminal },
  { type: 'side', label: 'Side Chat', Icon: MessageCirclePlus },
  { type: 'review', label: 'Changes', Icon: FileDiff },
  { type: 'file', label: 'Files', Icon: FolderOpen },
  { type: 'desktop', label: 'Desktop Apps', Icon: AppWindow }
]
const MAX_PINNED = 4
const DEFAULT_PINNED: NewTabTool[] = ['terminal', 'side', 'review']

interface FileSearch {
  key: string
  files: ProjectFileEntry[]
  failed?: boolean
}

export function NewTabPage({ tabId, visible, onOpen }: {
  tabId: string
  visible: boolean
  onOpen(type: NewTabTool): void
}): ReactNode {
  const chatId = useStore((s) => s.activeChatId ?? undefined)
  const projectId = useStore((s) => s.activeChatId ? s.chats[s.activeChatId]?.projectId : s.draft.projectId)
  const pinnedSetting = useStore((s) => s.settings.newTabPinned)
  const pinned = (pinnedSetting ?? DEFAULT_PINNED).filter((type): type is NewTabTool => TOOLS.some((tool) => tool.type === type)).slice(0, MAX_PINNED)
  const togglePin = (type: NewTabTool): void => {
    if (!pinned.includes(type) && pinned.length >= MAX_PINNED) return
    const next = pinned.includes(type) ? pinned.filter((t) => t !== type) : [...pinned, type]
    void useStore.getState().updateSettings({ newTabPinned: next })
  }
  const more = useRef<HTMLDivElement>(null)
  const resultsId = useId()
  const pendingSubmit = useRef<string | null>(null)
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState(false)
  const [menu, setMenu] = useState(false)
  const [search, setSearch] = useState<FileSearch | null>(null)
  const [selection, setSelection] = useState<number | null>(null)
  const value = query.trim()
  // Explicit addresses go straight to the browser. A bare name can still match a project file.
  const directAddress = /^(?:https?:|file:|about:|data:|(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$))/i.test(value)
  const searchKey = visible && projectId && value && !directAddress ? JSON.stringify([chatId, projectId, value]) : null
  const current = search?.key === searchKey ? search : null
  const files = current?.files ?? []
  const selectedIndex = selection ?? 0
  const showResults = focused && !!searchKey

  const open = useCallback((text: string, file?: ProjectFileEntry): void => {
    pendingSubmit.current = null
    const state = useStore.getState()
    if (file) {
      state.openFile(file.path)
      state.closePanelTab(tabId)
    } else {
      setFocused(false)
      void window.galaxy.browser.navigate(text, tabId).catch((error) => state.notify(String(error), 'error'))
    }
  }, [tabId])

  useEffect(() => {
    if (!searchKey || !projectId) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void window.galaxy.files.searchProject(projectId, value, chatId).then((entries) => {
        if (cancelled) return
        const files = entries.slice(0, 6)
        setSearch({ key: searchKey, files })
        if (pendingSubmit.current === searchKey) open(value, files[0])
      }).catch(() => {
        if (cancelled) return
        pendingSubmit.current = null
        setSearch({ key: searchKey, files: [], failed: true })
      })
    }, 160)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [searchKey, projectId, value, chatId, open])

  return (
    <div className="flex h-full overflow-y-auto">
      <div className="m-auto w-full max-w-[720px] px-[clamp(16px,5%,32px)] py-7">
        <div className="relative">
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (!value) return
              if (searchKey && !current && selection === null) {
                pendingSubmit.current = searchKey
                return
              }
              open(value, files[selectedIndex])
            }}
            className="flex h-12 items-center gap-3 rounded-full border border-line bg-bg px-4 shadow-[0_6px_16px_rgba(0,0,0,0.05)] focus-within:border-line-strong"
          >
            <Search size={17} className="shrink-0 text-muted" />
            <input
              role="combobox"
              aria-label="Search files or enter a URL"
              aria-expanded={showResults}
              aria-controls={showResults ? resultsId : undefined}
              aria-activedescendant={showResults ? `${resultsId}-${selectedIndex}` : undefined}
              aria-autocomplete="list"
              autoComplete="off"
              spellCheck={false}
              placeholder="Search files or enter a URL"
              value={query}
              onFocus={() => setFocused(true)}
              onBlur={() => {
                pendingSubmit.current = null
                setFocused(false)
              }}
              onChange={(event) => {
                pendingSubmit.current = null
                setSelection(null)
                setQuery(event.target.value)
                setFocused(true)
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Escape') {
                  pendingSubmit.current = null
                  setFocused(false)
                }
                if (searchKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                  event.preventDefault()
                  pendingSubmit.current = null
                  setFocused(true)
                  const count = files.length + 1
                  const direction = event.key === 'ArrowDown' ? 1 : -1
                  setSelection(showResults ? (selectedIndex + direction + count) % count : 0)
                }
              }}
              className="h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-subtle"
            />
          </form>
          {showResults && (
            <div className="absolute inset-x-0 top-full z-10 mt-2 rounded-xl border border-line bg-elev p-1.5 shadow-pop">
              {(!current || current.failed) && (
                <div role="status" className="px-2.5 py-1.5 text-[11.5px] text-muted">{current?.failed ? 'Could not search project files.' : 'Searching project files…'}</div>
              )}
              <div id={resultsId} role="listbox" aria-label="Search results">
                {files.map((file, index) => (
                  <button
                    key={file.path}
                    id={`${resultsId}-${index}`}
                    type="button"
                    role="option"
                    aria-selected={index === selectedIndex}
                    tabIndex={-1}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => open(value, file)}
                    className={cn('flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[12px] hover:bg-hover', index === selectedIndex && 'bg-active')}
                  >
                    <FileText size={15} className="shrink-0 text-muted" />
                    <span className="min-w-0 truncate" title={file.relativePath}>{file.relativePath}</span>
                  </button>
                ))}
                <button
                  id={`${resultsId}-${files.length}`}
                  type="button"
                  role="option"
                  aria-selected={files.length === selectedIndex}
                  tabIndex={-1}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => open(value)}
                  className={cn('flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[12px] hover:bg-hover', files.length === selectedIndex && 'bg-active')}
                >
                  <Globe size={15} className="shrink-0 text-muted" />
                  <span className="min-w-0 truncate">Open on the web</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <section aria-label="Open" className="@container mt-8">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[13px] font-medium text-muted">Open</h2>
            <div ref={more}>
              <IconButton label="More tools" aria-expanded={visible && menu} onClick={() => setMenu((open) => !open)}>
                <Ellipsis size={16} />
              </IconButton>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 @lg:grid-cols-4">
            {pinned.map((type) => {
              const { label, Icon } = TOOLS.find((tool) => tool.type === type)!
              return (
                <button
                  key={type}
                  type="button"
                  disabled={type === 'file' && !projectId}
                  onClick={() => onOpen(type)}
                  className="flex min-h-21 min-w-0 flex-col items-start justify-center gap-2.5 rounded-2xl border border-line bg-hover px-4 py-3 text-left text-[13px] font-medium text-fg transition-colors hover:bg-active focus-visible:outline-2 focus-visible:outline-link disabled:opacity-40"
                >
                  <Icon size={16} strokeWidth={1.65} />
                  <span className="max-w-full truncate">{label}</span>
                </button>
              )
            })}
          </div>
          <Popover anchor={more} open={visible && menu} onClose={() => setMenu(false)} placement="bottom-end" className="w-48 p-1">
            {TOOLS.map(({ type, label, Icon }) => (
              <div key={type} className="flex items-center rounded-md hover:bg-hover">
                <button
                  type="button"
                  disabled={type === 'file' && !projectId}
                  onClick={() => { setMenu(false); onOpen(type) }}
                  className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-[12.5px] text-fg disabled:pointer-events-none disabled:opacity-40"
                >
                  <span className="flex w-4 shrink-0 justify-center text-muted"><Icon size={14} /></span>
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                </button>
                <button
                  type="button"
                  aria-label={pinned.includes(type) ? `Unpin ${label}` : `Pin ${label}`}
                  aria-pressed={pinned.includes(type)}
                  disabled={!pinned.includes(type) && pinned.length >= MAX_PINNED}
                  title={pinned.includes(type) ? 'Unpin' : 'Pin'}
                  onClick={() => togglePin(type)}
                  className={cn('mr-1 flex size-6 shrink-0 items-center justify-center rounded-md hover:bg-active disabled:pointer-events-none disabled:opacity-40', pinned.includes(type) ? 'text-fg' : 'text-subtle')}
                >
                  {pinned.includes(type) ? <Pin size={13} fill="currentColor" /> : <Pin size={13} />}
                </button>
              </div>
            ))}
          </Popover>
        </section>
      </div>
    </div>
  )
}
