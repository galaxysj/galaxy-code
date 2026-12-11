import { createContext, useContext } from 'react'
import { create } from 'zustand'
import { artifactTitle } from '@shared/artifacts'
import { isAcpAutoSelected, AUTO_MODEL, availableSubscriptions, defaultModel, findModel, needsCredits, normalizeEffort, resolveImageModels, resolveModels } from '@shared/catalog'
import {
  acpAgentFor,
  applyAcpAgents,
  type AccountStatus,
  type AcpConfigOption,
  type AgentMode,
  type Attachment,
  type BrowserState,
  type Chat,
  type ChatEvent,
  type ComputerCursor,
  type ComputerWindow,
  type Effort,
  type Item,
  type McpServerStatus,
  type PromptMentions,
  type PermissionMode,
  type Project,
  type ResolvedImageModel,
  type ResolvedModel,
  type SecretState,
  type Settings,
  type SkillInfo,
  type Subscription,
  type UiEvent,
  type WorkspaceMode,
  type AgentRunPatch
} from '@shared/types'
import type { ComposerComment } from './lib/comments'
import { pageHost } from './lib/utils'

export type SettingsSection = 'general' | 'models' | 'providers' | 'subscriptions' | 'usage' | 'customize' | 'browser' | 'computer' | 'appContext' | 'ai'

export interface Draft {
  projectId: string | null
  workspace: WorkspaceMode
  modelKey: string
  effort: Effort | null
  ultra: boolean
  fast: boolean
  /** With fast on, runs at the Ultrafast tier. */
  ultrafast: boolean
  /** Context size picked from the model's contextOptions. */
  context?: number | null
  permissionMode: PermissionMode
  /** Values picked for an ACP agent's session options, by option id. */
  acpConfig?: Record<string, string>
}

/** Session options an ACP agent reported before a chat exists. */
export interface AcpProbe {
  options: AcpConfigOption[]
  loading: boolean
  error: string | null
  /** The agent would not open a session until it is signed in. */
  signIn?: boolean
}

/** The side panel's tabs, which belong to one chat. */
export interface ChatPanel {
  panelTabs: PanelTab[]
  panelTab: string
  panelOpen: boolean
  openFiles: OpenFile[]
}

const EMPTY_PANEL: ChatPanel = { panelTabs: [], panelTab: '', panelOpen: false, openFiles: [] }

const panelKey = (chatId: string | null, projectId: string | null): string => chatId ?? `draft:${projectId ?? 'none'}`

/** Ends what a tab keeps running in the main process. */
function disposeTab(tab: PanelTab): void {
  if (tab.type === 'browser') void window.galaxy.browser.close(tab.id).catch(() => {})
  if (tab.type === 'terminal') void window.galaxy.terminal.close(tab.id).catch(() => {})
  if (tab.type === 'side') void window.galaxy.chats.remove(tab.chatId).catch(() => {})
}

export interface OpenFile {
  path: string
  line?: number
  /** Bumped to force a reload when the same file is opened again. */
  nonce: number
}

/** A terminal tab, or text selected in it, to mention in the composer. */
export type QueuedMention =
  | { kind: 'terminal'; name: string; tabId: string; cwd: string; selection?: string }
  | { kind: 'file'; name: string; path: string }
  /** `text` follows the mention in the message. */
  | { kind: 'skill'; skill: SkillInfo; text: string }

export type PanelTab = (
  | { id: string; type: 'file'; path: string; title: string }
  | { id: string; type: 'browser'; title: string }
  | { id: string; type: 'desktop'; title: string; /** The viewed app's icon as a data URL. */ icon?: string }
  | { id: string; type: 'terminal'; title: string; cwd: string; chatId: string | null }
  | { id: string; type: 'review'; title: string; cwd: string; chatId: string | null }
  | { id: string; type: 'agent'; title: string; agentId: string; chatId: string; root: string | null }
  | { id: string; type: 'side'; title: string; chatId: string; root: string | null }
  | { id: string; type: 'artifacts'; title: string; chatId: string }
  | { id: string; type: 'files'; title: string; projectId: string; chatId: string | null; root: string; /** The file the tab shows, which names the tab. */ path?: string }
) & { pinned?: boolean; customTitle?: string; nonce?: number }

interface Prefs {
  models: Partial<Record<Subscription, string>>
  efforts: Record<string, Effort>
  ultra: Record<string, boolean>
  fast: Record<string, boolean>
  ultrafast: Record<string, boolean>
  /** Last values picked per ACP agent, so new chats start where the user left off. */
  acp: Record<string, Record<string, string>>
  lastProjectId: string | null
  /** Composer mode chips per chat (or 'new'), so they survive a restart. */
  modes: Record<string, AgentMode>
  /** Context size last picked per model. */
  context: Record<string, number>
  /** Set once the user closes the chat overview, so it stays closed until they open it again. */
}

const PREFS_KEY = 'galaxy.prefs'

const FAVICONS_KEY = 'galaxy.pageFavicons'
/** Local storage is small, so very large icons stay in memory and only the latest sites are kept. */
const MAX_SAVED_FAVICON = 16_000
const MAX_SAVED_SITES = 150

function loadFavicons(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(FAVICONS_KEY) ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
}

function saveFavicons(favicons: Record<string, string>): void {
  try {
    const small = Object.entries(favicons).filter(([, favicon]) => favicon.length <= MAX_SAVED_FAVICON)
    localStorage.setItem(FAVICONS_KEY, JSON.stringify(Object.fromEntries(small.slice(-MAX_SAVED_SITES))))
  } catch { /* The icons are only a convenience, so a full store loses nothing that matters. */ }
}

function loadPrefs(): Prefs {
  try {
    return { models: {}, efforts: {}, ultra: {}, fast: {}, ultrafast: {}, acp: {}, lastProjectId: null, modes: {}, context: {}, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') }
  } catch {
    return { models: {}, efforts: {}, ultra: {}, fast: {}, ultrafast: {}, acp: {}, lastProjectId: null, modes: {}, context: {} }
  }
}

/** The speed the user last picked for a model, or the model's DefaultSpeed until they pick one. */
/** Ultra is one switch for every model, so it is kept under this key instead of each model's own. */
const ULTRA_KEY = '*'

function speedPref(model: ResolvedModel, key: string): { fast: boolean; ultrafast: boolean } {
  const fast = prefs.fast[key] ?? (model.defaultSpeed === 'Fast' || model.defaultSpeed === 'Ultrafast')
  const ultrafast = prefs.ultrafast[key] ?? model.defaultSpeed === 'Ultrafast'
  return { fast: model.fastMode && fast, ultrafast: model.ultrafastMode && fast && ultrafast }
}

/** The context size last picked for a model, when it is still one the model offers. */
function contextPref(model: ResolvedModel, key: string): number | null {
  const picked = prefs.context[key]
  return picked && model.contextOptions?.includes(picked) ? picked : null
}

/** A model's remembered options, for showing them beside it in the picker's list. */
/** Chats the user marked unread while they were open: they stay unread until the user leaves and comes back. */
const keptUnread = new Set<string>()
/** Marks a chat unread on purpose; an open chat is not read again until it is opened again. */
export function markUnreadByUser(chatId: string): void {
  keptUnread.add(chatId)
  void window.galaxy.chats.update(chatId, { unread: true })
}

export function rememberedRunOptions(model: ResolvedModel): { effort: Effort | null; ultra: boolean; fast: boolean; ultrafast: boolean; context: number | null } {
  return { effort: normalizeEffort(model, prefs.efforts[model.key] ?? null), ultra: prefs.ultra[ULTRA_KEY] === true, ...speedPref(model, model.key), context: contextPref(model, model.key) }
}

/** Saves the mode chips that are on; turned-off ones are dropped. */
function saveModes(composerMode: Record<string, AgentMode | undefined>): void {
  prefs.modes = Object.fromEntries(Object.entries(composerMode).filter((entry): entry is [string, AgentMode] => !!entry[1]))
  savePrefs(prefs)
}

function savePrefs(prefs: Prefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // storage unavailable
  }
}

