import { AcpAgents, AcpLibrary, type AcpAgentSpec } from './acp-registry'
import type { ProviderId } from './catalog'
import type { Effort, ModelBrand, Subscription } from './models'

export type { Effort, Subscription }

export type PermissionMode = 'ask' | 'auto' | 'accept-edits' | 'full'
export type StatusBarType = 'planning' | 'working' | 'thinking'
/** Read-only modes for a single message. Without one the agent works normally. */
export type AgentMode = 'ask' | 'plan' | 'multitask'
export type WorkspaceMode = 'local' | 'worktree'
export type ThemeMode = 'system' | 'light' | 'dark'

/** How terminal commands show their output in the timeline. */
export type TerminalOutputMode = 'collapsed' | 'foreground' | 'preview'

/** Compact folds every run of tool calls into one summary line. */
export type ToolDensity = 'default' | 'medium' | 'compact'
export type ChatStatus = 'idle' | 'running' | 'awaiting' | 'error'

/** A model as the UI and engines see it: built-in or user-defined, flattened. */
export interface ResolvedModel {
  brand?: ModelBrand
  /** Stable key: `${subscription}:${id}`. */
  key: string
  name: string
  id: string
  subscription: Subscription
  efforts: Effort[]
  defaultEffort: Effort | null
  fastMode: boolean
  /** Offers Ultrafast above Fast. Only true when fastMode is. */
  ultrafastMode: boolean
  vision: boolean
  custom: boolean
  enabled: boolean
  /** Ships switched off; turning it on records it in enabledModels. */
  defaultOff?: boolean
  /** OpenRouter's router, which picks a model per request. Offered apart from the list. */
  auto?: boolean
  /** One line the picker shows under a router entry. */
  description?: string
  /** Context window in tokens, from models.ts. */
  contextWindow?: number
  /** Speed before the user picks one, from models.ts. */
  defaultSpeed?: 'Standard' | 'Fast' | 'Ultrafast'
  /** Context sizes the picker offers, from models.ts. */
  contextOptions?: number[]
}

export interface ResolvedImageModel {
  key: string
  name: string
  id: string
  subscription: Subscription
}

export interface CustomModel {
  name: string
  id: string
  subscription: Subscription
}

export type CustomProviderApi = 'chat' | 'responses' | 'decisions' | 'images'

/** An OpenAI-compatible API the user added in Settings. Its key lives with the other provider keys. */
export interface CustomProvider {
  id: string
  name: string
  /** The format it speaks. Decisions APIs only serve Auto approval and Images APIs only the ImageGeneration tool, so their models never reach the model picker. Unset means chat. */
  api?: CustomProviderApi
  /** Up to and including the version path, such as https://api.example.com/v1. */
  baseUrl: string
  /** Model ids this API serves, as it names them. */
  models: string[]
  enabled: boolean
}

export interface McpServerConfig {
  id: string
  name: string
  enabled: boolean
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
}

export interface McpToolInfo {
  name: string
  description: string
}

export interface McpServerStatus {
  id: string
  state: 'disabled' | 'connecting' | 'ready' | 'error'
  error?: string
  tools: McpToolInfo[]
}

/** 'claude', 'codex', or an ACP agent's ID from acp-registry.ts. */
export type AccountId = 'claude' | 'codex' | (string & {})

/** An ACP agent added in Settings: any command that speaks the Agent Client Protocol on stdio. */
/** An ACP agent added in Settings: a library entry, or a custom agent with its own command. */
export interface AcpAgentConfig {
  id: string
  /** Shown in Settings and the subscription picker. Also keys saved chats. */
  name: string
  command: string
  args: string[]
  env: Record<string, string>
  /** ID of the AcpLibrary entry this agent runs; the fields above then come from the library. */
  library?: string
  /** The ACP registry entry this agent was installed from. */
  registry?: { id: string; version: string; description?: string; icon?: string }
}

/** An agent in the public ACP registry that can run on this computer. */
export interface AcpRegistryAgent {
  id: string
  name: string
  version: string
  description: string
  /** The registry's SVG icon as a data URL; it draws in currentColor. */
  icon?: string
  website?: string
  /** How it runs here: a downloaded binary, or a package fetched by npx or uvx. */
  distribution: 'binary' | 'npx' | 'uvx'
}

