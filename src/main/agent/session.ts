import { app } from 'electron'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  PagePrompt,
  PagePromptInput, PagePromptAnswer,
  ToolMeta,
  AgentMode,
  ApprovalRequest,
  AskQuestion,
  Attachment,
  Chat,
  ChatEvent,
  ChatStatus,
  Effort,
  Item,
  PermissionMode,
  PromptMentions,
  ResolvedModel,
  ToolItem,
  UiEvent
} from '@shared/types'
import { recordUsage } from '../services/analytics'
import { store, type ChatDoc } from '../store'
import { newId } from '../util'
import type { PendingEvent } from '../tools/events'
import type { AgentTeam } from './team'

export interface Turn {
  text: string
  attachments: Attachment[]
  mentions: PromptMentions
  model: ResolvedModel
  /** Effort the request runs at, already resolved for Ultra. */
  effort: Effort | null
  ultra: boolean
  fast: boolean
  /** Ultrafast tier. Only set when fast is. */
  ultrafast: boolean
  permissionMode: PermissionMode
  /** Ask or Plan keeps the turn read-only. Galaxy Code's own tools only. */
  mode?: AgentMode
  signal: AbortSignal
}

export type ApprovalDecision = { allowed: true; forSession: boolean } | { allowed: false; note?: string }

/** An item before it is stamped with an id and time. Distributes over the Item union. */
export type NewItem<T extends Item> = T extends Item ? Omit<T, 'id' | 'ts'> & { id?: string; ts?: number } : never

type Emit = (event: ChatEvent) => void
type EmitUi = (event: UiEvent) => void

/** What an open page prompt can do besides being answered. */
export interface PagePromptHandlers {
  /** Its pictures as data URLs, one entry per block. */
  frames(): Promise<(string | null)[]>
  /** Passes a click, drag or scroll on a live picture to the page. */
  input(index: number, input: PagePromptInput): Promise<void>
}

/** Live state of one chat: its timeline, pending prompts, and the run in flight. */
export class Session {
  team: AgentTeam | null = null
  /** Triggers set by the Event tool this turn. The chat listens for them once the turn ends. */
  events: PendingEvent[] = []
  /** Events the chat listens for. Each resumes the agent once when it fires; the others stay set. */
  listening = new Set<{ label: string; itemId?: string; cancel(): void }>()
  /** Teams of finished turns whose subagents still run. */
  background = new Set<AgentTeam>()
  /** Event resumes that fired while a turn was running. They run once it ends. */
  pendingResumes: { text: string; label: string; mode?: AgentMode; itemId?: string }[] = []
  agentId = 'main'
  /** For a subagent: general or explore. */
  subagentType = 'general'
  readonly doc: ChatDoc
  controller: AbortController | null = null
  private approvals = new Map<string, { itemId: string; resolve: (decision: ApprovalDecision) => void }>()
  private answers = new Map<string, (answers: Record<string, string> | null) => void>()
  private logins = new Map<string, (values: string[] | null) => void>()
  private prompts = new Map<string, PagePromptHandlers & { answer(answer: PagePromptAnswer | null): void }>()
  private deltaBuffer = new Map<string, { itemId: string; field: 'text' | 'output'; delta: string; offset: number }>()
  private deltaTimer: NodeJS.Timeout | null = null
  private scratchDir: string | null = null
  private persistent: boolean
  lastUserText = ''

  constructor(
    public chat: Chat,
    private emit: Emit,
    readonly emitUi: EmitUi,
    doc?: ChatDoc
  ) {
    this.doc = doc ?? store.doc(chat.id)
    this.persistent = doc === undefined
  }

  get id(): string {
    return this.chat.id
  }

  get running(): boolean {
    return this.controller !== null
  }

  get projectPath(): string | null {
    return store.project(this.chat.projectId)?.path ?? null
  }

  /** Directory tools and CLIs run in. */
  async cwd(): Promise<string> {
    if (this.chat.worktree) return this.chat.worktree.path
    const project = this.projectPath
    if (project) return project
    if (!this.scratchDir) {
      this.scratchDir = join(app.getPath('documents'), 'Galaxy', 'Chats', this.chat.id.slice(0, 8))
      await mkdir(this.scratchDir, { recursive: true })
    }
    return this.scratchDir
  }

  // Chat metadata

  /** Set when the chat is deleted, so that a run still ending cannot save it back. */
  removed = false

  patchChat(patch: Partial<Chat>): void {
    if (this.removed) return
    if (patch.status === 'running' && this.chat.status !== 'running' && this.chat.status !== 'awaiting') patch = { ...patch, runStartedAt: Date.now() }
    Object.assign(this.chat, patch)
    store.saveChat(this.chat)
    this.emit({ type: 'chat', chat: { ...this.chat } })
  }

