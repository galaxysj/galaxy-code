import { ClampedText, ScrolledContext } from '../ClampedText'
import { UserControl } from './UserControl'
import { AlignLeft, AppWindow, ArrowDown, ChevronRight, CircleAlert, File as FileIcon, FileText, GitCommitHorizontal, Globe, MessageCircle, MessageSquareText, Monitor, Package, Plug, Redo2, SquareTerminal, Undo2 } from 'lucide-react'
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AssistantItem, Chat, FileDiff, Item, MentionChip, NoticeItem, ReasoningItem, ToolItem, TurnItem, UserItem } from '@shared/types'
import { basename, cn, formatBytes, formatDuration, plural, relativeTime, relativeTo } from '../../lib/utils'
import { COMMENTS_MARKER } from '../../lib/comments'
import { GIT_COMMAND_ICON, gitCommandFor } from '../../lib/gitCommands'
import { isTerminalRead, isToolOutputRead, readPath, toolActivityTitle } from '../../lib/toolActivity'
import { AgentScope, useStore } from '../../store'
import { DiffStat } from '../DiffView'
import { Composer } from '../Composer'
import { Markdown } from '../Markdown'
import { FileIcon as FileTypeIcon } from '../ProjectFiles'
import { cleanError } from '../Settings'
import { Button, CopyButton, IconButton, Modal, SkillIcon, Spinner } from '../ui'
import { AppContextCard } from '../AppContextCard'
import { ExploreGroup, RollingText, StopAgentButton, computerApp, isBrowsing, isCompactable, isExplore, isHiddenAgentMessage, PresentTool, ToolBlock, type TimelineContext } from './Tools'

const CHIP_ICON = { skill: Package, file: FileText, chat: MessageCircle, browser: Globe, computer: Monitor, app: AppWindow, mcp: Plug, terminal: SquareTerminal, git: GitCommitHorizontal }

