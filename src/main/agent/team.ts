import type { Chat, ChatEvent, ToolItem, UserItem, Item } from '@shared/types'
import { disposeAcp } from '../engines/acp'
import { disposeCodex } from '../engines/codex'
import type { SubagentRequest } from '../tools/types'
import { errorMessage } from '../util'
import { Session, type Turn } from './session'

/** What the parent reads when the user stops a subagent. */
const STOPPED_REPORT = 'The user stopped this subagent before it finished. Do not start it again unless the user asks.'

interface AgentMessage { from: string; to: string; text: string; ts: number }
interface Worker {
  id: string; name: string; parent: string; state: 'running' | 'done' | 'error'; report: string; job: Promise<void>; session?: Session
  /** What it was asked to do, and when it began. */
  task: string; startedAt: number
  /** Stops this subagent and the ones it started, without touching the others. */
  controller: AbortController
  stopped?: boolean
  /** The turn it runs, so a model or effort picked for this subagent applies from its next step. */
  turn?: Turn
}

/** A turn-scoped team: separate model contexts, one visible chat, and addressed inboxes. */
export class AgentTeam {
  private workers = new Map<string, Worker>()
  private inboxes = new Map<string, AgentMessage[]>([['main', []]])
  private listeners = new Map<string, Set<() => void>>()
  private closed = false
  /** Subagents keep running when the main turn is stopped; only this aborts them. */
  private controller = new AbortController()

  constructor(private root: Session, private turn: Turn, private run: (session: Session, turn: Turn) => Promise<void>) {}

  list(): string {
    return JSON.stringify([{ id: 'main', name: 'Main', state: 'running' }, ...[...this.workers.values()].map(({ id, name, parent, state }) => ({ id, name, parent, state }))])
  }

  /** Every subagent this team has started, with where it stands. */
  status(): { id: string; name: string; parent: string; state: Worker['state']; task: string; startedAt: number }[] {
    return [...this.workers.values()].map(({ id, name, parent, state, task, startedAt }) => ({ id, name, parent, state, task, startedAt }))
  }

  name(id: string): string { return id === 'main' ? 'Main' : this.workers.get(id)?.name ?? id }
  get chatId(): string { return this.root.id }

  send(from: string, to: string, text: string): void {
    if (this.closed) throw new Error('This agent team has finished.')
    if (!this.inboxes.has(from) || !this.inboxes.has(to)) throw new Error(`Unknown agent. Use Message with action=list to find agent IDs.`)
    const worker = this.workers.get(to)
    if (worker && worker.state !== 'running') throw new Error(`Agent ${to} has finished. Start a new Agent for follow-up work.`)
    this.inboxes.get(to)!.push({ from, to, text, ts: Date.now() })
    for (const listener of this.listeners.get(to) ?? []) listener()
  }

  /** The user's own message to a running subagent. It shows in that subagent's timeline and reaches the agent before its next step. */
  tell(id: string, text: string): boolean {
    const worker = this.workers.get(id)
    if (this.closed || !worker || worker.state !== 'running') return false
    this.root.add<UserItem>({ kind: 'user', text, attachments: [], parentId: id })
    this.inboxes.get(id)!.push({ from: 'user', to: id, text, ts: Date.now() })
    for (const listener of this.listeners.get(id) ?? []) listener()
    return true
  }

  read(id: string): AgentMessage[] {
    const inbox = this.inboxes.get(id)
    if (!inbox) throw new Error('Unknown agent inbox.')
    return inbox.splice(0)
  }

  subscribe(id: string, listener: () => void): () => void {
    const listeners = this.listeners.get(id) ?? new Set<() => void>()
    this.listeners.set(id, listeners)
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }

  async wait(id?: string, caller = 'main'): Promise<string> {
    if (id) {
      const worker = this.workers.get(id)
      if (!worker) throw new Error('Unknown subagent ID.')
      if (caller !== 'main' && worker.parent !== caller) throw new Error('Workers may only wait for their own children. Use send/read to coordinate with other agents.')
      await worker.job
      return worker.report
    }
    // Workers can start additional workers while they run.
    while ([...this.workers.values()].some((worker) => worker.state === 'running' && (caller === 'main' || worker.parent === caller))) {
      await Promise.all([...this.workers.values()].filter((worker) => worker.state === 'running' && (caller === 'main' || worker.parent === caller)).map((worker) => worker.job))
    }
    return [...this.workers.values()].map((worker) => `${worker.id}: ${worker.report}`).join('\n\n')
  }

  has(id: string): boolean { return this.workers.has(id) }

  /** Passes the user's answer to the subagent that asked. False when none of them is waiting on this request. */
  resolveApproval(approvalId: string, decision: 'allow' | 'allow-session' | 'deny', note?: string): boolean {
    for (const { session } of this.workers.values()) {
      if (session?.holdsApproval(approvalId)) {
        session.resolveApproval(approvalId, decision, note)
        return true
      }
    }
    return false
  }

  /** Subagents still working, by ID. */
  runningIds(): Set<string> { return new Set([...this.workers.values()].filter((worker) => worker.state === 'running').map((worker) => worker.id)) }

  hasRunning(): boolean { return [...this.workers.values()].some((worker) => worker.state === 'running') }