  setStatus(status: ChatStatus): void {
    if (this.chat.status !== status) this.patchChat({ status })
  }

  /** `record` is off when re-adding a worker's totals that were already recorded under its own model. */
  addUsage(input: number, output: number, cost: number, context?: number, record = true): void {
    const usage = this.chat.usage
    if (record) recordUsage(this.chat.modelKey, input, output, cost)
    this.patchChat({
      usage: {
        ...usage,
        inputTokens: usage.inputTokens + input,
        outputTokens: usage.outputTokens + output,
        cost: usage.cost + cost,
        contextTokens: context ?? usage.contextTokens
      }
    })
  }

  // Timeline

  item<T extends Item = Item>(id: string): T | undefined {
    return this.doc.items.find((i) => i.id === id) as T | undefined
  }

  add<T extends Item = Item>(item: NewItem<T>): T {
    const full = { ...item, id: item.id ?? newId('i_'), ts: item.ts ?? Date.now() } as unknown as T
    this.doc.items.push(full)
    if (this.persistent) store.touchDoc(this.id)
    this.emit({ type: 'item', chatId: this.id, item: full })
    return full
  }

  update<T extends Item>(id: string, patch: Partial<T>): T | undefined {
    const item = this.item<T>(id)
    if (!item) return undefined
    this.flushDeltas()
    Object.assign(item, patch)
    if (this.persistent) store.touchDoc(this.id)
    this.emit({ type: 'item', chatId: this.id, item: { ...item } })
    return item
  }

  /** Swaps the whole timeline, as a revert or redo does. */
  replaceItems(items: Item[]): void {
    this.flushDeltas()
    this.doc.items.splice(0, this.doc.items.length, ...items)
    if (this.persistent) store.touchDoc(this.id)
    this.emit({ type: 'items-reset', chatId: this.id, items: [...this.doc.items] })
  }

  /** Appends streamed text. Deltas are coalesced so the renderer is not flooded. */
  append(id: string, field: 'text' | 'output', delta: string): void {
    if (!delta) return
    const item = this.item(id)
    if (!item) return
    const record = item as unknown as Record<string, string | undefined>
    const previous = record[field] ?? ''
    const next = previous + delta
    // Long-running commands can print without bound.
    if (field === 'output' && next.length > 200_000) {
      this.update<ToolItem>(id, { output: next.slice(-150_000) })
      return
    }
    record[field] = next
    if (this.persistent) store.touchDoc(this.id)

    const key = `${id}:${field}`
    const pending = this.deltaBuffer.get(key)
    if (pending) pending.delta += delta
    else this.deltaBuffer.set(key, { itemId: id, field, delta, offset: previous.length })
    if (!this.deltaTimer) this.deltaTimer = setTimeout(() => this.flushDeltas(), 32)
  }

  flushDeltas(): void {
    if (this.deltaTimer) {
      clearTimeout(this.deltaTimer)
      this.deltaTimer = null
    }
    for (const entry of this.deltaBuffer.values()) {
      this.emit({ type: 'delta', chatId: this.id, ...entry })
    }
    this.deltaBuffer.clear()
  }

  notice(level: 'info' | 'error', text: string, parentId?: string): void {
    // The main chat's errors sit above the message box; a subagent's stay in the timeline with its work.
    if (level === 'error' && !parentId) {
      this.patchChat({ error: this.chat.error ? `${this.chat.error}\n${text}` : text })
      return
    }
    this.add({ kind: 'notice', level, text, parentId })
  }

  // Approvals and questions

  requestApproval(itemId: string, request: Omit<ApprovalRequest, 'id'>): Promise<ApprovalDecision> {
    const approval: ApprovalRequest = { ...request, id: newId('a_') }
    this.update<ToolItem>(itemId, { status: 'awaiting', approval })
    this.setStatus('awaiting')
    return new Promise((resolve) => {
      this.approvals.set(approval.id, {
        itemId,
        resolve: (decision) => {
          this.approvals.delete(approval.id)
          const item = this.item<ToolItem>(itemId)
          if (item) {
            delete item.approval
            this.update<ToolItem>(itemId, { status: decision.allowed ? 'running' : 'denied' })
          }
          if (this.running && this.approvals.size === 0 && this.answers.size === 0) this.setStatus('running')
          resolve(decision)
        }
      })
    })
  }

  /** Passes the user's message to the running subagent with this ID, whichever of this chat's teams started it. */
  /** Stops the running subagent with this ID, and what it started. */
  stopAgent(agentId: string): boolean {
    return [...(this.team ? [this.team] : []), ...this.background].some((team) => team.has(agentId) && team.stop(agentId))
  }