const prefs = loadPrefs()

/** Whether the user closed the chat overview themselves; it then does not open on its own. */
interface State {
  ready: boolean
  /** The side panel fills the window, hiding the chat. */
  panelMaximized: boolean
  /** While maximized, the chat itself is the selected tab. */
  chatTabActive: boolean
  /** The subagent open in the main area, by its agent item id; null shows the chat itself. */
  mainAgent: string | null
  /** Subagent tabs the user has opened and not closed; they stay while the chat or another subagent is in view. */
  openAgents: string[]
  agentRuns: Record<string, AgentRun>
  platform: string
  homeDir: string
  version: string
  settings: Settings
  secrets: SecretState
  projects: Project[]
  chats: Record<string, Chat>
  items: Record<string, Item[]>
  models: ResolvedModel[]
  accountStatuses: AccountStatus[]
  accountsLoading: boolean
  acpProbes: Record<string, AcpProbe>
  /** OpenRouter has nothing left to spend, so models that need credits are locked to Auto. */
  creditsLocked: boolean
  /** The favicon of each site seen in the browser, by host, kept between runs. */
  pageFavicons: Record<string, string>
  /** The windows each chat's agent has worked in during its run, the latest last, for the live view. */
  computerWindows: Record<string, ComputerWindow[]>
  computerCursor: ComputerCursor | null
  /** Windows open in Desktop Apps tabs, by tab. The PIP leaves them out, so one window is not streamed twice. */
  desktopViews: Record<string, number>
  attachmentPreview: Attachment | null
  imageModels: ResolvedImageModel[]
  mcp: McpServerStatus[]
  browser: BrowserState
  browserStates: Record<string, BrowserState>
  terminalOutput: Record<string, { text: string; exited: boolean }>

  activeChatId: string | null
  draft: Draft
  /** Unsent composer text per chat, 'new' for the new chat screen. */
  composerText: Record<string, string>
  composerAttachments: Record<string, Attachment[]>
  composerComments: Record<string, ComposerComment[]>
  /** Set to a composer's key to have that composer send its message, as the Send button of a comment box does. */
  composerSend: string | null
  /** Ask or Plan chip in a composer, by the same keys as its text. */
  composerMode: Record<string, AgentMode | undefined>
  /** Explicit activity collapses survive group changes and chat navigation. */
  activityCollapsed: Record<string, boolean>

  sidebarOpen: boolean
  /** The chat overview beside the chat. */
  overviewOpen: boolean
  panelOpen: boolean
  panelTab: string
  panelTabs: PanelTab[]
  /** Mentions added from outside the composer, such as a terminal selection, waiting for the composer to take them. */
  mentionQueue: QueuedMention[]
  openFiles: OpenFile[]
  /** Panel tabs of the chats that are not open, by chat id ('new' for the draft). The open chat's are the fields above. */
  chatPanels: Record<string, ChatPanel>
  settingsOpen: SettingsSection | null
  toast: { id: number; text: string; tone: 'info' | 'error' } | null
  /** An Instant commit failure, shown in a dialog. */
  gitError: string | null
  appError: string | null

  init(): Promise<void>
  selectChat(chatId: string | null): void
  newChat(projectId?: string | null): void
  setDraft(patch: Partial<Draft>): void
  /** Run-option actions act on `chatId` when given (a side chat), else on the open chat or the draft. */
  pickModel(modelKey: string, chatId?: string | null): void
  resetModelOptions(modelKey: string, chatId?: string | null): void
  pickSubscription(subscription: Subscription, chatId?: string | null): void
  refreshAccounts(): Promise<void>
  loadAcpOptions(agentId: string, fresh?: boolean, chatId?: string | null): Promise<void>
  setAcpOption(optionId: string, value: string, chatId?: string | null): void
  setRunOptions(patch: { effort?: Effort | null; ultra?: boolean; fast?: boolean; ultrafast?: boolean; context?: number | null }, chatId?: string | null): void
  setPermissionMode(mode: PermissionMode, chatId?: string | null): void
  send(text: string, attachments: Attachment[], mentions?: PromptMentions, steer?: boolean, mode?: AgentMode, plan?: string, chatId?: string | null): Promise<void>
  updateSettings(patch: Partial<Settings>): Promise<void>
  openFile(path: string, line?: number): void
  openAttachment(file: Attachment): void
  closeFile(path: string): void
  showBrowser(tabId?: string, background?: boolean): void
  queueMention(mention: QueuedMention): void
  takeMentions(): QueuedMention[]
  addPanelTab(tab: PanelTab, background?: boolean): void
  /** A side chat with messages asks first unless `confirmed`; closing it deletes the chat. */
  closePanelTab(id: string, confirmed?: boolean): void
  /** Side chat tab waiting for the user to confirm closing it. */
  closingSideTab: string | null
  setClosingSideTab(id: string | null): void
  /** Opens a throwaway chat in the panel, with the current chat's model and folder. Sends `text` first when given. */
  openSideChat(text?: string, sourceChatId?: string): Promise<void>
  createPanelTab(type: 'browser' | 'file' | 'terminal' | 'review', cwd: string | null, replaceId?: string, afterId?: string): Promise<void>
  updatePanelTab(id: string, patch: { pinned?: boolean; customTitle?: string; nonce?: number; path?: string }): void
  movePanelTab(id: string, direction: -1 | 1): void
  /** Moves a tab to another place in the strip, within its own group (pinned or not). */
  reorderPanelTab(id: string, before: string | null): void
  duplicatePanelTab(id: string): Promise<void>
  reloadPanelTab(id: string): Promise<void>
  openAgent(chatId: string, agentId: string, title: string, root: string | null): void
  closeAgent(agentId: string): void
  /** Picks a model, effort or speed for one subagent only; its running turn takes it from the next step. */
  setAgentRun(chatId: string, agentId: string, patch: AgentRun): void
  pickAgentSubscription(chatId: string, agentId: string, subscription: Subscription): void
  setPanel(open: boolean, tab?: string): void
  setComposerText(key: string, text: string): void
  setComposerAttachments(key: string, attachments: Attachment[]): void
  addComposerComment(key: string, comment: ComposerComment): void
  setComposerComments(key: string, comments: ComposerComment[]): void
  setComposerMode(key: string, mode: AgentMode | undefined): void
  setActivityCollapsed(key: string, collapsed: boolean): void
  notify(text: string, tone?: 'info' | 'error'): void
}

