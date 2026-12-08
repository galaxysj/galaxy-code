import { TaskMark } from './TaskMark'
import {
  AppWindow,
  ArrowUp,
  Check,
  ChevronDown,
  CircleQuestionMark,
  File as FileIcon,
  Folder,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  CircleAlert,
  FileText,
  GitBranch,
  GitCommitHorizontal,
  Globe,
  Laptop,
  FilePenLine,
  Hand,
  LockOpen,
  ShieldCheck,
  Monitor,
  Paperclip,
  Plug,
  Plus,
  MessageCircle,
  MessageSquareText,
  MessagesSquare,
  Package,
  Play,
  Square,
  SquareTerminal,
  Search,
  Sparkles,
  X,
  FoldVertical,
  Gauge,
  Minus,
  Pencil,
  Trash2,
  CircleCheck,
  CircleDashed,
  CircleDot,
} from 'lucide-react'
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from 'react'
import type { AgentMode, Attachment, Chat, ContextBreakdown, GitCommand, InstalledApp, Item, PermissionMode, ProjectFileEntry, PromptMentions, ResolvedModel, UsageReport, RevertedMessage, SkillInfo, ToolItem } from '@shared/types'
import { basename, cn, tildify } from '../lib/utils'
import { GIT_COMMAND_ICON, GIT_COMMANDS, gitCommandFor, gitToken, runGitCommand } from '../lib/gitCommands'
import { AgentScope, useActiveChat, useChatId, useRunConfig, useStore, type PanelTab } from '../store'
import { FileIcon as FileTypeIcon } from './ProjectFiles'
import { AcpOptions } from './AcpOptions'
import { FastIcon, ModelPicker, UltrafastIcon } from './ModelPicker'
import { ModelBrandIcon } from './SubscriptionIcon'
import { isAcpAutoName, AUTO_MODEL, PREMIUM_MODEL, needsCredits, usesGalaxyTools } from '@shared/catalog'
import { SUBSCRIPTION_ACCOUNT } from '@shared/types'
import type { ModelBrand } from '@shared/models'
import { ApprovalPrompt } from './ApprovalPrompt'
import { LoginPrompt } from './LoginPrompt'
import { PagePromptForm } from './PagePromptForm'
import { SubscriptionPicker } from './SubscriptionPicker'
import { AppContextCard } from './AppContextCard'
import { buildComments, COMMENTS_MARKER, type ComposerComment } from '../lib/comments'
import { Button, MenuItem, MenuSeparator, Popover, SkillIcon, Spinner, TextInput } from './ui'
import { ReviewPlanCard } from './PlanReview'
import { openLink } from '../lib/openLink'

/** Each mode has its own icon, shown on the button and beside it in the menu. */
const PERMISSION_MODES: { value: PermissionMode; label: string; description: string; icon: typeof Hand }[] = [
  { value: 'auto', label: 'Auto', icon: ShieldCheck, description: 'A safety model approves routine work and asks you about risky actions.' },
  { value: 'ask', label: 'Ask for Approval', icon: Hand, description: 'Commands, edits and browser actions wait for you.' },
  { value: 'accept-edits', label: 'Accept Edits', icon: FilePenLine, description: 'File changes inside the working directory run automatically. Other actions ask for approval.' },
  { value: 'full', label: 'Full Access', icon: LockOpen, description: 'Everything runs without asking. Use with care.' }
]

function PermissionPicker(): ReactNode {
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const { permissionMode } = useRunConfig()
  const setPermissionMode = useStore((s) => s.setPermissionMode)
  const agentId = useContext(AgentScope)
  const setAgentRun = useStore((s) => s.setAgentRun)
  const chatId = useChatId()
  const current = PERMISSION_MODES.find((m) => m.value === permissionMode) ?? PERMISSION_MODES[0]
  return (
    <>
      <button
        ref={anchor}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title={`Permissions: ${current.label}`}
        aria-label={`Permissions: ${current.label}`}
        className={cn(
          'flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-hover',
          permissionMode === 'full' ? 'text-warn' : 'text-subtle hover:text-fg',
          open && 'bg-hover'
        )}
      >
        <current.icon size={12} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} placement="top-end" className="w-[300px] p-1">
        {PERMISSION_MODES.map((mode) => {
          return (
            <button
              key={mode.value}
              type="button"
              onClick={() => {
                if (agentId && chatId) setAgentRun(chatId, agentId, { permissionMode: mode.value })
                else setPermissionMode(mode.value, chatId)
                setOpen(false)
              }}
              className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-hover"
            >
              <mode.icon size={14} className="mt-[1px] shrink-0 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px] text-fg">{mode.label}</span>
                <span className="block text-[11.5px] leading-snug text-muted">
                  {mode.value === 'auto' ? 'Approves routine work and asks you about risky actions.' : mode.description}
                </span>
              </span>
              {mode.value === permissionMode && <Check size={13} className="mt-[3px] shrink-0 text-fg" />}
            </button>
          )
        })}
      </Popover>
    </>
  )
}

function NewProjectForm({ onDone, onBack }: { onDone(projectId: string): void; onBack(): void }): ReactNode {
  const homeDir = useStore((s) => s.homeDir)
  const notify = useStore((s) => s.notify)
  const [name, setName] = useState('')
  const [path, setPath] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const trimmed = name.trim()
  const target = path ?? (trimmed ? `${homeDir}/Documents/Galaxy/${trimmed}` : null)

  const create = async (): Promise<void> => {
    if (!trimmed && !path) return
    setBusy(true)
    try {
      const project = await window.galaxy.projects.create({ name: trimmed || undefined, path: path ?? undefined })
      onDone(project.id)
    } catch (err) {
      notify(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'Could not create the project', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="w-[320px] p-3">
      <div className="mb-2.5 text-[12.5px] font-medium text-fg">New project</div>
      <TextInput
        autoFocus
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void create()
        }}
        placeholder={path ? basename(path) : 'Project name'}
      />
      <button
        type="button"
        onClick={async () => {
          const picked = await window.galaxy.projects.pickFolder()
          if (picked) setPath(picked)
        }}
        className="mt-2 flex h-7.5 w-full items-center gap-2 rounded-md border border-dashed border-line-strong px-2.5 text-left text-[12.5px] text-muted transition-colors hover:bg-hover hover:text-fg"
      >
        <FolderOpen size={13.5} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">{path ? tildify(path, homeDir) : 'Choose an existing folder…'}</span>
        {path && (
          <X
            size={12}
            className="shrink-0 text-subtle hover:text-fg"
            onClick={(event) => {
              event.stopPropagation()
              setPath(null)
            }}
          />
        )}
      </button>
      <p className="mt-2 min-h-[30px] text-[11.5px] leading-snug text-subtle">
        {target ? (
          <>
            {path ? 'Uses' : 'Creates'} <span className="font-mono text-muted">{tildify(target, homeDir)}</span>
          </>
        ) : (
          'Name it to create a folder in Documents/Galaxy, or choose a folder you already have.'
        )}
      </p>
      <div className="mt-2 flex justify-end gap-1.5">
        <Button variant="ghost" size="sm" onClick={onBack}>
          Back
        </Button>
        <Button variant="primary" size="sm" disabled={busy || (!trimmed && !path)} onClick={() => void create()}>
          Create project
        </Button>
      </div>
    </div>
  )
}

function ProjectChip({ chat }: { chat: Chat | null }): ReactNode {
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const projects = useStore((s) => s.projects)
  const draft = useStore((s) => s.draft)
  const setDraft = useStore((s) => s.setDraft)
  const projectId = chat ? chat.projectId : draft.projectId
  const project = projects.find((p) => p.id === projectId) ?? null
  const locked = chat !== null
  const Icon = project ? (project.isGit ? FolderGit2 : Folder) : Folder

  const close = useCallback(() => {
    setOpen(false)
    setCreating(false)
  }, [])

  return (
    <>
      <button
        ref={anchor}
        type="button"
        disabled={locked}
        onClick={() => setOpen(!open)}
        title={project?.path}
        className={cn(
          'flex h-6 max-w-[240px] items-center gap-1 rounded-md px-1.5 text-[12.5px] text-muted transition-colors',
          !locked && 'hover:bg-hover hover:text-fg',
          open && 'bg-hover text-fg'
        )}
      >
        {locked && <Icon size={12.5} className="shrink-0" />}
        <span className="truncate">{project?.name ?? 'No project'}</span>
        {!locked && <ChevronDown size={11} className={cn('picker-chevron shrink-0 opacity-60', open && 'rotate-180')} />}
      </button>
      <Popover open={open} onClose={close} anchor={anchor} placement="top-start" className="overflow-hidden">
        {creating ? (
          <NewProjectForm
            onBack={() => setCreating(false)}
            onDone={(id) => {
              setDraft({ projectId: id, workspace: 'local' })
              close()
            }}
          />
        ) : (
          <div className="w-[260px] p-1">
            <div className="max-h-[260px] overflow-y-auto">
              <MenuItem
                icon={<Folder size={13.5} />}
                label="No Project"
                selected={projectId === null}
                onClick={() => {
                  setDraft({ projectId: null, workspace: 'local' })
                  close()
                }}
              />
              {projects.map((entry) => (
                <MenuItem
                  key={entry.id}
                  icon={entry.isGit ? <FolderGit2 size={13.5} /> : <Folder size={13.5} />}
                  label={entry.name}
                  selected={projectId === entry.id}
                  onClick={() => {
                    setDraft({ projectId: entry.id, workspace: 'local' })
                    close()
                  }}
                />
              ))}
            </div>
            <MenuSeparator />
            <MenuItem icon={<FolderPlus size={13.5} />} label="New Project" onClick={() => setCreating(true)} />
          </div>
        )}
      </Popover>
    </>
  )
}

/** The checked-out branch as a button: pick another to switch to, or create one from the current commit. */
function BranchPicker({ projectId, branch, onChange }: { projectId: string; branch: string; onChange(branch: string): void }): ReactNode {
  const anchor = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [branches, setBranches] = useState<string[]>([])
  const notify = useStore((s) => s.notify)
  useEffect(() => {
    if (!open) return
    setQuery('')
    setCreating(false)
    let current = true
    void window.galaxy.projects.branches(projectId).then((result) => { if (current) setBranches(result.branches) })
    return () => { current = false }
  }, [open, projectId])
  const name = query.trim()
  const shown = creating ? [] : branches.filter((entry) => entry.toLowerCase().includes(name.toLowerCase()))
  const exists = branches.includes(name)
  const go = (target: string, create: boolean): void => {
    if (busy || (!create && target === branch)) { setOpen(false); return }
    setBusy(true)
    void window.galaxy.projects.switchBranch(projectId, target, create)
      .then((next) => { onChange(next); setOpen(false); notify(create ? `Created and switched to ${next}.` : `Switched to ${next}.`) })
      .catch((error: unknown) => notify(String(error instanceof Error ? error.message : error).replace(/^Error invoking remote method [^:]+: (Error: )?/, ''), 'error'))
      .finally(() => setBusy(false))
  }
  const create = (): void => {
    if (name && !exists) go(name, true)
    else { setCreating(true); setQuery(''); input.current?.focus() }
  }
  return (
    <>
      <button
        ref={anchor}
        type="button"
        onClick={() => setOpen(!open)}
        title="Switch or create a branch"
        className={cn('flex h-6 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-[12.5px] text-muted transition-colors hover:bg-hover hover:text-fg', open && 'bg-hover text-fg')}
      >
        <GitBranch size={12.5} className="shrink-0" />
        <span className="max-w-[200px] truncate">{branch}</span>
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} placement="top-start" className="w-[280px] overflow-hidden p-0">
        <label className="flex h-11 items-center gap-2.5 px-3.5 text-muted">
          <Search size={15} className="shrink-0" />
          <input
            ref={input}
            autoFocus
            value={query}
            disabled={busy}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                if (creating || (name && !exists && !shown.length)) { if (name) go(name, true) }
                else if (shown[0]) go(shown[0], false)
              }
              if (event.key === 'Escape' && creating) { event.stopPropagation(); setCreating(false); setQuery('') }
            }}
            placeholder={creating ? 'New branch name...' : 'Search branches...'}
            aria-label={creating ? 'New branch name' : 'Search branches'}
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-fg outline-none placeholder:text-subtle"
          />
          {busy && <Spinner size={13} className="shrink-0 text-subtle" />}
        </label>
        {!creating && <>
          <div className="border-t border-line" />
          <div className="max-h-[240px] overflow-y-auto p-1.5">
            {shown.map((entry) => (
              <button key={entry} type="button" disabled={busy} onClick={() => go(entry, false)} className="flex h-[34px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-[13.5px] text-fg transition-colors hover:bg-hover disabled:opacity-50">
                <span className="min-w-0 flex-1 truncate">{entry}</span>
                {entry === branch && <Check size={15} className="shrink-0" />}
              </button>
            ))}
            {!shown.length && <div className="px-2.5 py-2 text-[12.5px] text-subtle">No matching branches.</div>}
          </div>
        </>}
        <div className="border-t border-line p-1.5">
          <button type="button" disabled={busy || (creating && !name)} onClick={() => (creating ? go(name, true) : create())} className="flex h-[34px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13.5px] text-fg transition-colors hover:bg-hover disabled:opacity-50">
            <Plus size={15} className="shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate">{name && !exists ? `Create Branch "${name}"` : 'Create Branch'}</span>
          </button>
        </div>
      </Popover>
    </>
  )
}

