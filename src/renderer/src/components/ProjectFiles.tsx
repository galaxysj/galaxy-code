import { ArrowLeft, ArrowRight, ClipboardPaste, Ellipsis, Copy, ExternalLink, FilePlus, FileText, Folder, FolderOpen, FolderPlus, PanelRight, Pencil, Search, RotateCw, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { ProjectFileEntry } from '@shared/types'
import { basename, cn } from '../lib/utils'
import type { OpenFile, PanelTab } from '../store'
import { StartPage } from './StartPage'
import { useStore } from '../store'
import { fileIconUrl, folderIconUrl } from '../lib/fileIcons'
import { cleanError } from './Settings'
import { IconButton, MenuItem, MenuSeparator, Popover, Spinner } from './ui'

export function FileIcon({ name, size = 14 }: { name: string; size?: number }): ReactNode {
  return <img src={fileIconUrl(name)} alt="" draggable={false} className="shrink-0" style={{ width: size + 2, height: size + 2 }} />
}

export function FolderIcon({ open = false, size = 14 }: { open?: boolean; size?: number }): ReactNode {
  return <img src={folderIconUrl(open)} alt="" draggable={false} className="shrink-0" style={{ width: size + 2, height: size + 2 }} />
}

/** The folder holding a project-relative path, '' for the project root. */
const parentOf = (relativePath: string): string => relativePath.slice(0, Math.max(0, Math.max(relativePath.lastIndexOf('/'), relativePath.lastIndexOf('\\'))))

const REVEAL_LABEL = /Mac/i.test(navigator.platform) ? 'Reveal in Finder' : 'Show in Folder'

/** Inline name field for a new or renamed entry. Enter or leaving the field saves; Escape cancels. */
function NameInput({ initial, depth, directory, onSubmit, onCancel }: { initial: string; depth: number; directory: boolean; onSubmit(name: string): void; onCancel(): void }): ReactNode {
  const input = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    const field = input.current
    if (!field) return
    field.focus()
    // Select the name without its extension, as Finder does.
    const dot = directory ? -1 : initial.lastIndexOf('.')
    field.setSelectionRange(0, dot > 0 ? dot : initial.length)
  }, [initial, directory])
  const finish = (save: boolean): void => {
    if (done.current) return
    done.current = true
    const name = input.current?.value.trim() ?? ''
    if (save && name && name !== initial) onSubmit(name)
    else onCancel()
  }
  // The same row as the tree's: same padding, gap and icon, so the name lines up with the entry it stands for.
  return <div className="flex h-7 w-full min-w-0 items-center gap-2 pr-2 text-[13px]" style={{ paddingLeft: 8 + depth * 14 }}>
    {directory ? <Folder size={15} className="shrink-0 text-muted" /> : <FileIcon name={initial || 'file'} />}
    <input
      ref={input}
      aria-label={directory ? 'Folder name' : 'File name'}
      defaultValue={initial}
      spellCheck={false}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); finish(true) }
        else if (event.key === 'Escape') { event.preventDefault(); finish(false) }
      }}
      onBlur={() => finish(true)}
      className="h-6 min-w-0 flex-1 rounded border border-fg/40 bg-inset px-1.5 text-[12px] text-fg outline-none"
    />
  </div>
}