  /** Applies a model, effort or speed picked for one running subagent. */
  configureAgent(agentId: string, patch: Partial<Pick<Turn, 'model' | 'effort' | 'fast' | 'ultrafast' | 'ultra' | 'permissionMode'>>): boolean {
    return [...(this.team ? [this.team] : []), ...this.background].some((team) => team.has(agentId) && team.configure(agentId, patch))
  }

  tellAgent(agentId: string, text: string): boolean {
    return [...(this.team ? [this.team] : []), ...this.background].some((team) => team.has(agentId) && team.tell(agentId, text))
  }

  holdsApproval(approvalId: string): boolean {
    return this.approvals.has(approvalId)
  }

  resolveApproval(approvalId: string, decision: 'allow' | 'allow-session' | 'deny', note?: string): void {
    const pending = this.approvals.get(approvalId)
    if (!pending) {
      // A subagent asked: the request shows in the chat, but the subagent holds it.
      for (const team of [...(this.team ? [this.team] : []), ...this.background]) if (team.resolveApproval(approvalId, decision, note)) return
      return
    }
    const item = this.item<ToolItem>(pending.itemId)
    if (decision === 'allow-session' && item?.approval?.sessionKey) {
      const allow = new Set(this.doc.engine.sessionAllow ?? [])
      allow.add(item.approval.sessionKey)
      this.doc.engine.sessionAllow = [...allow]
      if (this.persistent) store.touchDoc(this.id)
    }
    pending.resolve(decision === 'deny' ? { allowed: false, note } : { allowed: true, forSession: decision === 'allow-session' })
  }

  isSessionAllowed(key: string | undefined): boolean {
    return !!key && (this.doc.engine.sessionAllow ?? []).includes(key)
  }

  /** Shows questions on an Ask item and waits. Resolves null if the user dismisses or the run stops. */
  ask(itemId: string, questions: AskQuestion[]): Promise<Record<string, string> | null> {
    const item = this.item<ToolItem>(itemId)
    this.update<ToolItem>(itemId, { status: 'awaiting', meta: { ...(item?.meta ?? {}), questions } })
    this.setStatus('awaiting')
    return new Promise((resolve) => {
      this.answers.set(itemId, (answers) => {
        this.answers.delete(itemId)
        if (this.running && this.approvals.size === 0 && this.answers.size === 0) this.setStatus('running')
        resolve(answers)
      })
    })
  }

  resolveAnswer(itemId: string, answers: Record<string, string> | null): void {
    this.answers.get(itemId)?.(answers)
  }

  /** Shows a sign-in form for the user and waits. The values only pass through: they never go on the item. */
  requestLogin(itemId: string, login: NonNullable<ToolMeta['login']>): Promise<string[] | null> {
    const item = this.item<ToolItem>(itemId)
    this.update<ToolItem>(itemId, { status: 'awaiting', meta: { ...(item?.meta ?? {}), login } })
    this.setStatus('awaiting')
    return new Promise((resolve) => {
      this.logins.set(itemId, (values) => {
        this.logins.delete(itemId)
        const current = this.item<ToolItem>(itemId)
        if (current) this.update<ToolItem>(itemId, { status: 'running', meta: { ...current.meta, login: undefined } })
        if (this.running && this.approvals.size === 0 && this.answers.size === 0 && this.logins.size === 0) this.setStatus('running')
        resolve(values)
      })
    })
  }

  resolveLogin(itemId: string, values: string[] | null): void {
    this.logins.get(itemId)?.(values)
  }

  /** Shows a page prompt and waits for one press. The prompt stays up until `closePrompt`; `frames` supplies its pictures. */
  requestPrompt(itemId: string, prompt: PagePrompt, handlers: PagePromptHandlers): Promise<PagePromptAnswer | null> {
    const item = this.item<ToolItem>(itemId)
    this.update<ToolItem>(itemId, { status: 'awaiting', meta: { ...(item?.meta ?? {}), prompt } })
    this.setStatus('awaiting')
    return new Promise((resolve) => {
      this.prompts.set(itemId, {
        ...handlers,
        answer: (answer) => {
          this.prompts.delete(itemId)
          resolve(answer)
        }
      })
    })
  }

  closePrompt(itemId: string): void {
    const item = this.item<ToolItem>(itemId)
    if (item?.meta?.prompt) this.update<ToolItem>(itemId, { status: 'running', meta: { ...item.meta, prompt: undefined } })
    if (this.running && this.approvals.size === 0 && this.answers.size === 0 && this.logins.size === 0 && this.prompts.size === 0) this.setStatus('running')
  }