const EMPTY_BROWSER: BrowserState = { url: '', title: '', loading: false, canGoBack: false, canGoForward: false, agentActive: false }

function draftFor(models: ResolvedModel[], settings: Settings, projectId: string | null): Draft {
  const model = defaultModel(models, settings.defaultModelKey)
  const key = model?.key ?? ''
  return {
    projectId,
    workspace: 'local',
    modelKey: key,
    effort: model ? normalizeEffort(model, prefs.efforts[key] ?? null) : null,
    ultra: prefs.ultra[ULTRA_KEY] === true,
    fast: !!model && speedPref(model, key).fast,
    ultrafast: !!model && speedPref(model, key).ultrafast,
    context: model ? contextPref(model, key) : null,
    permissionMode: settings.defaultPermissionMode,
    acpConfig: acpPrefs(model?.subscription)
  }
}

function acpPrefs(subscription: Subscription | undefined): Record<string, string> | undefined {
  const agentId = acpAgentFor(subscription)
  return agentId ? { ...(prefs.acp?.[agentId] ?? {}) } : undefined
}

export const useStore = create<State>((set, get) => {
  let openingNewTab: Promise<void> | null = null
  let accountRefresh: Promise<void> | null = null
  let initialization: Promise<void> | null = null
  const itemLoads = new Map<string, ChatEvent[]>()

  /** Puts the open chat's tabs away and brings out the next chat's. Merge the result into the same set as the activeChatId change. */
  const swapPanels = (nextChatId: string | null, nextProjectId?: string | null): Partial<State> => {
    const s = get()
    const projectId = nextProjectId === undefined ? s.draft.projectId : nextProjectId
    const from = panelKey(s.activeChatId, s.draft.projectId)
    const to = panelKey(nextChatId, projectId)
    if (from === to) return {}
    const chatPanels = { ...s.chatPanels, [from]: { panelTabs: s.panelTabs, panelTab: s.panelTab, panelOpen: s.panelOpen, openFiles: s.openFiles } }
    let next = chatPanels[to]
    if (!next && !s.activeChatId && !nextChatId && projectId !== s.draft.projectId) {
      const project = s.projects.find((entry) => entry.id === projectId)
      // Carry the browsing layout over, but never reuse old file paths or shells.
      const tabs: PanelTab[] = []
      let selected = ''
      if (project) for (const tab of s.panelTabs) {
        let replacement: PanelTab | undefined
        if (tab.type === 'files') replacement = { ...tab, id: `files:${crypto.randomUUID()}`, projectId: project.id, chatId: null, root: project.path, nonce: 0 }
        else if (tab.type === 'review') replacement = { ...tab, id: `review:${crypto.randomUUID()}`, cwd: project.path, chatId: null, nonce: 0 }
        if (replacement) {
          tabs.push(replacement)
          if (tab.id === s.panelTab) selected = replacement.id
        }
      }
      next = { panelTabs: tabs, panelTab: selected || tabs[0]?.id || '', panelOpen: s.panelOpen && tabs.length > 0, openFiles: [] }
    }
    delete chatPanels[to]
    return { chatPanels, ...(next ?? EMPTY_PANEL) }
  }

  const applyChatEvent = (event: ChatEvent): void => {
    if (event.type === 'item' || event.type === 'delta' || event.type === 'items-reset') {
      const pending = itemLoads.get(event.chatId)
      if (pending) {
        pending.push(event)
        return
      }
    }
    switch (event.type) {
      case 'chat':
        set((s) => ({ chats: { ...s.chats, [event.chat.id]: event.chat } }))
        if (event.chat.unread && get().activeChatId === event.chat.id && document.hasFocus() && !keptUnread.has(event.chat.id)) {
          void window.galaxy.chats.markRead(event.chat.id)
        }
        break
      case 'chat-removed':
        itemLoads.delete(event.chatId)
        set((s) => {
          const chats = { ...s.chats }
          const items = { ...s.items }
          delete chats[event.chatId]
          delete items[event.chatId]
          if (prefs.modes[event.chatId]) saveModes({ ...s.composerMode, [event.chatId]: undefined })
          const activityCollapsed = Object.fromEntries(Object.entries(s.activityCollapsed).filter(([key]) => !key.startsWith(`${event.chatId}:`)))
          // A removed chat's tabs go with it.
          const chatPanels = { ...s.chatPanels }
          for (const tab of chatPanels[event.chatId]?.panelTabs ?? []) disposeTab(tab)
          delete chatPanels[event.chatId]
          if (s.activeChatId === event.chatId) {
            for (const tab of s.panelTabs) disposeTab(tab)
            const draftKey = panelKey(null, s.draft.projectId)
            const next = chatPanels[draftKey] ?? EMPTY_PANEL
            delete chatPanels[draftKey]
            return { chats, items, activityCollapsed, chatPanels, ...next, activeChatId: null }
          }
          // A side chat's own tab may sit in the open chat or in one put away.
          const withoutSide = (panel: ChatPanel): ChatPanel => {
            const panelTabs = panel.panelTabs.filter((tab) => tab.type !== 'side' || tab.chatId !== event.chatId)
            if (panelTabs.length === panel.panelTabs.length) return panel
            const panelTab = panelTabs.some((tab) => tab.id === panel.panelTab) ? panel.panelTab : panelTabs.at(-1)?.id ?? ''
            return { ...panel, panelTabs, panelTab, panelOpen: panel.panelOpen && panelTabs.length > 0 }
          }
          for (const key of Object.keys(chatPanels)) chatPanels[key] = withoutSide(chatPanels[key])
          return { chats, items, activityCollapsed, chatPanels, ...withoutSide({ panelTabs: s.panelTabs, panelTab: s.panelTab, panelOpen: s.panelOpen, openFiles: s.openFiles }) }
        })
        break
      case 'item':
        set((s) => {
          const list = s.items[event.chatId]
          if (!list) return s
          const index = list.findIndex((i) => i.id === event.item.id)
          const next = index >= 0 ? list.map((i, n) => (n === index ? event.item : i)) : [...list, event.item]
          return { items: { ...s.items, [event.chatId]: next } }
        })
        break
      case 'delta':
        set((s) => {
          const list = s.items[event.chatId]
          if (!list) return s
          const index = list.findIndex((i) => i.id === event.itemId)
          if (index < 0) return s
          const item = list[index] as unknown as Record<string, unknown>
          const previous = (item[event.field] as string | undefined) ?? ''
          // Snapshots and replayed events may already contain part of this chunk.
          const unseen = event.delta.slice(Math.max(0, previous.length - event.offset))
          if (!unseen) return s
          const updated = { ...item, [event.field]: previous + unseen } as unknown as Item
          const next = list.slice()
          next[index] = updated
          return { items: { ...s.items, [event.chatId]: next } }
        })
        break
      case 'items-reset':
        set((s) => ({ items: { ...s.items, [event.chatId]: event.items } }))
        break
    }
  }

  const applyUiEvent = (event: UiEvent): void => {
    switch (event.type) {
      case 'computer-window': {
        const { [event.chatId]: previous = [], ...others } = get().computerWindows
        const { window } = event
        set({ computerWindows: window ? { ...others, [event.chatId]: [...previous.filter(({ id }) => id !== window.id), window] } : others })
        break
      }
      case 'app-context':
        if (event.error) get().notify(event.error, 'error')
        if (event.attachments.length) {
          const key = get().activeChatId ?? 'new'
          const current = get().composerAttachments[key] ?? []
          get().setComposerAttachments(key, [...current, ...event.attachments])
        }
        break
      case 'credits-locked':
        set({ creditsLocked: event.locked })
        break
      case 'computer-cursor':
        set({ computerCursor: event.cursor })
        break
      case 'settings': {
        const previous = get().settings
        const accountsChanged = JSON.stringify(previous.accounts) !== JSON.stringify(event.settings.accounts) || previous.acpEnabled !== event.settings.acpEnabled ||
          JSON.stringify(previous.acpAgents) !== JSON.stringify(event.settings.acpAgents)
        applyAcpAgents(event.settings.acpAgents)
        set({ settings: event.settings, secrets: event.secrets, models: resolveModels(event.settings), ...(accountsChanged ? { acpProbes: {} } : {}) })
        if (accountsChanged) void get().refreshAccounts()
        break
      }
      case 'projects':
        set({ projects: event.projects })
        break
      case 'mcp-status':
        set({ mcp: event.statuses })
        break
      case 'browser-state':
        set((s) => {
          const { favicon, url } = event.state
          const host = favicon ? pageHost(url) : ''
          const changed = !!host && favicon !== s.pageFavicons[host]
          const { [host]: _old, ...others } = s.pageFavicons
          // The site goes last, so the ones dropped when saving are the oldest.
          const pageFavicons = changed ? { ...others, [host]: favicon as string } : s.pageFavicons
          if (changed) saveFavicons(pageFavicons)
          return { browser: event.state, browserStates: { ...s.browserStates, [event.tabId ?? 'browser']: event.state }, pageFavicons }
        })
        break
      case 'terminal-output':
        set((s) => ({ terminalOutput: { ...s.terminalOutput, [event.tabId]: { text: ((s.terminalOutput[event.tabId]?.text ?? '') + event.text).slice(-200_000), exited: event.exited ?? s.terminalOutput[event.tabId]?.exited ?? false } } }))
        break
      case 'close-panel-tab':
        get().closePanelTab(event.tabId)
        break
      case 'open-panel':
        if (event.chatId === get().activeChatId) {
          if (event.tabId) get().addPanelTab({ id: event.tabId, type: event.pane, title: event.pane === 'terminal' ? 'Terminal' : 'Changes', cwd: event.cwd, chatId: event.chatId })
          else void get().createPanelTab(event.pane, event.cwd)
        }
        break
      case 'open-file':
        if (event.chatId === get().activeChatId) get().openFile(event.path, event.line)
        break
      case 'open-browser':
        get().showBrowser(event.tabId, event.background)
        break
      case 'open-browser-tab':
        get().showBrowser(event.tabId, event.background)
        break
      case 'menu':
        if (event.action === 'new-chat') get().newChat()
        else if (event.action === 'settings') set({ settingsOpen: 'general' })
        else if (event.action === 'toggle-sidebar') set((s) => ({ sidebarOpen: !s.sidebarOpen }))
        else if (event.action === 'toggle-panel') get().setPanel(!get().panelOpen)
        else if (event.action === 'open-files' || event.action === 'open-browser' || event.action === 'open-terminal') {
          const state = get()
          const chat = state.activeChatId ? state.chats[state.activeChatId] : undefined
          const project = state.projects.find((entry) => entry.id === (chat ? chat.projectId : state.draft.projectId))
          const type = event.action === 'open-files' ? 'files' : event.action === 'open-browser' ? 'browser' : 'terminal'
          const existing = state.panelTabs.find((tab) => tab.type === type && (
            tab.type === 'browser' || (tab.type === 'files' ? tab.projectId === project?.id && tab.chatId === (chat?.id ?? null) : tab.type === 'terminal' && tab.chatId === state.activeChatId)
          ))
          const browserFocused = type === 'browser' && state.panelOpen && state.panelTabs.some((tab) => tab.id === state.panelTab && tab.type === 'browser')
          if (browserFocused) void state.createPanelTab('browser', null)
          else if (existing) state.setPanel(true, existing.id)
          else void state.createPanelTab(type === 'files' ? 'file' : type, chat?.worktree?.path ?? project?.path ?? null)
        }
        break
    }
  }

  return {
    ready: false,
    platform: 'darwin',
    homeDir: '',
    version: '',
    settings: {} as Settings,
    secrets: { openRouterKey: false, openRouterKeyHint: null, providerKeys: {} },
    projects: [],
    chats: {},
    items: {},
    models: [],
    accountStatuses: [],
    accountsLoading: false,
    acpProbes: {},
    computerWindows: {},
    creditsLocked: false,
    pageFavicons: loadFavicons(),
    computerCursor: null,
    desktopViews: {},
    attachmentPreview: null,
    imageModels: resolveImageModels(),
    mcp: [],
    browser: EMPTY_BROWSER,
    browserStates: {},
    terminalOutput: {},

    activeChatId: null,
    draft: { projectId: null, workspace: 'local', modelKey: '', effort: null, ultra: false, fast: false, ultrafast: false, permissionMode: 'auto' },
    composerText: {},
    composerAttachments: {},
    composerComments: {},
    composerSend: null,
    composerMode: { ...prefs.modes },
    activityCollapsed: {},

    sidebarOpen: true,
    overviewOpen: false,
    panelMaximized: false,
    chatTabActive: false,
    panelOpen: false,
    mainAgent: null,
    openAgents: [],
    agentRuns: {},
    panelTab: '',
    panelTabs: [],
    closingSideTab: null,
    mentionQueue: [],
    openFiles: [],
    chatPanels: {},
    settingsOpen: null,
    toast: null,
    gitError: null,
    appError: null,

    setActivityCollapsed(key, collapsed) {
      set((s) => ({ activityCollapsed: { ...s.activityCollapsed, [key]: collapsed } }))
    },

    init() {
      // React StrictMode can mount the app twice while bootstrap is still pending.
      if (initialization) return initialization
      initialization = (async () => {
        const boot = await window.galaxy.bootstrap()
        applyAcpAgents(boot.settings.acpAgents)
        const chats: Record<string, Chat> = {}
        for (const chat of boot.chats) chats[chat.id] = chat
        const lastProject = boot.projects.some((p) => p.id === prefs.lastProjectId) ? prefs.lastProjectId : null
        set({
          ready: true,
          platform: boot.platform,
          homeDir: boot.homeDir,
          version: boot.version,
          settings: boot.settings,
          secrets: boot.secrets,
          projects: boot.projects,
          chats,
          models: boot.models,
          imageModels: boot.imageModels,
          mcp: boot.mcp,
          draft: draftFor(boot.models, boot.settings, lastProject)
        })
        window.galaxy.onChatEvent(applyChatEvent)
        window.galaxy.onUiEvent(applyUiEvent)
        // Credits can be bought in the browser, so look again when the user comes back.
        const refreshCredits = (): void => void window.galaxy.settings.creditsLocked().then((creditsLocked) => set({ creditsLocked })).catch(() => {})
        refreshCredits()
        window.addEventListener('focus', refreshCredits)
        await window.galaxy.windows.ready()
        void window.galaxy.browser.state().then((browser) => set({ browser }))
        void get().refreshAccounts()
      })().catch((error: unknown) => {
        initialization = null
        throw error
      })
      return initialization
    },

    selectChat(chatId) {
      if (chatId) keptUnread.delete(chatId)
      set({ ...swapPanels(chatId), activeChatId: chatId, mainAgent: null })
      if (!chatId) return
      if (!get().items[chatId] && !itemLoads.has(chatId)) {
        const pending: ChatEvent[] = []
        itemLoads.set(chatId, pending)
        void window.galaxy.chats.items(chatId).then((items) => {
          if (itemLoads.get(chatId) !== pending) return
          itemLoads.delete(chatId)
          set((s) => ({ items: { ...s.items, [chatId]: items } }))
          for (const event of pending) applyChatEvent(event)
        }).catch(() => {
          if (itemLoads.get(chatId) !== pending) return
          itemLoads.delete(chatId)
          get().notify('Could not load this conversation. Try opening it again.', 'error')
        })
      }
      if (get().chats[chatId]?.unread) void window.galaxy.chats.markRead(chatId)
    },

    newChat(projectId) {
      const s = get()
      const target = projectId !== undefined ? projectId : s.draft.projectId
      const subscriptions = availableSubscriptions(s.settings, s.accountStatuses)
      set({ ...swapPanels(null, target), activeChatId: null, settingsOpen: null, draft: { ...draftFor(s.models.filter((model) => subscriptions.includes(model.subscription)), s.settings, target), permissionMode: s.draft.permissionMode } })
    },

    setDraft(patch) {
      const s = get()
      const panels = !s.activeChatId && patch.projectId !== undefined ? swapPanels(null, patch.projectId) : {}
      set({ ...panels, draft: { ...s.draft, ...patch } })
      if (patch.projectId !== undefined) {
        prefs.lastProjectId = patch.projectId
        savePrefs(prefs)
      }
    },

    pickModel(modelKey, chatId) {
      const s = get()
      const id = chatId === undefined ? s.activeChatId : chatId
      const model = findModel(s.models, modelKey)
      if (!model?.enabled || !availableSubscriptions(s.settings, s.accountStatuses).includes(model.subscription)) return
      prefs.models[model.subscription] = modelKey
      savePrefs(prefs)
      const next = {
        modelKey,
        effort: normalizeEffort(model, prefs.efforts[modelKey] ?? null),
        ultra: prefs.ultra[ULTRA_KEY] === true,
        fast: speedPref(model, modelKey).fast,
        ultrafast: speedPref(model, modelKey).ultrafast,
        context: contextPref(model, modelKey),
        acpConfig: acpPrefs(model.subscription)
      }
      if (id) {
        const { acpConfig, ...rest } = next
        // Keep the chat's own picks when the model is unchanged.
        const sameModel = s.chats[id]?.modelKey === modelKey
        void window.galaxy.chats.update(id, sameModel || !acpConfig ? rest : next)
      }
      else set({ draft: { ...s.draft, ...next } })
      void s.updateSettings({ defaultModelKey: modelKey })
    },

    pickSubscription(subscription, chatId) {
      const s = get()
      const id = chatId === undefined ? s.activeChatId : chatId
      if (!availableSubscriptions(s.settings, s.accountStatuses).includes(subscription)) return
      const models = s.models.filter((model) => model.enabled && model.subscription === subscription)
      const current = findModel(s.models, id ? s.chats[id]?.modelKey : s.draft.modelKey)
      const remembered = models.find((model) => model.key === prefs.models[subscription])
      const matching = models.find((model) => model.name === current?.name)
      const model = current?.enabled && current.subscription === subscription ? current : remembered ?? matching ?? models[0]
      if (model) s.pickModel(model.key, id)
    },

    pickAgentSubscription(chatId, agentId, subscription) {
      const s = get()
      if (!availableSubscriptions(s.settings, s.accountStatuses).includes(subscription)) return
      const models = s.models.filter((model) => model.enabled && model.subscription === subscription)
      const source = s.chats[chatId]
      const current = findModel(s.models, s.agentRuns[agentId]?.modelKey ?? source?.modelKey)
      const model = current?.enabled && current.subscription === subscription ? current : models.find((entry) => entry.key === prefs.models[subscription]) ?? models.find((entry) => entry.name === current?.name) ?? models[0]
      if (model) get().setAgentRun(chatId, agentId, { modelKey: model.key, effort: null })
    },

    refreshAccounts() {
      if (accountRefresh) return accountRefresh
      set({ accountsLoading: true })
      accountRefresh = (async () => {
        try {
          const accountStatuses = await window.galaxy.accounts.status()
          set({ accountStatuses })
          const s = get()
          const subscriptions = availableSubscriptions(s.settings, accountStatuses)
          const model = findModel(s.models, s.draft.modelKey)
          if (model && !subscriptions.includes(model.subscription)) {
            const draft = draftFor(s.models.filter((entry) => subscriptions.includes(entry.subscription)), s.settings, s.draft.projectId)
            set({ draft: { ...s.draft, modelKey: draft.modelKey, effort: draft.effort, ultra: draft.ultra, fast: draft.fast, ultrafast: draft.ultrafast } })
          }
        } catch {
          // A failed check must not leave stale signed-in providers selectable.
          set({ accountStatuses: [] })
        } finally {
          set({ accountsLoading: false })
          accountRefresh = null
        }
      })()
      return accountRefresh
    },

    async loadAcpOptions(agentId, fresh = false, chatId) {
      const current = get().acpProbes[agentId]
      if (current?.loading || (current && !current.error && !fresh)) return
      const id = chatId === undefined ? get().activeChatId : chatId
      const projectId = id ? (get().chats[id]?.projectId ?? null) : get().draft.projectId
      set((s) => ({ acpProbes: { ...s.acpProbes, [agentId]: { options: current?.options ?? [], loading: true, error: null } } }))
      try {
        const result = await window.galaxy.acp.options(agentId, projectId, fresh)
        const failed = result.error !== undefined
        set((s) => ({ acpProbes: { ...s.acpProbes, [agentId]: { options: failed ? current?.options ?? [] : result.options, loading: false, error: result.error ?? null, ...(result.signIn ? { signIn: true } : {}) } } }))
      } catch (err) {
        const message = err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)
        set((s) => ({ acpProbes: { ...s.acpProbes, [agentId]: { options: current?.options ?? [], loading: false, error: message } } }))
      }
    },

    setAcpOption(optionId, value, chatId) {
      const s = get()
      const id = chatId === undefined ? s.activeChatId : chatId
      const chat = id ? s.chats[id] : null
      const agentId = acpAgentFor(findModel(s.models, chat ? chat.modelKey : s.draft.modelKey)?.subscription)
      if (!agentId) return
      prefs.acp = { ...prefs.acp, [agentId]: { ...(prefs.acp?.[agentId] ?? {}), [optionId]: value } }
      savePrefs(prefs)
      if (chat) {
        // Show the pick right away; the main process applies it on the next turn.
        set({ chats: { ...s.chats, [chat.id]: { ...chat, acpConfig: { ...(chat.acpConfig ?? {}), [optionId]: value } } } })
        void window.galaxy.chats.update(chat.id, { acpConfig: { [optionId]: value } })
      } else set({ draft: { ...s.draft, acpConfig: { ...(s.draft.acpConfig ?? {}), [optionId]: value } } })
    },

    resetModelOptions(modelKey, chatId) {
      const s = get()
      const model = findModel(s.models, modelKey)
      if (!model) return
      delete prefs.efforts[modelKey]
      delete prefs.fast[modelKey]
      delete prefs.ultrafast[modelKey]
      delete prefs.context[modelKey]
      savePrefs(prefs)
      const id = chatId === undefined ? s.activeChatId : chatId
      const chat = id ? s.chats[id] : null
      if ((chat ? chat.modelKey : s.draft.modelKey) === modelKey) {
        const patch = { effort: model.defaultEffort, ...speedPref(model, modelKey), context: null }
        if (chat) void window.galaxy.chats.update(chat.id, patch)
        else set({ draft: { ...s.draft, ...patch } })
      } else {
        // Refresh summaries that read the remembered options outside Zustand.
        set({ models: [...s.models] })
      }
    },

    setRunOptions(patch, chatId) {
      const s = get()
      const id = chatId === undefined ? s.activeChatId : chatId
      const chat = id ? s.chats[id] : null
      const key = chat ? chat.modelKey : s.draft.modelKey
      if (patch.effort) prefs.efforts[key] = patch.effort
      if (patch.ultra !== undefined) prefs.ultra[ULTRA_KEY] = patch.ultra
      if (patch.fast !== undefined) prefs.fast[key] = patch.fast
      if (patch.ultrafast !== undefined) prefs.ultrafast[key] = patch.ultrafast
      if (patch.context) prefs.context[key] = patch.context
      savePrefs(prefs)
      if (chat) void window.galaxy.chats.update(chat.id, patch)
      else set({ draft: { ...s.draft, ...patch } })
    },

    setPermissionMode(mode, chatId) {
      const s = get()
      const id = chatId === undefined ? s.activeChatId : chatId
      if (id) void window.galaxy.chats.update(id, { permissionMode: mode })
      else set({ draft: { ...s.draft, permissionMode: mode } })
    },

    async send(text, attachments, mentions, steer = false, mode, plan, targetChatId) {
      const s = get()
      const target = targetChatId === undefined ? s.activeChatId : targetChatId
      const source = target ? s.chats[target] : s.draft
      const model = findModel(s.models, source?.modelKey)
      if (!model || !availableSubscriptions(s.settings, s.accountStatuses).includes(model.subscription)) {
        s.notify('Choose a model from Galaxy or a signed-in subscription first', 'error')
        return
      }
      let chatId = target
      if (!chatId) {
        if (!s.draft.modelKey) {
          s.notify('Choose a model first', 'error')
          return
        }
        const chat = await window.galaxy.chats.create(s.draft)
        chatId = chat.id
        set((state) => ({
          chats: { ...state.chats, [chat.id]: chat },
          items: { ...state.items, [chat.id]: [] },
          activeChatId: chat.id,
          composerText: { ...state.composerText, new: '' },
          composerAttachments: { ...state.composerAttachments, new: [] },
          composerComments: { ...state.composerComments, new: [] },
          // The mode chip stays on for the chat the draft became.
          composerMode: { ...state.composerMode, new: undefined, [chat.id]: state.composerMode.new }
        }))
        saveModes(get().composerMode)
      }
      await window.galaxy.chats.send({ chatId, text, attachments, mentions, steer, ...(mode ? { mode } : {}), ...(plan ? { plan } : {}) })
    },

    async updateSettings(patch) {
      const settings = await window.galaxy.settings.update(patch)
      applyAcpAgents(settings.acpAgents)
      set({ settings, models: resolveModels(settings) })
    },

    openAttachment(file) {
      if (file.preview || file.mime.startsWith('image/')) set({ attachmentPreview: file })
      else get().openFile(file.path)
    },

    openFile(path, line) {
      set((s) => {
        const existing = s.openFiles.find((f) => f.path === path)
        const openFiles = existing
          ? s.openFiles.map((f) => (f.path === path ? { ...f, line, nonce: f.nonce + 1 } : f))
          : [...s.openFiles, { path, line, nonce: 0 }]
        const panelTabs = s.panelTabs.some((tab) => tab.id === path) ? s.panelTabs : [...s.panelTabs, { id: path, type: 'file' as const, path, title: artifactTitle(path) ?? path.split('/').pop() ?? path }]
        return { openFiles, panelTabs, panelOpen: true, panelTab: path }
      })
    },

    closeFile(path) {
      get().closePanelTab(path)
    },

    showBrowser(tabId = 'browser', background = false) {
      get().addPanelTab({ id: tabId, type: 'browser', title: 'Browser' }, background)
    },

    queueMention(mention) {
      set((s) => ({ mentionQueue: [...s.mentionQueue, mention] }))
    },

    takeMentions() {
      const queued = get().mentionQueue
      if (queued.length) set({ mentionQueue: [] })
      return queued
    },

    addPanelTab(tab, background = false) {
      set((s) => {
        const exists = s.panelTabs.some((entry) => entry.id === tab.id)
        if (background && exists) return s
        return { panelTabs: exists ? s.panelTabs : [...s.panelTabs, tab], ...(background ? {} : { panelOpen: true, panelTab: tab.id }) }
      })
    },

    closePanelTab(id, confirmed = false) {
      const tab = get().panelTabs.find((entry) => entry.id === id)
      if (tab?.type === 'side') {
        if (!confirmed && (get().items[tab.chatId] ?? []).length > 0) {
          set({ closingSideTab: id, panelOpen: true, panelTab: id })
          return
        }
        set({ closingSideTab: null })
        void window.galaxy.chats.remove(tab.chatId).catch(() => {})
      }
      if (tab?.type === 'browser') void window.galaxy.browser.close(id).catch(() => {})
      if (tab?.type === 'terminal') void window.galaxy.terminal.close(id).catch(() => {})
      set((s) => {
        const index = s.panelTabs.findIndex((entry) => entry.id === id)
        const panelTabs = s.panelTabs.filter((entry) => entry.id !== id)
        return { panelTabs, openFiles: s.openFiles.filter((file) => panelTabs.some((tab) => tab.type === 'file' && tab.path === file.path)), panelTab: s.panelTab === id ? panelTabs[Math.max(0, index - 1)]?.id ?? '' : s.panelTab, panelOpen: panelTabs.length > 0 && s.panelOpen }
      })
    },

    async createPanelTab(type, cwd, replaceId, afterId) {
      try {
        const add = (tab: PanelTab): void => {
          const replaced = get().panelTabs.find((entry) => entry.id === replaceId)
          if (replaced?.type === 'browser') void window.galaxy.browser.close(replaced.id).catch(() => {})
          set((s) => {
            const index = s.panelTabs.findIndex((entry) => entry.id === (replaceId ?? afterId))
            const tabs = s.panelTabs.filter((entry) => entry.id !== replaceId)
            if (index < 0) tabs.push(tab)
            else tabs.splice(index + (replaceId ? 0 : 1), 0, tab)
            return { panelTabs: tabs, panelTab: tab.id, panelOpen: true }
          })
        }
        if (type === 'file') {
          const state = get()
          const chat = state.activeChatId ? state.chats[state.activeChatId] : undefined
          const project = state.projects.find((project) => project.id === (chat ? chat.projectId : state.draft.projectId))
          if (!project) return
          add({ id: `files:${crypto.randomUUID()}`, type: 'files', title: 'Files', projectId: project.id, chatId: chat?.id ?? null, root: chat?.worktree?.path ?? project.path })
          return
        }
        if (type === 'browser') { add({ id: await window.galaxy.browser.create(), type: 'browser', title: 'New tab' }); return }
        const directory = cwd ?? get().homeDir
        const id = type === 'terminal' ? await window.galaxy.terminal.create(directory) : `review:${get().activeChatId ?? directory}`
        const existing = get().panelTabs.find((tab) => tab.id === id)
        if (existing && existing.id !== replaceId) { if (replaceId) get().closePanelTab(replaceId); get().setPanel(true, id) }
        else add({ id, type, title: type === 'terminal' ? 'Terminal' : 'Changes', cwd: directory, chatId: get().activeChatId })
      } catch (error) { get().notify(error instanceof Error ? error.message : String(error), 'error') }
    },

    updatePanelTab(id, patch) {
      set((s) => ({ panelTabs: s.panelTabs.map((tab) => tab.id === id ? { ...tab, ...patch } : tab).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)) }))
    },
    reorderPanelTab(id, before) {
      set((s) => {
        const moving = s.panelTabs.find((tab) => tab.id === id)
        if (!moving || id === before) return s
        const rest = s.panelTabs.filter((tab) => tab.id !== id)
        let at = before ? rest.findIndex((tab) => tab.id === before) : rest.length
        if (at < 0) return s
        // Pinned tabs stay ahead of the others.
        const firstLoose = rest.findIndex((tab) => !tab.pinned)
        const boundary = firstLoose === -1 ? rest.length : firstLoose
        at = moving.pinned ? Math.min(at, boundary) : Math.max(at, boundary)
        rest.splice(at, 0, moving)
        return { panelTabs: rest }
      })
    },
    movePanelTab(id, direction) {
      set((s) => {
        const tabs = s.panelTabs.slice()
        const index = tabs.findIndex((tab) => tab.id === id)
        const target = index + direction
        if (index < 0 || target < 0 || target >= tabs.length || !!tabs[index].pinned !== !!tabs[target].pinned) return s
        ;[tabs[index], tabs[target]] = [tabs[target], tabs[index]]
        return { panelTabs: tabs }
      })
    },
    async duplicatePanelTab(id) {
      const source = get().panelTabs.find((tab) => tab.id === id)
      if (!source) return
      try {
        const newId = source.type === 'browser' ? await window.galaxy.browser.create() : source.type === 'terminal' ? await window.galaxy.terminal.create(source.cwd) : `tab:${crypto.randomUUID()}`
        set((s) => { const tabs = s.panelTabs.slice(); tabs.splice(tabs.findIndex((tab) => tab.id === id) + 1, 0, { ...source, id: newId, pinned: false }); return { panelTabs: tabs, panelTab: newId, panelOpen: true } })
        if (source.type === 'browser' && get().browserStates[id]?.url) await window.galaxy.browser.navigate(get().browserStates[id].url, newId)
      } catch (error) { get().notify(String(error), 'error') }
    },
    async reloadPanelTab(id) {
      const tab = get().panelTabs.find((tab) => tab.id === id)
      if (!tab) return
      if (tab.type === 'browser') await window.galaxy.browser.reload(id)
      else if (tab.type === 'file') set((s) => ({ openFiles: s.openFiles.map((file) => file.path === tab.path ? { ...file, nonce: file.nonce + 1 } : file) }))
      else if (tab.type === 'agent' || tab.type === 'side') { const items = await window.galaxy.chats.items(tab.chatId); set((s) => ({ items: { ...s.items, [tab.chatId]: items } })) }
      else get().updatePanelTab(id, { nonce: (tab.nonce ?? 0) + 1 })
    },

    setClosingSideTab(id) {
      set({ closingSideTab: id })
    },

    async openSideChat(text, sourceChatId) {
      const s = get()
      const parentId = sourceChatId ?? s.activeChatId
      const source = parentId ? s.chats[parentId] : undefined
      if (parentId && !source) {
        s.notify('The parent chat no longer exists.', 'error')
        return
      }
      const config = source ?? s.draft
      const model = findModel(s.models, config.modelKey)
      if (!model || !availableSubscriptions(s.settings, s.accountStatuses).includes(model.subscription)) {
        s.notify('Choose a model from Galaxy or a signed-in subscription first', 'error')
        return
      }
      const projectId = source ? source.projectId : s.draft.projectId
      const project = s.projects.find((entry) => entry.id === projectId)
      try {
        const chat = await window.galaxy.chats.create({
          projectId,
          modelKey: config.modelKey,
          effort: config.effort,
          ultra: false,
          fast: config.fast,
          ultrafast: config.ultrafast,
          permissionMode: config.permissionMode,
          workspace: 'local',
          ...(config.acpConfig ? { acpConfig: config.acpConfig } : {}),
          side: true,
          ...(source ? { parentChatId: source.id } : {})
        })
        // The side chat starts as a copy of the main chat's timeline.
        const items = await window.galaxy.chats.items(chat.id)
        set((state) => ({ chats: { ...state.chats, [chat.id]: chat }, items: { ...state.items, [chat.id]: items } }))
        get().addPanelTab({ id: `side:${chat.id}`, type: 'side', title: 'Side chat', chatId: chat.id, root: chat.worktree?.path ?? s.projects.find((entry) => entry.id === chat.projectId)?.path ?? project?.path ?? null })
        if (text?.trim()) await window.galaxy.chats.send({ chatId: chat.id, text: text.trim(), attachments: [] })
      } catch (error) {
        get().notify(error instanceof Error ? error.message : String(error), 'error')
      }
    },

    openAgent(chatId, agentId, title, root) {
      // Subagents open in the main area as a tab beside the chat's title, not in the side panel.
      void title
      void root
      set((s) => ({ mainAgent: agentId, activeChatId: chatId, openAgents: s.openAgents.includes(agentId) ? s.openAgents : [...s.openAgents, agentId] }))
    },

    setAgentRun(chatId, agentId, patch) {
      set((s) => ({ agentRuns: { ...s.agentRuns, [agentId]: { ...s.agentRuns[agentId], ...patch } } }))
      void window.galaxy.chats.setAgentRun(chatId, agentId, patch)
    },

    closeAgent(agentId) {
      set((s) => ({ openAgents: s.openAgents.filter((id) => id !== agentId), mainAgent: s.mainAgent === agentId ? null : s.mainAgent }))
    },

    setPanel(open, tab) {
      if (open && !get().panelOpen && !tab) {
        const { panelTabs, panelTab } = get()
        // The panel opens on what is already there. Only an empty panel gets a new tab.
        set({ panelOpen: true, panelTab: panelTabs.some((entry) => entry.id === panelTab) ? panelTab : panelTabs[panelTabs.length - 1]?.id ?? '' })
        if (!panelTabs.length && !openingNewTab) {
          openingNewTab = get().createPanelTab('browser', null).finally(() => { openingNewTab = null })
        }
        return
      }
      set((s) => ({ panelOpen: open, panelTab: tab ?? s.panelTab, chatTabActive: tab ? false : s.chatTabActive }))
    },

    setComposerText(key, text) {
      set((s) => ({ composerText: { ...s.composerText, [key]: text } }))
    },

    addComposerComment(key, comment) {
      set((s) => ({ composerComments: { ...s.composerComments, [key]: [...(s.composerComments[key] ?? []), comment] } }))
    },
    setComposerComments(key, comments) {
      set((s) => ({ composerComments: { ...s.composerComments, [key]: comments } }))
    },
    setComposerAttachments(key, attachments) {
      set((s) => ({ composerAttachments: { ...s.composerAttachments, [key]: attachments } }))
    },

    setComposerMode(key, mode) {
      set((s) => ({ composerMode: { ...s.composerMode, [key]: mode } }))
      saveModes(get().composerMode)
    },

    notify(text, tone = 'info') {
      if (tone === 'error') {
        set({ appError: text })
        return
      }
      const id = Date.now()
      set({ toast: { id, text, tone } })
      setTimeout(() => {
        if (get().toast?.id === id) set({ toast: null })
      }, 4200)
    }
  }
})