/** One model's token and cost totals for one local day. */
export interface AnalyticsRow {
  day: string
  modelKey: string
  name: string
  subscription: string
  input: number
  output: number
  cost: number
  /** What these tokens would cost at standard API prices, for requests that report no cost. 0 when no price is known. */
  equivalent: number
  calls: number
}

export interface AccountSettings {
  enabled: boolean
  /** Overrides binary lookup on PATH. */
  binaryPath: string
}

export interface AcpConfigChoice {
  value: string
  name: string
  description?: string
  /** Set when the agent groups its choices, for example by provider. */
  group?: string
}

/** A session config option an ACP agent reports: model, mode, thought level, or its own. */
export interface AcpConfigOption {
  id: string
  name: string
  description?: string
  /** 'model', 'mode', 'thought_level', or null for agent-specific options. */
  category: string | null
  currentValue: string
  options: AcpConfigChoice[]
}

export interface AccountStatus {
  id: AccountId
  installed: boolean
  binary: string | null
  version: string | null
  /** null when the CLI offers no way to check. */
  authenticated: boolean | null
  detail: string | null
}

/** Where links in messages and documents open. */
export type BrowserLinkTarget = 'built-in' | 'default'
/** What the browser's annotate button does: Comment marks an element or area; Design draws freely with a pen or picks an element. */
export type BrowserSearchEngine = 'duckduckgo' | 'google' | 'bing' | 'brave'
/** What Clear removes from the built-in browser. */
export type BrowserDataKind = 'cache' | 'site-data'

/** The macOS permissions computer use needs. */
export interface ComputerPermissions {
  accessibility: boolean
  screen: boolean
}
export type ComputerPermission = keyof ComputerPermissions
export type ComputerMode = 'background' | 'full'
/** How computer use encodes window pictures: PNG keeps rounded corners transparent, JPEG is lighter. */
export type ComputerImageFormat = 'png' | 'jpeg'
/** A desktop app found on this computer. */
export interface InstalledApp {
  name: string
  path: string
  /** As a data URL. */
  icon?: string
}
/** Where the agent cursor is, as shares of the window's size, for the live view. */
export interface ComputerCursor {
  windowId: number
  x: number
  y: number
  /** A click, or a drag's button going down or up. */
  press: 'click' | 'down' | 'up' | null
  /** How long the move takes, in milliseconds. */
  duration: number
}
/** The window an agent is working in, for the live view. */
export interface ComputerWindow {
  id: number
  app: string
  title: string
  width: number
  height: number
}

/** An app window the user can view and control from the Desktop Apps tab. */
export interface DesktopWindow {
  id: number
  pid: number
  app: string
  title: string
  width: number
  height: number
  icon?: string
}

/** One input event from the Desktop Apps tab. `x` and `y` are points from the window's top left. */
export type DesktopInput =
  | { t: 'down' | 'up' | 'drag' | 'move'; x: number; y: number; button?: number; clicks?: number; flags?: number }
  | { t: 'scroll'; x: number; y: number; dx: number; dy: number }
  | { t: 'key'; code: number; down: boolean; flags?: number }

/** Auto's router: which tiers the picker offers, and the models each tier may route to. */
export interface AutoRouterSettings {
  /** Stop IDs the picker shows: 'free' and the tier IDs from AutoTiers in models.ts. Never empty. */
  tiers: string[]
  /** Models each tier ID may route to, as OpenRouter ids. Never empty per tier. */
  tierModels: Record<string, string[]>
}