/** Local or Worktree, offered only for projects that are git repositories. */
function WorkspaceToggle({ chat }: { chat: Chat | null }): ReactNode {
  const projects = useStore((s) => s.projects)
  const draft = useStore((s) => s.draft)
  const setDraft = useStore((s) => s.setDraft)
  const projectId = chat ? chat.projectId : draft.projectId
  const project = projects.find((p) => p.id === projectId)
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [branch, setBranch] = useState<string | null>(null)

  const worktreeBranch = chat?.worktree?.branch
  useEffect(() => {
    setBranch(null)
    if (!projectId || worktreeBranch) return
    let current = true
    void window.galaxy.projects.git(projectId).then((info) => { if (current) setBranch(info.branch) })
    return () => { current = false }
  }, [chat?.id, projectId, worktreeBranch])

  if (!project?.isGit) return null
  if (chat) {
    return (
      <>
        {worktreeBranch ? (
          <span className="flex h-6 min-w-0 items-center gap-1.5 px-1.5 text-[12.5px] text-muted" title="Branch">
            <GitBranch size={12.5} className="shrink-0" />
            <span className="max-w-[200px] truncate">{worktreeBranch}</span>
          </span>
        ) : branch && projectId ? <BranchPicker projectId={projectId} branch={branch} onChange={setBranch} /> : null}
        <span className="flex h-6 shrink-0 items-center gap-1.5 px-1.5 text-[12.5px] text-muted" title={chat.worktree?.path ?? project.path}>
          <Laptop size={12.5} className="shrink-0" />
          {chat.worktree || chat.workspace === 'worktree' ? 'Worktree' : 'This Mac'}
        </span>
      </>
    )
  }
  const worktree = draft.workspace === 'worktree'
  return (
    <>
      {branch && projectId && <BranchPicker projectId={projectId} branch={branch} onChange={setBranch} />}
      <button
        ref={anchor}
        type="button"
        onClick={() => setOpen(!open)}
        className={cn('flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[12.5px] text-muted transition-colors hover:bg-hover hover:text-fg', open && 'bg-hover text-fg')}
      >
        {worktree ? <GitBranch size={12.5} className="shrink-0" /> : <Laptop size={12.5} className="shrink-0" />}
        <span>{worktree ? 'New worktree' : 'This Mac'}</span>
        <ChevronDown size={11} className={cn('picker-chevron shrink-0 opacity-60', open && 'rotate-180')} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} placement="top-start" className="w-[260px] p-1">
        <MenuItem icon={<Laptop size={13.5} />} label="This Mac" selected={!worktree} onClick={() => { setDraft({ workspace: 'local' }); setOpen(false) }} />
        <MenuItem icon={<GitBranch size={13.5} />} label="New worktree" selected={worktree} onClick={() => { setDraft({ workspace: 'worktree' }); setOpen(false) }} />
      </Popover>
    </>
  )
}

function AttachmentChip({ file, onRemove }: { file: Attachment; onRemove(): void }): ReactNode {
  const openAttachment = useStore((s) => s.openAttachment)
  return (
    <div className="group/att relative shrink-0">
      {file.preview ? (
        <button type="button" onClick={() => openAttachment(file)} className="block h-14 w-14 cursor-zoom-in overflow-hidden rounded-lg border border-line" title={`Preview ${file.name}`}>
          <img src={file.preview} alt={file.name} className="h-full w-full object-cover" draggable={false} />
        </button>
      ) : (
        <button type="button" onClick={() => openAttachment(file)} className="flex h-14 max-w-[190px] items-center gap-2 rounded-lg border border-line bg-inset px-2.5 text-left" title={file.path}>
          <FileIcon size={15} className="shrink-0 text-muted" />
          <span className="min-w-0 truncate text-[12px] text-fg">{file.name}</span>
        </button>
      )}
      <button
        type="button"
        onClick={onRemove}
        className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-fg text-bg opacity-0 transition-opacity group-hover/att:opacity-100"
        title="Remove"
      >
        <X size={10} strokeWidth={3} />
      </button>
    </div>
  )
}

/** Everything in the one-line composer but the text and the model name: padding, gaps and the round buttons. */
const COMPACT_CHROME = 116
/** Matches `.composer-compact .composer-model`. */
const COMPACT_MODEL_MAX = 260

const MODES: Record<AgentMode, { label: string; command: string; description: string; placeholder: string; icon: typeof Globe; tone: string }> = {
  ask: { label: 'Ask', command: 'ask', description: 'Answer questions with read-only tools. Nothing is changed.', placeholder: 'Ask questions', icon: CircleQuestionMark, tone: 'var(--green)' },
  plan: { label: 'Plan', command: 'plan', description: 'Research and write a plan before building.', placeholder: 'Describe what to plan', icon: FileText, tone: 'var(--orange)' },
  multitask: { label: 'Multitask', command: 'multitask', description: 'Split the request into tasks that subagents work on in parallel.', placeholder: 'Describe the tasks', icon: MessageCircle, tone: 'var(--purple)' }
}

/** Commands that open a side chat. Text after the command becomes its first message. */
const SIDE_COMMANDS = ['side', 'btw']
const MULTITASK_ULTRA = "Multitask can't be used with Ultra mode."
const SIDE_COMMAND = /^\/(?:side|btw)(?:\s+|$)/i

/** How full the context is, as a ring toward the point where history is compacted (90% of the window). Details on hover. */
const CONTEXT_PARTS: { key: keyof ContextBreakdown | 'conversation'; label: string; color: string }[] = [
  { key: 'system', label: 'System prompt', color: '#71717a' },
  { key: 'tools', label: 'Tool definitions', color: '#7c4ddb' },
  { key: 'training', label: 'Training Data', color: '#0e9488' },
  { key: 'rules', label: 'Rules', color: '#3a8a55' },
  { key: 'skills', label: 'Skills', color: '#a86a24' },
  { key: 'mcp', label: 'MCP & dynamic tools', color: '#c03a7f' },
  { key: 'subagents', label: 'Subagent definitions', color: '#2f6fd6' },
  { key: 'conversation', label: 'Conversation', color: '#c2502a' }
]

const compactTokens = (value: number): string => value >= 1000 ? `${(value / 1000).toFixed(1)}K` : String(value)

/** The context breakdown opened from the ring: how full the window is and what fills it. */
function ContextCard({ used, size, breakdown, onClose, anchor }: { used: number; size: number; breakdown?: ContextBreakdown; onClose(): void; anchor: HTMLElement | null }): ReactNode {
  // Sits right above the message box, at its full width.
  let box: Element | null | undefined = anchor
  while (box && !box.querySelector('.composer-swap')) box = box.parentElement
  const rect = box?.querySelector('.composer-swap')?.getBoundingClientRect()
  const fixed = breakdown ? Object.values(breakdown).reduce((sum, value) => sum + (value ?? 0), 0) : 0
  const values = { ...(breakdown ?? { system: 0, tools: 0, rules: 0, skills: 0, mcp: 0, subagents: 0 }), conversation: breakdown ? Math.max(0, used - fixed) : used }
  const total = Math.max(used, fixed)
  const rows = CONTEXT_PARTS.filter((part) => (values[part.key] ?? 0) > 0)
  return (
    <div className="pop-in fixed z-30 rounded-2xl border border-line bg-elev px-5 pb-3 pt-3.5 text-[15px] text-fg" style={rect ? { left: rect.left, width: rect.width, bottom: window.innerHeight - rect.top + 10 } : { right: 16, bottom: 120, width: 560 }}>
      <div className="flex items-center gap-2.5">
        <span>Context Usage</span>
        <button type="button" aria-label="Close" title="Close" onClick={onClose} className="ml-auto flex h-6 w-6 items-center justify-center rounded-md text-subtle hover:bg-hover hover:text-fg"><Minus size={16} /></button>
      </div>
      <div className="mt-3 flex items-center text-muted tabular-nums">
        <span>{Math.round((total / size) * 100)}% Full</span>
        <span className="ml-auto">~{compactTokens(total)} / {compactTokens(size)} Tokens</span>
      </div>
      <div className="mt-3 flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-hover">
        {rows.map((part) => <span key={part.key} className="h-full rounded-full" style={{ width: `${((values[part.key] ?? 0) / size) * 100}%`, minWidth: 4, background: part.color }} />)}
      </div>
      <div className="mt-3 flex flex-col">
        {rows.map((part) => (
          <div key={part.key} className="flex h-[25px] items-center gap-2">
            <span className="h-3 w-3 shrink-0 rounded-[2px]" style={{ background: part.color }} />
            <span>{part.label}</span>
            <span className="ml-auto text-muted tabular-nums">{compactTokens(values[part.key] ?? 0)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function ContextRing({ used, size, subscription, breakdown }: { used: number; size: number; subscription: string; breakdown?: ContextBreakdown }): ReactNode {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: MouseEvent): void => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent): void => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', outside)
    window.addEventListener('keydown', escape)
    return () => { window.removeEventListener('mousedown', outside); window.removeEventListener('keydown', escape) }
  }, [open])
  const limit = Math.floor(size * 0.9)
  const ratio = Math.min(1, used / limit)
  const radius = 6
  const circumference = 2 * Math.PI * radius
  const auto = usesGalaxyTools(subscription)
  const summary = `Context: ${used.toLocaleString()} of ${size.toLocaleString()} tokens (${Math.round((used / size) * 100)}%)`
  const hint = auto ? `Compacts automatically at ${limit.toLocaleString()} (90%). Type /compact to do it now.` : subscription === 'Claude' ? 'Type /compact to compact the conversation now.' : ''
  return (
    <span ref={root} className="relative mx-1 flex h-7 w-5 shrink-0 items-center justify-center">
      {open && <ContextCard used={used} size={size} breakdown={breakdown} anchor={root.current} onClose={() => setOpen(false)} />}
      <button type="button" aria-label={`${summary}${hint ? `. ${hint}` : ''}`} aria-expanded={open} onClick={() => setOpen(!open)} className="group/ring flex h-7 w-5 items-center justify-center">
      {!open && <span className="pointer-events-none absolute bottom-full right-0 z-30 mb-1 w-max max-w-[280px] rounded-lg border border-line bg-elev px-2.5 py-1.5 text-[12px] leading-snug text-fg opacity-0 shadow-sm transition-opacity group-hover/ring:opacity-100">
        <span className="block tabular-nums">{summary}</span>
        {hint && <span className="mt-0.5 block text-muted">{hint}</span>}
      </span>}
      <svg width="16" height="16" viewBox="0 0 16 16" className="-rotate-90">
        <circle cx="8" cy="8" r={radius} fill="none" stroke="currentColor" strokeWidth="2" className="text-line-strong" />
        <circle cx="8" cy="8" r={radius} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - ratio)} className={ratio >= 0.85 ? 'text-warn' : 'text-subtle'} />
      </svg>
      </button>
    </span>
  )
}

