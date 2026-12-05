import { ArrowUp, ArrowUpRight, Circle, Pencil, Plus, SlidersHorizontal, Square } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import type { BrowserPick, BrowserPin } from '@shared/types'
import { addComment, requestSend } from '../lib/comments'
import { cn } from '../lib/utils'
import { Switch } from './ui'

export type MarkupTool = 'pen' | 'circle' | 'box' | 'arrow'

export const MARKUP_TOOLS: { tool: MarkupTool; label: string; Icon: typeof Pencil }[] = [
  { tool: 'pen', label: 'Draw', Icon: Pencil },
  { tool: 'circle', label: 'Circle', Icon: Circle },
  { tool: 'box', label: 'Box', Icon: Square },
  { tool: 'arrow', label: 'Arrow', Icon: ArrowUpRight }
]

type Point = { x: number; y: number }
type Stroke = { tool: MarkupTool; points: Point[] }

const INK = '#e5484d'
const BATCH_KEY = 'galaxy.batchComments'

/** Draws the marks in picture pixels; points are fractions of the page so they survive any canvas size. */
function paint(ctx: CanvasRenderingContext2D, strokes: Stroke[], width: number, height: number): void {
  ctx.lineWidth = Math.max(3, width / 260)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = INK
  for (const stroke of strokes) {
    const points = stroke.points.map((point) => ({ x: point.x * width, y: point.y * height }))
    if (points.length < 2) continue
    const a = points[0]
    const b = points[points.length - 1]
    ctx.beginPath()
    if (stroke.tool === 'pen') {
      ctx.moveTo(a.x, a.y)
      for (const point of points.slice(1)) ctx.lineTo(point.x, point.y)
    } else if (stroke.tool === 'box') {
      ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y))
    } else if (stroke.tool === 'circle') {
      ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2)
    } else {
      const angle = Math.atan2(b.y - a.y, b.x - a.x)
      const head = ctx.lineWidth * 4
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.moveTo(b.x, b.y)
      ctx.lineTo(b.x - head * Math.cos(angle - 0.5), b.y - head * Math.sin(angle - 0.5))
      ctx.moveTo(b.x, b.y)
      ctx.lineTo(b.x - head * Math.cos(angle + 0.5), b.y - head * Math.sin(angle + 0.5))
    }
    ctx.stroke()
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = reject
    image.src = src
  })
}

/** The page picture with the marks drawn on it, and the marked area cut out small for the note's thumbnail. */
async function compose(frame: string, strokes: Stroke[], rect: BrowserPick['rect'], viewport: BrowserPick['viewport']): Promise<{ full: string; thumb: string }> {
  const image = await loadImage(frame)
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(image, 0, 0)
  paint(ctx, strokes, canvas.width, canvas.height)
  const scaleX = canvas.width / viewport.width
  const scaleY = canvas.height / viewport.height
  const thumb = document.createElement('canvas')
  thumb.width = 120
  thumb.height = Math.max(1, Math.round((120 * rect.height) / Math.max(1, rect.width)))
  thumb.getContext('2d')!.drawImage(canvas, rect.x * scaleX, rect.y * scaleY, rect.width * scaleX, rect.height * scaleY, 0, 0, thumb.width, thumb.height)
  return { full: canvas.toDataURL('image/png'), thumb: thumb.toDataURL('image/png') }
}