export interface Settings {
  theme: ThemeMode
  newUi: boolean
  /** Accent color name; "default" keeps the theme's own. */
  accentColor?: string
  /** Tools pinned on the New UI new-tab page, in order. */
  newTabPinned?: string[]
  terminalOutput: TerminalOutputMode
  toolDensity: ToolDensity
  /** Fold a finished turn's work under "Worked for" above its final response. */
  foldWork: boolean
  /** Open tool groups while they run. Off keeps them as one summary line until clicked. */
  expandToolCalls: boolean
  /** The word on the status bar while the agent works. */
  statusBarType?: StatusBarType
  defaultPermissionMode: PermissionMode
  /** One-time migration to the Auto permission default. */
  permissionDefaultsVersion?: number
  defaultModelKey: string | null
  disabledModels: string[]
  /** Models shipped with Off: true that the user turned on. */
  enabledModels: string[]
  customModels: CustomModel[]
  imageModelKey: string | null
  /** Ghost-text suggestions in the file editor, accepted with Tab. */
  tabCompletion: boolean
  /** Cmd+Right accepts the next word of a tab suggestion. */
  tabPartialAccepts?: boolean
  /** Tab suggests while the cursor is in a comment. */
  tabInComments?: boolean
  /** Tab may suggest edits that only change whitespace. */
  tabWhitespaceOnly?: boolean
  /** Comma-separated globs where Tab does not suggest. */
  tabIgnoredFiles?: string
  /** Accepted Tab suggestions add missing TypeScript imports. */
  tabImports?: boolean
  /** Same for Python (beta). */
  tabPythonImports?: boolean
  /** ID from CompletionModel in models.ts. */
  completionModelId: string | null
  /** ID from InlineModel in models.ts, the last one picked in the Ctrl+I box. */
  inlineModelId: string | null
  /** Commit buttons commit at once with a generated message instead of asking the agent. */
  instantCommit: boolean
  /** The Push button pushes at once instead of asking the agent. */
  instantPush: boolean
  /** 'default' lists models with an options menu beside it; 'slider' is the effort slider. */
  /** Shows the Ultra Mode switch in the composer. Off also disables Ultra on saved chats. */
  ultraMode: boolean
  /** ID from CommitMessageModel in models.ts. */
  commitMessageModelId: string | null
  /** ID from AutoApprovalModel in models.ts. */
  autoApprovalModelId: string | null
  /** Providers switched off in Settings. Their keys stay saved, and their models fall back to OpenRouter. */
  disabledProviders: ProviderId[]
  customProviders: CustomProvider[]
  /** Dollars of total OpenRouter usage at which agent turns stop. Null for no limit. */
  creditLimit: number | null
  /** Auto's router, set in Settings under Models. */
  autoRouter: AutoRouterSettings
  accounts: Record<AccountId, AccountSettings>
  /** Master switch for the agents reached over the Agent Client Protocol. */
  acpEnabled: boolean
  /** Show an ACP agent's own session options (mode and the like) in the message box. Sign-in always shows. Off by default. */
  showAcpOptions?: boolean
  /** ACP agents the user added in Settings, from the library in acp-registry.ts or with their own command. */
  acpAgents: AcpAgentConfig[]
  /** Built-in agents removed in Settings, Claude Code or Codex; their account settings are kept for when they come back. */
  removedAccounts?: AccountId[]
  mcpServers: McpServerConfig[]
  browserOpenLinks: BrowserLinkTarget
  /** Answers address bar text that is not a URL. */
  browserSearchEngine: BrowserSearchEngine
  /** Refuse window.open pop-ups. Links that open in a new tab still work. */
  browserBlockPopups: boolean
  /** localhost links open in the built-in browser. */
  browserOpenLocalLinks?: boolean
  /** Off makes the Browser and ListTabs tools fail for every agent. */
  browserAgentControl: boolean
  /** Off makes those tools refuse Google Chrome and hides @Chrome; the built-in browser still works. */
  browserChromeControl: boolean
  /** Save a PNG of the page after each browser action the agent takes, into the chat's artifacts folder. */
  saveBrowserScreenshots: boolean
  /** Off makes the Computer tool fail for every agent. */
  computerUse: boolean
  /** Lets a global shortcut attach the front app's tree and screenshot to the message box. */
  appContext: boolean
  /** That shortcut, as an Electron accelerator. */
  appContextShortcut: string
  /** How agents start on the computer. 'full' asks for full access on the first Computer call of a turn. */
  computerMode: ComputerMode
  computerImageFormat: ComputerImageFormat
  sidebarWidth: number
  panelWidth: number
  collapsedProjects: string[]
}

/** Never leaves the main process. The renderer only learns whether a key exists. */
export interface SecretState {
  openRouterKey: boolean
  openRouterKeyHint: string | null
  /** A masked hint for each provider that has a key saved. */
  providerKeys: Partial<Record<ProviderId, string>>
}

export interface Project {
  id: string
  name: string
  path: string
  createdAt: number
  isGit: boolean
}

export interface WorktreeInfo {
  path: string
  branch: string
  baseBranch: string | null
}