function ModeChip({ mode, onClear }: { mode: AgentMode; onClear(): void }): ReactNode {
  const { label, description, icon: Icon, tone } = MODES[mode]
  return (
    <span
      title={description}
      className="ml-1 flex h-6 shrink-0 items-center gap-1 rounded-full pl-2.5 pr-1 text-[13px] font-medium"
      style={{ color: tone, background: `color-mix(in srgb, ${tone} 14%, transparent)` }}
    >
      <Icon size={14} />
      <span>{label}</span>
      <button
        type="button"
        title={`Turn off ${label} mode`}
        aria-label={`Turn off ${label} mode`}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onClear}
        className="flex h-5 w-5 items-center justify-center rounded-full opacity-80 transition-opacity hover:opacity-100"
      >
        <X size={13} />
      </button>
    </span>
  )
}

function AddMenu({ onAdd }: { onAdd(): void }): ReactNode {
  return (
    <button
      type="button"
      title="Add context"
      aria-label="Add context"
      onMouseDown={(event) => event.preventDefault()}
      onClick={onAdd}
      className="composer-bubble flex h-6 w-6 items-center justify-center rounded-full bg-active text-muted transition-colors hover:bg-hover hover:text-fg"
    >
      <Plus size={14} />
    </button>
  )
}

/** Terminal color and cursor codes, removed before output goes to the model. */
const ANSI = /\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07]*(?:\x07|\x1b\\)/g

/** The Google Chrome app: shown as Chrome with its own icon, but handed to the agent as the browser tool's chrome target. */
function isChromeApp(path: string): boolean {
  return /\/Google Chrome\.app\/?$/.test(path)
}

/** Seeds the picker state from mentions a message was sent with. */
function selectedFrom(mentions: PromptMentions | undefined): SelectedMention[] {
  if (!mentions?.chips) return []
  return mentions.chips.flatMap((chip): SelectedMention[] => {
    const id = `${chip.kind}:${chip.token}`
    if (chip.kind === 'browser') return [{ id, kind: 'browser', token: chip.token }]
    if (chip.kind === 'computer') return [{ id, kind: 'computer', token: chip.token }]
    if (chip.kind === 'app') {
      if (mentions.chrome && chip.title && isChromeApp(chip.title)) return [{ id: `app:${chip.title}`, kind: 'app', token: chip.token, name: 'Chrome', path: chip.title, icon: chip.icon }]
      const entry = mentions.apps?.find(({ name }) => name === chip.label)
      return entry ? [{ id: `app:${entry.path}`, kind: 'app', token: chip.token, name: entry.name, path: entry.path, icon: chip.icon }] : []
    }
    if (chip.kind === 'git') {
      const command = gitCommandFor(chip.label)
      return command ? [{ id, kind: 'git', token: chip.token, command }] : []
    }
    if (chip.kind === 'file') {
      const file = mentions.files.find((entry) => entry.name === chip.label)
      return file ? [{ id, kind: 'file', token: chip.token, name: file.name, path: file.path }] : []
    }
    if (chip.kind === 'skill') {
      const skill = mentions.skills.find((entry) => entry.name === chip.label)
      return skill ? [{ id, kind: 'skill', token: chip.token, name: skill.name, displayName: chip.displayName, path: skill.path, icon: chip.icon, color: chip.color }] : []
    }
    if (chip.kind === 'mcp') {
      if (chip.title) return [{ id: `mcp:${chip.title}`, kind: 'mcp', token: chip.token, server: chip.title, name: chip.label }]
      const tool = mentions.tools.find((entry) => entry.name === chip.label || chip.label.endsWith(`/${entry.name}`))
      return tool ? [{ id, kind: 'mcp', token: chip.token, server: tool.server, name: chip.label, tool: tool.name }] : []
    }
    return []
  })
}

/**
 * The message box. With `edit` it is a second box inside the timeline for a reverted
 * message: prefilled, with its own draft, and without the bar's workspace row or approvals.
 */
/** Where a message box on a subagent's page sends: to that subagent, which reads it before its next step. `shown` says whether the page is in front; `panel` that it is a side panel tab, so the chat's own message box keeps main's requests. */
export interface AgentTarget { id: string; running: boolean; shown: boolean; panel: boolean }

