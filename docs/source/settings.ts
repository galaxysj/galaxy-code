import { defaultAutoRouter } from '../../src/shared/catalog'
import { ACP_ACCOUNTS, type AccountId, type Settings } from '../../src/shared/types'
const ACCOUNT_IDS: AccountId[] = ['claude', 'codex', ...ACP_ACCOUNTS]

export function defaultSettings(): Settings {
  const accounts = {} as Settings['accounts']
  for (const id of ACCOUNT_IDS) accounts[id] = { enabled: true, binaryPath: '' }
  return {
    theme: 'system',
    newUi: true,
    terminalOutput: 'foreground',
    toolDensity: 'default',
    foldWork: true,
    expandToolCalls: true,
    statusBarType: 'planning',
    defaultPermissionMode: 'auto',
    permissionDefaultsVersion: 1,
    defaultModelKey: null,
    disabledModels: [],
    enabledModels: [],
    customModels: [],
    imageModelKey: null,
    tabCompletion: true,
    completionModelId: null,
    inlineModelId: null,
    instantCommit: false,
    instantPush: false,
    ultraMode: true,
    commitMessageModelId: null,
    autoApprovalModelId: null,
    disabledProviders: [],
    customProviders: [],
    creditLimit: null,
    autoRouter: defaultAutoRouter(),
    accounts,
    acpEnabled: true,
    customAcpAgents: [],
    mcpServers: [],
    browserOpenLinks: 'built-in',
    browserSearchEngine: 'duckduckgo',
    browserBlockPopups: false,
    browserAgentControl: true,
    computerUse: false,
    appContext: true,
    appContextShortcut: 'CommandOrControl+Shift+7',
    computerMode: 'background',
    computerImageFormat: 'png',
    browserChromeControl: true,
    saveBrowserScreenshots: true,
    showAcpOptions: false,
    sidebarWidth: 272,
    panelWidth: 560,
    collapsedProjects: []
  }
}
