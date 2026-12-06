import { useState, type ReactNode, type RefObject } from 'react'
import { Archive, ArchiveRestore, ArrowLeftRight, Bell, ChevronRight, Copy, FolderOpen, GitFork, Pencil, Pin, Trash2 } from 'lucide-react'
import type { Chat } from '@shared/types'
import { markUnreadByUser, useStore } from '../store'
import { cn } from '../lib/utils'
import { Button, Modal, Popover } from './ui'

/** A row of the chat menu: a quiet 30px line with an icon, a label and an optional chevron for a submenu. */
export function ChatMenuRow({ icon, label, chevron, disabled, onClick }: { icon?: ReactNode; label: string; chevron?: boolean; disabled?: boolean; onClick(): void }): ReactNode {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="flex h-[30px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] text-fg transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-40">
      {icon && <span className="flex w-4 shrink-0 justify-center text-muted">{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {chevron !== undefined && <ChevronRight size={14} className={cn('shrink-0 text-subtle transition-transform', chevron && 'rotate-90')} />}
    </button>
  )
}

export function ChatMenuDivider(): ReactNode {
  return <div className="mx-2.5 my-1.5 border-t border-line" />
}

/** The menu for one chat: from the header's ... and from the sidebar's ... or right click. */
export function ChatMenu({ chat, anchor, open, onClose, onRename, placement = 'bottom-end' }: { chat: Chat; anchor: RefObject<HTMLElement | null>; open: boolean; onClose(): void; onRename(): void; placement?: 'bottom-end' | 'bottom-start' }): ReactNode {
  const [submenu, setSubmenu] = useState<'move' | 'copy' | null>(null)
  const [confirming, setConfirming] = useState(false)
  const projectList = useStore((s) => s.projects)
  const project = projectList.find((entry) => entry.id === chat.projectId)
  const close = (): void => { onClose(); setSubmenu(null) }
  return (
    <>
      <Popover open={open} onClose={close} anchor={anchor} placement={placement} offset={6} className="w-[230px] p-1.5">
            <ChatMenuRow icon={<Pin size={15} />} label={chat.pinned ? 'Unpin' : 'Pin'} onClick={() => { close(); void window.galaxy.chats.update(chat.id, { pinned: !chat.pinned }) }} />
            <ChatMenuRow icon={<Pencil size={15} />} label="Rename" onClick={() => { close(); onRename() }} />
            <ChatMenuRow icon={<Bell size={15} />} label={chat.unread ? 'Mark as Read' : 'Mark as Unread'} onClick={() => { close(); if (chat.unread) void window.galaxy.chats.update(chat.id, { unread: false }); else markUnreadByUser(chat.id) }} />
            <ChatMenuDivider />
            <ChatMenuRow icon={<GitFork size={15} />} label="Fork" onClick={() => { close(); void window.galaxy.chats.fork(chat.id).then((copy) => useStore.getState().selectChat(copy.id)).catch((error: unknown) => useStore.getState().notify(String(error), 'error')) }} />
            <ChatMenuRow icon={<ArrowLeftRight size={15} />} label="Move to" chevron={submenu === 'move'} onClick={() => setSubmenu(submenu === 'move' ? null : 'move')} />
            {submenu === 'move' && (
              <div className="mb-0.5 ml-[26px] max-h-[220px] overflow-y-auto">
                {projectList.filter((entry) => entry.id !== chat.projectId).map((entry) => (
                  <ChatMenuRow key={entry.id} label={entry.name} onClick={() => { close(); void window.galaxy.chats.update(chat.id, { projectId: entry.id }).catch((error: unknown) => useStore.getState().notify(String(error), 'error')) }} />
                ))}
                {chat.projectId && <ChatMenuRow label="No project" onClick={() => { close(); void window.galaxy.chats.update(chat.id, { projectId: null }).catch((error: unknown) => useStore.getState().notify(String(error), 'error')) }} />}
              </div>
            )}
            <ChatMenuDivider />
            <ChatMenuRow icon={<Copy size={15} />} label="Copy" chevron={submenu === 'copy'} onClick={() => setSubmenu(submenu === 'copy' ? null : 'copy')} />
            {submenu === 'copy' && (
              <div className="mb-0.5 ml-[26px]">
                <ChatMenuRow label="Title" onClick={() => { close(); void navigator.clipboard.writeText(chat.title) }} />
                {project && <ChatMenuRow label="Path" onClick={() => { close(); void navigator.clipboard.writeText(chat.worktree?.path ?? project.path) }} />}
              </div>
            )}
            {project && <ChatMenuRow icon={<FolderOpen size={15} />} label="Show in folder" onClick={() => { close(); void window.galaxy.projects.reveal(project.id) }} />}
            <ChatMenuDivider />
            <ChatMenuRow icon={chat.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />} label={chat.archived ? 'Unarchive' : 'Archive'} onClick={() => { close(); void window.galaxy.chats.update(chat.id, { archived: !chat.archived }) }} />
          
            <ChatMenuDivider />
            <ChatMenuRow icon={<Trash2 size={15} />} label="Delete" onClick={() => { close(); setConfirming(true) }} />
      </Popover>
      {confirming && (
        <Modal onClose={() => setConfirming(false)} className="w-[400px] max-w-full p-5">
          <div className="text-[14px] font-semibold text-fg">Delete chat?</div>
          <div className="mt-1.5 text-[12.5px] leading-relaxed text-muted">"{chat.title}" will be deleted and any work still running will stop. This can't be undone.</div>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setConfirming(false)}>Cancel</Button>
            <Button variant="danger" size="sm" autoFocus onClick={() => { setConfirming(false); void window.galaxy.chats.remove(chat.id) }}>Delete</Button>
          </div>
        </Modal>
      )}
    </>
  )
}