export function Composer({ centered, edit, footer, agent }: { centered?: boolean; edit?: { key: string; message: RevertedMessage }; footer?: ReactNode; agent?: AgentTarget }): ReactNode {
  const chat = useActiveChat()
  const activeChatId = useStore((s) => s.activeChatId)
  const chats = useStore((s) => s.chats)
  const allChatItems = useStore((s) => s.items)
  const draft = useStore((s) => s.draft)
  const mcp = useStore((s) => s.mcp)
  const mcpServers = useStore((s) => s.settings.mcpServers)
  const chromeControl = useStore((s) => s.settings.browserAgentControl && s.settings.browserChromeControl)
  const panelTabs = useStore((s) => s.panelTabs)
  const terminalOutput = useStore((s) => s.terminalOutput)
  const mentionQueue = useStore((s) => s.mentionQueue)
  const settingsOpen = useStore((s) => s.settingsOpen !== null)
  const key = edit?.key ?? (agent && chat ? `${chat.id}:agent:${agent.id}` : chat?.id) ?? 'new'
  const [queueCollapsed, setQueueCollapsed] = useState(false)
  const text = useStore((s) => s.composerText[key] ?? '')
  const attachments = useStore((s) => s.composerAttachments[key]) ?? EMPTY
  const comments = useStore((s) => s.composerComments[key]) ?? NO_COMMENTS
  const setComments = useStore((s) => s.setComposerComments)
  const setText = useStore((s) => s.setComposerText)
  const setAttachments = useStore((s) => s.setComposerAttachments)
  const send = useStore((s) => s.send)
  const openSideChat = useStore((s) => s.openSideChat)
  const runConfig = useRunConfig()
  const { model, subscription, acp } = runConfig
  const models = useStore((s) => s.models)
  const pickModel = useStore((s) => s.pickModel)
  const setAcpOption = useStore((s) => s.setAcpOption)
  const setRunOptions = useStore((s) => s.setRunOptions)
  const [usageBubble, setUsageBubble] = useState<string | null>(null)
  const chatId = useChatId()
  // Galaxy Code's own tools enforce the modes, also for Claude Code; ACP agents take Ask and Plan as their own modes and multitask with Galaxy's Agent tool.
  const galaxyTools = usesGalaxyTools(model?.subscription)
  const claude = model?.subscription === 'Claude'
  const modesAvailable = galaxyTools || claude || !!acp
  // The error that stopped the last run stays above the box, with no Continue or Commit chips beside it, until it is dismissed or a message is sent.
  const [dismissedError, setDismissedError] = useState<string | null>(null)
  const errorKey = chat?.error ? `${chat.id}:${chat.updatedAt}:${chat.error}` : null
  const errorShown = !edit && !agent && !!errorKey && errorKey !== dismissedError && chat?.status !== 'running'
  const storedMode = useStore((s) => s.composerMode[key])
  const setComposerMode = useStore((s) => s.setComposerMode)
  const mode = modesAvailable ? storedMode : undefined
  // /compact summarizes a Galaxy model's history, or asks Claude Code to compact its own session; ACP agents keep their own context.
  const canCompact = !edit && !!chat && (galaxyTools || claude)
  const compactChat = (): void => {
    if (!chat) return
    void window.galaxy.chats.compact(chat.id).catch((error: unknown) => useStore.getState().notify(String(error instanceof Error ? error.message : error), 'error'))
  }
  // Multitask hides Ultra, so the composer stops showing it too.
  const ultra = runConfig.ultra && mode !== 'multitask'
  const textarea = useRef<HTMLTextAreaElement>(null)
  const wrapProbe = useRef<HTMLDivElement>(null)
  const modelSlot = useRef<HTMLSpanElement>(null)
  const extraSlot = useRef<HTMLSpanElement>(null)
  const messageBox = useRef<HTMLDivElement>(null)
  const layoutSnapshot = useRef<{ key: string; compact: boolean; height: number; positions: Map<Element, DOMRect> } | null>(null)
  const layoutAnimations = useRef<Animation[]>([])
  const [wrapped, setWrapped] = useState(false)
  const [mention, setMention] = useState<{ trigger: '/' | '@'; start: number; end: number; query: string } | null>(null)
  const [skills, setSkills] = useState<SkillInfo[]>([])
  const [mentionFiles, setMentionFiles] = useState<ProjectFileEntry[]>([])
  const [mentionApps, setMentionApps] = useState<InstalledApp[]>([])
  const computerUse = useStore((s) => s.settings.computerUse)
  const ultraMode = useStore((s) => s.settings.ultraMode !== false)
  const [mentionIndex, setMentionIndex] = useState(0)
  useEffect(() => {
    if (settingsOpen) {
      setMention(null)
      setMentionIndex(0)
    }
  }, [settingsOpen])
  const [selectedMentions, setSelectedMentions] = useState<SelectedMention[]>(() => selectedFrom(edit?.message.mentions))
  // Mentions added from elsewhere, such as Add to Chat in a terminal, go at the end of the message.
  useEffect(() => {
    if (edit || chat?.side || mentionQueue.length === 0) return
    const queued = useStore.getState().takeMentions()
    let current = useStore.getState().composerText[key] ?? ''
    const added: SelectedMention[] = []
    for (const item of queued) {
      if (item.kind === 'skill') {
        const { skill } = item
        const token = `@ ${skill.displayName ?? skill.name}`
        added.push({ id: `skill:${skill.path}`, kind: 'skill', token, name: skill.name, displayName: skill.displayName, path: skill.path, icon: skill.icon, color: skill.brandColor })
        current = `${current}${current && !/\s$/.test(current) ? ' ' : ''}${token} ${item.text}`
        continue
      }
      if (item.kind === 'file') {
        if (added.some((entry) => entry.id === `file:${item.path}`)) continue
        const token = `@ ${item.name}`
        added.push({ id: `file:${item.path}`, kind: 'file', token, name: item.name, path: item.path })
        current = `${current}${current && !/\s$/.test(current) ? ' ' : ''}${token} `
        continue
      }
      let token = `@ ${item.name}`
      for (let n = 2; current.includes(token); n++) token = `@ ${item.name} ${n}`
      added.push({ id: `terminal:${item.tabId}:${token}`, kind: 'terminal', token, name: token.slice(2), tabId: item.tabId, cwd: item.cwd, selection: item.selection })
      current = `${current}${current && !/\s$/.test(current) ? ' ' : ''}${token} `
    }
    setSelectedMentions((previous) => [...previous, ...added])
    setText(key, current)
    requestAnimationFrame(() => {
      const el = textarea.current
      if (!el) return
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    })
  }, [mentionQueue, edit, key]) // eslint-disable-line react-hooks/exhaustive-deps
  // An edit box starts from the reverted message once; later edits are its own draft.
  useEffect(() => {
    if (!edit) return
    const state = useStore.getState()
    if (!state.composerText[edit.key] && !state.composerAttachments[edit.key]?.length) {
      // The comment list at the end of the text comes back as comments, not as text.
      const sent = edit.message.mentions?.comments ?? []
      const cut = sent.length ? edit.message.text.indexOf(COMMENTS_MARKER) : -1
      setText(edit.key, cut >= 0 ? edit.message.text.slice(0, cut).trim() : edit.message.text)
      setAttachments(edit.key, edit.message.attachments)
      if (sent.length) state.setComposerComments(edit.key, sent.map((comment) => ({ ...comment, id: crypto.randomUUID() })))
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const mirror = useRef<HTMLDivElement>(null)
  const mentionList = useRef<HTMLDivElement>(null)
  // Keep the highlighted pick in view while moving through the list with the arrow keys.
  useEffect(() => {
    mentionList.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [mentionIndex])
  const chipTokens = selectedMentions.filter((item) => text.includes(item.token))
  const caretDirection = useRef<'left' | 'right' | null>(null)
  const mentionRanges = useMemo(() => {
    const tokens = [...new Set(selectedMentions.map((item) => item.token))].filter(Boolean).sort((a, b) => b.length - a.length)
    if (!tokens.length) return []
    const pattern = new RegExp(tokens.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')
    return [...text.matchAll(pattern)].map((match) => ({ start: match.index, end: match.index + match[0].length }))
  }, [text, selectedMentions])
  const [dragging, setDragging] = useState(false)
  const items = useStore((s) => chat ? s.items[chat.id] : undefined)
  const [responded, setResponded] = useState<Set<string>>(() => new Set())
  // With one of the chat's agent tabs in front, the subagents' requests come up there instead.
  const agentTabInFront = useStore((s) => s.panelOpen && s.panelTabs.some((tab) => tab.type === 'agent' && tab.chatId === chat?.id && tab.id === s.panelTab))
  // A subagent's page asks for the requests that belong there: those of its chat's subagents, and in the chat's own view main's too. Only the page in front asks, so two boxes never answer the same request.
  const approvals = edit || (agent && !agent.shown) ? [] : (items ?? []).filter((item): item is ToolItem => item.kind === 'tool' && item.status === 'awaiting' && !!item.approval && !responded.has(item.approval.id) && (agent ? !agent.panel || !!item.parentId : !(agentTabInFront && item.parentId)))
  const pendingApproval = approvals[0]
  const approvalId = pendingApproval?.approval?.id
  const onRespond = useCallback((id: string) => setResponded((previous) => new Set([...previous, id])), [])
  const pendingLogin = edit || agent?.panel ? undefined : items?.find((item): item is ToolItem => item.kind === 'tool' && item.status === 'awaiting' && !!item.meta?.login)
  const pagePrompt = edit || agent?.panel ? undefined : items?.find((item): item is ToolItem => item.kind === 'tool' && item.status === 'awaiting' && !!item.meta?.prompt)
  const running = !agent && (chat?.status === 'running' || chat?.status === 'awaiting')
  const planRoot = useStore((s) => chat?.worktree?.path ?? s.projects.find((project) => project.id === chat?.projectId)?.path ?? null)
  const projectId = chat?.projectId ?? draft.projectId
  const hasOwnMessage = !chat?.side || (items ?? []).some((item) => item.kind === 'user' && !item.parentId)
  const followUp = !!chat && !edit && hasOwnMessage
  const compact = followUp && !text.includes('\n') && !wrapped && attachments.length === 0 && comments.length === 0
  const canSend = (text.trim().length > 0 || attachments.length > 0 || comments.length > 0) && !!model && (!agent || agent.running)

  useEffect(() => {
    let current = true
    void window.galaxy.skills.list(projectId).then((result) => { if (current) setSkills(result) }).catch(() => {})
    return () => { current = false }
  }, [projectId])

  useEffect(() => {
    if (!mention || mention.trigger !== '@' || !projectId) {
      setMentionFiles([])
      return
    }
    let current = true
    const load = mention.query.trim()
      ? window.galaxy.files.searchProject(projectId, mention.query, chat?.id)
      : window.galaxy.files.listProject(projectId, '', chat?.id)
    void load.then((files) => { if (current) setMentionFiles(files.filter((file) => !file.directory).slice(0, 12)) }).catch(() => { if (current) setMentionFiles([]) })
    return () => { current = false }
  }, [mention?.trigger, mention?.query, projectId, chat?.id])

  // Apps only come up for a search: a Mac has too many to list under a bare @.
  useEffect(() => {
    const query = mention?.trigger === '@' && computerUse ? mention.query.trim() : ''
    if (!query) {
      setMentionApps([])
      return
    }
    let current = true
    void window.galaxy.computer.searchApps(query).then((apps) => { if (current) setMentionApps(apps) }).catch(() => { if (current) setMentionApps([]) })
    return () => { current = false }
  }, [mention?.trigger, mention?.query, computerUse])

  const terminalTabs = panelTabs.filter((tab): tab is Extract<PanelTab, { type: 'terminal' }> => tab.type === 'terminal' && !terminalOutput[tab.id]?.exited)
  const recentChats = Object.values(chats)
    .filter((entry) => entry.id !== activeChatId && !entry.side)
    .sort((a, b) => b.updatedAt - a.updatedAt)
  // An ACP agent's / entries that share a name with one of Galaxy Code's give way to Galaxy Code's.
  const squash = (value: string): string => value.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
  const galaxyCommands = new Set([
    ...(modesAvailable ? (Object.keys(MODES) as AgentMode[]).flatMap((value) => [MODES[value].label, MODES[value].command]) : []),
    ...(canCompact ? ['compact'] : []),
    ...(model?.fastMode ? ['fast'] : []),
    ...(model?.ultrafastMode ? ['ultrafast'] : []),
    'usage',
    ...(!edit ? ['Side Chat', ...SIDE_COMMANDS] : []),
    ...skills.flatMap((skill) => [skill.name, ...(skill.displayName ? [skill.displayName] : [])])
  ].map(squash))
  const mentionEntries: MentionEntry[] = mention?.trigger === '/'
    ? [
        ...(modesAvailable ? (Object.keys(MODES) as AgentMode[]) : [])
          .filter((value) => MODES[value].command.startsWith(mention.query.toLowerCase()))
          .map((value) => {
            const disabled = value === 'multitask' && ultra
            return { id: `mode:${value}`, kind: 'mode' as const, name: MODES[value].label, detail: disabled ? MULTITASK_ULTRA : MODES[value].description, mode: value, disabled }
          }),
        ...(canCompact && 'compact'.startsWith(mention.query.toLowerCase())
          ? [{ id: 'command:compact', kind: 'command' as const, name: 'Compact', detail: 'Summarize the conversation so far to free up context.' }]
          : []),
        ...(model?.fastMode && 'fast'.startsWith(mention.query.toLowerCase())
          ? [{ id: 'command:fast', kind: 'command' as const, name: 'Fast', detail: runConfig.fast && !runConfig.ultrafast ? 'Turn Fast off.' : 'Turn Fast on.' }]
          : []),
        ...(model?.ultrafastMode && 'ultrafast'.startsWith(mention.query.toLowerCase())
          ? [{ id: 'command:ultrafast', kind: 'command' as const, name: 'Ultrafast', detail: runConfig.ultrafast ? 'Turn Ultrafast off.' : 'Turn Ultrafast on.' }]
          : []),
        ...('usage'.startsWith(mention.query.toLowerCase())
          ? [{ id: 'command:usage', kind: 'command' as const, name: 'Usage', detail: 'See your credits, plan limits and spend.' }]
          : []),
        ...(!edit && SIDE_COMMANDS.some((command) => command.startsWith(mention.query.toLowerCase()))
          ? [{ id: 'command:side', kind: 'command' as const, name: 'Side Chat', detail: 'Open a side chat in the panel. It is deleted when closed.' }]
          : []),
        // An ACP agent's own modes and models, from the options it reports.
        ...(acp?.options ?? [])
          .filter((option) => option.category === 'mode' || option.category === 'model')
          .flatMap((option) => option.options.map((choice) => ({ option, choice })))
          .filter(({ choice }) => !galaxyCommands.has(squash(choice.name)) && !galaxyCommands.has(squash(choice.value)))
          .filter(({ choice }) => !mention.query || `${choice.name} ${choice.value}`.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase().includes(mention.query.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()))
          .sort((a, b) => (a.option.category === 'mode' ? 0 : 1) - (b.option.category === 'mode' ? 0 : 1))
          .map(({ option, choice }) => {
            const selected = (acp?.values[option.id] ?? option.currentValue) === choice.value
            return {
              id: `acp:${option.id}:${choice.value}`,
              kind: option.category === 'mode' ? ('mode' as const) : ('model' as const),
              name: option.category === 'model' && isAcpAutoName(choice.name) ? 'Auto' : choice.name,
              detail: selected ? `${option.name} · Selected` : (choice.description ?? `Switch ${option.name.toLowerCase()}`),
              acpOption: option.id,
              acpValue: choice.value
            }
          }),
        ...models
          .filter((entry) => !acp && entry.enabled && entry.key !== PREMIUM_MODEL.key && entry.subscription === subscription &&
            (!mention.query || `${entry.name} ${entry.id}`.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase().includes(mention.query.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase())))
          .map((entry) => ({ id: `model:${entry.key}`, kind: 'model' as const, brand: entry.brand, name: entry.name, detail: entry.key === model?.key ? `${entry.name} · Selected` : `Switch to ${entry.name}`, modelKey: entry.key })),
        ...skills.filter((skill) => `${skill.displayName ?? ''} ${skill.name} ${skill.description}`.toLowerCase().includes(mention.query.toLowerCase())).map((skill) => ({ id: `skill:${skill.path}`, kind: 'skill' as const, name: skill.name, detail: skill.description || skill.scope, path: skill.path, displayName: skill.displayName, icon: skill.icon, color: skill.brandColor }))
      ]
    : mention?.trigger === '@'
      ? [
          { id: 'upload', kind: 'upload' as const, name: 'Add files or photos', detail: 'Upload attachments from your computer.' },
          ...skills.map((skill) => ({ id: `skill:${skill.path}`, kind: 'skill' as const, name: skill.name, detail: skill.description || skill.scope, path: skill.path, displayName: skill.displayName, icon: skill.icon, color: skill.brandColor })),
          { id: 'browser', kind: 'browser' as const, name: 'Browser', detail: 'Use the in-app browser for this task.' },
          { id: 'computer', kind: 'computer' as const, name: 'Computer', detail: useStore.getState().settings.computerUse ? 'Work in other apps in the background.' : 'Turn this on in Settings > Computer Use.' },
          ...mentionApps.filter((entry) => chromeControl || !isChromeApp(entry.path)).map((entry) => isChromeApp(entry.path)
            ? { id: `app:${entry.path}`, kind: 'app' as const, name: 'Chrome', detail: 'Use Google Chrome through the browser tool.', path: entry.path, icon: entry.icon }
            : { id: `app:${entry.path}`, kind: 'app' as const, name: entry.name, detail: entry.path, path: entry.path, icon: entry.icon }),
          ...(Object.keys(GIT_COMMANDS) as GitCommand[]).map((command) => ({ id: `git:${command}`, kind: 'git' as const, name: GIT_COMMANDS[command].label, detail: GIT_COMMANDS[command].detail, git: command })),
          ...mcp.filter((server) => server.state === 'ready').map((server) => ({ id: `mcp:${server.id}`, kind: 'mcp' as const, name: mcpServers.find((config) => config.id === server.id)?.name ?? server.id, detail: `${server.tools.length} tools`, server: server.id })),
          ...terminalTabs.map((tab) => ({ id: `terminal:${tab.id}`, kind: 'terminal' as const, name: tab.customTitle || tab.title, detail: tab.cwd, tabId: tab.id, cwd: tab.cwd })),
          ...recentChats.slice(0, 12).map((entry) => ({ id: `chat:${entry.id}`, kind: 'chat' as const, name: entry.title || 'Untitled chat', detail: '', chatId: entry.id })),
          ...mentionFiles.map((file) => ({ id: `file:${file.path}`, kind: 'file' as const, name: file.relativePath.split('/').pop() ?? file.relativePath, detail: file.relativePath.includes('/') ? file.relativePath.slice(0, file.relativePath.lastIndexOf('/')) : '', path: file.path }))
        ].filter((entry: MentionEntry) => !mention.query || entry.kind === 'file' || `${entry.displayName ?? ''} ${entry.name}`.toLowerCase().includes(mention.query.toLowerCase()))
      : []

  const updateMention = (value: string, caret: number): void => {
    const before = value.slice(0, caret)
    const match = /(^|\s)([/@])((?:[^\s/@][^/@\n]{0,40})?)$/.exec(before)
    if (!match) { setMention(null); return }
    const start = caret - match[0].length + match[1].length
    setMention({ trigger: match[2] as '/' | '@', start, end: caret, query: match[3].trimEnd() })
    setMentionIndex(0)
  }

  const replaceMention = (replacement: string): void => {
    if (!mention) return
    const next = `${text.slice(0, mention.start)}${replacement}${text.slice(mention.end)}`
    const caret = mention.start + replacement.length
    setText(key, next)
    setMention(null)
    requestAnimationFrame(() => {
      textarea.current?.focus()
      textarea.current?.setSelectionRange(caret, caret)
    })
  }

  const insertMention = (): void => {
    const el = textarea.current
    if (!el) return
    const start = el.selectionStart
    const end = el.selectionEnd
    const prefix = text.slice(0, start)
    const trigger = `${prefix && !/\s$/.test(prefix) ? ' ' : ''}@`
    const next = `${prefix}${trigger}${text.slice(end)}`
    const caret = start + trigger.length
    setText(key, next)
    updateMention(next, caret)
    el.focus()
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(caret, caret)
    })
  }

  const chooseMention = (entry: MentionEntry): void => {
    if (entry.disabled) return
    if (entry.acpOption && entry.acpValue !== undefined) {
      replaceMention('')
      setAcpOption(entry.acpOption, entry.acpValue, chatId)
      return
    }
    if (entry.kind === 'model' && entry.modelKey) {
      pickModel(entry.modelKey, chatId)
      replaceMention('')
      return
    }
    if (entry.id === 'command:compact') {
      replaceMention('')
      compactChat()
      return
    }
    if (entry.id === 'command:fast') {
      replaceMention('')
      setRunOptions({ fast: !runConfig.fast || runConfig.ultrafast, ultrafast: false }, chatId)
      return
    }
    if (entry.id === 'command:ultrafast') {
      replaceMention('')
      setRunOptions({ fast: !runConfig.ultrafast, ultrafast: !runConfig.ultrafast }, chatId)
      return
    }
    if (entry.id === 'command:usage') {
      replaceMention('')
      // The home screen has no chat for the bubble to speak for.
      if (!chat) {
        useStore.setState({ settingsOpen: 'usage' })
        return
      }
      setUsageBubble('Checking usage…')
      void window.galaxy.settings.usage().then((report) => {
        const { secrets, settings } = useStore.getState()
        setUsageBubble(usageSummary(report, model, !!model && !needsCredits(model, secrets, settings)))
      }).catch(() => setUsageBubble('Could not check usage'))
      return
    }
    if (entry.kind === 'command' && mention) {
      const rest = `${text.slice(0, mention.start)}${text.slice(mention.end)}`.trim()
      setText(key, '')
      setSelectedMentions([])
      setMention(null)
      void openSideChat(rest, chat?.id)
      return
    }
    if (entry.kind === 'mode' && entry.mode) {
      replaceMention('')
      setComposerMode(key, entry.mode)
      return
    }
    if (entry.kind === 'git' && entry.git) {
      const selected: SelectedMention = { id: entry.id, kind: 'git', token: gitToken(entry.git), command: entry.git }
      setSelectedMentions((previous) => previous.some((item) => item.id === selected.id) ? previous : [...previous, selected])
      replaceMention(`${selected.token} `)
      return
    }
    if (entry.kind === 'upload') {
      replaceMention('')
      void window.galaxy.files.pickAttachments().then(addAttachments).catch(() => {
        useStore.getState().notify('Could not add attachments.', 'error')
      }).finally(() => textarea.current?.focus())
      return
    }
    // Every pick becomes an "@ name" token: the chip icon covers the @ and the space keeps it off the name.
    const token = `@ ${entry.displayName ?? entry.name}`
    let selected: SelectedMention | null = null
    if (entry.kind === 'skill' && entry.path) selected = { id: entry.id, kind: 'skill', token, name: entry.name, displayName: entry.displayName, path: entry.path, icon: entry.icon, color: entry.color }
    else if (entry.kind === 'file' && entry.path) selected = { id: entry.id, kind: 'file', token, name: entry.name, path: entry.path }
    else if (entry.kind === 'chat' && entry.chatId) selected = { id: entry.id, kind: 'chat', token, name: entry.name, chatId: entry.chatId }
    else if (entry.kind === 'browser') selected = { id: entry.id, kind: 'browser', token }
    else if (entry.kind === 'computer') selected = { id: entry.id, kind: 'computer', token }
    else if (entry.kind === 'app' && entry.path) selected = { id: entry.id, kind: 'app', token, name: entry.name, path: entry.path, icon: entry.icon }
    else if (entry.kind === 'mcp' && entry.server) selected = { id: entry.id, kind: 'mcp', token, server: entry.server, name: entry.name }
    else if (entry.kind === 'terminal' && entry.tabId) selected = { id: entry.id, kind: 'terminal', token, name: entry.name, tabId: entry.tabId, cwd: entry.cwd ?? '' }
    if (!selected) return
    setSelectedMentions((previous) => previous.some((item) => item.id === selected!.id) ? previous : [...previous, selected!])
    replaceMention(`${token} `)
  }

  // Keep one probe at the compact width. Reusing it avoids inserting and
  // removing a textarea, and rebuilding a resize observer, on every keystroke.
  const measureWrap = useCallback(() => {
    const probe = wrapProbe.current
    if (!probe) return
    // The one-line box gives the text what the buttons and the model name leave over.
    const model = Math.min(modelSlot.current?.getBoundingClientRect().width ?? 0, COMPACT_MODEL_MAX)
    const extra = extraSlot.current?.getBoundingClientRect().width ?? 0
    probe.style.width = `max(1px, calc(100% - ${COMPACT_CHROME + model + extra}px))`
    const lineHeight = parseFloat(getComputedStyle(probe).lineHeight)
    setWrapped(probe.getBoundingClientRect().height > lineHeight + 1)
  }, [])

  useLayoutEffect(() => {
    if (followUp) measureWrap()
  }, [text, key, followUp, approvalId, measureWrap])

  useLayoutEffect(() => {
    const probe = wrapProbe.current
    if (!probe || !followUp) return
    const observer = new ResizeObserver(measureWrap)
    observer.observe(probe)
    if (modelSlot.current) observer.observe(modelSlot.current)
    if (extraSlot.current) observer.observe(extraSlot.current)
    return () => observer.disconnect()
  }, [key, followUp, approvalId, measureWrap])

  const fitTextarea = useCallback(() => {
    const el = textarea.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight * 0.4))}px`
  }, [])

  useLayoutEffect(fitTextarea, [text, key, approvalId, compact, fitTextarea])

  // A box that opens inside an animating panel is measured while narrow; refit once its width settles.
  useLayoutEffect(() => {
    const el = textarea.current
    if (!el) return
    let width = el.clientWidth
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      width = el.clientWidth
      fitTextarea()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [key, approvalId, fitTextarea])

  useLayoutEffect(() => {
    const box = messageBox.current
    if (!box) { layoutSnapshot.current = null; return }
    const previous = layoutSnapshot.current
    const changingMode = previous?.key === key && previous.compact !== compact
    if (!changingMode && previous?.key === key && layoutAnimations.current.some((animation) => animation.playState === 'running')) return
    const currentHeight = box.getBoundingClientRect().height
    layoutAnimations.current.forEach((animation) => animation.cancel())
    layoutAnimations.current = []
    const height = box.getBoundingClientRect().height
    const controls = box.querySelectorAll<HTMLElement>('.composer-input, .composer-options > button:first-child, .composer-model, .composer-actions > button')
    const positions = new Map<Element, DOMRect>()
    controls.forEach((control) => positions.set(control, control.getBoundingClientRect()))
    layoutSnapshot.current = { key, compact, height, positions }
    if (!changingMode || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timing = { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    layoutAnimations.current.push(box.animate([
      { height: `${currentHeight !== height ? currentHeight : previous.height}px`, overflow: 'clip' },
      { height: `${height}px`, overflow: 'clip' }
    ], timing))
    positions.forEach((rect, control) => {
      const old = previous.positions.get(control)
      if (!old) return
      layoutAnimations.current.push(control.animate([
        { transform: `translate(${old.left - rect.left}px, ${old.top - rect.top}px)` },
        { transform: 'translate(0, 0)' }
      ], timing))
    })
  }, [compact, text, key, approvalId, attachments.length])

  useEffect(() => () => {
    layoutAnimations.current.forEach((animation) => animation.cancel())
  }, [])

  useEffect(() => {
    if (!edit) textarea.current?.focus()
  }, [key, approvalId]) // eslint-disable-line react-hooks/exhaustive-deps

  const addAttachments = useCallback(
    (files: Attachment[]) => {
      if (files.length === 0) return
      const current = useStore.getState().composerAttachments[key] ?? []
      const seen = new Set(current.map((f) => f.path))
      setAttachments(key, [...current, ...files.filter((f) => !seen.has(f.path))])
    },
    [key, setAttachments]
  )

  // App Context attaches through the store, and the user will want to type about it right away.
  useEffect(() => {
    if (edit) return
    return window.galaxy.onUiEvent((event) => { if (event.type === 'app-context' && event.attachments.length) textarea.current?.focus() })
  }, [edit])

  // A comment box's Send button asks this composer to send, once its comments have reached it.
  const sendRequest = useStore((s) => s.composerSend)
  const submitRef = useRef<(steer?: boolean) => Promise<void>>(async () => {})
  useEffect(() => {
    if (edit || sendRequest !== key) return
    useStore.setState({ composerSend: null })
    void submitRef.current()
  }, [sendRequest, key, edit])
  const submit = async (steer = false): Promise<void> => {
    if (!canSend) return
    if (!edit && /^\/compact\s*$/i.test(text.trim()) && canCompact) {
      setText(key, '')
      setMention(null)
      compactChat()
      return
    }
    const side = edit ? null : SIDE_COMMAND.exec(text)
    if (side) {
      setText(key, '')
      setSelectedMentions([])
      setMention(null)
      void openSideChat(text.slice(side[0].length), chat?.id)
      return
    }
    let outgoing = text
    const selected = selectedMentions.filter((item) => outgoing.includes(item.token))
    const mentionedChats: PromptMentions['chats'] = []
    for (const item of selected) {
      if (item.kind !== 'chat') continue
      const referenced = chats[item.chatId]
      if (!referenced) continue
      let transcript: Item[] = allChatItems[item.chatId] ?? []
      if (!transcript.length) transcript = await window.galaxy.chats.items(item.chatId).catch(() => [])
      const excerpt = transcript
        .flatMap((message) => message.kind === 'user' || message.kind === 'assistant' ? [message] : [])
        .filter((message) => message.text.trim())
        .slice(-16)
        .map((message) => `${message.kind === 'user' ? 'User' : 'Assistant'}: ${message.text.trim()}`)
        .join('\n')
        .slice(-12000)
      mentionedChats.push({ title: referenced.title, excerpt })
    }
    // A typed @commit, @commit-push or @push works like the picked one.
    const git = selected.find((item) => item.kind === 'git')?.command ?? (/^@(commit-push|commit|push)(?=\s|$)/.exec(outgoing.trim())?.[1] as GitCommand | undefined)
    const mentions: PromptMentions = {
      ...(git ? { git } : {}),
      skills: selected.flatMap((item) => item.kind === 'skill' ? [{ name: item.name, path: item.path }] : []),
      files: selected.flatMap((item) => item.kind === 'file' ? [{ name: item.name, path: item.path }] : []),
      chats: mentionedChats,
      browser: selected.some((item) => item.kind === 'browser'),
      computer: selected.some((item) => item.kind === 'computer'),
      // Chrome is the browser tool's target, not an app for the Computer tool.
      chrome: selected.some((item) => item.kind === 'app' && isChromeApp(item.path)),
      apps: selected.flatMap((item) => item.kind === 'app' && !isChromeApp(item.path) ? [{ name: item.name, path: item.path }] : []),
      appContexts: attachments.flatMap(({ appContext }) => appContext?.tree ? [{ app: appContext.app, tree: appContext.tree }] : []),
      tools: selected.flatMap((item) => {
        if (item.kind !== 'mcp') return []
        if (item.tool) return [{ server: item.server, name: item.tool }]
        return (mcp.find((server) => server.id === item.server)?.tools ?? []).map((tool) => ({ server: item.server, name: tool.name }))
      }),
      terminals: selected.flatMap((item) => {
        if (item.kind !== 'terminal') return []
        // A selection goes as it was picked; a whole tab sends the end of its output, without color codes.
        const text = item.selection ?? (useStore.getState().terminalOutput[item.tabId]?.text ?? '').slice(-12000).replace(ANSI, '')
        return [{ name: item.name, tabId: item.tabId, cwd: item.cwd, text, selection: item.selection !== undefined }]
      }),
      chips: selected.map((item) => ({
        token: item.token,
        kind: item.kind,
        label: item.kind === 'browser' ? 'Browser' : item.kind === 'computer' ? 'Computer' : item.kind === 'git' ? GIT_COMMANDS[item.command].label : item.name,
        ...(item.kind === 'file' ? { title: item.path } : {}),
        ...(item.kind === 'app' ? { title: item.path, icon: item.icon } : {}),
        ...(item.kind === 'skill' ? { displayName: item.displayName, icon: item.icon, color: item.color } : {}),
        ...(item.kind === 'terminal' ? { title: item.selection ? item.selection.slice(0, 400) : item.cwd } : {}),
        ...(item.kind === 'mcp' && !item.tool ? { title: item.server } : {})
      }))
    }
    let files = attachments
    // Comments go after the message, and the pictures they point at go with it, each area numbered as in the text.
    if (comments.length) {
      try {
        const built = await buildComments(comments)
        const pictures = await Promise.all(built.images.map((image) => window.galaxy.files.attachFromData(image.name, 'image/png', image.dataUrl.slice(image.dataUrl.indexOf(',') + 1))))
        files = [...attachments, ...pictures]
        outgoing = [outgoing.trim(), built.text].filter(Boolean).join('\n\n')
        mentions.comments = comments.map(({ source, detail, note }) => ({ source, detail, note }))
        setComments(key, [])
      } catch (error) {
        useStore.getState().notify(String(error), 'error')
        return
      }
    }
    if (agent && chat) {
      // A subagent takes text: what was mentioned and attached goes in the message as paths and notes.
      const notes = [
        ...mentions.files.map((file) => `File: ${file.path}`),
        ...mentions.skills.map((skill) => `Use the ${skill.name} skill: ${skill.path}`),
        ...files.map((file) => `Attached file: ${file.path}`),
        ...mentions.terminals.map((terminal) => `Terminal ${terminal.name}:\n${terminal.text}`)
      ]
      const delivered = await window.galaxy.chats.tellAgent(chat.id, agent.id, [outgoing.trim(), ...notes].filter(Boolean).join('\n\n')).catch(() => false)
      if (!delivered) {
        useStore.getState().notify('This subagent has already finished.', 'error')
        return
      }
    }
    setText(key, '')
    setAttachments(key, [])
    setSelectedMentions([])
    setMention(null)
    if (!agent) void send(outgoing, files, mentions, steer, mode, undefined, chat?.id ?? null)
  }

  submitRef.current = submit

  const onPaste = (event: ClipboardEvent): void => {
    const files = [...event.clipboardData.files]
    if (files.length === 0) return
    event.preventDefault()
    void Promise.all(
      files.map(async (file) => {
        const path = window.galaxy.files.pathForFile(file)
        if (path) return (await window.galaxy.files.attachFromPaths([path]))[0]
        const buffer = new Uint8Array(await file.arrayBuffer())
        let binary = ''
        for (let i = 0; i < buffer.length; i += 0x8000) binary += String.fromCharCode(...buffer.subarray(i, i + 0x8000))
        return window.galaxy.files.attachFromData(file.name || 'pasted-image.png', file.type || 'image/png', btoa(binary))
      })
    ).then((added) => addAttachments(added.filter(Boolean)))
  }

  const onDrop = (event: DragEvent): void => {
    event.preventDefault()
    setDragging(false)
    const paths = [...event.dataTransfer.files].map((file) => window.galaxy.files.pathForFile(file)).filter(Boolean)
    if (paths.length) void window.galaxy.files.attachFromPaths(paths).then(addAttachments)
  }

  return (
    <div className={cn(!edit && 'chat-column mx-auto w-full px-6', !edit && (centered ? 'max-w-[680px] pb-0' : 'max-w-[780px] pb-4'))}>

      {errorShown && chat?.error && <ChatError message={chat.error} onDismiss={() => setDismissedError(errorKey)} />}

      {!edit && !agent && chat && chat.queued.length > 0 && !queueCollapsed && <QueuedCard chat={chat} onCollapse={() => setQueueCollapsed(true)} />}

      {!edit && chat && !chat.side && !running && items && <ReviewPlanCard key={chat.id} items={items} root={planRoot} />}

      {/* Just above the box, below any suggestion chips and queued messages. */}
      {!edit && !chat?.side && (!compact || chat) && (
        <div className="relative mb-1.5 flex min-h-6 items-center gap-1.5 pl-1">
          {/* Everything shrinks and clips to the row. Chips wait while the agent runs; the usage bubble covers the task bar. */}
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-clip py-1.5 -my-1.5 pl-2 -ml-2 pr-2">
          {/* The to-do list always leads the row. */}
          {chat && <CurrentTask chat={chat} items={items} />}
          {chat && chat.queued.length > 0 && (
            <button type="button" title={queueCollapsed ? 'Show queued messages' : 'Hide queued messages'} onClick={() => setQueueCollapsed(!queueCollapsed)} className={cn(SUGGESTION_CHIP, 'bg-hover')}>
              Queued <span className="tabular-nums text-subtle">{chat.queued.length}</span>
            </button>
          )}
          {!compact && !chat && <ProjectChip chat={chat} />}
          {!followUp && !chat && <WorkspaceToggle chat={chat} />}
          {usageBubble && (
            <div className="group/att relative flex min-w-0 max-w-full">
              <button type="button" title="Open usage in Settings" onClick={() => { setUsageBubble(null); useStore.setState({ settingsOpen: 'usage' }) }} className={SUGGESTION_CHIP}>
                <Gauge size={13.5} className="shrink-0" />
                <span className="min-w-0 truncate">{usageBubble}</span>
              </button>
              <button type="button" title="Dismiss" onClick={() => setUsageBubble(null)} className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-fg text-bg opacity-0 transition-opacity group-hover/att:opacity-100">
                <X size={10} strokeWidth={3} />
              </button>
            </div>
          )}
          {/* The suggestion chips share this row. */}
          {followUp && chat && !agent && !chat.side && !errorShown && !running && <ChatChips chat={chat} items={items} />}
          </div>
        </div>
      )}

      {pendingApproval && chat ? (
        <ApprovalPrompt key={approvalId} chatId={chat.id} item={pendingApproval} remaining={approvals.length} onRespond={onRespond} />
      ) : pendingLogin && chat ? (
        <LoginPrompt key={pendingLogin.id} chatId={chat.id} item={pendingLogin} />
      ) : pagePrompt && chat ? (
        <PagePromptForm key={pagePrompt.id} chatId={chat.id} item={pagePrompt} />
      ) : <div
        key="message-box"
        ref={messageBox}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) {
            event.preventDefault()
            setDragging(true)
          }
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          'composer-swap relative rounded-2xl border border-line bg-elev',
          compact && 'composer-compact',
          dragging && 'shadow-[0_0_0_2px_var(--blue)]!'
        )}
      >
        {followUp && (
          <div aria-hidden="true" className="composer-wrap-measure">
            <div ref={wrapProbe} className="composer-wrap-probe">{text || '\u200b'}</div>
          </div>
        )}
        {!settingsOpen && mention && mentionEntries.length > 0 && (
          <div ref={mentionList} role="listbox" aria-label={mention.trigger === '/' ? 'Commands' : 'Mentions'} className={cn('absolute left-2 right-2 z-40 max-h-80 overflow-y-auto flex flex-col rounded-2xl border border-line bg-elev p-1.5 shadow-sm', edit ? 'top-full mt-2' : 'bottom-full mb-2')}>
            {mentionEntries.map((entry, index) => {
              const Icon = entry.mode ? MODES[entry.mode].icon : entry.git ? GIT_COMMAND_ICON[entry.git] : COMMAND_ICON[entry.id] ?? CHIP_ICON[entry.kind]
              const heading = index === 0 || MENU_HEADINGS[mentionEntries[index - 1].kind] !== MENU_HEADINGS[entry.kind] ? MENU_HEADINGS[entry.kind] : null
              return (
                <div key={entry.id} role="presentation">
                {heading && index > 0 && <div className="mx-3 my-1.5 h-px bg-line" />}
                <button
                  type="button"
                  role="option"
                  aria-selected={index === mentionIndex}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => chooseMention(entry)}
                  aria-disabled={entry.disabled || undefined}
                  title={entry.detail || undefined}
                  onMouseMove={() => { if (index !== mentionIndex) setMentionIndex(index) }}
                  className={cn('flex h-[29px] w-full min-w-0 items-center gap-2.5 rounded-xl px-2 text-left', index === mentionIndex ? 'bg-hover' : '', entry.disabled && 'cursor-default opacity-40')}
                >
                  <span className="flex w-4 shrink-0 justify-center">{entry.id === 'command:fast' ? <FastIcon size={14} /> : entry.id === 'command:ultrafast' ? <UltrafastIcon size={14} /> : entry.kind === 'app' && entry.icon ? <img src={entry.icon} alt="" width={22} height={22} className="max-w-none shrink-0" /> : entry.kind === 'model' && entry.brand ? <ModelBrandIcon brand={entry.brand} /> : entry.kind === 'file' ? <FileTypeIcon name={entry.name} /> : entry.kind === 'skill' ? <SkillIcon icon={entry.icon} color={entry.color} size={15} fallback={<Icon size={15} className={entry.color ? undefined : 'text-fg'} />} /> : <Icon size={15} className={entry.mode ? undefined : 'text-fg'} style={entry.mode ? { color: MODES[entry.mode].tone } : undefined} />}</span>
                  <span className="flex min-w-0 flex-1 items-baseline gap-2">
                    <span className="max-w-[60%] shrink-0 truncate text-[13.5px] text-fg">{entry.displayName ?? entry.name}</span>
                    <span className="min-w-0 truncate text-[13.5px] text-muted">{entry.detail}</span>
                  </span>
                </button>
                </div>
              )
            })}
          </div>
        )}
        {comments.length > 0 && <CommentsCard comments={comments} onChange={(next) => setComments(key, next)} />}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3.5 pt-3.5">
            {attachments.map((file) => {
              const remove = (): void => setAttachments(key, attachments.filter((entry) => entry.id !== file.id))
              return file.appContext
                ? <AppContextCard key={file.id} file={file} onOpen={(entry) => useStore.getState().openAttachment(entry)} onRemove={remove} />
                : <AttachmentChip key={file.id} file={file} onRemove={remove} />
            })}
          </div>
        )}
        <div className="composer-input relative">
        {chipTokens.length > 0 && (
          <div ref={mirror} aria-hidden="true" className={cn('composer-mention-mirror pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words px-4 pb-1 text-[14px] leading-[1.55] text-fg', centered ? 'pt-3.5' : 'pt-2.5')}>
            <ComposerChips text={text} mentions={chipTokens} />
          </div>
        )}
        <textarea
          ref={textarea}
          value={text}
          onScroll={(event) => { if (mirror.current) mirror.current.scrollTop = event.currentTarget.scrollTop }}
          rows={1}
          onPointerDown={() => { caretDirection.current = null }}
          onSelect={(event) => {
            const element = event.currentTarget
            const start = element.selectionStart
            const end = element.selectionEnd
            const startToken = mentionRanges.find((range) => start > range.start && start < range.end)
            const endToken = mentionRanges.find((range) => end > range.start && end < range.end)
            if (start === end && startToken) {
              const caret = caretDirection.current === 'left' ? startToken.start
                : caretDirection.current === 'right' ? startToken.end
                  : start - startToken.start < startToken.end - start ? startToken.start : startToken.end
              element.setSelectionRange(caret, caret)
            } else if (start !== end && (startToken || endToken)) {
              element.setSelectionRange(startToken?.start ?? start, endToken?.end ?? end, element.selectionDirection)
            }
          }}
          onChange={(event) => {
            const value = event.target.value
            // Expand edits touching a mention to the whole token. This also
            // covers selection deletion, cut, paste, and word-delete shortcuts.
            let start = 0
            while (start < text.length && start < value.length && text[start] === value[start]) start++
            let oldEnd = text.length
            let newEnd = value.length
            while (oldEnd > start && newEnd > start && text[oldEnd - 1] === value[newEnd - 1]) { oldEnd--; newEnd-- }
            let from = start
            let to = oldEnd
            if (chipTokens.length > 0) {
              const tokens = [...new Set(chipTokens.map((item) => item.token))].sort((a, b) => b.length - a.length)
              const pattern = new RegExp(tokens.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')
              for (const match of text.matchAll(pattern)) {
                const tokenStart = match.index
                const tokenEnd = tokenStart + match[0].length
                if (start < tokenEnd && oldEnd > tokenStart || start === oldEnd && start > tokenStart && start < tokenEnd) {
                  from = Math.min(from, tokenStart)
                  to = Math.max(to, tokenEnd)
                }
              }
            }
            if (from !== start || to !== oldEnd) {
              const replacement = value.slice(start, newEnd)
              const next = text.slice(0, from) + replacement + text.slice(to)
              const caret = from + replacement.length
              const element = event.currentTarget
              setText(key, next)
              setSelectedMentions((previous) => previous.filter((item) => next.includes(item.token)))
              updateMention(next, caret)
              requestAnimationFrame(() => element.setSelectionRange(caret, caret))
              return
            }
            setText(key, value)
            setSelectedMentions((previous) => previous.filter((item) => value.includes(item.token)))
            updateMention(value, event.currentTarget.selectionStart)
          }}
          onPaste={onPaste}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && event.metaKey) {
              event.preventDefault()
              void submit(true)
              return
            }
            if (['ArrowLeft', 'ArrowUp', 'Home'].includes(event.key)) caretDirection.current = 'left'
            else if (['ArrowRight', 'ArrowDown', 'End'].includes(event.key)) caretDirection.current = 'right'
            else caretDirection.current = null
            if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.metaKey && !event.ctrlKey && !event.altKey && !event.nativeEvent.isComposing) {
              const element = event.currentTarget
              const start = element.selectionStart
              const end = element.selectionEnd
              const backward = element.selectionDirection === 'backward'
              const focus = backward ? start : end
              const anchor = backward ? end : start
              const left = event.key === 'ArrowLeft'
              const range = mentionRanges.find((token) => left ? focus > token.start && focus <= token.end : focus >= token.start && focus < token.end)
              if (range && (event.shiftKey || start === end)) {
                event.preventDefault()
                const target = left ? range.start : range.end
                if (event.shiftKey) element.setSelectionRange(Math.min(anchor, target), Math.max(anchor, target), target < anchor ? 'backward' : 'forward')
                else element.setSelectionRange(target, target)
                return
              }
            }
            if (mention && mentionEntries.length > 0 && event.key === 'ArrowDown') {
              event.preventDefault()
              setMentionIndex((index) => (index + 1) % mentionEntries.length)
              return
            }
            if (mention && mentionEntries.length > 0 && event.key === 'ArrowUp') {
              event.preventDefault()
              setMentionIndex((index) => (index - 1 + mentionEntries.length) % mentionEntries.length)
              return
            }
            if (mention && mentionEntries.length > 0 && (event.key === 'Enter' || event.key === 'Tab')) {
              event.preventDefault()
              chooseMention(mentionEntries[mentionIndex] ?? mentionEntries[0])
              return
            }
            if (mention && event.key === 'Escape') {
              event.preventDefault()
              setMention(null)
              return
            }
            if (event.key === 'Tab' && event.shiftKey && !edit && modesAvailable) {
              event.preventDefault()
              // Agent (default), Plan, Ask, Multitask, then back to Agent. Multitask is skipped while Ultra is on.
              const order: (AgentMode | undefined)[] = [undefined, 'plan', 'ask', 'multitask']
              const cycle = order.filter((value) => !(value === 'multitask' && runConfig.ultra))
              setComposerMode(key, cycle[(cycle.indexOf(mode) + 1) % cycle.length])
              return
            }
            if (event.key === 'Backspace' && mode && event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === 0) {
              event.preventDefault()
              return
            }
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              submit()
            }
          }}
          placeholder={agent ? (agent.running ? 'Message this subagent' : 'This subagent has finished') : mode ? MODES[mode].placeholder : compact ? 'Send follow-up' :
            acp && model
              ? chat
                ? running ? `Queue a follow-up for ${model.name}…` : 'Send follow-up'
                : `Ask ${model.name} to build, fix, or explain something`
              : chat ? (running ? 'Queue a follow-up…' : 'Send follow-up') : 'Plan, build, / for skills, @ for context'
          }
          className={cn('relative block max-h-[40vh] w-full resize-none', centered ? 'min-h-[66px]' : 'min-h-[42px]', 'bg-transparent px-4 pb-1', centered ? 'pt-3.5' : 'pt-2.5', 'text-[14px] leading-[1.55] placeholder:text-subtle', chipTokens.length > 0 && 'text-transparent caret-[var(--fg)]')}
        />
        </div>
        <div className={cn('composer-toolbar flex flex-wrap items-center gap-0.5 px-2.5 pt-1', centered ? 'pb-2.5' : 'pb-[7px]')}>
          <div className="composer-options flex min-w-0 flex-wrap items-center gap-0.5">
            <AddMenu onAdd={insertMention} />
            <span ref={extraSlot} className="composer-extra flex min-w-0 items-center gap-0.5 empty:hidden">
              {mode && <ModeChip mode={mode} onClear={() => { setComposerMode(key, undefined); textarea.current?.focus() }} />}
              {/* ACP agents bring their own session options. The model picker shows their model and effort; the rest sit here. */}
              {acp && <AcpOptions inline={compact} />}
            </span>
          </div>
          <div className="composer-actions ml-auto flex min-w-0 max-w-full items-center">
            <span ref={modelSlot} className="composer-model flex min-w-0 items-center"><ModelPicker noUltra={mode === 'multitask' || !ultraMode} /></span>
            {!edit && <PermissionPicker />}
            {agent && chat && agent.running && !canSend ? (
              <button type="button" title="Stop subagent" aria-label="Stop subagent" onClick={() => void window.galaxy.chats.stopAgent(chat.id, agent.id)} className="composer-bubble ml-1.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent transition-opacity hover:opacity-85">
                <Square size={9} className="fill-current" />
              </button>
            ) : running && !canSend ? (
              <button
                type="button"
                title="Stop"
                onClick={() => chat && void window.galaxy.chats.stop(chat.id)}
                className="composer-bubble ml-1.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent transition-opacity hover:opacity-85"
              >
                <Square size={9} className="fill-current" />
              </button>
            ) : (
              <button
                type="button"
                title={running ? 'Queue message' : 'Send'}
                disabled={!canSend}
                onClick={() => void submit()}
                className={cn(
                  'composer-bubble ml-1.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors',
                  canSend ? (ultra ? 'bg-ultra text-white hover:opacity-85' : 'bg-accent text-on-accent hover:opacity-85') : 'bg-active text-subtle'
                )}
              >
                <ArrowUp size={14} strokeWidth={2.4} />
              </button>
            )}
          </div>
        </div>
      </div>}
      <div className={cn('flex min-h-6.5 items-center justify-start gap-1', centered ? 'mt-2.5 flex-wrap gap-1.5 gap-y-2' : 'mt-2')}>
        {footer ?? <SubscriptionPicker plain={followUp} />}
        {!edit && chat && !chat.side && <WorkspaceToggle chat={chat} />}
        {/* Each mode pill hides while its mode is on; the mode chip in the box shows it instead. */}
        {centered && !edit && modesAvailable && (
          <>
            {mode !== 'plan' && (
              <button type="button" onClick={() => { setComposerMode(key, 'plan'); textarea.current?.focus() }} className={MODE_PILL}>
                Plan a new idea
                <kbd className="font-sans text-[11.5px] text-subtle">⇧Tab</kbd>
              </button>
            )}
            {mode !== 'multitask' && (
              <button type="button" onClick={() => { setComposerMode(key, 'multitask'); textarea.current?.focus() }} className={MODE_PILL}>
                Multitask
              </button>
            )}
          </>
        )}
        {chat && model && <span className="ml-auto flex"><ContextRing used={chat.usage.contextTokens} breakdown={chat.usage.contextBreakdown} size={runConfig.context ?? 200_000} subscription={model.subscription} /></span>}
      </div>
    </div>
  )
}

const MODE_PILL = 'flex h-6.5 shrink-0 items-center gap-1.5 rounded-full border border-line-strong px-3 text-[12.5px] text-muted transition-colors hover:bg-hover hover:text-fg'

const EMPTY: Attachment[] = []
const NO_COMMENTS: ComposerComment[] = []

/** The comments waiting to be sent, as one card; opening it lists them, each removable. */
function CommentsCard({ comments, onChange }: { comments: ComposerComment[]; onChange(next: ComposerComment[]): void }): ReactNode {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  return (
    <div className="px-3.5 pt-3.5">
      <div ref={anchor} className="inline-flex h-10 items-center whitespace-nowrap rounded-2xl border border-line bg-bg text-[13.5px] font-medium text-fg">
        <button type="button" onClick={() => setOpen((value) => !value)} className="flex h-full items-center gap-2.5 rounded-l-2xl pl-3.5 pr-2 hover:bg-hover">
          <MessageSquareText size={15} className="text-muted" />
          {comments.length} {comments.length === 1 ? 'comment' : 'comments'}
        </button>
        <button type="button" title="Remove all comments" onClick={() => { onChange([]); setOpen(false) }} className="mr-1.5 flex h-6 w-6 items-center justify-center rounded-full text-subtle hover:bg-active hover:text-fg"><X size={14} /></button>
      </div>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} placement="top-start">
        <div className="max-h-[280px] w-[340px] overflow-y-auto p-1">
          {comments.map((comment, index) => (
            <div key={comment.id} className="group/comment flex items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-hover">
              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded bg-[#ff3b30] text-[10px] font-semibold text-white">{index + 1}</span>
              <div className="min-w-0 flex-1 text-[12.5px]">
                <div className="truncate text-[11.5px] text-subtle">{comment.source}{comment.detail ? ` · ${comment.detail}` : ''}</div>
                <div className="whitespace-pre-wrap break-words text-fg">{comment.note}</div>
              </div>
              <button type="button" title="Remove comment" onClick={() => { const next = comments.filter((entry) => entry.id !== comment.id); onChange(next); if (!next.length) setOpen(false) }} className="shrink-0 rounded p-0.5 text-subtle hover:bg-active hover:text-fg"><X size={13} /></button>
            </div>
          ))}
        </div>
      </Popover>
    </div>
  )
}

/** Why the last run stopped, above the message box. */
function ChatError({ message, onDismiss }: { message: string; onDismiss: () => void }): ReactNode {
  return (
    <div role="alert" className="mb-2 flex items-start gap-2.5 rounded-xl bg-elev px-3 py-2.5 text-[12.5px] leading-snug text-muted shadow-composer">
      <CircleAlert size={15} className="mt-px shrink-0 text-fg" />
      <div className="max-h-32 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words">
        {message.split(/(https?:\/\/\S+)/g).map((part, index) =>
          /^https?:\/\//.test(part) ? <a key={index} href={part} onClick={(event) => { event.preventDefault(); void openLink(part, event) }} className="text-link underline">{part}</a> : part
        )}
      </div>
      <button type="button" title="Dismiss" onClick={onDismiss} className="mt-0.5 shrink-0 text-muted transition-colors hover:text-fg">
        <X size={13} />
      </button>
    </div>
  )
}

/** Round chips above the box mid-chat: Continue after a stopped turn, and Commit while the folder has uncommitted changes. */
/** The suggestion bubbles above the message box. */
const SUGGESTION_CHIP = 'flex h-[26px] min-w-0 items-center gap-1.5 rounded-full border border-line bg-elev px-2.5 text-[12.5px] text-fg transition-colors hover:bg-hover'

function ChatChips({ chat, items }: { chat: Chat; items: Item[] | undefined }): ReactNode {
  const cwd = useStore((s) => chat.worktree?.path ?? s.projects.find((entry) => entry.id === chat.projectId)?.path)
  const [git, setGit] = useState<{ dirty: boolean; hasRemote: boolean } | null>(null)
  const [committing, setCommitting] = useState<GitCommand | null>(null)
  const [recheck, setRecheck] = useState(0)
  const idle = chat.status !== 'running' && chat.status !== 'awaiting'
  // Recheck whenever the agent finishes, since a turn may have edited or committed files.
  useEffect(() => {
    if (!cwd || !idle) return
    let cancelled = false
    void window.galaxy.review.state(cwd).then((value) => { if (!cancelled) setGit(value.isRepo ? value : null) }).catch(() => { if (!cancelled) setGit(null) })
    return () => { cancelled = true }
  }, [cwd, idle, chat.updatedAt, recheck])
  // Commits happen outside the chat too, so the git state is read again every few seconds while idle.
  useEffect(() => {
    if (!cwd || !idle) return
    const timer = window.setInterval(() => setRecheck((value) => value + 1), 2000)
    return () => window.clearInterval(timer)
  }, [cwd, idle])
  if (!idle) return null
  const last = (items ?? []).findLast((item) => !item.parentId && (item.kind === 'turn' || item.kind === 'user'))
  const stopped = chat.status === 'error' || last?.kind === 'turn' && !!last.interrupted
  const commands: GitCommand[] = !git?.dirty ? [] : git.hasRemote ? ['commit', 'commit-push'] : ['commit']
  if (!stopped && !commands.length) return null
  const chip = SUGGESTION_CHIP
  return (
    <div className="flex min-w-0 items-center gap-2">
      {stopped && (
        <button type="button" title="Have the agent pick up where it stopped" onClick={() => void useStore.getState().send('Continue', [], undefined, false, undefined, undefined, chat.id)} className={chip}>
          <Play size={12.5} />
          Continue
        </button>
      )}
      {commands.map((command) => (
        <button
          key={command}
          type="button"
          title={GIT_COMMANDS[command].detail}
          disabled={committing !== null}
          onClick={() => {
            setCommitting(command)
            void runGitCommand(command, chat.id, cwd).finally(() => { setCommitting(null); setRecheck((value) => value + 1) })
          }}
          className={chip}
        >
          {committing === command ? <Spinner size={12} /> : (() => { const Icon = GIT_COMMAND_ICON[command]; return <Icon size={13.5} /> })()}
          {GIT_COMMANDS[command].label}
        </button>
      ))}
    </div>
  )
}

/** The to-do list's step in progress, at the left of the chip row, with the whole list on hover. Shown while the agent works, and after it stops while steps are left. */
function CurrentTask({ chat, items }: { chat: Chat; items: Item[] | undefined }): ReactNode {
  const running = chat.status === 'running' || chat.status === 'awaiting'
  const list = items ?? []
  const lastUser = list.findLastIndex((item) => item.kind === 'user' && !item.parentId)
  const plan = list.slice(running ? lastUser + 1 : 0).findLast((item): item is ToolItem => item.kind === 'tool' && !item.parentId && !!item.meta?.tasks?.length)
  const tasks = plan?.meta?.tasks ?? []
  const current = tasks.find((task) => task.status === 'in_progress') ?? tasks.find((task) => task.status === 'pending')
  if (!current) return null
  const done = tasks.filter((task) => task.status === 'completed').length
  return (
    <div className={cn('group/task relative flex min-w-0 items-center gap-2 text-muted', SUGGESTION_CHIP, 'w-[320px] max-w-full shrink-0')}>
      {running ? <Spinner size={13} className="shrink-0" /> : current.status === 'in_progress' ? <CircleDot size={13} className="shrink-0 text-fg" /> : <CircleDashed size={13} className="shrink-0 text-subtle" />}
      <span className={cn('min-w-0 flex-1 truncate', running && 'shimmer')}>{current.content}</span>
      <span className="shrink-0 text-[11.5px] tabular-nums text-subtle">{done}/{tasks.length}</span>
      <div className="pointer-events-none absolute bottom-full left-0 z-30 mb-2.5 before:absolute before:inset-x-0 before:top-full before:h-2.5 w-[min(520px,80vw)] rounded-2xl border border-line bg-elev p-1.5 opacity-0 shadow-sm transition-opacity group-hover/task:pointer-events-auto group-hover/task:opacity-100">
        {tasks.map((task, index) => (
          <div key={index} className="flex items-start gap-2 rounded-xl px-2 py-1 text-[12.5px] leading-snug" style={{ paddingLeft: (task.depth ?? 0) * 16 }}>
            {task.status === 'completed' ? <CircleCheck size={13} className="mt-0.5 shrink-0 text-ok" /> : task.status === 'in_progress' ? <CircleDot size={13} className="mt-0.5 shrink-0 text-fg" /> : <CircleDashed size={13} className="mt-0.5 shrink-0 text-subtle" />}
            <span className={cn('min-w-0', task.status === 'completed' ? 'text-subtle line-through' : task.status === 'in_progress' ? 'text-fg' : 'text-muted')}>{task.content}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Messages waiting behind the current turn: a card with each one, and Steer, Edit and Remove on hover. */
function QueuedCard({ chat, onCollapse }: { chat: Chat; onCollapse(): void }): ReactNode {
  const setComposerText = useStore((s) => s.setComposerText)
  const setComposerAttachments = useStore((s) => s.setComposerAttachments)
  const setComposerMode = useStore((s) => s.setComposerMode)
  const label = (message: Chat['queued'][number]): string => message.plan ? `Build ${basename(message.plan)}` : message.text || `${message.attachments.length} attachment(s)`
  // Steering sends the message now: the current step stops and the agent reads it next.
  const steer = async (message: Chat['queued'][number]): Promise<void> => {
    await window.galaxy.chats.unqueue(chat.id, message.id)
    await window.galaxy.chats.send({ chatId: chat.id, text: message.text, attachments: message.attachments, mentions: message.mentions, steer: true, ...(message.mode ? { mode: message.mode } : {}), ...(message.plan ? { plan: message.plan } : {}) })
  }
  // Editing takes it out of the queue and back into the message box.
  const edit = async (message: Chat['queued'][number]): Promise<void> => {
    await window.galaxy.chats.unqueue(chat.id, message.id)
    setComposerText(chat.id, message.text)
    if (message.attachments.length) setComposerAttachments(chat.id, message.attachments)
  }
  // Every queued message goes out at once in Multitask, so subagents take them in parallel.
  const multitask = async (): Promise<void> => {
    const messages = chat.queued
    // The message box switches to Multitask too, and the agent is told, out of sight, to hand its work over.
    setComposerMode(chat.id, 'multitask')
    for (const message of messages) await window.galaxy.chats.unqueue(chat.id, message.id)
    await window.galaxy.chats.send({ chatId: chat.id, text: messages.map((message) => message.text).filter(Boolean).join('\n\n'), attachments: messages.flatMap((message) => message.attachments), steer: true, mode: 'multitask', multitaskStart: true })
  }
  return (
    <div className="mb-2 rounded-2xl border border-line bg-[var(--tool-card)] p-1.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
      <div className="flex h-8 items-center gap-2 pl-2.5 pr-1 text-[14px] text-muted">
        <span className="flex-1">{chat.queued.length} Queued</span>
        <button type="button" onClick={() => void multitask()} className="rounded-md px-1.5 py-0.5 transition-colors hover:text-fg">Start Multitasking</button>
        <button type="button" title="Hide" aria-label="Hide queued messages" onClick={onCollapse} className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:text-fg">
          <Minus size={15} />
        </button>
      </div>
      {chat.queued.map((message) => (
        <div key={message.id} className="group/queued flex h-10 min-w-0 items-center gap-2 rounded-xl pl-2.5 pr-1.5 transition-colors hover:bg-hover">
          <span className="min-w-0 flex-1 truncate text-[14.5px] text-fg">{label(message)}</span>
          <div className="flex shrink-0 items-center gap-0.5 text-muted opacity-0 transition-opacity group-hover/queued:opacity-100 focus-within:opacity-100">
            <button type="button" onClick={() => void steer(message)} title="Send now, interrupting the current step" className="rounded-md px-2 py-1 text-[14px] transition-colors hover:text-fg">Steer</button>
            {!message.plan && (
              <button type="button" onClick={() => void edit(message)} title="Edit" aria-label="Edit queued message" className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:text-fg">
                <Pencil size={14} />
              </button>
            )}
            <button type="button" onClick={() => void window.galaxy.chats.unqueue(chat.id, message.id)} title="Remove from queue" aria-label="Remove from queue" className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:text-fg">
              <Trash2 size={14} />
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}

const MENU_HEADINGS: Record<MentionKind, string> = { model: 'Models', mode: 'Modes', command: 'Commands', upload: 'Attachments', skill: 'Skills', git: 'Tools', browser: 'Tools', computer: 'Tools', app: 'Apps', mcp: 'MCP servers', terminal: 'Terminals', chat: 'Recent chats', file: 'Files' }

/** Usage in one line, for what the chat runs on: a plan's limits for an account, or the OpenRouter credits for Default. */
function usageSummary(report: UsageReport, model: ResolvedModel | null, byok: boolean): string {
  const account = (SUBSCRIPTION_ACCOUNT as Record<string, string | undefined>)[model?.subscription ?? '']
  if (account === 'claude' || account === 'codex') {
    const plan = report[account]
    return plan?.windows.map((window) => `${Math.round(window.usedPercent)}% of ${window.label}`).join(' · ') || plan?.error || 'No usage to show'
  }
  if (model?.subscription !== 'Default') return 'No usage to show for this model'
  if (model.id === AUTO_MODEL.id) return 'Auto is free'
  if (byok) return 'Billed to your provider key'
  const { openrouter } = report
  if (!openrouter) return 'No OpenRouter key'
  return 'total' in openrouter ? `$${Math.max(0, openrouter.total - openrouter.used).toFixed(2)} credits left` : openrouter.error
}

const COMMAND_ICON: Record<string, typeof Globe> = { 'command:usage': Gauge, 'command:compact': FoldVertical }

const CHIP_ICON: Record<MentionKind, typeof Globe> = { model: Sparkles, mode: FileText, command: MessagesSquare, upload: Paperclip, skill: Package, file: FileText, chat: MessageCircle, browser: Globe, computer: Monitor, app: AppWindow, mcp: Plug, terminal: SquareTerminal, git: GitCommitHorizontal }

/**
 * Draws picked mentions as chips under the transparent textarea text. Each chip keeps
 * the token's exact characters (the trigger hides behind the icon) so the caret lines up.
 */
function ComposerChips({ text, mentions }: { text: string; mentions: SelectedMention[] }): ReactNode {
  const byToken = new Map(mentions.map((item) => [item.token, item]))
  const pattern = new RegExp(`(${[...byToken.keys()].sort((a, b) => b.length - a.length).map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g')
  return (
    <>
      {text.split(pattern).map((part, index) => {
        const item = byToken.get(part)
        if (!item) return part
        const Icon = item.kind === 'git' ? GIT_COMMAND_ICON[item.command] : CHIP_ICON[item.kind]
        return (
          <span key={index} className="text-link" style={item.kind === 'git' ? { color: 'var(--orange)' } : item.kind === 'skill' && item.color ? { color: item.color } : undefined}>
            <span className="relative">
              <span className="invisible">{part[0]}</span>
              <span className="absolute left-0 top-1/2 flex -translate-y-1/2">{item.kind === 'app' && item.icon ? <img src={item.icon} alt="" width={16} height={16} className="max-w-none shrink-0" /> : item.kind === 'file' ? <FileTypeIcon name={item.name} size={11} /> : item.kind === 'skill' ? <SkillIcon icon={item.icon} color={item.color} size={13} fallback={<Icon size={13} />} /> : <Icon size={13} />}</span>
            </span>
            {part.slice(1)}
          </span>
        )
      })}
      {'\u200b'}
    </>
  )
}

type MentionKind = 'model' | 'mode' | 'command' | 'git' | 'upload' | 'skill' | 'file' | 'chat' | 'browser' | 'computer' | 'app' | 'mcp' | 'terminal'
type SelectedMention =
  | { id: string; kind: 'skill'; token: string; name: string; displayName?: string; path: string; icon?: string; color?: string }
  | { id: string; kind: 'file'; token: string; name: string; path: string }
  | { id: string; kind: 'chat'; token: string; name: string; chatId: string }
  | { id: string; kind: 'browser'; token: string }
  | { id: string; kind: 'computer'; token: string }
  | { id: string; kind: 'app'; token: string; name: string; path: string; icon?: string }
  | { id: string; kind: 'git'; token: string; command: GitCommand }
  | { id: string; kind: 'mcp'; token: string; server: string; name: string; tool?: string }
  | { id: string; kind: 'terminal'; token: string; name: string; tabId: string; cwd: string; selection?: string }
interface MentionEntry {
  id: string
  kind: MentionKind
  mode?: AgentMode
  /** Shown but not selectable; `detail` says why. */
  disabled?: boolean
  modelKey?: string
  /** An ACP session option and the value this entry sets it to. */
  acpOption?: string
  acpValue?: string
  brand?: ModelBrand
  git?: GitCommand
  name: string
  /** A skill's name for people; `name` stays the id it is sent under. */
  displayName?: string
  detail: string
  path?: string
  /** A skill's small icon. */
  icon?: string
  /** A skill's brand color. */
  color?: string
  chatId?: string
  server?: string
  tool?: string
  tabId?: string
  cwd?: string
}