/** A short name for the picked element, such as "button#save" or "div.card". */
function elementLabel(pick: BrowserPick): string {
  const tag = pick.element?.tag ?? 'element'
  const last = (pick.element?.selector.split(' > ').pop() ?? '').replace(/:nth-of-type\(\d+\)/, '')
  const id = /#[^.#\s]+/.exec(last)?.[0]
  const cls = /\.[^.#\s]+/.exec(last)?.[0]
  return id ? `${tag} ${id}` : cls ? `${tag} ${cls}` : tag
}

/**
 * What sits over a picked part of the page: the outline (with the rest dimmed for an area), the drawing layer, and the note box.
 * Sending adds the note as a comment and sends the message, unless batching keeps collecting notes for one message.
 */
export function PageMarkup({ pick, frame, tool, pins, onClose, onNext }: { pick: BrowserPick; frame: string; tool: MarkupTool; /** Elements already noted on this page, numbered at their top right corner. */ pins: BrowserPin[]; onClose(): void; onNext(): void }): ReactNode {
  const region = pick.kind === 'region'
  const pct = (value: number, of: number): string => `${(value / of) * 100}%`
  const box = { left: pct(pick.rect.x, pick.viewport.width), top: pct(pick.rect.y, pick.viewport.height), width: pct(pick.rect.width, pick.viewport.width), height: pct(pick.rect.height, pick.viewport.height) }
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const drawing = useRef<Stroke | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const [thumb, setThumb] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [batch, setBatch] = useState(() => localStorage.getItem(BATCH_KEY) === '1')
  const input = useRef<HTMLTextAreaElement>(null)
  // The note box goes under the mark, or over it when the mark reaches near the bottom.
  const below = (pick.rect.y + pick.rect.height) / pick.viewport.height < 0.72

  useEffect(() => input.current?.focus(), [])
  useEffect(() => { if (region) void compose(frame, strokes, pick.rect, pick.viewport).then((result) => setThumb(result.thumb)).catch(() => {}) }, [region, frame, strokes, pick])
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  useLayoutEffect(() => {
    const el = canvas.current
    const host = layer.current
    if (!el || !host) return
    el.width = host.clientWidth * devicePixelRatio
    el.height = host.clientHeight * devicePixelRatio
    const ctx = el.getContext('2d')!
    ctx.clearRect(0, 0, el.width, el.height)
    paint(ctx, drawing.current ? [...strokes, drawing.current] : strokes, el.width, el.height)
  })

  const pointAt = (event: PointerEvent): Point => {
    const rect = layer.current!.getBoundingClientRect()
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height }
  }
  const [, redraw] = useState(0)

  const submit = async (): Promise<void> => {
    const text = note.trim()
    if (!text) return
    const element = pick.element
    const detail = [pick.url, region ? `marked area${strokes.length ? ' with drawings' : ''}` : 'element', element ? `selector ${element.selector}` : '', `x ${Math.round(pick.rect.x)}, y ${Math.round(pick.rect.y)}, ${Math.round(pick.rect.width)}x${Math.round(pick.rect.height)} px of the ${pick.viewport.width}x${pick.viewport.height} viewport`].filter(Boolean).join('; ')
    const src = strokes.length ? (await compose(frame, strokes, pick.rect, pick.viewport)).full : frame
    addComment({ source: pick.title || 'browser page', detail, quote: element?.text || element?.html, note: text, area: { group: `${pick.url}:${src.length}:${src.slice(-64)}`, src, rect: pick.rect, reference: pick.viewport, ...(region ? {} : { pin: { selector: element?.selector, scrollX: pick.scroll?.x ?? 0, scrollY: pick.scroll?.y ?? 0 } }) } })
    if (batch) onNext()
    else {
      requestSend()
      onClose()
    }
  }

  return (
    <>
      {pins.map((pin, index) => (
        <span key={index} className="pointer-events-none absolute z-[1] flex h-[22px] w-[22px] items-center justify-center rounded-[11px_11px_11px_3px] bg-[var(--comment)] text-[12px] font-semibold text-white shadow-[0_1px_4px_rgba(0,0,0,0.22)]" style={{ left: `min(calc(${pct(pin.x + pin.width + pin.scrollX - (pick.scroll?.x ?? 0), pick.viewport.width)} - 11px), calc(100% - 24px))`, top: `calc(${pct(pin.y + pin.scrollY - (pick.scroll?.y ?? 0), pick.viewport.height)} - 11px)` }}>{index + 1}</span>
      ))}
      {/* The mark: an outlined element with its name above, or an area with everything around it dimmed. */}
      <div
        className={cn('pointer-events-none absolute rounded-[3px] border-2 border-[var(--comment)]', region ? 'shadow-[0_0_0_9999px_rgba(0,0,0,0.16)]' : 'bg-[color-mix(in_srgb,var(--comment)_10%,transparent)]')}
        style={box}
      >
        {!region && <span className="absolute -top-7 left-1/2 max-w-[260px] -translate-x-1/2 truncate rounded-md bg-[color-mix(in_srgb,var(--comment)_75%,white)] px-2 py-0.5 text-[12px] font-medium text-white">{elementLabel(pick)}</span>}
      </div>
      {/* Drawing works inside the marked area only. */}
      <div ref={layer} className="absolute inset-0">
        <canvas ref={canvas} className="pointer-events-none absolute inset-0 h-full w-full" />
        {region && (
          <div
            className="absolute cursor-crosshair touch-none"
            style={box}
            onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); drawing.current = { tool, points: [pointAt(event)] }; redraw((n) => n + 1) }}
            onPointerMove={(event) => {
              const stroke = drawing.current
              if (!stroke) return
              const point = pointAt(event)
              stroke.points = stroke.tool === 'pen' ? [...stroke.points, point] : [stroke.points[0], point]
              redraw((n) => n + 1)
            }}
            onPointerUp={() => {
              const stroke = drawing.current
              drawing.current = null
              if (stroke && stroke.points.length > 1) setStrokes((list) => [...list, stroke])
              else redraw((n) => n + 1)
            }}
          />
        )}
      </div>
      <div
        onMouseDown={(event) => event.stopPropagation()}
        className="pop-in absolute z-10 w-[min(320px,calc(100%-16px))] select-none rounded-2xl border border-line bg-elev p-2.5 shadow-[0_8px_28px_rgba(0,0,0,0.16)]"
        style={{ left: `clamp(8px, ${box.left}, calc(100% - min(320px, calc(100% - 16px)) - 8px))`, ...(below ? { top: `calc(${pct(pick.rect.y + pick.rect.height, pick.viewport.height)} + 8px)` } : { bottom: `calc(${pct(pick.viewport.height - pick.rect.y, pick.viewport.height)} + 8px)` }) }}
      >
        <div className={cn('flex gap-2', region ? 'mb-2 items-center' : 'items-start')}>
          {region && thumb && <img src={thumb} alt="" className="h-[26px] w-10 rounded-md border border-line-strong object-cover" />}
          <span className="shrink-0 truncate rounded-md bg-[color-mix(in_srgb,var(--comment)_12%,transparent)] px-2 py-0.5 text-[12px] text-[var(--comment)]">
            {region ? `Region ${Math.round(pick.rect.width)} × ${Math.round(pick.rect.height)}` : (pick.element?.tag ?? 'element')}
          </span>
          {!region && <textarea
            ref={input}
            rows={1}
            value={note}
            onChange={(event) => { setNote(event.target.value); event.target.style.height = 'auto'; event.target.style.height = `${Math.min(event.target.scrollHeight, 120)}px` }}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit() } }}
            placeholder="Describe the change"
            className={cn('block select-text resize-none bg-transparent text-[13px] leading-[1.5] text-fg outline-none placeholder:text-subtle', region ? 'w-full px-0.5' : 'min-w-0 flex-1 pt-px')}
          />}
          {!region && <SlidersHorizontal size={13} className="mt-1 shrink-0 text-subtle" />}
        </div>
        {region && <textarea
            ref={input}
            rows={1}
            value={note}
            onChange={(event) => { setNote(event.target.value); event.target.style.height = 'auto'; event.target.style.height = `${Math.min(event.target.scrollHeight, 120)}px` }}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit() } }}
            placeholder="Describe the change"
            className={cn('block select-text resize-none bg-transparent text-[13px] leading-[1.5] text-fg outline-none placeholder:text-subtle', region ? 'w-full px-0.5' : 'min-w-0 flex-1 pt-px')}
          />}
        {note.trim() && (
          <div className="mt-2 flex items-center gap-2">
            <label className="flex items-center gap-2 text-[12px] text-muted">
              Batch edits
              <Switch checked={batch} onChange={(on) => { setBatch(on); localStorage.setItem(BATCH_KEY, on ? '1' : '0') }} label="Batch edits" />
            </label>
            <button type="button" onClick={() => void submit()} title={batch ? 'Add this note and mark the next spot' : 'Send this note'} aria-label={batch ? 'Add note' : 'Send note'} className="ml-auto flex h-7 w-7 items-center justify-center rounded-full bg-accent text-on-accent transition-opacity hover:opacity-85">
              {batch ? <Plus size={15} /> : <ArrowUp size={15} />}
            </button>
          </div>
        )}
      </div>
    </>
  )
}
