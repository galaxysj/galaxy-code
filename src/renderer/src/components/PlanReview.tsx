import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Maximize2, Minus } from 'lucide-react'
import type { Item, ToolItem } from '@shared/types'
import { PLAN_ARTIFACT, artifactName } from '@shared/artifacts'
import { buildPlan, planInfo } from '../lib/plan'
import { useStore } from '../store'
import { cn } from '../lib/utils'
import { Popover } from './ui'
import { ChatMenuRow } from './ChatMenu'

/** Build as an orange split button: the main part builds, the arrow offers the other actions on the plan. */
export function BuildButton({ path, root, size = 'md', openable = true, square = false }: { path: string; root: string | null; size?: 'sm' | 'md'; openable?: boolean; /** A plain rounded button, as in the plan tab, instead of a pill. */ square?: boolean }): ReactNode {
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const notify = useStore((s) => s.notify)
  const build = (): void => {
    if (busy) return
    setBusy(true)
    void buildPlan(path, root).catch((error: unknown) => notify(String(error), 'error')).finally(() => setBusy(false))
  }
  const copy = (): void => {
    void window.galaxy.files.read(path).then((view) => {
      if (view.kind !== 'text' || !view.content) throw new Error('empty')
      return navigator.clipboard.writeText(planInfo(view.content).body.trim())
    }).then(() => notify('Copied the plan.'), () => notify('Could not copy the plan.', 'error'))
  }
  const height = size === 'sm' ? 'h-[26px] text-[12.5px]' : 'h-7 text-[13px]'
  return (
    <>
      <div className={cn('plan-build flex shrink-0 items-stretch overflow-hidden', square ? 'rounded-md' : 'rounded-full', height, busy && 'opacity-70')}>
        <button type="button" disabled={busy} onClick={build} title="Send this plan to the agent and start building" className={cn('flex items-center font-medium transition-colors hover:bg-black/10', size === 'sm' ? 'px-2.5' : 'px-3')}>
          Build
        </button>
        <span className="w-px bg-black/15" />
        <button ref={anchor} type="button" aria-label="More build options" onClick={() => setOpen(!open)} className={cn('flex items-center px-1.5 transition-colors hover:bg-black/10', open && 'bg-black/10')}>
          <ChevronDown size={12} />
        </button>
      </div>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} placement="bottom-end" className="w-[200px] p-1.5">
        <ChatMenuRow label="Build" onClick={() => { setOpen(false); build() }} />
        {openable && <ChatMenuRow label="Open Plan" onClick={() => { setOpen(false); useStore.getState().openFile(path) }} />}
        <ChatMenuRow label="Copy Plan" onClick={() => { setOpen(false); copy() }} />
      </Popover>
    </>
  )
}

const isPlanWrite = (item: Item): item is ToolItem => item.kind === 'tool' && (item.tool === 'edit' || item.tool === 'create') && item.status === 'done' && !!item.meta?.diffs?.some((diff) => artifactName(diff.path)?.toLowerCase() === PLAN_ARTIFACT)

/** Above the message box once a plan is written and not yet built: its name, its overview, and Build. */
export function ReviewPlanCard({ items, root }: { items: Item[]; root: string | null }): ReactNode {
  // The latest plan write, unless a later message already built it.
  const latest = useMemo(() => {
    for (let index = items.length - 1; index >= 0; index--) {
      const item = items[index]
      if (item.kind === 'user' && item.plan) return null
      if (isPlanWrite(item)) return { item, path: item.meta!.diffs!.find((diff) => artifactName(diff.path)?.toLowerCase() === PLAN_ARTIFACT)!.path }
    }
    return null
  }, [items])
  const [info, setInfo] = useState<{ name: string; overview: string } | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  useEffect(() => {
    setInfo(null)
    if (!latest) return
    let current = true
    void window.galaxy.files.read(latest.path).then((view) => {
      if (current && view.kind === 'text' && view.content?.trim()) setInfo(planInfo(view.content))
    })
    return () => { current = false }
  }, [latest?.path, latest?.item.id])
  useEffect(() => setCollapsed(false), [latest?.item.id])
  if (!latest || !info) return null
  if (collapsed) {
    return (
      <div className="plan-review pop-in mb-2 flex items-center gap-3 rounded-2xl border border-line bg-white py-2 pl-5 pr-2.5 text-[15px]">
        <button type="button" onClick={() => useStore.getState().openFile(latest.path)} className="min-w-0 flex-1 truncate text-left">
          <span className="text-muted">Review Plan</span>
          <span className="ml-2 text-fg">{info.name}</span>
        </button>
        <BuildButton path={latest.path} root={root} size="sm" />
        <button type="button" aria-label="Expand plan" title="Expand" onClick={() => setCollapsed(false)} className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-subtle hover:bg-hover hover:text-fg">
          <Maximize2 size={13} />
        </button>
      </div>
    )
  }
  return (
    <div className="plan-review pop-in mb-2 rounded-2xl border border-line bg-white px-5 pb-3 pt-3.5 text-[15px] text-fg">
      <div className="flex items-center gap-2.5">
        <span className="min-w-0 flex-1 text-muted">Review Plan</span>
        <button type="button" aria-label="Minimize plan" title="Minimize" onClick={() => setCollapsed(true)} className="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-subtle hover:bg-hover hover:text-fg">
          <Minus size={16} />
        </button>
      </div>
      <button type="button" onClick={() => useStore.getState().openFile(latest.path)} title="Open the plan" className="mt-1 block w-full text-left">
        <span className="block truncate text-fg">{info.name}</span>
        {info.overview && <span className="mt-1 line-clamp-3 block text-[14px] leading-[1.6] text-muted">{info.overview}</span>}
      </button>
      <div className="mt-3 flex justify-end">
        <BuildButton path={latest.path} root={root} />
      </div>
    </div>
  )
}
