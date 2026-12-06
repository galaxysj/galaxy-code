import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { IPC_CHAT_EVENT, IPC_INVOKE, IPC_UI_EVENT, type GalaxyApi } from '@shared/api'
import type { ChatEvent, UiEvent } from '@shared/types'

// The main process determines native material support for this window.
const sidebarMaterial = process.argv.find((arg) => arg.startsWith('--galaxy-sidebar-material='))?.split('=')[1]
contextBridge.exposeInMainWorld('galaxySidebarMaterial', sidebarMaterial ?? 'none')

const call =
  (path: string) =>
  (...args: unknown[]): Promise<never> =>
    ipcRenderer.invoke(IPC_INVOKE, path, args) as Promise<never>

function subscribe<T>(channel: string, listener: (event: T) => void): () => void {
  const handler = (_: unknown, payload: T): void => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api: GalaxyApi = {
  bootstrap: call('bootstrap'),
  windows: {
    create: call('windows.create'),
    ready: call('windows.ready')
  },
  settings: {
    update: call('settings.update'),
    setOpenRouterKey: call('settings.setOpenRouterKey'),
    testOpenRouterKey: call('settings.testOpenRouterKey'),
    setProviderKey: call('settings.setProviderKey'),
    testProviderKey: call('settings.testProviderKey'),
    creditsLocked: call('settings.creditsLocked'),
    usage: call('settings.usage'),
    analytics: call('settings.analytics'),
    signInOpenRouter: call('settings.signInOpenRouter')
  },
  accounts: {
    status: call('accounts.status'),
    login: call('accounts.login')
  },
  acp: {
    options: call('acp.options'),
    registry: call('acp.registry'),
    install: call('acp.install')
  },
  projects: {
    create: call('projects.create'),
    rename: call('projects.rename'),
    remove: call('projects.remove'),
    pickFolder: call('projects.pickFolder'),
    git: call('projects.git'),
    branches: call('projects.branches'),
    switchBranch: call('projects.switchBranch'),
    reveal: call('projects.reveal')
  },
  chats: {
    create: call('chats.create'),
    items: call('chats.items'),
    send: call('chats.send'),
    stop: call('chats.stop'),
    update: call('chats.update'),
    remove: call('chats.remove'),
    markRead: call('chats.markRead'),
    stopAgent: call('chats.stopAgent'),
    tellAgent: call('chats.tellAgent'),
    setAgentRun: call('chats.setAgentRun'),
    approve: call('chats.approve'),
    answer: call('chats.answer'),
    login: call('chats.login'),
    answerPrompt: call('chats.answerPrompt'),
    promptFrames: call('chats.promptFrames'),
    promptInput: call('chats.promptInput'),
    continueControl: call('chats.continueControl'),
    unqueue: call('chats.unqueue'),
    revert: call('chats.revert'),
    redo: call('chats.redo'),
    undoneItems: call('chats.undoneItems'),
    fork: call('chats.fork'),
    compact: call('chats.compact')
  },
  files: {
    listProject: call('files.listProject'),
    searchProject: call('files.searchProject'),
    createEntry: call('files.createEntry'),
    renameEntry: call('files.renameEntry'),
    trashEntry: call('files.trashEntry'),
    copyEntries: call('files.copyEntries'),
    pickAttachments: call('files.pickAttachments'),
    attachFromPaths: call('files.attachFromPaths'),
    attachFromData: call('files.attachFromData'),
    read: call('files.read'),
    write: call('files.write'),
    panelCounts: call('files.panelCounts'),
    shells: call('files.shells'),
    stopShells: call('files.stopShells'),
    artifacts: call('files.artifacts'),
    reveal: call('files.reveal'),
    saveCopy: call('files.saveCopy'),
    openExternal: call('files.openExternal'),
    pathForFile: (file: File) => webUtils.getPathForFile(file)
  },
  editor: {
    complete: call('editor.complete'),
    autoImports: call('editor.autoImports'),
    findInProject: call('editor.findInProject'),
    suggestEdit: call('editor.suggestEdit'),
    inlineEdit: call('editor.inlineEdit'),
    cancelInlineEdit: call('editor.cancelInlineEdit'),
    terminalCommand: call('editor.terminalCommand')
  },
  skills: {
    list: call('skills.list'),
    openFolder: call('skills.openFolder')
  },
  mcp: {
    reconnect: call('mcp.reconnect')
  },
  browser: {
    create: call('browser.create'),
    setTabOrder: call('browser.setTabOrder'),
    close: call('browser.close'),
    setBounds: call('browser.setBounds'),
    navigate: call('browser.navigate'),
    back: call('browser.back'),
    forward: call('browser.forward'),
    reload: call('browser.reload'),
    resize: call('browser.resize'),
    stop: call('browser.stop'),
    state: call('browser.state'),
    frame: call('browser.frame'),
    clearData: call('browser.clearData'),
    openChrome: call('browser.openChrome'),
    diagnose: call('browser.diagnose'),
    chromeTabs: call('browser.chromeTabs'),
    focusChromeTab: call('browser.focusChromeTab'),
    clearChromeData: call('browser.clearChromeData'),
    pick: call('browser.pick'),
    cancelPick: call('browser.cancelPick'),
    setPins: call('browser.setPins')
  },
  computer: {
    permissions: call('computer.permissions'),
    requestPermission: call('computer.requestPermission'),
    searchApps: call('computer.searchApps'),
    watch: call('computer.watch'),
    desktopWindows: call('computer.desktopWindows'),
    viewDesktop: call('computer.viewDesktop'),
    unviewDesktop: call('computer.unviewDesktop'),
    reviveDesktop: call('computer.reviveDesktop'),
    desktopInput: call('computer.desktopInput')
  },
  terminal: {
    create: call('terminal.create'), write: call('terminal.write'), resize: call('terminal.resize'), interrupt: call('terminal.interrupt'), close: call('terminal.close')
  },
  worktree: { status: call('worktree.status'), merge: call('worktree.merge'), update: call('worktree.update') },
  review: { read: call('review.read'), commits: call('review.commits'), status: call('review.status'), init: call('review.init'), push: call('review.push'), state: call('review.state'), instantCommit: call('review.instantCommit') },
  onChatEvent: (listener) => subscribe<ChatEvent>(IPC_CHAT_EVENT, listener),
  onUiEvent: (listener) => subscribe<UiEvent>(IPC_UI_EVENT, listener)
}

contextBridge.exposeInMainWorld('galaxy', api)