  async spawn(request: SubagentRequest, caller: Session): Promise<string> {
    if (this.closed || request.signal.aborted) throw new Error('The agent team has stopped.')
    if ([...this.workers.values()].filter((worker) => worker.state === 'running').length >= 32) throw new Error('32 subagents are already running. Wait for one to finish before starting another.')
    const id = request.itemId
    const controller = new AbortController()
    // Stopping the whole team stops each of its subagents.
    this.controller.signal.addEventListener('abort', () => controller.abort(), { once: true })
    const worker: Worker = { id, name: request.description, parent: caller.agentId, state: 'running', report: '', job: Promise.resolve(), task: request.prompt, startedAt: Date.now(), controller }
    this.workers.set(id, worker)
    this.inboxes.set(id, [])
    const emit = (event: ChatEvent): void => {
      // A closed team was reverted or is done; what its workers still write must not come back into the timeline.
      if (this.closed) return
      if (event.type === 'item') {
        const item = { ...event.item, parentId: event.item.parentId ?? id }
        if (this.root.item(item.id)) this.root.update<Item>(item.id, item)
        else this.root.add(item)
      } else if (event.type === 'delta') {
        const item = this.root.item(event.itemId) as unknown as Record<string, string> | undefined
        const previous = item?.[event.field] ?? ''
        this.root.append(event.itemId, event.field, event.delta.slice(Math.max(0, previous.length - event.offset)))
      }
    }
    const session = new WorkerSession({ ...this.root.chat, id, queued: [], status: 'running', usage: { inputTokens: 0, outputTokens: 0, cost: 0, contextTokens: 0 } }, emit, (event) => this.root.emitUi('chatId' in event ? { ...event, chatId: this.root.chat.id } : event), { items: [], engine: {} })
    session.cwd = () => this.root.cwd()
    session.ask = async () => null
    session.team = this
    worker.session = session
    // A subagent counts as running until the team is stopped, so its approval requests wait for the user.
    session.controller = controller
    session.lastUserText = this.root.lastUserText
    session.agentId = id
    session.subagentType = request.type === 'explore' ? 'explore' : 'general'
    const explore = request.type === 'explore'
    const prompt = explore
      ? `You are a read-only Galaxy Code Explore subagent. Your ID is ${id}; your parent is ${caller.agentId}. You can read, search and list files, search and fetch the web, and use Message. You cannot run commands, change files or start other agents, so do not try. Work autonomously and finish with a report of what you found: file paths and line numbers, how the pieces fit, and anything you could not find. Message action=list lists IDs, send delivers a message, and read checks your inbox.\n\n${request.prompt}`
      : `You are a full-access Galaxy Code subagent. Your ID is ${id}; your parent is ${caller.agentId}. Use all available tools except user-question tools. Work autonomously. Use galaxy.Agent (or Agent) for further delegation and Message to coordinate with main or other agents. Use Agent with type explore for read-only lookups. Message action=list lists IDs, send delivers a message, read checks your inbox, and wait collects subagent reports. Check your inbox between work steps. Do not verify your work: no builds, type checks, tests or browser checks, unless the task asks for one by name.\n\n${request.prompt}`
    // Composer modes such as Multitask apply to main only. A subagent asks for approval under the same permission mode as the chat; its requests show in the chat for the user to answer.
    const turn: Turn = { ...this.turn, text: prompt, attachments: [], permissionMode: this.turn.permissionMode, ultra: false, mode: undefined, signal: controller.signal }
    worker.turn = turn
    worker.job = (async () => {
      try {
        await this.run(session, turn)
        await this.wait(undefined, id)
        const reports = session.doc.items.filter((item) => item.kind === 'assistant' && !item.parentId)
        worker.report = reports.map((item) => item.kind === 'assistant' ? item.text : '').filter(Boolean).join('\n\n') || '(Finished without a report.)'
        if (worker.stopped) worker.report = `${STOPPED_REPORT}${worker.report === '(Finished without a report.)' ? '' : `\n\nWhat it had written:\n${worker.report}`}`
        worker.state = controller.signal.aborted ? 'error' : 'done'
        this.root.update<ToolItem>(id, { status: worker.state, output: worker.report, endedAt: Date.now(), meta: { ...this.root.item<ToolItem>(id)?.meta, agentType: session.subagentType, ...(worker.stopped ? { stopped: true } : {}) } })
      } catch (error) {
        worker.report = worker.stopped ? STOPPED_REPORT : errorMessage(error)
        worker.state = 'error'
        this.root.update<ToolItem>(id, { status: 'error', error: worker.report, output: worker.report, endedAt: Date.now(), ...(worker.stopped ? { meta: { ...this.root.item<ToolItem>(id)?.meta, stopped: true } } : {}) })
      } finally {
        session.flushDeltas()
        const usage = session.chat.usage
        this.root.addUsage(usage.inputTokens, usage.outputTokens, usage.cost, undefined, false)
        disposeCodex(id)
        disposeAcp(id)
        if (!this.closed) {
          // Reports are retained even if the parent has already finished its own model turn.
          this.inboxes.get(caller.agentId)?.push({ from: id, to: caller.agentId, text: worker.report, ts: Date.now() })
          for (const listener of this.listeners.get(caller.agentId) ?? []) listener()
        }
      }
    })()
    return `Started full-access subagent ${id} (${request.description}). It is running in the background. Use Message to communicate or action=wait with to=${id} for its final report.`
  }

  /** Stops one running subagent and the ones it started. The others keep going. False when it is not running. */
  stop(id: string): boolean {
    const worker = this.workers.get(id)
    if (!worker || worker.state !== 'running') return false
    for (const child of this.workers.values()) if (child.parent === id) this.stop(child.id)
    worker.stopped = true
    worker.controller.abort()
    // What it waited on for the user is let go, so it can end.
    worker.session?.cancelPending()
    return true
  }

  /** Changes the model, effort or speed of one running subagent. The others keep theirs. */
  configure(id: string, patch: Partial<Pick<Turn, 'model' | 'effort' | 'fast' | 'ultrafast' | 'ultra' | 'permissionMode'>>): boolean {
    const worker = this.workers.get(id)
    if (!worker?.turn || worker.state !== 'running') return false
    Object.assign(worker.turn, patch)
    return true
  }

  /** Stops every subagent in the team. */
  abort(): void { this.controller.abort() }

  close(): void { this.closed = true; this.listeners.clear(); this.inboxes.clear() }
}

/** Workers never create sidebar chats or overwrite the main chat's status. */
class WorkerSession extends Session {
  override patchChat(patch: Partial<Chat>): void { Object.assign(this.chat, patch) }
}