/** The chat on screen, or null on the new chat screen. */
/** Set around a side chat's timeline and message box so they act on that chat instead of the open one. */
export const ChatScope = createContext<string | null>(null)

/** Set around a subagent's message box so model, effort and speed picked there apply to that subagent only. */
export const AgentScope = createContext<string | null>(null)

/** Model, effort and speed chosen for single subagents, by agent id. They sit over the chat's own choices. */
export type AgentRun = AgentRunPatch

/** The chat the surrounding UI acts on: the scoped side chat, else the open chat. */
export function useChatId(): string | null {
  const scoped = useContext(ChatScope)
  const active = useStore((s) => s.activeChatId)
  return scoped ?? active
}

export function useActiveChat(): Chat | null {
  const id = useChatId()
  return useStore((s) => (id ? (s.chats[id] ?? null) : null))
}

/** Model and run options currently in effect, from the open chat or the draft. */
export function useRunConfig(): {
  model: ResolvedModel | null
  subscription: Subscription | null
  effort: Effort | null
  ultra: boolean
  fast: boolean
  ultrafast: boolean
  /** Context size in use: the picked option, else the model's window. */
  context: number | null
  permissionMode: PermissionMode
  /** Set when the model is an ACP agent, whose own session options replace effort and Fast. */
  acp: { agentId: string; options: AcpConfigOption[]; values: Record<string, string>; loading: boolean; error: string | null; signIn: boolean } | null
} {
  const chat = useActiveChat()
  const draft = useStore((s) => s.draft)
  const models = useStore((s) => s.models)
  const settings = useStore((s) => s.settings)
  const statuses = useStore((s) => s.accountStatuses)
  const agentScope = useContext(AgentScope)
  const agentRun = useStore((s) => (agentScope ? s.agentRuns[agentScope] : undefined))
  const base = chat ?? draft
  const source = agentRun ? { ...base, ...(agentRun.modelKey ? { modelKey: agentRun.modelKey } : {}), ...(agentRun.effort !== undefined ? { effort: agentRun.effort } : {}), ...(agentRun.fast !== undefined ? { fast: agentRun.fast } : {}), ...(agentRun.ultrafast !== undefined ? { ultrafast: agentRun.ultrafast } : {}), ...(agentRun.ultra !== undefined ? { ultra: agentRun.ultra } : {}), ...(agentRun.permissionMode ? { permissionMode: agentRun.permissionMode } : {}) } : base
  const secrets = useStore((s) => s.secrets)
  const creditsLocked = useStore((s) => s.creditsLocked)
  const picked = findModel(models, source.modelKey)
  // The choice stays saved, and comes back once there are credits again.
  const selected = creditsLocked && picked && needsCredits(picked, secrets, settings) ? AUTO_MODEL : picked
  const subscription = selected && availableSubscriptions(settings, statuses).includes(selected.subscription) ? selected.subscription : selected ? null : 'Default'
  const model = subscription ? selected : null
  const agentId = acpAgentFor(model?.subscription)
  const probe = useStore((s) => (agentId ? s.acpProbes[agentId] : undefined))
  const live = chat?.acpOptions?.length ? chat.acpOptions : null
  return {
    model,
    subscription,
    effort: model ? normalizeEffort(model, source.effort) : null,
    ultra: !!model && !model.auto && !(agentId && isAcpAutoSelected(live ?? probe?.options ?? [], source.acpConfig ?? {})) && settings.ultraMode !== false && source.ultra,
    fast: !!model?.fastMode && source.fast,
    ultrafast: !!model?.ultrafastMode && source.fast && source.ultrafast === true,
    context: model && source.context && model.contextOptions?.includes(source.context) ? source.context : model?.contextWindow ?? null,
    permissionMode: source.permissionMode,
    acp: agentId
      ? {
          agentId,
          options: live ?? probe?.options ?? [],
          values: source.acpConfig ?? {},
          loading: !live && (probe?.loading ?? true),
          error: live ? null : (probe?.error ?? null),
          signIn: !live && probe?.signIn === true
        }
      : null
  }
}