/** Where a chat's worktree branch stands against the branch it started from. */
export interface WorktreeStatus {
  branch: string
  baseBranch: string | null
  /** Commits on the branch that the base does not have. */
  ahead: number
  /** Commits on the base that the branch does not have. */
  behind: number
  /** The worktree has uncommitted changes. */
  dirty: boolean
  /** The branch the project folder is on, where a merge lands. */
  projectBranch: string | null
}

export type WorktreeMergeStrategy = 'merge' | 'squash'

/** conflicts lists the files when the merge stopped on them; nothing was changed then. */
export interface WorktreeMergeResult {
  merged: boolean
  hash: string | null
  conflicts: string[]
}

export interface ChatUsage {
  inputTokens: number
  outputTokens: number
  cost: number
  /** Prompt size of the latest request, a rough context gauge. */
  contextTokens: number
  /** Estimated tokens by source in the latest main-agent request; the rest of contextTokens is the conversation. */
  contextBreakdown?: ContextBreakdown
}

export interface ContextBreakdown {
  system: number
  tools: number
  rules: number
  skills: number
  mcp: number
  subagents: number
  /** Galaxy-1 training block. */
  training?: number
}

export interface Chat {
  /** Kept at the top of its project's list. */
  pinned?: boolean
  /** Put away: hidden from the lists, found by search, and back with Unarchive. */
  archived?: boolean
  /** Why the last run stopped, shown above the message box until the next message. */
  error?: string
  /** When the current run began. Stays across an approval wait; the working timer counts from here. */
  runStartedAt?: number
  /** True while the history is being summarized, so the status line can say so. */
  compacting?: boolean
  /** While the chat listens for Event triggers: what it will resume after. */
  resumeAfter?: string | null
  /** Immutable subscription chosen when this chat was created. */
  initialSubscription?: Subscription
  id: string
  projectId: string | null
  title: string
  createdAt: number
  updatedAt: number
  status: ChatStatus
  unread: boolean
  modelKey: string
  effort: Effort | null
  ultra: boolean
  fast: boolean
  /** With fast on, runs at the Ultrafast tier instead. */
  ultrafast?: boolean
  /** Context size picked from the model's contextOptions; unset uses its contextWindow. */
  context?: number | null
  permissionMode: PermissionMode
  workspace: WorkspaceMode
  worktree: WorktreeInfo | null
  usage: ChatUsage
  queued: QueuedMessage[]
  /** ACP chats: values the user picked, by config option id. */
  acpConfig?: Record<string, string>
  /** ACP chats: the options the agent last reported for this chat's session. */
  acpOptions?: AcpConfigOption[]
  /** Set after a revert until the next message: the reverted message, offered for editing and redo. */
  reverted?: RevertedMessage | null
  /** A side chat lives in a panel tab, stays out of the chat list, and is deleted when closed or on restart. */
  side?: boolean
  /** Side chats: the chat they were opened from, whose conversation they can see. */
  parentChatId?: string
}

export interface UsageWindow {
  label: string
  /** 0-100 */
  usedPercent: number
  resetsAt: string | null
}

export interface PlanUsage {
  plan?: string | null
  windows: UsageWindow[]
  error?: string
}

/** null for a provider that is off or has no key. */
export interface UsageReport {
  openrouter: { total: number; used: number; keyLimit: number | null; keyRemaining: number | null; freeTier: boolean } | { error: string } | null
  claude: PlanUsage | null
  codex: PlanUsage | null
}

export interface RevertedMessage {
  text: string
  attachments: Attachment[]
  mentions?: PromptMentions
}

export interface Attachment {
  id: string
  name: string
  path: string
  mime: string
  size: number
  /** Data URL thumbnail for images. */
  preview?: string
  /** Set on an App Context capture, which shows as a card and whose tree goes in the prompt. */
  appContext?: { app: string; icon?: string; tree?: string }
}

export interface QueuedMessage {
  steer?: boolean
  id: string
  text: string
  attachments: Attachment[]
  mentions?: PromptMentions
  mode?: AgentMode
  plan?: string
  /** Set when the user pressed Start Multitasking: the agent is told, without the chat showing it. */
  multitaskStart?: boolean
}

