import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

/** Whether the chat timeline is scrolled down, so long messages in it show fewer lines. */
export const ScrolledContext = createContext(false)

/**
 * Text clipped to a few lines with an ellipsis, and Show more and Show less. It shows `scrolledLines` while the
 * timeline is scrolled down. The button appears only when there is more to see.
 */
export function ClampedText({ children, contentKey, lineHeight, lines = 4, scrolledLines = 1, scrolled, className }: {
  children: ReactNode
  /** Changes with the text, so the length is measured again. */
  contentKey: string
  lineHeight: number
  lines?: number
  scrolledLines?: number
  /** Overrides the timeline's scroll state. */
  scrolled?: boolean
  className?: string
}): ReactNode {
  const timelineScrolled = useContext(ScrolledContext)
  const limit = (scrolled ?? timelineScrolled) ? scrolledLines : lines
  const box = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  // Measured with the clamp lifted, so the full height is known, and again whenever the box changes size.
  useEffect(() => {
    const el = box.current
    if (!el || expanded) return
    const measure = (): void => {
      const clamp = el.style.getPropertyValue('-webkit-line-clamp')
      const maxHeight = el.style.maxHeight
      el.style.setProperty('-webkit-line-clamp', 'none')
      el.style.maxHeight = 'none'
      const full = el.scrollHeight
      el.style.setProperty('-webkit-line-clamp', clamp)
      el.style.maxHeight = maxHeight
      setOverflows(full > limit * lineHeight + 1)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [contentKey, limit, lineHeight, expanded])
  return (
    <div className="min-w-0">
      <div
        ref={box}
        className={className}
        style={{ lineHeight: `${lineHeight}px`, ...(expanded ? {} : { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: limit, overflow: 'hidden' }) }}
      >
        {children}
      </div>
      {(overflows || expanded) && (
        <button type="button" onClick={() => setExpanded(!expanded)} className="mt-0.5 text-[11.5px] text-muted hover:text-fg">
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  )
}