  resolvePrompt(itemId: string, answer: PagePromptAnswer | null): void {
    this.prompts.get(itemId)?.answer(answer)
  }

  promptFrames(itemId: string): Promise<(string | null)[]> {
    return this.prompts.get(itemId)?.frames() ?? Promise.resolve([])
  }

  promptInput(itemId: string, index: number, input: PagePromptInput): Promise<void> {
    return this.prompts.get(itemId)?.input(index, input) ?? Promise.resolve()
  }

  /** Releases everything waiting on the user, used when a run is stopped. */
  cancelPending(): void {
    for (const pending of [...this.approvals.values()]) pending.resolve({ allowed: false, note: 'Stopped by user' })
    for (const resolve of [...this.answers.values()]) resolve(null)
    for (const resolve of [...this.logins.values()]) resolve(null)
    for (const pending of [...this.prompts.values()]) pending.answer(null)
  }

  /** Marks anything still live as finished so the UI stops spinning. */
  /**
   * The subagents in this chat as the agent's context describes them: those still running, including ones an earlier
   * turn left in the background, and those the current turn has started. Empty when there are none.
   */
  subagentStatus(): string {
    const teams = new Set([...(this.team ? [this.team] : []), ...this.background])
    const all = [...teams].flatMap((team) => team.status())
    if (all.length === 0) return ''
    const label = { running: 'running', done: 'finished', error: 'failed or stopped' } as const
    const lines = all.slice(-24).map((worker) => `- ${worker.id} "${worker.name}" (started by ${worker.parent === 'main' ? 'main' : worker.parent}): ${label[worker.state]}`)
    return lines.join('\n')
  }

  /** Every subagent of this chat's teams, those of earlier turns included, with what it was asked and when it began. */
  subagents(): { id: string; name: string; parent: string; state: 'running' | 'done' | 'error'; task: string; startedAt: number }[] {
    return [...new Set([...(this.team ? [this.team] : []), ...this.background])].flatMap((team) => team.status())
  }

  /** Ends everything still streaming or running, except what `keep` holds, such as subagents left running in the background. */
  settle(interrupted: boolean, keep?: (item: Item) => boolean): void {
    this.flushDeltas()
    for (const item of this.doc.items) {
      if (keep?.(item)) continue
      if ((item.kind === 'assistant' || item.kind === 'reasoning') && item.streaming) {
        this.update(item.id, { streaming: false, ...(item.kind === 'reasoning' ? { endedAt: Date.now() } : {}) })
      } else if (item.kind === 'tool' && (item.status === 'running' || item.status === 'pending' || item.status === 'awaiting')) {
        this.update<ToolItem>(item.id, {
          status: 'error',
          error: interrupted ? 'Stopped' : 'Did not finish',
          endedAt: Date.now(),
          approval: undefined
        })
      }
    }
  }
}

/**
 * Writes streamed assistant output into the timeline, keeping text and
 * reasoning as separate blocks in the order they arrive.
 */
export class TurnWriter {
  private textId: string | null = null
  private reasoningId: string | null = null

  constructor(
    private session: Session,
    private parentId?: string
  ) {}

  text(delta: string): void {
    if (!delta) return
    this.endReasoning()
    if (!this.textId) {
      this.textId = this.session.add({ kind: 'assistant', text: '', streaming: true, parentId: this.parentId }).id
    }
    this.session.append(this.textId, 'text', delta)
  }

  reasoning(delta: string): void {
    if (!delta) return
    this.endText()
    if (!this.reasoningId) {
      this.reasoningId = this.session.add({ kind: 'reasoning', text: '', streaming: true, parentId: this.parentId }).id
    }
    this.session.append(this.reasoningId, 'text', delta)
  }

  /** Replaces the current text block wholesale, for providers that resend full text. */
  setText(text: string): void {
    this.endReasoning()
    if (!this.textId) {
      this.textId = this.session.add({ kind: 'assistant', text, streaming: true, parentId: this.parentId }).id
    } else {
      this.session.update(this.textId, { text })
    }
  }

  get currentText(): string {
    return this.textId ? ((this.session.item(this.textId) as { text?: string } | undefined)?.text ?? '') : ''
  }

  endText(): void {
    if (!this.textId) return
    this.session.update(this.textId, { streaming: false })
    this.textId = null
  }

  endReasoning(): void {
    if (!this.reasoningId) return
    this.session.update(this.reasoningId, { streaming: false, endedAt: Date.now() })
    this.reasoningId = null
  }

  end(): void {
    this.endText()
    this.endReasoning()
  }
}