export interface PromptMentions {
  skills: { name: string; path: string }[]
  files: { name: string; path: string }[]
  chats: { title: string; excerpt: string }[]
  browser: boolean
  /** @Chrome was picked: work in Google Chrome through the Browser tool with browser "chrome". */
  chrome?: boolean
  computer?: boolean
  /** Accessibility trees of the apps the user captured with App Context. */
  appContexts?: { app: string; tree: string }[]
  /** Desktop apps the user named, to work in through the Computer tool. */
  apps?: { name: string; path: string }[]
  tools: { server: string; name: string }[]
  /** Terminal tabs, or text selected in one, as they were when the message was sent. */
  terminals?: { name: string; tabId: string; cwd: string; text: string; selection: boolean }[]
  /** Set by @Commit, @Commit & Push or @Push: commit the working tree, push after it, or only push. */
  git?: GitCommand
  /** Where each pick sits in the text, so the message can show it as a chip. */
  chips?: MentionChip[]
  /** Comments sent with the message, so it can show them as a card. Their text is also at the end of the message. */
  comments?: { source: string; detail?: string; note: string }[]
}

export type GitCommand = 'commit' | 'commit-push' | 'push'

export interface MentionChip {
  token: string
  kind: 'skill' | 'file' | 'chat' | 'browser' | 'computer' | 'app' | 'mcp' | 'terminal' | 'git'
  label: string
  /** Hover text, such as a file's full path. */
  title?: string
  /** A skill's name for people; `label` stays the id that finds it again. */
  displayName?: string
  /** A skill's small icon or an app's icon, kept here so sent messages show it after the skill changes. */
  icon?: string
  /** A skill's brand color. */
  color?: string
}

export type ToolKind =
  | 'read'
  | 'grep'
  | 'glob'
  | 'list'
  | 'lint'
  | 'wait'
  | 'event'
  | 'websearch'
  | 'webfetch'
  | 'bash'
  | 'edit'
  | 'create'
  | 'browser'
  | 'computer'
  | 'mcp'
  | 'agent'
  | 'ask'
  | 'task'
  | 'present'
  | 'open'
  | 'memory'
  | 'image'
  | 'other'

export const EXPLORE_KINDS: ToolKind[] = ['read', 'grep', 'glob', 'list', 'lint', 'wait', 'websearch', 'webfetch']

export type ToolStatus = 'pending' | 'awaiting' | 'running' | 'done' | 'error' | 'denied'

export interface AskOption {
  label: string
  description?: string
}

export interface AskQuestion {
  header?: string
  question: string
  options: AskOption[]
  multiSelect?: boolean
}

export interface TaskEntry {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
  /** Nesting under another task in the task file; unset for a top-level task. */
  depth?: number
}

export interface FileDiff {
  path: string
  added: number
  removed: number
  /** Unified diff body, hunks only. */
  patch: string
  created?: boolean
  deleted?: boolean
  /** The name in a document artifact's front matter, shown in place of the file name. */
  title?: string
}

export interface PresentedFile {
  path: string
  name: string
  mime: string
  size: number
}

export interface ApprovalRequest {
  id: string
  /** 'ask': mode requires approval. 'auto': the approval model declined. */
  source: 'ask' | 'auto'
  reason?: string
  /** The agent is asking for the whole computer, so the prompt says so plainly. */
  fullAccess?: boolean
  /** Lets the user approve the same kind of action for the rest of the chat. */
  sessionKey?: string
  sessionLabel?: string
}

export type LoginFieldType = 'text' | 'email' | 'password' | 'tel' | 'number'

/** One part of a form the agent puts in front of the user about a page. */
export type PagePromptBlock =
  | { type: 'text'; text: string }
  /** A crop of the page, fetched while the form is open; live ones keep updating. */
  | { type: 'image'; label?: string; live: boolean }
  /** What is typed goes into a field of the page, or to the agent when bound is false. */
  | { type: 'input'; label: string; inputType: LoginFieldType; bound: boolean }
  /** `target` is the text of the page element it presses. */
  | { type: 'button'; label: string; target?: string; closes: boolean }

export interface PagePrompt {
  origin: string
  title?: string
  blocks: PagePromptBlock[]
}

/** The user working a live picture. Points are fractions of the picture, from its top left. */
export type PagePromptInput =
  | { type: 'click'; x: number; y: number }
  | { type: 'drag'; x: number; y: number; toX: number; toY: number }
  | { type: 'scroll'; x: number; y: number; deltaX: number; deltaY: number }