/** Shows the / and @ picks in a sent message as inline chips. */
function MessageText({ text, mentions }: { text: string; mentions?: MentionChip[] }): ReactNode {
  if (!mentions?.length) return text
  const byToken = new Map(mentions.map((chip) => [chip.token, chip]))
  const pattern = new RegExp(`(${[...byToken.keys()].sort((a, b) => b.length - a.length).map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g')
  return text.split(pattern).map((part, index) => {
    const chip = byToken.get(part)
    if (!chip) return part
    const command = chip.kind === 'git' ? gitCommandFor(chip.label) : undefined
    const Icon = command ? GIT_COMMAND_ICON[command] : CHIP_ICON[chip.kind]
    return (
      <span key={index} title={chip.title ?? part} className="whitespace-nowrap text-link" style={chip.kind === 'git' ? { color: 'var(--orange)' } : chip.color ? { color: chip.color } : undefined}>
        <span className="mr-[0.3em] inline-flex h-[1em] items-center align-[-0.15em]">{chip.kind === 'app' && chip.icon ? <img src={chip.icon} alt="" width={17} height={17} className="max-w-none shrink-0" /> : chip.kind === 'file' ? <FileTypeIcon name={chip.label} size={11} /> : chip.kind === 'skill' ? <SkillIcon icon={chip.icon} color={chip.color} size={13} fallback={<Icon size={13} />} /> : <Icon size={13} />}</span>
        {chip.displayName ?? chip.label}
      </span>
    )
  })
}

/** A Build message carries a one-line instruction, then the plan itself. */
function planBody(text: string): string {
  const split = text.indexOf('\n\n')
  return split < 0 ? text : text.slice(split + 2)
}

/** The comments sent with a message, as one card that opens to the list. */
function SentComments({ comments }: { comments: NonNullable<UserItem['prompt']>['comments'] & object }): ReactNode {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex min-w-0 max-w-[85%] flex-col items-end gap-1.5">
      <button type="button" onClick={() => setOpen((value) => !value)} className="flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-2xl border border-line bg-bg px-3 text-[13px] font-medium text-fg hover:[background-image:linear-gradient(var(--bg-hover),var(--bg-hover))]">
        <MessageSquareText size={14} className="text-muted" />
        {comments.length} {comments.length === 1 ? 'comment' : 'comments'}
      </button>
      {open && (
        <div className="w-full rounded-xl border border-line bg-elev p-1">
          {comments.map((comment, index) => (
            <div key={index} className="flex items-start gap-2 rounded-lg px-2 py-1.5">
              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded bg-[#ff3b30] text-[10px] font-semibold text-white">{index + 1}</span>
              <div className="min-w-0 flex-1 text-[12.5px]">
                <div className="truncate text-[11.5px] text-subtle">{comment.source}{comment.detail ? ` · ${comment.detail}` : ''}</div>
                <div className="selectable whitespace-pre-wrap break-words text-fg">{comment.note}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const UserMessage = memo(function UserMessage({ item, chatId }: { item: UserItem; chatId: string }): ReactNode {
  const openAttachment = useStore((s) => s.openAttachment)
  const openFile = useStore((s) => s.openFile)
  const idle = useStore((s) => s.chats[chatId]?.status !== 'running' && s.chats[chatId]?.status !== 'awaiting')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ text: string; files: boolean } | null>(null)
  // The comment list at the end of the text is shown as a card instead.
  const sentComments = item.prompt?.comments ?? []
  const cut = sentComments.length ? item.text.indexOf(COMMENTS_MARKER) : -1
  const shownText = cut >= 0 ? item.text.slice(0, cut).trim() : item.text
  const revert = (messageOnly = false): void => {
    setError(null)
    setBusy(true)
    window.galaxy.chats.revert(chatId, item.id, messageOnly)
      .then((problem) => { if (problem) setError({ text: problem, files: true }) })
      .catch((err: unknown) => setError({ text: cleanError(err), files: false }))
      .finally(() => setBusy(false))
  }
  return (
    <div className="group/user flex flex-col items-end pb-3 pt-5 first:pt-0">
      {item.attachments.length > 0 && (
        <div className="mb-1.5 flex max-w-[85%] flex-wrap justify-end gap-1.5">
          {item.attachments.map((file) => {
            if (file.appContext) return <AppContextCard key={file.id} file={file} small onOpen={openAttachment} />
            return file.preview ? (
              <button key={file.id} type="button" onClick={() => openAttachment(file)} className="h-16 w-16 cursor-zoom-in overflow-hidden rounded-lg border border-line" title={file.name}>
                <img src={file.preview} alt="" className="h-full w-full object-cover" draggable={false} />
              </button>
            ) : (
              <button key={file.id} type="button" onClick={() => openAttachment(file)} className="flex h-8 items-center gap-1.5 rounded-lg border border-line bg-elev px-2 text-[12px] text-muted hover:text-fg" title={file.path}>
                <FileIcon size={12.5} />
                <span className="max-w-[160px] truncate">{file.name}</span>
                <span className="text-subtle">{formatBytes(file.size)}</span>
              </button>
            )
          })}
        </div>
      )}
      {sentComments.length > 0 && (
        <div className="mb-1.5 flex items-start justify-end gap-1.5">
          {!shownText && item.revertible && idle && (
            <IconButton label="Revert to before this message" size="sm" disabled={busy} onClick={() => revert()} className="mt-1.5 shrink-0 text-subtle">
              <Undo2 size={14} />
            </IconButton>
          )}
          <SentComments comments={sentComments} />
        </div>
      )}
      {item.mode && <div className="mb-1 text-[11.5px] font-medium text-subtle">{item.mode === 'plan' ? 'Plan mode' : item.mode === 'multitask' ? 'Multitask mode' : 'Ask mode'}</div>}
      {item.plan ? (
        <div role="button" tabIndex={0} title="Open the plan" onClick={() => openFile(item.plan!)} onKeyDown={(event) => { if (event.key === 'Enter') openFile(item.plan!) }} className="-mx-2.5 flex flex-col self-stretch rounded-xl bg-elev py-2 pl-2.5 pr-1.5 text-left bubble-ring">
          <div className="flex items-center gap-2">
            <FileText size={14} className="shrink-0" style={{ color: 'var(--orange)' }} />
            <span className="shrink-0 text-[13.5px] font-medium text-fg">Build plan</span>
            <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-subtle" title={item.plan}>{basename(item.plan)}</span>
            {item.revertible && idle && (
              <IconButton label="Revert to before this message" size="sm" disabled={busy} onClick={(event) => { event.stopPropagation(); revert() }} className="shrink-0 text-subtle">
                <Undo2 size={14} />
              </IconButton>
            )}
          </div>
          <div className="plan-preview relative mt-1.5 max-h-[6.2em] overflow-hidden pr-1 text-[13px] leading-[1.55]">
            <Markdown text={planBody(item.text)} root={item.plan.slice(0, item.plan.lastIndexOf('/'))} />
          </div>
        </div>
      ) : shownText && (
        <div className="user-bubble relative max-w-[85%] rounded-[20px] px-3.5 py-2">
          <div className="selectable min-w-0 whitespace-pre-wrap break-words text-[15px] leading-[1.5] text-fg">
            <ClampedText contentKey={shownText} lineHeight={22.5} lines={4} scrolledLines={1}>
              <MessageText text={shownText} mentions={item.mentions} />
            </ClampedText>
          </div>
          {/* Hovering the message fades its end and offers to go back to before it. */}
          {item.revertible && idle && (
            <span className="pointer-events-none absolute inset-y-0 right-0 flex w-20 items-start justify-end rounded-r-[20px] bg-[linear-gradient(to_left,var(--user-bubble)_55%,transparent)] pr-1.5 pt-[7px] opacity-0 transition-opacity group-hover/user:opacity-100">
              <button type="button" disabled={busy} onClick={() => revert()} title="Restore the chat and files to before this message" aria-label="Restore checkpoint" className="pointer-events-auto flex h-6 w-6 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-fg disabled:opacity-50">
                <Undo2 size={14} />
              </button>
            </span>
          )}
        </div>
      )}
      {error && <ErrorDialog title="Could not revert" message={error.text} onClose={() => setError(null)} action={error.files ? { label: 'Revert Message Only', onClick: () => revert(true) } : undefined} />}
      <div className="mt-1 flex h-5 items-center gap-1.5">
        <CopyButton text={item.text} label="Copy message" size={12} className="opacity-0 transition-opacity group-hover/user:opacity-100" />
      </div>
    </div>
  )
})

export function ErrorDialog({ title, message, onClose, action, onFix }: { title: string; message: string; onClose(): void; action?: { label: string; onClick(): void }; onFix?(): void }): ReactNode {
  return (
    <Modal onClose={onClose} className="w-[420px] max-w-full p-5">
      <div className="flex items-start gap-3">
        <CircleAlert size={18} className="mt-0.5 shrink-0 text-danger" />
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-semibold text-fg">{title}</div>
          <div className="selectable mt-1.5 whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-muted">{message}</div>
        </div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        {action && <Button size="sm" onClick={action.onClick}>{action.label}</Button>}
        <Button size="sm" onClick={onClose}>Close</Button>
        {onFix && <Button variant="primary" size="sm" onClick={onFix}>Fix with Agent</Button>}
      </div>
    </Modal>
  )
}

/** After a revert: the reverted message in a message box of its own, and a redo note at the right below it. */
function RevertedEditor({ chat }: { chat: Chat }): ReactNode {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const redo = (): void => {
    setBusy(true)
    window.galaxy.chats.redo(chat.id).catch((err: unknown) => setError(cleanError(err))).finally(() => setBusy(false))
  }
  return (
    <div className="activity-reveal ml-auto w-full max-w-[85%] pt-5">
      <Composer
        edit={{ key: `revert:${chat.id}`, message: chat.reverted! }}
        footer={
          // A quiet note at the right; hovering it swaps in the redo button, in the same spot.
          <div className="group/redo ml-auto flex h-6 items-center">
            <span className={cn('px-1 text-[12.5px] text-subtle group-hover/redo:hidden', busy && 'hidden')}>Redo checkpoint</span>
            <button type="button" disabled={busy} onClick={redo} title="Bring back the chat and files from before the restore" className={cn('h-6 items-center gap-1.5 rounded-md px-2 text-[12.5px] text-fg transition-colors hover:bg-hover disabled:opacity-60', busy ? 'flex' : 'hidden group-hover/redo:flex')}>
              {busy ? <Spinner size={12} /> : <Redo2 size={13} />} Redo
            </button>
          </div>
        }
      />
      {error && <ErrorDialog title="Could not redo" message={error} onClose={() => setError(null)} />}
    </div>
  )
}

const AssistantMessage = memo(function AssistantMessage({ item, root, tight }: { item: AssistantItem; root: string | null; tight?: boolean }): ReactNode {
  if (!item.text.trim()) return null
  return (
    <div className={tight ? 'pt-2' : 'py-2'}>
      <Markdown text={item.text} root={root} className="text-[15px]!" />
    </div>
  )
})

function Notice({ item }: { item: NoticeItem }): ReactNode {
  if (item.level === 'error') {
    return (
      <div className="my-2 flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/8 px-3 py-2 text-[12.5px] text-fg">
        <CircleAlert size={14} className="mt-[2px] shrink-0 text-danger" />
        <span className="selectable min-w-0 whitespace-pre-wrap break-words">{item.text}</span>
      </div>
    )
  }
  return (
    <div className="flex h-7 items-center gap-2 text-[13.5px] text-subtle">
      <span className="selectable truncate">{item.text}</span>
    </div>
  )
}

function mergeDiffs(items: ToolItem[]): FileDiff[] {
  const merged = new Map<string, FileDiff>()
  for (const item of items) {
    if (item.tool !== 'edit' && item.tool !== 'create') continue
    if (item.status !== 'done') continue
    for (const diff of item.meta?.diffs ?? []) {
      const existing = merged.get(diff.path)
      if (existing) {
        existing.added += diff.added
        existing.removed += diff.removed
        existing.deleted = diff.deleted
      } else {
        merged.set(diff.path, { ...diff })
      }
    }
  }
  return [...merged.values()]
}

/** How many changed files the turn's card lists before "Show more". */
const CHANGES_SHOWN = 5

function TurnFooter({ item, folded, changes, answer, root }: { item: TurnItem; folded: boolean; changes: FileDiff[]; answer: string; root: string | null }): ReactNode {
  const openFile = useStore((s) => s.openFile)
  const [showAll, setShowAll] = useState(false)
  return (
    <div className="group/turn pb-2 pt-1">
      {changes.length > 0 && (
        <div className="mb-2 overflow-hidden rounded-2xl border border-line bg-white px-3 py-2.5 text-[13px] text-fg">
          <div className="flex h-6 items-center justify-between gap-3">
            <span className="text-muted">{plural(changes.length, 'File')} Changed</span>
            <button type="button" onClick={() => useStore.getState().createPanelTab('review', root)} className="text-muted transition-colors hover:text-fg">Review</button>
          </div>
          <div className="mt-1 space-y-0.5">
            {(showAll ? changes : changes.slice(0, CHANGES_SHOWN)).map((diff) => (
              <button key={diff.path} type="button" onClick={() => openFile(diff.path)} className="-mx-1 flex h-7 w-[calc(100%+0.5rem)] min-w-0 items-center gap-2 rounded-lg px-1 text-left transition-colors hover:bg-hover">
                <AlignLeft size={14} className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate">{basename(diff.path)}</span>
                <DiffStat added={diff.added} removed={diff.removed} />
              </button>
            ))}
            {changes.length > CHANGES_SHOWN && (
              <button type="button" onClick={() => setShowAll(!showAll)} className="-mx-1 flex h-7 items-center gap-1 rounded-lg px-1 text-muted transition-colors hover:text-fg">
                {showAll ? 'Show less' : `Show ${changes.length - CHANGES_SHOWN} more`}
                <ChevronRight size={13} className={cn('transition-transform', showAll ? '-rotate-90' : 'rotate-90')} />
              </button>
            )}
          </div>
        </div>
      )}
      {(answer || !folded) && (
        <div className="flex h-7 items-center gap-2 text-[14px] text-subtle">
          {!folded && <span>{item.interrupted ? `Stopped after ${formatDuration(item.durationMs)}` : `Worked for ${formatDuration(item.durationMs)}`}</span>}
          {answer && <CopyButton text={answer} label="Copy response" size={14} className="-ml-1" />}
          {answer && <span title={new Date(item.ts + (item.durationMs ?? 0)).toLocaleString()}>{(() => { const ago = relativeTime(item.ts + (item.durationMs ?? 0)); return ago === 'now' ? 'just now' : `${ago} ago` })()}</span>}
        </div>
      )}
    </div>
  )
}

/** A finished turn's work, folded above its final response. */
function WorkGroup({ item, blocks, ctx }: { item: TurnItem; blocks: Block[]; ctx: TimelineContext }): ReactNode {
  // A turn that just ended starts open so its work visibly folds away.
  const [open, setOpen] = useState(() => !!blocks.length && Date.now() - item.ts < 3000)
  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => setOpen(false)))
    return () => cancelAnimationFrame(frame)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const label = item.interrupted ? `Stopped after ${formatDuration(item.durationMs)}` : `Worked for ${formatDuration(item.durationMs)}`
  return (
    <div className="py-1">
      <button
        type="button"
        onClick={blocks.length ? () => setOpen(!open) : undefined}
        disabled={!blocks.length}
        aria-expanded={blocks.length ? open : undefined}
        className={cn('group/work flex h-7 items-center gap-1.5 text-left text-[15px] text-muted', blocks.length ? 'hover:text-fg' : 'cursor-default')}
      >
        <span>{label}</span>
        {blocks.length > 0 && <ChevronRight size={14} className={cn('shrink-0 text-subtle opacity-0 transition-all group-hover/work:opacity-100', open && 'rotate-90 opacity-100')} />}
      </button>
      {blocks.length > 0 && (
        <div className="fold" data-open={open} inert={!open}>
          <div className="min-h-0 overflow-hidden"><Blocks blocks={blocks} ctx={ctx} /></div>
        </div>
      )}
    </div>
  )
}

type Block =
  | { type: 'item'; item: Item }
  | { type: 'explore'; items: (ToolItem | ReasoningItem)[]; key: string; scope: string }
  | { type: 'browse'; items: (ToolItem | ReasoningItem)[]; key: string; scope: string }
  | { type: 'computer'; items: (ToolItem | ReasoningItem)[]; key: string; scope: string; app?: string }
  | { type: 'turn'; item: TurnItem; changes: FileDiff[]; answer: string; folded: boolean }
  | { type: 'work'; item: TurnItem; blocks: Block[] }
  | { type: 'present'; items: ToolItem[]; key: string }

function buildBlocks(items: Item[], all: Item[], topLevel: boolean, compact = false, fold = true): Block[] {
  const blocks: Block[] = []
  let turnStart = 0
  let turnKey = items[0]?.id ?? 'empty'
  let blockStart = 0
  for (let index = 0; index < items.length; index++) {
    const item = items[index]
    if (item.kind === 'user') turnKey = item.id
    const scope = `${item.parentId ?? 'main'}:${turnKey}`
    if (isHiddenAgentMessage(item)) continue
    // The plan shows above the message box instead of in the log.
    if (item.kind === 'tool' && item.tool === 'task') continue
    // Successful deliveries are collected at the bottom of their own turn.
    if (item.kind === 'tool' && item.tool === 'present' && item.status === 'done' && item.meta?.files?.length) continue
    // An empty response placeholder is not a visible boundary between activities.
    if (item.kind === 'assistant' && !item.text.trim()) continue
    if (item.kind === 'reasoning' && !item.streaming && !item.text.trim()) continue
    if (compact && isCompactable(item)) {
      const last = blocks[blocks.length - 1]
      if (last?.type === 'explore') last.items.push(item)
      else blocks.push({ type: 'explore', items: [item], key: item.id, scope })
      continue
    }
    if (isBrowsing(item)) {
      const last = blocks[blocks.length - 1]
      if (last?.type === 'browse') last.items.push(item)
      else blocks.push({ type: 'browse', items: [item], key: item.id, scope })
      continue
    }
    if (item.kind === 'tool' && item.tool === 'computer') {
      const last = blocks[blocks.length - 1]
      const app = computerApp(item)
      // A call that names no app stays with the one before it, and each app gets a group of its own. Agents can name an app in any case.
      if (last?.type === 'computer' && (!app || !last.app || app.toLowerCase() === last.app.toLowerCase())) {
        last.items.push(item)
        last.app ??= app
      } else blocks.push({ type: 'computer', items: [item], key: item.id, scope, app })
      continue
    }
    if (item.kind === 'reasoning' || isExplore(item)) {
      const last = blocks[blocks.length - 1]
      if (last?.type === 'explore' || (item.kind === 'reasoning' && (last?.type === 'browse' || last?.type === 'computer'))) last.items.push(item)
      else blocks.push({ type: 'explore', items: [item], key: item.id, scope })
      continue
    }
    if (item.kind === 'turn') {
      if (!topLevel) continue
      const slice = items.slice(turnStart, index)
      const ids = new Set(slice.map((i) => i.id))
      // Subagent edits belong to the turn that spawned them.
      const tools = all.filter((i): i is ToolItem => i.kind === 'tool' && (ids.has(i.id) || (!!i.parentId && ids.has(i.parentId))))
      const lastAnswer = [...slice].reverse().find((i): i is AssistantItem => i.kind === 'assistant' && !!i.text.trim())
      // Fold everything before the final response under the turn's duration.
      const answerAt = blocks.findLastIndex((block, at) => at >= blockStart && block.type === 'item' && block.item.kind === 'assistant')
      const workEnd = answerAt === -1 ? blocks.length : answerAt
      // A turn that used no tools has nothing to fold away.
      const foldTurn = fold && tools.length > 0
      if (foldTurn) blocks.splice(blockStart, workEnd - blockStart, { type: 'work', item, blocks: blocks.slice(blockStart, workEnd) })
      const presented = tools.filter((tool) => tool.tool === 'present' && tool.status === 'done' && !!tool.meta?.files?.length)
      if (presented.length) blocks.push({ type: 'present', items: presented, key: item.id })
      blocks.push({ type: 'turn', item, changes: mergeDiffs(tools), answer: lastAnswer?.text ?? '', folded: fold })
      blockStart = blocks.length
      turnStart = index + 1
      continue
    }
    blocks.push({ type: 'item', item })
    if (item.kind === 'user') blockStart = blocks.length
  }
  if (topLevel) {
    const ids = new Set(items.slice(turnStart).map((item) => item.id))
    const presented = all.filter((item): item is ToolItem => item.kind === 'tool' && item.tool === 'present' && item.status === 'done' && !!item.meta?.files?.length && (ids.has(item.id) || (!!item.parentId && ids.has(item.parentId))))
    if (presented.length) blocks.push({ type: 'present', items: presented, key: turnKey })
  }
  return blocks
}

function Blocks({ blocks, ctx, running = false, stickyMessages = false }: { blocks: Block[]; ctx: TimelineContext; running?: boolean; stickyMessages?: boolean }): ReactNode {
  if (stickyMessages) {
    const turns: { key: string; blocks: Block[] }[] = []
    for (const block of blocks) {
      if (block.type === 'item' && block.item.kind === 'user') turns.push({ key: block.item.id, blocks: [] })
      if (!turns.length) turns.push({ key: 'history', blocks: [] })
      turns[turns.length - 1].blocks.push(block)
    }
    return <>{turns.map((turn) => <section key={turn.key} className="chat-turn relative"><Blocks blocks={turn.blocks} ctx={ctx} running={running && turn === turns[turns.length - 1]} /></section>)}</>
  }
  return (
    <>
      {blocks.map((block, index) => {
        if (block.type === 'present') return (
          <section key={`present:${block.key}`} aria-label="Presented files" className="activity-reveal mb-3 mt-4 w-full space-y-3">
            {block.items.map((item) => <PresentTool key={item.id} item={item} />)}
          </section>
        )
        if (block.type === 'explore' || block.type === 'browse' || block.type === 'computer') return <ExploreGroup key={block.key} items={block.items} disclosureKey={`${ctx.chatId}:${block.scope}:${block.key}`} active={running && index === blocks.length - 1} browsing={block.type === 'browse'} computer={block.type === 'computer'} ctx={ctx} />
        if (block.type === 'work') return <WorkGroup key={`work:${block.item.id}`} item={block.item} blocks={block.blocks} ctx={ctx} />
        if (block.type === 'turn') return <TurnFooter key={block.item.id} item={block.item} folded={block.folded} changes={block.changes} answer={block.answer} root={ctx.root} />
        const item = block.item
        switch (item.kind) {
          case 'user':
            // An event resuming the agent is not a message from the user.
            if (item.event) return null
            return <UserMessage key={item.id} item={item} chatId={ctx.chatId} />
          case 'assistant':
            if (ctx.handOver?.after !== item.id) return <AssistantMessage key={item.id} item={item} root={ctx.root} />
            return <Fragment key={item.id}><AssistantMessage item={item} root={ctx.root} tight />{ctx.handOver.node}</Fragment>
          case 'tool':
            return <ToolBlock key={item.id} item={item} ctx={ctx} />
          case 'notice':
            return <Notice key={item.id} item={item} />
          default:
            return null
        }
      })}
    </>
  )
}

/** A running tool as the status line words it: the verb and what it works on, such as "Reading src/app.tsx". */
function statusTitle(item: ToolItem, root: string | null, home: string): string {
  if (item.tool === 'read') {
    const path = readPath(item)
    if (path && !isTerminalRead(item) && !isToolOutputRead(item)) return `Reading ${relativeTo(root, path, home)}`
  }
  const title = toolActivityTitle(item)
  return item.tool === 'bash' ? `Running ${title.charAt(0).toLowerCase()}${title.slice(1)}` : title
}

/** What the agent is doing right now, in a few words, for the collapsed status line. Null while it writes its reply. */
function liveStatus(items: Item[], root: string | null, home: string, idle = 'Planning Next Moves'): string | null {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]
    // Thinking stays one word; a tool names what it works on.
    if (item.kind === 'reasoning' && item.streaming) return 'Thinking'
    if (item.kind === 'assistant' && item.streaming && item.text.trim()) return null
    if (item.kind === 'tool' && (item.status === 'running' || item.status === 'pending')) return statusTitle(item, root, home)
  }
  return idle
}

/** Fast steps flash by too quickly to read: each status stays up a little longer than it ran, the next ones queueing behind it. */
const STATUS_HOLD_MS = 800
const STATUS_QUEUE = 3

function useHeldStatus(status: string | undefined, hold: boolean): string | undefined {
  const [shown, setShown] = useState(status)
  const queue = useRef<string[]>([])
  const since = useRef(Date.now())
  const timer = useRef<number | undefined>(undefined)
  const advance = useCallback((): void => {
    const next = queue.current.shift()
    if (next === undefined) return
    setShown(next)
    since.current = Date.now()
    timer.current = queue.current.length ? window.setTimeout(advance, STATUS_HOLD_MS) : undefined
  }, [])
  useEffect(() => {
    if (!hold || status === undefined) return
    const last = queue.current[queue.current.length - 1] ?? shown
    if (status === last) return
    queue.current = [...queue.current, status].slice(-STATUS_QUEUE)
    if (timer.current === undefined) {
      const wait = Math.max(0, STATUS_HOLD_MS - (Date.now() - since.current))
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => { timer.current = undefined; advance() }, wait)
    }
  }, [status, hold]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return hold ? (shown ?? status) : status
}

function WorkingIndicator({ since, status }: { since: number; status?: string }): ReactNode {
  // Each status stays up long enough to read, then the changed words roll up into the next.
  const held = useHeldStatus(status, true)
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [])
  const elapsed = Date.now() - since
  return (
    <div className="flex h-7 items-center gap-2 overflow-hidden text-[15px]">
      {/* Only the words that change roll up, the old ones out the top. */}
      <span className="shimmer min-w-0 truncate"><RollingText text={held ?? status ?? 'Thinking'} /></span>
      {elapsed > 5000 && <span className="font-mono text-[11px] tabular-nums text-subtle">{formatDuration(elapsed)}</span>}
    </div>
  )
}

interface TimelineProps {
  chat: Chat
  items: Item[]
  root: string | null
}

/** A subagent's work. In the side panel (`panel`), `shown` says whether its tab is the one in front. Permission requests from any subagent of the chat come up under it, so they can be answered without opening the one that asked. */
export function AgentTimeline({ chatId, agentId, root, panel = false, shown = true }: { chatId: string; agentId: string; root: string | null; panel?: boolean; shown?: boolean }): ReactNode {
  const panelOpen = useStore((s) => s.panelOpen)
  const items = useStore((s) => s.items[chatId])
  const compact = useStore((s) => s.settings.toolDensity === 'compact')
  const scroller = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const { ctx, activity, agent } = useMemo(() => {
    const all = items ?? []
    const children = new Map<string, Item[]>()
    const agentNames = new Map<string, string>([['main', 'Main']])
    for (const item of all) {
      if (item.kind === 'tool' && item.tool === 'agent') agentNames.set(item.id, item.title)
      if (item.parentId) children.set(item.parentId, [...(children.get(item.parentId) ?? []), item])
    }
    const ctx: TimelineContext = { chatId, root, children, agentNames, latestTaskId: null, renderBlocks: (list) => <Blocks blocks={buildBlocks(list, all, false, compact)} ctx={ctx} running={agent?.status === 'running'} /> }
    const agent = all.find((item): item is ToolItem => item.id === agentId && item.kind === 'tool')
    return { ctx, agent, activity: children.get(agentId) ?? [] }
  }, [items, chatId, agentId, root, compact])
  useLayoutEffect(() => { if (follow.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight }, [items])
  const running = agent?.status === 'running'
  return (
    <div className="chat-surface flex h-full min-h-0 flex-col">
      <div ref={scroller} onScroll={() => { const el = scroller.current; if (el) follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 }} className="min-h-0 flex-1 overflow-y-auto">
        {/* The same column as the chat, so a subagent's work reads the way the chat's does. */}
        <div className="chat-column mx-auto w-full max-w-[780px] px-6 pb-10 pt-4">
          <div className="flex h-7 items-center gap-2 text-[15px] text-muted">
            <span className={cn('min-w-0 truncate', running && 'shimmer')}>{agent?.title ?? 'Subagent'}</span>
            <span className="shrink-0 text-[12px] text-subtle">{agent?.status === 'done' ? 'Completed' : agent?.meta?.stopped ? 'Stopped' : agent?.status === 'error' ? 'Failed' : 'Working'}</span>
            {running && <StopAgentButton chatId={chatId} agentId={agentId} className="ml-auto" />}
          </div>
          {activity.length ? ctx.renderBlocks(activity) : <div className="py-1.5 text-[14px] text-subtle">{running ? 'Starting…' : 'No recorded activity.'}</div>}
          {agent?.output && !running && !activity.some((item) => item.kind === 'assistant' && !!item.text.trim()) && <Markdown text={agent.output} root={root} />}
          {running && <WorkingIndicator since={agent?.ts ?? Date.now()} status="Working" />}
        </div>
      </div>
      {/* The chat's own message box, sending to this subagent. Its permission requests take the box's place, as they do in the chat. */}
      <AgentScope.Provider value={agentId}><Composer agent={{ id: agentId, running, shown: shown && (!panel || panelOpen), panel }} /></AgentScope.Provider>
    </div>
  )
}

export function Timeline({ chat, items, root }: TimelineProps): ReactNode {
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const [atBottom, setAtBottom] = useState(true)
  const [scrolled, setScrolled] = useState(false)
  const compact = useStore((s) => s.settings.toolDensity === 'compact')
  const fold = useStore((s) => s.settings.foldWork !== false)
  const homeDir = useStore((s) => s.homeDir)
  const newUi = useStore((s) => s.settings.newUi)

  const { top, ctx } = useMemo(() => {
    const children = new Map<string, Item[]>()
    const agentNames = new Map<string, string>([['main', 'Main']])
    const top: Item[] = []
    let latestTaskId: string | null = null
    for (const item of items) {
      if (item.kind === 'tool' && item.tool === 'agent') agentNames.set(item.id, item.title)
      if (item.parentId) {
        const list = children.get(item.parentId)
        if (list) list.push(item)
        else children.set(item.parentId, [item])
      } else {
        top.push(item)
        if (item.kind === 'tool' && item.meta?.tasks?.length) latestTaskId = item.id
      }
    }
    const ctx: TimelineContext = {
      chatId: chat.id,
      root,
      children,
      agentNames,
      latestTaskId,
      renderBlocks: (list) => <Blocks blocks={buildBlocks(list, items, false, compact)} ctx={ctx} />
    }
    return { top, ctx }
  }, [items, chat.id, root, compact])

  const blocks = useMemo(() => buildBlocks(top, items, true, compact, fold), [top, items, compact, fold])
  // After a restore, the turns it took out stay in view below the message box, dimmed, until something new is sent.
  const [undone, setUndone] = useState<Item[]>([])
  useEffect(() => {
    if (!chat.reverted) { setUndone([]); return }
    let cancelled = false
    void window.galaxy.chats.undoneItems(chat.id).then((list) => { if (!cancelled) setUndone(list) }).catch(() => { if (!cancelled) setUndone([]) })
    return () => { cancelled = true }
  }, [chat.id, chat.reverted])
  const undoneBlocks = useMemo(() => {
    // The first message is the one in the box above, so it is left out here.
    const rest = undone.filter((item) => !item.parentId)
    const first = rest.findIndex((item) => item.kind === 'user')
    return buildBlocks(first >= 0 ? rest.slice(first + 1) : rest, undone, true, compact)
  }, [undone, compact])
  // A tab handed over in the latest turn, once that turn has ended.
  const handOver = chat.status === 'running' || chat.status === 'awaiting' ? undefined : items
    .slice(items.findLastIndex((item) => item.kind === 'user' && !item.parentId) + 1)
    .findLast((item): item is ToolItem => item.kind === 'tool' && !item.parentId && item.status === 'done' && !!item.meta?.control && !item.meta.control.done)
  // The reply the button sits under: the last one written after the hand-over.
  const answerId = handOver && items.slice(items.indexOf(handOver) + 1).findLast((item) => item.kind === 'assistant' && !item.parentId && !!item.text.trim())?.id

  const onScroll = useCallback(() => {
    const el = scroller.current
    if (!el) return
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 60
    stick.current = near
    setAtBottom(near)
    setScrolled(el.scrollTop > 0)
  }, [])

  // Follow new content only while the reader is already at the bottom.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [items, chat.status])

  useLayoutEffect(() => {
    stick.current = true
    setAtBottom(true)
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [chat.id])

  const lastUser = [...top].reverse().find((i) => i.kind === 'user')
  // With tool calls expanded a streaming thought shows its own open "Thinking" block, so the bottom indicator would repeat it; closed, the roller stays.
  const expand = useStore((s) => s.settings.expandToolCalls !== false)
  const thinkingLive = top.slice(lastUser ? top.indexOf(lastUser) + 1 : 0).some((item) => item.kind === 'reasoning' && !!item.streaming)
  const barType = useStore((s) => s.settings.statusBarType ?? 'planning')
  const barWord = barType === 'working' ? 'Working' : barType === 'thinking' ? 'Thinking' : 'Planning Next Moves'
  // With tool calls expanded the steps show in the timeline, so the bar keeps to the one chosen word.
  const live = liveStatus(top.slice(lastUser ? top.indexOf(lastUser) + 1 : 0), root, homeDir, barWord)
  const status = chat.compacting ? 'Compacting context' : expand && live !== null ? barWord : live

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scroller} onScroll={onScroll} className="h-full overflow-y-auto">
        <ScrolledContext.Provider value={scrolled}>
        <div className="chat-column mx-auto w-full max-w-[780px] px-6 pb-10 pt-4">
          <Blocks blocks={blocks} ctx={handOver && answerId ? { ...ctx, handOver: { after: answerId, node: <UserControl key={handOver.id} chatId={chat.id} item={handOver} /> } } : ctx} running={chat.status === 'running'} stickyMessages />
          {handOver && !answerId && <UserControl key={handOver.id} chatId={chat.id} item={handOver} />}
          {chat.resumeAfter && chat.status !== 'running' && (
            <div className="flex items-center gap-3 py-4 text-[12px] text-subtle">
              <div className="h-px flex-1 bg-line" />
              <span className="min-w-0 truncate">Will resume after {chat.resumeAfter}</span>
              <div className="h-px flex-1 bg-line" />
            </div>
          )}
          {chat.reverted && chat.status !== 'running' && <RevertedEditor key={chat.reverted.text} chat={chat} />}
          {chat.reverted && chat.status !== 'running' && undoneBlocks.length > 0 && <div className="undone-turns pt-2"><Blocks blocks={undoneBlocks} ctx={ctx} /></div>}
          {chat.status === 'running' && status !== null && (chat.compacting || !(expand && thinkingLive && status === 'Thinking')) && <WorkingIndicator since={chat.runStartedAt ?? lastUser?.ts ?? Date.now()} status={status} />}
        </div>
        </ScrolledContext.Provider>
      </div>
      {!atBottom && (
        <button
          type="button"
          onClick={() => {
            const el = scroller.current
            if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
          }}
          className="fade-in absolute bottom-3 left-1/2 flex h-7 w-7 -translate-x-1/2 items-center justify-center rounded-full bg-elev text-muted shadow-pop hover:text-fg"
          title="Jump to latest"
        >
          <ArrowDown size={14} />
        </button>
      )}
    </div>
  )
}