export function ProjectFilesPane({ tab, available, renderFile }: { tab: Extract<PanelTab, { type: 'files' }>; available: boolean; renderFile(file: OpenFile): ReactNode }): ReactNode {
  const [folders, setFolders] = useState<Record<string, ProjectFileEntry[]>>({})
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState<Set<string>>(new Set())
  const [filter, setFilter] = useState('')
  const [results, setResults] = useState<ProjectFileEntry[]>([])
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<OpenFile | null>(() => (tab.path ? { path: tab.path, nonce: 0 } : null))
  const [treeOpen, setTreeOpen] = useState(true)
  const [searchOpen, setSearchOpen] = useState(false)
  /** Files viewed in this tab, for back and forward. */
  const [history, setHistory] = useState<{ paths: string[]; index: number }>({ paths: [], index: -1 })
  const [recent, setRecent] = useState<string[]>([])
  const headerMenuAnchor = useRef<HTMLButtonElement>(null)
  const [headerMenu, setHeaderMenu] = useState(false)
  const treeId = useId()
  const [revision, setRevision] = useState(0)
  const [creating, setCreating] = useState<{ parent: string; directory: boolean } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ entry: ProjectFileEntry | null; x: number; y: number } | null>(null)
  /** Entries picked with click, Cmd-click and Shift-click, by relative path. */
  const [marked, setMarked] = useState<Set<string>>(new Set())
  const markAnchor = useRef<string | null>(null)
  /** What Cmd+C copied, for Cmd+V. Only within this pane. */
  const [clipboard, setClipboard] = useState<string[]>([])
  const menuAnchor = useRef<HTMLDivElement>(null)
  const navigating = useRef(false)
  // The tab carries the shown file, so its title and menu follow it, and a rename or delete from the tab menu comes back here.
  useEffect(() => {
    if (tab.path !== selected?.path) setSelected(tab.path ? { path: tab.path, nonce: 0 } : null)
  }, [tab.path]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (tab.path !== selected?.path) useStore.getState().updatePanelTab(tab.id, { path: selected?.path })
  }, [selected?.path]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const path = selected?.path
    if (!path) return
    setRecent((list) => [path, ...list.filter((entry) => entry !== path)].slice(0, 8))
    if (navigating.current) { navigating.current = false; return }
    setHistory((current) => current.paths[current.index] === path ? current : { paths: [...current.paths.slice(0, current.index + 1), path], index: current.index + 1 })
  }, [selected?.path])
  const go = (step: number): void => {
    const index = history.index + step
    const path = history.paths[index]
    if (!path) return
    navigating.current = true
    setHistory({ ...history, index })
    setSelected({ path, nonce: 0 })
  }
  const notify = useStore((s) => s.notify)
  const load = useCallback(async (relativePath: string) => {
    setLoading((previous) => new Set(previous).add(relativePath))
    try {
      const entries = await window.galaxy.files.listProject(tab.projectId, relativePath, tab.chatId ?? undefined)
      setFolders((previous) => ({ ...previous, [relativePath]: entries }))
      setError('')
    } catch (error) { setError(String(error)) }
    finally { setLoading((previous) => { const next = new Set(previous); next.delete(relativePath); return next }) }
  }, [tab.projectId, tab.chatId])
  useEffect(() => {
    if (!available) return
    setFolders({})
    setSelected((file) => file ? { ...file, nonce: file.nonce + 1 } : file)
    void load('')
    for (const folder of expanded) void load(folder)
  }, [load, revision, tab.nonce, available])
  useEffect(() => {
    if (!filter.trim() || !available) { setResults([]); setSearching(false); return }
    let cancelled = false
    setSearching(true)
    const timer = setTimeout(() => {
      void window.galaxy.files.searchProject(tab.projectId, filter.trim(), tab.chatId ?? undefined).then((entries) => { if (!cancelled) setResults(entries) }).catch((error) => { if (!cancelled) setError(String(error)) }).finally(() => { if (!cancelled) setSearching(false) })
    }, 180)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [filter, tab.projectId, tab.chatId, available, revision])
  const choose = (entry: ProjectFileEntry): void => {
    if (!entry.directory) { setSelected((current) => ({ path: entry.path, nonce: current?.path === entry.path ? current.nonce + 1 : 0 })); return }
    setExpanded((previous) => { const next = new Set(previous); if (next.has(entry.relativePath)) next.delete(entry.relativePath); else next.add(entry.relativePath); return next })
    if (!folders[entry.relativePath]) void load(entry.relativePath)
  }
  /** Where the + button creates: the selected file's folder, or the project root. */
  const selectedFolder = (): string => {
    if (!selected) return ''
    // Entry paths come from the resolved project root, which may differ from `tab.root`, so look the file up instead of slicing.
    const entry = [...Object.values(folders).flat(), ...results].find((item) => item.path === selected.path)
    return entry ? parentOf(entry.relativePath) : ''
  }
  /** Starts a new file or folder in `parent`, opening that folder and every folder above it first. */
  const startCreate = (parent: string, directory: boolean): void => {
    setFilter('')
    setRenaming(null)
    const chain = parent ? parent.split(/[\\/]/).map((_, index, parts) => parts.slice(0, index + 1).join('/')) : []
    if (chain.length) setExpanded((previous) => new Set([...previous, ...chain]))
    for (const folder of chain) if (!folders[folder]) void load(folder)
    setCreating({ parent, directory })
  }
  const create = async (parent: string, name: string, directory: boolean): Promise<void> => {
    try {
      const entry = await window.galaxy.files.createEntry(tab.projectId, parent, name, directory, tab.chatId ?? undefined)
      // A name with slashes may have made folders on the way, so reload from where it started.
      await load(parent)
      if (!directory) setSelected({ path: entry.path, nonce: 0 })
    } catch (error) { notify(cleanError(error), 'error') }
  }
  const rename = async (entry: ProjectFileEntry, name: string): Promise<void> => {
    try {
      const renamed = await window.galaxy.files.renameEntry(tab.projectId, entry.relativePath, name, tab.chatId ?? undefined)
      await load(parentOf(entry.relativePath))
      if (entry.directory) {
        setExpanded((previous) => new Set([...previous].map((path) => path === entry.relativePath || path.startsWith(`${entry.relativePath}/`) ? renamed.relativePath + path.slice(entry.relativePath.length) : path)))
        setFolders({})
        setRevision((value) => value + 1)
      }
      setSelected((file) => file && (file.path === entry.path || file.path.startsWith(`${entry.path}/`)) ? { path: renamed.path + file.path.slice(entry.path.length), nonce: file.nonce + 1 } : file)
    } catch (error) { notify(cleanError(error), 'error') }
  }
  const trash = async (entry: ProjectFileEntry): Promise<void> => {
    try {
      await window.galaxy.files.trashEntry(tab.projectId, entry.relativePath, tab.chatId ?? undefined)
      await load(parentOf(entry.relativePath))
      setSelected((file) => file && (file.path === entry.path || file.path.startsWith(`${entry.path}/`)) ? null : file)
      notify(`Moved ${entry.name} to the Trash.`)
    } catch (error) { notify(cleanError(error), 'error') }
  }
  /** Entries in the order the tree shows them, folders' contents included when open. */
  const visible = (): ProjectFileEntry[] => {
    if (filter.trim()) return results
    const walk = (entries: ProjectFileEntry[]): ProjectFileEntry[] => entries.flatMap((entry) => [entry, ...(entry.directory && expanded.has(entry.relativePath) ? walk(folders[entry.relativePath] ?? []) : [])])
    return walk(folders[''] ?? [])
  }
  const entryAt = (relativePath: string): ProjectFileEntry | undefined => [...Object.values(folders).flat(), ...results].find((item) => item.relativePath === relativePath)
  /** Click picks one entry, Cmd-click toggles one, Shift-click picks the range from the last pick. */
  const pick = (entry: ProjectFileEntry, event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }): void => {
    if (event.shiftKey && markAnchor.current) {
      const list = visible().map((item) => item.relativePath)
      const from = list.indexOf(markAnchor.current)
      const to = list.indexOf(entry.relativePath)
      if (from >= 0 && to >= 0) {
        setMarked(new Set(list.slice(Math.min(from, to), Math.max(from, to) + 1)))
        return
      }
    }
    markAnchor.current = entry.relativePath
    if (event.metaKey || event.ctrlKey) {
      setMarked((previous) => { const next = new Set(previous); if (next.has(entry.relativePath)) next.delete(entry.relativePath); else next.add(entry.relativePath); return next })
      return
    }
    setMarked(new Set([entry.relativePath]))
    choose(entry)
  }
  /** Where a paste goes: into the one picked folder, next to the picked file, or the project root. */
  const pasteFolder = (): string => {
    const first = [...marked][0]
    const entry = first ? entryAt(first) : undefined
    if (!entry) return selectedFolder()
    return marked.size === 1 && entry.directory ? entry.relativePath : parentOf(entry.relativePath)
  }
  const paste = async (parent: string): Promise<void> => {
    if (!clipboard.length) return
    try {
      const copied = await window.galaxy.files.copyEntries(tab.projectId, clipboard, parent, tab.chatId ?? undefined)
      if (parent) setExpanded((previous) => new Set(previous).add(parent))
      await load(parent)
      setMarked(new Set(copied.map((entry) => entry.relativePath)))
    } catch (error) { notify(cleanError(error), 'error') }
  }
  const trashMarked = async (): Promise<void> => {
    // Inner entries go with their folder, so only trash the outermost ones.
    const paths = [...marked].filter((path) => ![...marked].some((other) => other !== path && path.startsWith(`${other}/`)))
    for (const path of paths) {
      const entry = entryAt(path)
      if (entry) await trash(entry)
    }
    setMarked(new Set())
  }
  const onTreeKey = (event: KeyboardEvent): void => {
    if (event.target instanceof HTMLInputElement || !(event.metaKey || event.ctrlKey)) return
    const key = event.key.toLowerCase()
    if (key === 'a') setMarked(new Set(visible().map((entry) => entry.relativePath)))
    else if (key === 'c') { if (!marked.size) return; setClipboard([...marked]); notify(marked.size === 1 ? 'Copied 1 item.' : `Copied ${marked.size} items.`) }
    else if (key === 'v') void paste(pasteFolder())
    else if (event.key === 'Backspace') { if (!marked.size) return; void trashMarked() }
    else return
    event.preventDefault()
  }
  const copy = (text: string): void => {
    void navigator.clipboard.writeText(text).then(() => notify('Copied to the clipboard.'), () => notify('Could not copy to the clipboard.', 'error'))
  }
  const act = (run: () => void): void => {
    setMenu(null)
    run()
  }
  const createRow = (parent: string, depth: number): ReactNode => creating && creating.parent === parent && !filter.trim()
    ? <NameInput key={`new:${parent}`} initial="" depth={depth} directory={creating.directory} onCancel={() => setCreating(null)} onSubmit={(name) => { setCreating(null); void create(parent, name, creating.directory) }} />
    : null
  const rows = (entries: ProjectFileEntry[], depth = 0): ReactNode => entries.map((entry) => {
    const open = expanded.has(entry.relativePath)
    if (renaming === entry.relativePath) {
      return <div key={entry.path}>
        <NameInput initial={entry.name} depth={depth} directory={entry.directory} onCancel={() => setRenaming(null)} onSubmit={(name) => { setRenaming(null); void rename(entry, name) }} />
        {entry.directory && open && <>{createRow(entry.relativePath, depth + 1)}{rows(folders[entry.relativePath] ?? [], depth + 1)}</>}
      </div>
    }
    return <div key={entry.path}>
      <button type="button" onClick={(event) => pick(entry, event)} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); if (!marked.has(entry.relativePath)) { setMarked(new Set([entry.relativePath])); markAnchor.current = entry.relativePath } setMenu({ entry, x: event.clientX, y: event.clientY }) }} onDoubleClick={() => { if (!entry.directory) useStore.getState().openFile(entry.path) }} title={entry.relativePath} className={cn('flex h-7 w-full min-w-0 items-center gap-2 rounded-lg pr-2 text-left text-[13px] transition-colors hover:bg-hover', marked.has(entry.relativePath) ? 'bg-active text-fg' : selected?.path === entry.path ? 'bg-hover text-fg' : 'text-fg/85')} style={{ paddingLeft: 8 + depth * 14 }}>
        {entry.directory ? (open ? <FolderOpen size={15} className="shrink-0 text-muted" /> : <Folder size={15} className="shrink-0 text-muted" />) : <FileIcon name={entry.name} />}
        <span className="min-w-0 truncate">{filter.trim() ? entry.relativePath : entry.name}</span>
        {loading.has(entry.relativePath) && <Spinner size={11} />}
      </button>
      {entry.directory && open && <>{createRow(entry.relativePath, depth + 1)}{rows(folders[entry.relativePath] ?? [], depth + 1)}</>}
    </div>
  })
  if (!available) return <div className="flex h-full items-center justify-center text-[12px] text-subtle">Choose a project to browse files.</div>
  return <div className="flex h-full min-w-0 flex-col">
    <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2 text-[12px] text-muted">
      <IconButton label="Back" size="sm" disabled={history.index <= 0} onClick={() => go(-1)}><ArrowLeft size={14} /></IconButton>
      <IconButton label="Forward" size="sm" disabled={history.index >= history.paths.length - 1} onClick={() => go(1)}><ArrowRight size={14} /></IconButton>
      {selected ? <span className="ml-1 min-w-0 flex-1 truncate" title={selected.path}>{selected.path.slice(tab.root.length + 1)}</span> : <span className="flex-1" />}
      <IconButton ref={headerMenuAnchor} label="More" size="sm" active={headerMenu} onClick={() => setHeaderMenu((open) => !open)}><Ellipsis size={14} /></IconButton>
      <Popover open={headerMenu} onClose={() => setHeaderMenu(false)} anchor={headerMenuAnchor} placement="bottom-end" className="w-52 p-1">
        <MenuItem icon={<FilePlus size={14} />} label="New File…" onClick={() => { setHeaderMenu(false); setTreeOpen(true); startCreate(selectedFolder(), false) }} />
        <MenuItem icon={<FolderPlus size={14} />} label="New Folder…" onClick={() => { setHeaderMenu(false); setTreeOpen(true); startCreate(selectedFolder(), true) }} />
        <MenuSeparator />
        <MenuItem icon={<RotateCw size={14} />} label="Refresh" onClick={() => { setHeaderMenu(false); setRevision((value) => value + 1) }} />
        {selected && <MenuItem icon={<Copy size={14} />} label="Copy Path" onClick={() => { setHeaderMenu(false); copy(selected.path) }} />}
        <MenuItem icon={<FolderOpen size={14} />} label={REVEAL_LABEL} onClick={() => { setHeaderMenu(false); void window.galaxy.files.reveal(selected?.path ?? tab.root) }} />
      </Popover>
      <IconButton label="Search files" size="sm" active={searchOpen} onClick={() => { setTreeOpen(true); setSearchOpen((open) => { if (open) setFilter(''); return !open }) }}><Search size={14} /></IconButton>
      <IconButton label={treeOpen ? 'Hide file tree' : 'Show file tree'} size="sm" active={treeOpen} onClick={() => setTreeOpen((open) => !open)}><PanelRight size={14} /></IconButton>
    </div>
    <div className="flex min-h-0 flex-1">
      <div className="min-w-0 flex-1">
        {selected ? renderFile(selected) : <StartPage
          placeholder="Search files, folders…"
          query={filter}
          onQuery={(value) => { setFilter(value); setTreeOpen(true) }}
          actions={[{ icon: <FilePlus size={14} />, label: 'New file', onClick: () => { setTreeOpen(true); startCreate(selectedFolder(), false) } }]}
          listTitle="Recent"
          items={recent.map((path) => ({ key: path, icon: <FileIcon name={basename(path)} />, label: basename(path), hint: path.slice(tab.root.length + 1, -basename(path).length - 1), title: path, onClick: () => setSelected({ path, nonce: 0 }) }))}
          empty="No recent files"
        />}
      </div>
      <div id={treeId} hidden={!treeOpen} className={cn('min-h-0 w-[40%] min-w-[160px] max-w-[240px] shrink-0 flex-col border-l border-line', treeOpen ? 'flex' : 'hidden')}>
        {(searchOpen || (selected && filter)) && <div className="flex shrink-0 items-center p-2 pb-0"><div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-line px-2"><Search size={12} className="shrink-0 text-subtle" /><input autoFocus aria-label="Filter project files" placeholder="Filter files…" value={filter} onChange={(event) => setFilter(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') { setFilter(''); setSearchOpen(false) } }} className="min-w-0 flex-1 bg-transparent text-[11.5px] placeholder:text-subtle" /></div></div>}
        <div className="group/root flex h-8 shrink-0 items-center gap-1 pl-3 pr-1.5 pt-1 text-[12px] text-subtle"><span className="min-w-0 flex-1 truncate" title={tab.root}>{basename(tab.root)}</span><span className="flex opacity-0 transition-opacity group-hover/root:opacity-100"><IconButton label="New file" size="sm" onClick={() => startCreate(selectedFolder(), false)}><FilePlus size={12.5} /></IconButton><IconButton label="Refresh files" size="sm" onClick={() => setRevision((value) => value + 1)}><RotateCw size={12} /></IconButton></span></div>
        <div tabIndex={-1} onKeyDown={onTreeKey} className="min-h-0 flex-1 overflow-y-auto px-1 pb-3 outline-none" onContextMenu={(event) => { event.preventDefault(); setMenu({ entry: null, x: event.clientX, y: event.clientY }) }}>{error && <div className="p-2 text-[11.5px] text-danger">{error}</div>}{loading.has('') || searching ? <div className="p-2"><Spinner size={13} className="text-subtle" /></div> : <>{createRow('', 0)}{rows(filter.trim() ? results : folders[''] ?? [])}</>}{filter.trim() && !searching && !results.length && <div className="p-2 text-[11.5px] text-subtle">No matching files.</div>}</div>
      </div>
    </div>
    {/* In the body, since the transform of the sliding pane would make `fixed` count from the pane and not the window. */}
    {createPortal(<div ref={menuAnchor} className="no-drag pointer-events-none fixed h-px w-px" style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }} />, document.body)}
    <Popover open={!!menu} onClose={() => setMenu(null)} anchor={menuAnchor} placement="bottom-start" offset={0} className="w-56 p-1">
      {menu && (() => {
        const entry = menu.entry
        // New entries go inside a folder, or next to a file.
        const folder = entry ? (entry.directory ? entry.relativePath : parentOf(entry.relativePath)) : ''
        return <>
          {entry && !entry.directory && <>
            <MenuItem icon={<FileText size={14} />} label="Open" onClick={() => act(() => choose(entry))} />
            <MenuItem icon={<ExternalLink size={14} />} label="Open in Editor Tab" onClick={() => act(() => useStore.getState().openFile(entry.path))} />
            <MenuSeparator />
          </>}
          <MenuItem icon={<FilePlus size={14} />} label="New File…" onClick={() => act(() => startCreate(folder, false))} />
          <MenuItem icon={<FolderPlus size={14} />} label="New Folder…" onClick={() => act(() => startCreate(folder, true))} />
          {(entry || clipboard.length > 0) && <MenuSeparator />}
          {entry && <MenuItem icon={<Copy size={14} />} label={marked.size > 1 ? `Copy ${marked.size} Items` : 'Copy'} onClick={() => act(() => setClipboard(marked.size ? [...marked] : [entry.relativePath]))} />}
          {clipboard.length > 0 && <MenuItem icon={<ClipboardPaste size={14} />} label={clipboard.length > 1 ? `Paste ${clipboard.length} Items` : 'Paste'} onClick={() => act(() => void paste(folder))} />}
          {entry && <>
            <MenuSeparator />
            <MenuItem icon={<Pencil size={14} />} label="Rename…" onClick={() => act(() => { setCreating(null); setRenaming(entry.relativePath) })} />
            <MenuItem icon={<Copy size={14} />} label="Copy Path" onClick={() => act(() => copy(entry.path))} />
            <MenuItem icon={<Copy size={14} />} label="Copy Relative Path" onClick={() => act(() => copy(entry.relativePath))} />
            <MenuItem icon={<FolderOpen size={14} />} label={REVEAL_LABEL} onClick={() => act(() => void window.galaxy.files.reveal(entry.path))} />
            <MenuSeparator />
            <MenuItem icon={<Trash2 size={14} />} label={marked.size > 1 ? `Move ${marked.size} Items to Trash` : 'Move to Trash'} danger onClick={() => act(() => void (marked.size > 1 ? trashMarked() : trash(entry)))} />
          </>}
        </>
      })()}
    </Popover>
  </div>
}