/** What the user did with a page prompt. `button` is a block index; without it the form was submitted. Inputs are in block order. */
export interface PagePromptAnswer {
  button?: number
  values: string[]
}

export interface ToolMeta {
  prompt?: PagePrompt
  /** The agent handed a browser tab to the user. Continue sets `done` and resumes the agent. */
  control?: { browser: 'embedded' | 'chrome'; tabId: string; message?: string; done?: boolean }
  /**
   * A sign-in or CAPTCHA the agent asks the user to complete in the built-in browser. Only labels and, for a CAPTCHA,
   * the picture to read (a data URL): what the user types is never stored.
   */
  login?: { origin: string; question?: string; fields: { label: string; type: LoginFieldType }[]; image?: string }
  recipientName?: string
  diffs?: FileDiff[]
  exitCode?: number | null
  command?: string
  cwd?: string
  background?: boolean
  /** The background command's shell, such as shell-3. */
  shellId?: string
  /** Where a background command writes its output. */
  log?: string
  skill?: string
  url?: string
  /** Every page a Browser call ended a step on. */
  urls?: string[]
  query?: string
  results?: { title: string; url: string; snippet?: string }[]
  questions?: AskQuestion[]
  answers?: Record<string, string>
  tasks?: TaskEntry[]
  files?: PresentedFile[]
  summary?: string
  images?: string[]
  server?: string
  agentType?: string
  /** The user stopped this subagent. */
  stopped?: boolean
  matches?: number
  lines?: number
  autoApproved?: boolean
  autoReason?: string
  /** The name of the app a Computer call worked in. */
  appName?: string
  /** That app's icon, as a data URL. */
  appIcon?: string
}

interface ItemBase {
  id: string
  ts: number
  /** Id of the Agent tool item this belongs to, for subagent activity. */
  parentId?: string
}

export interface UserItem extends ItemBase {
  kind: 'user'
  text: string
  /** Set when an Event resumed the agent: the event's label. Not shown in the timeline. */
  event?: string
  attachments: Attachment[]
  mentions?: MentionChip[]
  /** Full mentions as sent, so a reverted message can be edited and sent again. */
  prompt?: PromptMentions
  /** A file checkpoint was taken before this message, so it can be reverted. */
  revertible?: boolean
  mode?: AgentMode
  /** Set when the message was sent by Build: the plan file it carries out. Shown as a card instead of the text. */
  plan?: string
}

export interface AssistantItem extends ItemBase {
  kind: 'assistant'
  text: string
  streaming?: boolean
}

export interface ReasoningItem extends ItemBase {
  kind: 'reasoning'
  text: string
  streaming?: boolean
  endedAt?: number
}

export interface ToolItem extends ItemBase {
  kind: 'tool'
  tool: ToolKind
  /** Raw tool name as the model called it. */
  name: string
  title: string
  detail?: string
  input: unknown
  status: ToolStatus
  output?: string
  error?: string
  endedAt?: number
  meta?: ToolMeta
  approval?: ApprovalRequest
}

export interface NoticeItem extends ItemBase {
  kind: 'notice'
  level: 'info' | 'error'
  text: string
}

export interface TurnItem extends ItemBase {
  kind: 'turn'
  durationMs: number
  interrupted?: boolean
}

export type Item = UserItem | AssistantItem | ReasoningItem | ToolItem | NoticeItem | TurnItem

export type ChatEvent =
  | { type: 'chat'; chat: Chat }
  | { type: 'chat-removed'; chatId: string }
  | { type: 'item'; chatId: string; item: Item }
  | { type: 'delta'; chatId: string; itemId: string; field: 'text' | 'output'; delta: string; offset: number }
  | { type: 'items-reset'; chatId: string; items: Item[] }

