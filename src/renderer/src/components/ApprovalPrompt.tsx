import { ArrowBigUp, CornerDownLeft, Monitor } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { ToolItem } from '@shared/types'
import { basename } from '../lib/utils'
import { inputFields, stepLines } from '../lib/friendlyInput'
import { toolActivityTitle } from '../lib/toolActivity'
import { useStore } from '../store'
import { Button } from './ui'
import { DiffStat, DiffView } from './DiffView'
import { commandPrograms, FieldList, ToolKindIcon } from './timeline/Tools'

/** Replaces the message box while a concrete action is waiting for approval. */
export function ApprovalPrompt({ chatId, item, remaining, onRespond }: {
  chatId: string
  item: ToolItem
  remaining: number
  onRespond(id: string): void
}): ReactNode {
  const approval = item.approval!
  const [note, setNote] = useState('')
  const [noting, setNoting] = useState(false)
  const sending = useRef(false)
  const notify = useStore((s) => s.notify)
  const input = item.input as Record<string, unknown> | null
  const command = item.meta?.command ?? (typeof input?.command === 'string' ? input.command : '')
  // Everything else shows as plain labeled lines, never as raw JSON.
  const fields = command ? [] : inputFields(item.input).filter((field) => !['Title', 'Description', 'Steps'].includes(field.label))
  const diffs = item.meta?.diffs ?? []
  const fileEdit = item.tool === 'edit' || item.tool === 'create' || item.tool === 'memory'

  const respond = useCallback(async (decision: 'allow' | 'allow-session' | 'deny'): Promise<void> => {
    if (sending.current) return
    sending.current = true
    try {
      // The backend publishes the resolved item before acknowledging this request.
      await window.galaxy.chats.approve(chatId, approval.id, decision, decision === 'deny' ? note.trim() || undefined : undefined)
      onRespond(approval.id)
    } catch (err) {
      sending.current = false
      notify(err instanceof Error ? err.message : 'Could not respond to the permission request', 'error')
    }
  }, [chatId, approval.id, note, notify, onRespond])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || document.querySelector('[data-popover]')) return
      const typing = !!(event.target as HTMLElement | null)?.closest('input, textarea, [contenteditable]')
      if (event.key === 'Enter' && !event.isComposing && (!typing || event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        // Giving away the whole computer takes a deliberate click.
        if (approval.fullAccess) return
        // Shift+Enter always allows it in this chat; Enter allows it once.
        if (event.shiftKey && approval.sessionKey) void respond('allow-session')
        else void respond('allow')
      } else if (event.key === 'Escape' && !(event.target as HTMLElement | null)?.closest('input, textarea')) {
        event.preventDefault()
        void respond('deny')
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [respond, approval.fullAccess])

  if (approval.fullAccess) {
    return (
      <section role="region" aria-label="Full access request" className="composer-swap min-w-0 rounded-2xl border border-danger/40 bg-elev px-4 py-3.5 shadow-composer">
        <div className="flex items-start gap-2.5">
          <Monitor size={17} className="mt-0.5 shrink-0 text-danger" />
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] font-semibold text-fg">Allow full access to the computer?</div>
            <p className="mt-1 text-[12.5px] leading-snug text-muted">The agent will see your screen and use your mouse and keyboard in any app until this turn ends. You cannot use your computer meanwhile. Press Esc at any time to take it back.</p>
            {approval.reason && <p className="mt-2 break-words text-[13px] text-fg">{approval.reason}</p>}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-end gap-1.5">
          <Button size="sm" className="mr-auto" onClick={() => void respond('deny')}>Decline</Button>
          {approval.sessionKey && approval.sessionLabel && <Button size="sm" title={approval.sessionLabel} onClick={() => void respond('allow-session')}>Allow in this chat</Button>}
          <Button variant="danger" size="sm" onClick={() => void respond('allow')}>Allow full access</Button>
        </div>
      </section>
    )
  }

  const isCommand = item.tool === 'bash' && !!command
  const description = typeof input?.description === 'string' && input.description.trim() ? input.description.trim() : toolActivityTitle(item)
  const programs = isCommand ? commandPrograms(command) : ''
  const [program, ...rest] = command.split(/(\s+)/)
  const runLabel = isCommand ? 'Run' : 'Allow'
  const browserLines = item.tool === 'browser' || item.tool === 'computer' ? stepLines(item, false) : []
  const browserTitle = (item.tool === 'browser' || item.tool === 'computer') && typeof input?.title === 'string' ? input.title : null
  return (
    <section role="region" aria-label="Permission request" className="composer-swap min-w-0 overflow-hidden rounded-2xl border border-line bg-[var(--tool-card)]">
      <div className="flex h-11 items-center gap-2 border-b border-line px-3.5 text-[15px]">
        <ToolKindIcon item={item} />
        <span className="min-w-0 truncate text-muted">{browserTitle ?? description}</span>
        {programs && <span className="shrink-0 text-subtle">{programs}</span>}
        {remaining > 1 && <span className="ml-auto shrink-0 text-[12px] text-subtle">1 of {remaining}</span>}
      </div>
      {approval.reason && <p className="px-3.5 pt-2.5 text-[12.5px] leading-snug text-muted">{approval.reason}</p>}
      {isCommand ? (
        <pre className="selectable max-h-44 overflow-auto whitespace-pre-wrap break-words px-3.5 pt-3 font-mono text-[13.5px] leading-relaxed text-fg"><span className="select-none text-subtle">$ </span><span className="text-[#c2410c] dark:text-[#f0883e]">{program}</span>{rest.join('')}</pre>
      ) : browserLines.length > 0 ? (
        <ul className="selectable mx-3.5 mt-3 max-h-44 overflow-auto rounded-lg border border-line bg-inset px-3 py-1 text-[15px] text-muted">
          {browserLines.map((line, index) => {
            const [verb, ...words] = line.split(' ')
            return <li key={index} className="flex h-7 min-w-0 items-center gap-1.5"><span className="shrink-0">{verb}</span><span className="min-w-0 truncate text-subtle">{words.join(' ')}</span></li>
          })}
        </ul>
      ) : fileEdit && diffs.length > 0 ? (
        <div role="region" aria-label="Proposed file changes" tabIndex={0} className="activity-output-surface activity-reveal mx-3.5 mt-3 max-h-28 min-w-0 overflow-auto overscroll-contain rounded-lg border border-line">
          {diffs.map((diff, index) => (
            <div key={`${diff.path}:${index}`} className="border-b border-line last:border-b-0">
              <div className="sticky top-0 z-10 flex h-8 items-center gap-2 border-b border-line bg-elev px-3">
                <span className="min-w-0 flex-1 truncate text-[12px] text-fg" title={diff.path}>{basename(diff.path)}</span>
                <DiffStat added={diff.added} removed={diff.removed} />
              </div>
              <DiffView diff={diff} maxHeight={null} />
            </div>
          ))}
        </div>
      ) : !browserTitle && fields.length > 0 && (
        <div className="mx-3.5 mt-3 overflow-hidden rounded-lg border border-line bg-inset">
          <FieldList fields={fields} className="max-h-44" />
        </div>
      )}
      {noting && (
        <input autoFocus value={note} onChange={(event) => setNote(event.target.value)} onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            void respond('deny')
          }
          if (event.key === 'Escape') {
            event.stopPropagation()
            setNoting(false)
          }
        }} placeholder="Tell the agent what to do instead" className="composer-swap mx-3.5 mt-3 h-8 w-[calc(100%-28px)] rounded-lg border border-line-strong bg-inset px-2.5 text-[12.5px] placeholder:text-subtle" />
      )}
      <div className="flex items-center gap-1.5 px-2.5 pb-2.5 pt-3">
        <button type="button" onClick={() => noting ? void respond('deny') : setNoting(true)} className="mr-auto h-8 rounded-lg px-2 text-[14px] text-muted hover:bg-hover hover:text-fg">{noting ? 'Send and skip' : 'Skip with a note'}</button>
        <button type="button" onClick={() => void respond('deny')} className="h-8 rounded-lg px-2.5 text-[14px] text-muted hover:bg-hover hover:text-fg">Skip</button>
        {approval.sessionKey && approval.sessionLabel && (
          <button type="button" title={approval.sessionLabel} onClick={() => void respond('allow-session')} className="flex h-8 items-center gap-1.5 rounded-lg bg-hover px-2.5 text-[14px] text-fg hover:bg-line">
            Always {runLabel}
            <span className="flex items-center text-subtle"><ArrowBigUp size={14} /><CornerDownLeft size={14} /></span>
          </button>
        )}
        <button type="button" onClick={() => void respond('allow')} className="flex h-8 items-center gap-1.5 rounded-lg bg-[#3b82f6] px-2.5 text-[14px] text-white hover:opacity-90">
          {runLabel} <CornerDownLeft size={14} className="opacity-80" />
        </button>
      </div>
    </section>
  )
}
