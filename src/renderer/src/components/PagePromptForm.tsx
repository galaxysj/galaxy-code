import { PanelTop } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { PagePromptBlock, PagePromptInput, ToolItem } from '@shared/types'
import { useStore } from '../store'
import { Button, TextInput } from './ui'
import { ClampedText } from './ClampedText'

const LINE = 18

/** Agent text in a prompt: four lines, two once the form is scrolled down. */
function PromptText({ text, scrolled, className }: { text: string; scrolled: boolean; className: string }): ReactNode {
  return <ClampedText contentKey={text} lineHeight={LINE} lines={4} scrolledLines={1} scrolled={scrolled} className={className}>{text}</ClampedText>
}

/** A mirror of part of the page that the user works directly: clicks, drags and scrolls on it reach the page. */
function LivePicture({ src, label, onInput }: { src: string; label: string; onInput(input: PagePromptInput): void }): ReactNode {
  const image = useRef<HTMLImageElement>(null)
  const down = useRef<{ x: number; y: number } | null>(null)
  const send = useRef(onInput)
  send.current = onInput
  const at = (event: { clientX: number; clientY: number }): { x: number; y: number } => {
    const box = image.current!.getBoundingClientRect()
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }
  }
  // A listener of our own, so the wheel can be kept from scrolling the form too.
  useEffect(() => {
    const element = image.current
    if (!element) return
    const wheel = (event: WheelEvent): void => {
      event.preventDefault()
      send.current({ type: 'scroll', ...at(event), deltaX: event.deltaX, deltaY: event.deltaY })
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])
  return (
    <img
      ref={image}
      src={src}
      alt={label}
      draggable={false}
      className="max-h-[360px] max-w-full cursor-pointer touch-none select-none rounded-md border border-line bg-white"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        down.current = { x: event.clientX, y: event.clientY }
      }}
      onPointerUp={(event) => {
        const start = down.current
        down.current = null
        if (!start) return
        const from = at({ clientX: start.x, clientY: start.y })
        const to = at(event)
        onInput(Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5 ? { type: 'click', ...from } : { type: 'drag', ...from, toX: to.x, toY: to.y })
      }}
      onPointerCancel={() => { down.current = null }}
    />
  )
}

/** A form the agent composed about a page, in place of the message box: crops of the page, boxes and buttons. */
export function PagePromptForm({ chatId, item }: { chatId: string; item: ToolItem }): ReactNode {
  const prompt = item.meta!.prompt!
  const inputs = prompt.blocks.flatMap((block, index) => (block.type === 'input' ? [index] : []))
  const [values, setValues] = useState<Record<number, string>>({})
  const [frames, setFrames] = useState<(string | null)[]>([])
  const [busy, setBusy] = useState(false)
  const notify = useStore((s) => s.notify)
  const sending = useRef(false)
  const live = prompt.blocks.some((block) => block.type === 'image' && block.live)
  const pictures = prompt.blocks.some((block) => block.type === 'image')
  // Scrolled down the form, agent text shows less, so the picture and buttons get the room.
  const [scrolled, setScrolled] = useState(false)

  // A press that keeps the form open sends the prompt again, which unlocks it.
  useEffect(() => {
    sending.current = false
    setBusy(false)
  }, [item.meta?.prompt])

  useEffect(() => {
    if (!pictures) return
    let stopped = false
    let timer = 0
    const load = async (): Promise<void> => {
      const next = await window.galaxy.chats.promptFrames(chatId, item.id).catch(() => [])
      if (stopped) return
      if (next.length) setFrames(next)
      if (live || !next.length) timer = window.setTimeout(() => void load(), live && next.length ? 16 : 1000)
    }
    void load()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [chatId, item.id, item.meta?.prompt, live, pictures])

  const respond = (button?: number, cancel = false): void => {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    window.galaxy.chats.answerPrompt(chatId, item.id, cancel ? null : { button, values: inputs.map((index) => values[index] ?? '') }).catch(() => {
      sending.current = false
      setBusy(false)
      notify('Could not send the answer', 'error')
    })
  }

  const closes = prompt.blocks.some((block) => block.type === 'button' && block.closes)

  const render = (block: PagePromptBlock, index: number): ReactNode => {
    if (block.type === 'text') return <PromptText key={index} text={block.text} scrolled={scrolled} className="whitespace-pre-wrap break-words text-[12.5px] text-fg" />
    if (block.type === 'image') {
      return (
        <figure key={index}>
          {block.label && <figcaption className="mb-1 text-[11.5px] text-muted">{block.label}</figcaption>}
          {frames[index] ? (block.live
            ? <LivePicture src={frames[index]!} label={block.label ?? 'Page'} onInput={(input) => void window.galaxy.chats.promptInput(chatId, item.id, index, input).catch(() => {})} />
            : <img src={frames[index]!} alt={block.label ?? 'Page'} draggable={false} className="max-h-60 max-w-full rounded-md border border-line bg-white object-contain" />) : <div className="text-[11.5px] text-subtle">Loading picture…</div>}
        </figure>
      )
    }
    if (block.type === 'input') {
      return (
        <label key={index} className="block">
          <span className="mb-1 block text-[11.5px] text-muted">{block.label} · {block.bound ? 'entered into the page' : 'sent to the agent'}</span>
          <TextInput type={block.inputType} value={values[index] ?? ''} onChange={(event) => setValues((current) => ({ ...current, [index]: event.target.value }))} />
        </label>
      )
    }
    return (
      <Button key={index} size="sm" type="button" disabled={busy} variant={block.closes ? 'primary' : 'secondary'} title={block.target ? `Presses "${block.target}" on the page` : undefined} onClick={() => respond(index)}>
        {block.label}
      </Button>
    )
  }

  return (
    <form
      aria-label="Page request"
      onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}
      className="composer-swap max-h-[60vh] min-w-0 overflow-y-auto rounded-2xl bg-elev px-4 py-3.5 shadow-composer"
      onSubmit={(event) => { event.preventDefault(); if (!closes) respond() }}
      onKeyDown={(event) => { if (event.key === 'Escape') respond(undefined, true) }}
    >
      <div className="flex items-start gap-2.5">
        <PanelTop size={17} className="mt-0.5 shrink-0 text-muted" />
        <div className="min-w-0 flex-1">
          <div className="break-words text-[13.5px] font-medium text-fg">{prompt.title ?? 'The agent needs your input'}</div>
          <div className="mt-0.5 break-all text-[12px] text-muted">{prompt.origin} · Never type a password here.</div>
        </div>
      </div>
      <div className="mt-3 space-y-2">{prompt.blocks.map((block, index) => (block.type === 'button' ? null : render(block, index)))}</div>
      {/* Every button shares one row at the bottom right, Cancel first. */}
      <div className="mt-3 flex flex-wrap items-center justify-end gap-1.5">
        <Button size="sm" type="button" onClick={() => respond(undefined, true)}>Cancel</Button>
        {prompt.blocks.map((block, index) => (block.type === 'button' ? render(block, index) : null))}
        {!closes && <Button size="sm" variant="primary" type="submit" disabled={busy}>Submit</Button>}
      </div>
    </form>
  )
}