export type UiEvent =
  | { type: 'open-file'; chatId: string; path: string; line?: number }
  | { type: 'open-browser'; chatId: string; tabId?: string; background?: boolean }
  | { type: 'open-browser-tab'; tabId: string; background?: boolean }
  | { type: 'open-panel'; chatId: string; pane: 'terminal' | 'review'; cwd: string; tabId?: string }
  | { type: 'terminal-output'; tabId: string; text: string; exited?: boolean }
  | { type: 'close-panel-tab'; tabId: string }
  | { type: 'inline-edit-delta'; requestId: string; text: string }
  | { type: 'settings'; settings: Settings; secrets: SecretState }
  | { type: 'projects'; projects: Project[] }
  | { type: 'mcp-status'; statuses: McpServerStatus[] }
  | { type: 'app-context'; attachments: Attachment[]; error?: string }
  | { type: 'credits-locked'; locked: boolean }
  | { type: 'computer-window'; chatId: string; window: ComputerWindow | null }
  | { type: 'computer-cursor'; cursor: ComputerCursor }
  | { type: 'computer-frame'; windowId: number; image: Uint8Array; mime: string }
  | { type: 'browser-state'; state: BrowserState; tabId?: string }
  | { type: 'menu'; action: 'new-chat' | 'settings' | 'toggle-sidebar' | 'toggle-panel' | 'open-files' | 'open-browser' | 'open-terminal' }

/** What the user marked on a page in comment mode: an element, or a rectangle they dragged. Pixels are CSS pixels of the viewport. */
/** A pin on a noted element: found again by selector, or placed where it was on the page. */
export interface BrowserPin {
  selector?: string
  x: number
  y: number
  width: number
  scrollX: number
  scrollY: number
}

export interface BrowserPick {
  kind: 'element' | 'region'
  /** How far the page was scrolled when the pick was made. */
  scroll?: { x: number; y: number }
  rect: { x: number; y: number; width: number; height: number }
  viewport: { width: number; height: number }
  url: string
  title: string
  /** The element clicked, or the one under the middle of the rectangle. */
  element: { selector: string; tag: string; text: string; html: string } | null
}

export interface BrowserState {
  /** Space is held in comment mode, so the page takes input instead of being marked. */
  usingPage?: boolean
  favicon?: string
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  /** True while the agent is driving the page. */
  agentActive: boolean
  /** The size the page lays out at in responsive mode, set by the user or the agent; absent at the panel's size. */
  pageSize?: { width: number; height: number } | null
}

export interface ProjectFileEntry {
  name: string
  path: string
  relativePath: string
  directory: boolean
}

export interface NewChatInput {
  projectId: string | null
  modelKey: string
  effort: Effort | null
  ultra: boolean
  fast: boolean
  ultrafast?: boolean
  context?: number | null
  permissionMode: PermissionMode
  workspace: WorkspaceMode
  acpConfig?: Record<string, string>
  side?: boolean
  parentChatId?: string
}

export interface SendInput {
  steer?: boolean
  chatId: string
  text: string
  attachments: Attachment[]
  mentions?: PromptMentions
  mode?: AgentMode
  plan?: string
  /** Set when the user pressed Start Multitasking: the agent is told, without the chat showing it. */
  multitaskStart?: boolean
}

export interface CreateProjectInput {
  name?: string
  path?: string
}

export interface FileView {
  path: string
  name: string
  mime: string
  size: number
  kind: 'text' | 'image' | 'binary' | 'missing'
  content?: string
  dataUrl?: string
  truncated?: boolean
}

export interface SkillInfo {
  name: string
  description: string
  path: string
  scope: 'builtin' | 'user' | 'project'
  /** From agents/openai.yaml. */
  displayName?: string
  shortDescription?: string
  /** interface.icon_small as a data URL, for the @ and / menus and mentions. */
  icon?: string
  /** interface.icon_large as a data URL, for Settings. */
  iconLarge?: string
  /** interface.brand_color, as a hex color. */
  brandColor?: string
  /** False keeps the skill out of the model's list until it is mentioned. */
  implicit?: boolean
}

export interface GitInfo {
  isRepo: boolean
  branch: string | null
}

export interface Bootstrap {
  settings: Settings
  secrets: SecretState
  projects: Project[]
  chats: Chat[]
  models: ResolvedModel[]
  imageModels: ResolvedImageModel[]
  mcp: McpServerStatus[]
  platform: string
  homeDir: string
  version: string
}

export const ACCOUNT_LABELS: Record<AccountId, string> = { claude: 'Claude Code', codex: 'Codex' }

/** Accounts that run over the Agent Client Protocol, as opposed to Claude Code and Codex. */
export const ACP_ACCOUNTS: AccountId[] = []

/** Accounts whose own free models still work when not signed in. */
export const KEYLESS_ACCOUNTS: AccountId[] = []

export const SUBSCRIPTION_ACCOUNT: Record<Exclude<Subscription, 'Default'>, AccountId> = { Claude: 'claude', Codex: 'codex' }

export const SUBSCRIPTIONS: Subscription[] = []

export const RESERVED_AGENT_NAMES = new Set(['default', 'local', 'openrouter', 'claude', 'claude code', 'codex'])

/** The Settings entry that adds a library agent. */
export function libraryAcpAgent(spec: AcpAgentSpec): AcpAgentConfig {
  return { id: spec.ID, name: spec.DisplayName, command: '', args: [], env: {}, library: spec.ID }
}

/** The registry entry for a custom ACP agent. */
function customAcpSpec(agent: AcpAgentConfig): AcpAgentSpec {
  return {
    ID: agent.id,
    DisplayName: agent.name,
    Description: agent.registry ? (agent.registry.description ?? `From the ACP registry, v${agent.registry.version}.`) : 'Custom agent.',
    Binaries: [agent.command],
    Args: agent.args,
    Env: agent.env,
    Custom: true,
    ...(agent.registry ? { Registry: true } : {}),
    ...(agent.registry?.icon ? { Icon: agent.registry.icon } : {})
  }
}

/**
 * Puts the ACP agents added in Settings into AcpAgents and the account tables built from it.
 * The tables are filled in place, so every module that imported them sees the change.
 * Main and renderer call this whenever settings load or change.
 */
export function applyAcpAgents(agents: AcpAgentConfig[] | undefined): void {
  const names = new Set(RESERVED_AGENT_NAMES)
  const ids = new Set<string>()
  const specs: AcpAgentSpec[] = []
  for (const agent of agents ?? []) {
    const spec = agent.library ? AcpLibrary.find((entry) => entry.ID === agent.library) : agent.command.trim() ? customAcpSpec(agent) : undefined
    const name = spec?.DisplayName.trim().toLowerCase()
    if (!spec || !name || names.has(name) || ids.has(spec.ID)) continue
    names.add(name)
    ids.add(spec.ID)
    specs.push(spec)
  }
  AcpAgents.splice(0, AcpAgents.length, ...specs)

  for (const key of Object.keys(ACCOUNT_LABELS)) delete ACCOUNT_LABELS[key]
  Object.assign(ACCOUNT_LABELS, { claude: 'Claude Code', codex: 'Codex' }, Object.fromEntries(AcpAgents.map((agent) => [agent.ID, agent.DisplayName])))
  ACP_ACCOUNTS.splice(0, ACP_ACCOUNTS.length, ...AcpAgents.map((agent) => agent.ID))
  KEYLESS_ACCOUNTS.splice(0, KEYLESS_ACCOUNTS.length, ...AcpAgents.filter((agent) => agent.Keyless).map((agent) => agent.ID))
  for (const key of Object.keys(SUBSCRIPTION_ACCOUNT)) delete SUBSCRIPTION_ACCOUNT[key]
  Object.assign(SUBSCRIPTION_ACCOUNT, { Claude: 'claude', Codex: 'codex' }, Object.fromEntries(AcpAgents.map((agent) => [agent.DisplayName, agent.ID])))
  SUBSCRIPTIONS.splice(0, SUBSCRIPTIONS.length, 'Default', 'Claude', 'Codex', ...AcpAgents.map((agent) => agent.DisplayName))
}

applyAcpAgents([])

/** The subscription an account serves, the inverse of SUBSCRIPTION_ACCOUNT. */
export function accountSubscription(id: AccountId): Subscription | null {
  return SUBSCRIPTIONS.find((sub) => sub !== 'Default' && SUBSCRIPTION_ACCOUNT[sub] === id) ?? null
}

/** The ACP agent that serves a subscription, if any. */
export function acpAgentFor(subscription: Subscription | null | undefined): string | null {
  if (!subscription || subscription === 'Default') return null
  const id = SUBSCRIPTION_ACCOUNT[subscription]
  return id && ACP_ACCOUNTS.includes(id) ? id : null
}

export const EFFORT_LABELS: Record<Effort, string> = {
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max'
}

/** What can be changed for one running subagent alone, without touching the chat's own choices. */
export interface AgentRunPatch {
  modelKey?: string
  effort?: Effort | null
  fast?: boolean
  ultrafast?: boolean
  ultra?: boolean
  permissionMode?: PermissionMode
}
