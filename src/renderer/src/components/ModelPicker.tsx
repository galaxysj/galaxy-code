import { Check, ChevronDown, ChevronLeft, ChevronRight, RotateCcw, Search, Sparkles, Zap } from 'lucide-react'
import { AUTO_MODEL, autoPickerStops, isAcpAutoName, needsCredits, PREMIUM_MODEL, type ProviderId } from '@shared/catalog'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { AcpLibrary } from '@shared/acp-registry'
import { EFFORT_LABELS, type AcpConfigOption, type Effort, type ResolvedModel, type Subscription } from '@shared/types'
import { cn } from '../lib/utils'
import { rememberedRunOptions, useChatId, useRunConfig, useStore } from '../store'
import { Popover, Switch } from './ui'

export function FastIcon({ size = 12 }: { size?: number }): ReactNode {
  return <Zap size={size} fill="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-fg" />
}

export function UltrafastIcon({ size = 12 }: { size?: number }): ReactNode {
  return <Zap size={size} fill="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-[#4a7cf6]" />
}

export const SUBSCRIPTION_LABELS: Record<Subscription, string> = {
  Default: 'Galaxy',
  Claude: 'Claude',
  Codex: 'Codex',
  ...Object.fromEntries(AcpLibrary.map((agent) => [agent.DisplayName, agent.DisplayName]))
}


const TRACK_HEIGHT = 22
const THUMB = 22
/** Distance from each end of the track to its first and last stop. */
const INSET = TRACK_HEIGHT / 2

interface EffortSliderProps {
  model: ResolvedModel
  effort: Effort | null
  onChange(next: { effort?: Effort }): void
}

/** A pill slider over the model's reasoning efforts. */
function EffortSlider({ model, effort, onChange }: EffortSliderProps): ReactNode {
  const stops = model.efforts
  const index = Math.max(0, stops.indexOf(effort ?? model.defaultEffort ?? model.efforts[0]))
  return <StopSlider stops={stops} index={index} label={EFFORT_LABELS[stops[index]]} ariaLabel="Reasoning effort" ultra={false} onSelect={(stop) => onChange({ effort: stop as Effort })} />
}

/** The stop Auto is on, shown after its name like an effort: Free, Cost, Balanced and so on. */
function autoTier(model: ResolvedModel | null): string {
  // An ACP agent's Auto has no stops.
  if (!model?.auto || model.key.startsWith('acp:')) return ''
  return model.key === AUTO_MODEL.key ? 'Free' : model.key === PREMIUM_MODEL.key ? 'Balanced' : model.name
}

/** Auto's stops: Free, then the tiers chosen in Settings under Models. */
function useAutoStops(): { key: string; name: string }[] {
  const settings = useStore((s) => s.settings)
  return useMemo(() => autoPickerStops(settings), [settings])
}

/** The stop Auto is on. With no stop picked, it sits where Balanced is, or on the first stop when Balanced is hidden. */
function autoIndex(entries: { key: string; name: string }[], model: ResolvedModel): number {
  const found = entries.findIndex((entry) => entry.key === model.key)
  return found >= 0 ? found : Math.max(0, entries.findIndex((entry) => entry.name === 'Balanced'))
}

/** Full names show for up to three stops, Free included, and only while their names fit on one line. Otherwise the picker falls back to dots. */
const NAMED_STOPS_MAX = 3
const NAMED_STOPS_CHARS = 24

function namedStopsFit(entries: { name: string }[]): boolean {
  return entries.length <= NAMED_STOPS_MAX && entries.reduce((total, entry) => total + entry.name.length, 0) <= NAMED_STOPS_CHARS
}

/** Auto's stops with their full names, one button each. */
function AutoNamedStops({ entries, model, onPick }: { entries: { key: string; name: string }[]; model: ResolvedModel; onPick(key: string): void }): ReactNode {
  return (
    <div role="radiogroup" aria-label="Auto routing" className="flex gap-0.5 rounded-md bg-hover p-0.5">
      {entries.map((entry) => {
        const on = entry.key === model.key
        return (
          <button
            key={entry.key}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onPick(entry.key)}
            className={cn('h-6 flex-auto whitespace-nowrap rounded px-1.5 text-[12px] transition-colors', on ? 'bg-elev text-fg shadow-[0_0_0_1px_var(--border)]' : 'text-muted hover:text-fg')}
          >
            {entry.name}
          </button>
        )
      })}
    </div>
  )
}

/** Auto's slider: Free, then the router tiers chosen in Settings. */
function AutoSlider({ model, onPick }: { model: ResolvedModel; onPick(key: string): void }): ReactNode {
  const entries = useAutoStops()
  const index = autoIndex(entries, model)
  return <StopSlider stops={entries.map((entry) => entry.key)} index={index} label={entries[index].name} ariaLabel="Auto routing" ultra={false} labels={entries.map((entry) => entry.name)} onSelect={onPick} />
}

/** Auto's stops as a card that slides along a bar of dots, built like StopSlider: the card follows the pointer and glides between stops. */
function AutoTabs({ model, onPick }: { model: ResolvedModel; onPick(key: string): void }): ReactNode {
  const entries = useAutoStops()
  const index = autoIndex(entries, model)
  const last = entries.length - 1
  const track = useRef<HTMLDivElement>(null)
  const CARD_WIDTH = 84
  const CARD_HEIGHT = 22
  const PAD = 2
  /** The card's centre travels between these insets, so the dots on both sides stay visible beside it. */
  const inset = PAD + CARD_WIDTH / 2
  const step = `((100% - ${CARD_WIDTH + PAD * 2}px) / ${last})`
  /** Left edge of the card, and of each dot's slot: dots past the card shift right by the card's width less one step. */
  const cardLeft = `calc(${PAD}px + ${step} * ${index})`
  const dotAt = (i: number): string => `calc(${PAD}px + ${step} * ${i + 0.5}${i > index ? ` + ${CARD_WIDTH}px - ${step}` : ''})`

  const fromPointer = (event: PointerEvent): void => {
    const el = track.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left - inset) / (rect.width - inset * 2)))
    const next = Math.round(ratio * last)
    if (next !== index) onPick(entries[next].key)
  }

  const onKey = (event: KeyboardEvent): void => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 0
    if (!step) return
    event.preventDefault()
    onPick(entries[Math.max(0, Math.min(last, index + step))].key)
  }

  if (namedStopsFit(entries)) return <AutoNamedStops entries={entries} model={model} onPick={onPick} />
  return (
    <div
      ref={track}
      role="slider"
      tabIndex={0}
      aria-label="Auto routing"
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={index}
      aria-valuetext={entries[index].name}
      onKeyDown={onKey}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        fromPointer(event)
      }}
      onPointerMove={(event) => {
        if (event.buttons === 1) fromPointer(event)
      }}
      className="relative w-full cursor-pointer touch-none select-none rounded-md bg-hover outline-none"
      style={{ height: CARD_HEIGHT + 4 }}
    >
      {entries.map((entry, i) => (
        <span key={entry.key} title={entry.name} className="slider-thumb absolute top-1/2 -translate-x-1/2 -translate-y-1/2 text-[12px] leading-none text-subtle" style={{ left: dotAt(i) }}>·</span>
      ))}
      <span
        className="slider-thumb absolute top-1/2 flex -translate-y-1/2 items-center justify-center rounded-[5px] bg-elev text-[12px] text-fg shadow-[0_0_0_1px_var(--border)]"
        style={{ left: cardLeft, width: CARD_WIDTH, height: CARD_HEIGHT }}
      >
        {entries[index].name}
      </span>
    </div>
  )
}

interface StopSliderProps {
  stops: string[]
  index: number
  label: string
  ariaLabel: string
  ultra: boolean
  /** Names shown on hover for each stop. */
  labels?: string[]
  onSelect(stop: string): void
}

function StopSlider({ stops, index, label, ariaLabel, ultra, labels, onSelect }: StopSliderProps): ReactNode {
  const track = useRef<HTMLDivElement>(null)
  const last = stops.length - 1
  const select = useCallback(
    (next: number) => {
      onSelect(stops[Math.max(0, Math.min(last, next))])
    },
    [stops, last, onSelect]
  )

  const fromPointer = (event: PointerEvent): void => {
    const el = track.current
    if (!el || last === 0) return
    const rect = el.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left - INSET) / (rect.width - INSET * 2)))
    const next = Math.round(ratio * last)
    if (next !== index) select(next)
  }

  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault()
      select(index + 1)
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault()
      select(index - 1)
    }
  }

  // Stops are spread between the insets, so the thumb sits flush inside both ends.
  const at = (i: number): string => (last === 0 ? `calc(100% - ${INSET}px)` : `calc(${INSET}px + (100% - ${INSET * 2}px) * ${i / last})`)

  return (
    <div
      ref={track}
      role="slider"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={index}
      aria-valuetext={label}
      onKeyDown={onKey}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        fromPointer(event)
      }}
      onPointerMove={(event) => {
        if (event.buttons === 1) fromPointer(event)
      }}
      className={cn('relative w-full cursor-pointer touch-none rounded-full bg-active outline-none')}
      style={{ height: TRACK_HEIGHT }}
    >
      <div
        className={cn('slider-fill absolute inset-y-0 left-0 rounded-full', ultra ? 'bg-ultra' : 'bg-[var(--slider)]')}
        style={{ width: `calc(${at(index)} + ${INSET}px)` }}
      />
      {stops.map((stop, i) => (
        <span
          key={stop}
          title={labels?.[i]}
          className={cn(
            'absolute top-1/2 h-[4px] w-[4px] -translate-x-1/2 -translate-y-1/2 rounded-full',
            i <= index ? 'bg-transparent' : stop === 'ultra' ? 'bg-ultra' : 'bg-fg/30'
          )}
          style={{ left: at(i) }}
        />
      ))}
      <span
        className="slider-thumb absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.3),0_0_0_0.5px_rgba(0,0,0,0.12)]"
        style={{ left: at(index), width: THUMB, height: THUMB }}
      />
    </div>
  )
}

/** Models that cannot run while OpenRouter has nothing left to spend. */
function useCreditLock(): { locked: boolean; note: boolean; isLocked(model: ResolvedModel): boolean } {
  const locked = useStore((s) => s.creditsLocked)
  const secrets = useStore((s) => s.secrets)
  const settings = useStore((s) => s.settings)
  // With a BYOK key or custom provider connected the user still has models to use, so the plain description stays.
  const byok = settings.customProviders.length > 0 || Object.keys(secrets.providerKeys).some((id) => !settings.disabledProviders.includes(id as ProviderId))
  return { locked, note: locked && !byok, isLocked: (model) => locked && needsCredits(model, secrets, settings) }
}

const CREDIT_LOCK_NOTE = "You've used all your credits. Add a BYOK key or credits to keep using other models."

function ModelList({ models, acp, current, subscription, onPick, onBack, onClose }: { models: ResolvedModel[]; acp: boolean; current: ResolvedModel | null; subscription: Subscription | null; onPick(key: string): void; onBack(): void; onClose(): void }): ReactNode {
  const { note, isLocked } = useCreditLock()
  const hasKey = useStore((s) => s.secrets.openRouterKey || s.settings.customProviders.length > 0 || Object.keys(s.secrets.providerKeys).some((id) => !s.settings.disabledProviders.includes(id as ProviderId)))
  const [query, setQuery] = useState('')

  // Galaxy's Auto, or the Auto an ACP agent lists among its own models.
  const autoKey = acp ? models.find((m) => m.auto)?.key : subscription === 'Default' ? AUTO_MODEL.key : undefined

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const visible = models.filter((m) => m.enabled && !m.auto && !isLocked(m) && m.subscription === subscription && (!needle || m.name.toLowerCase().includes(needle) || m.id.toLowerCase().includes(needle)))
    return subscription && visible.length > 0 ? [{ subscription, models: visible }] : []
  }, [models, query, subscription, isLocked])

  return (
    <div className="picker-view">
      <div className="flex h-9 items-center gap-1 border-b border-line pl-1 pr-3">
        <button type="button" title="Back" onClick={onBack} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-fg">
          <ChevronLeft size={15} />
        </button>
        <Search size={13} className="shrink-0 text-subtle" />
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && groups[0]?.models[0]) onPick(groups[0].models[0].key)
          }}
          placeholder="Search models"
          className="ml-1 h-full min-w-0 flex-1 bg-transparent text-[12.5px] placeholder:text-subtle"
        />
      </div>
      <div className="max-h-[300px] overflow-y-auto p-1">
        {note && <p className="px-2 pb-2 pt-1 text-[11.5px] leading-snug text-subtle">{CREDIT_LOCK_NOTE}</p>}
        {autoKey && !query.trim() && (
          <button
            type="button"
            onClick={() => onPick(autoKey)}
            className={cn('mb-1 flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] transition-colors hover:bg-hover', current?.auto ? 'text-fg' : 'text-muted')}
          >
            <Sparkles size={12} className="shrink-0 text-subtle" />
            <span className="min-w-0 flex-1 truncate">Auto</span>
            <span className="flex w-3.5 shrink-0 justify-end">{current?.auto && <Check size={13} />}</span>
          </button>
        )}
        {groups.length === 0 && <div className="px-3 py-6 text-center text-[12px] text-subtle">{subscription ? 'No models match.' : 'Choose a signed-in subscription or Galaxy.'}</div>}
        {groups.map((group) => (
          <div key={group.subscription} className="mb-1 last:mb-0">
            <div className="flex h-6 items-center justify-between px-2 text-[11px] font-medium text-subtle">
              <span>{SUBSCRIPTION_LABELS[group.subscription] ?? group.subscription}</span>
              {group.subscription === 'Default' && !hasKey && (
                <button type="button" className="text-warn hover:underline" onClick={() => useStore.setState({ settingsOpen: 'providers' })}>
                  Add API key
                </button>
              )}
            </div>
            {group.models.map((entry) => (
              <button
                key={entry.key}
                type="button"
                onClick={() => onPick(entry.key)}
                className={cn(
                  'flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] transition-colors hover:bg-hover',
                  entry.key === current?.key ? 'text-fg' : 'text-muted'
                )}
              >
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                {entry.fastMode && <Zap size={11} className="shrink-0 text-subtle" />}
                <span className="flex w-3.5 shrink-0 justify-end">{entry.key === current?.key && <Check size={13} />}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
      {!acp && <ConfigureModels onOpen={onClose} />}
    </div>
  )
}

/** Short label for a context size: 300K, 1M. */
function contextLabel(tokens: number): string {
  if (tokens >= 900_000 && tokens <= 1_100_000) return '1M'
  return tokens >= 1_000_000 ? `${+(tokens / 1_000_000).toFixed(2)}M` : `${Math.round(tokens / 1000)}K`
}

/** A model's effort and speed in a few words, as the list shows them beside its name. */
function optionSummary(model: ResolvedModel, options: { effort: Effort | null; fast: boolean; ultrafast: boolean; context?: number | null }): string {
  if (model.auto) return ''
  const effort = options.effort ? EFFORT_LABELS[options.effort] : ''
  const speed = options.ultrafast ? 'Ultrafast' : options.fast ? 'Fast' : ''
  const context = options.context != null && options.context !== (model.contextOptions?.[0] ?? model.contextWindow ?? 200_000) ? contextLabel(options.context) : ''
  return [context, effort, speed].filter(Boolean).join(' ')
}

/** Opens Settings > Models, below a divider at the foot of either picker's list. */
function ConfigureModels({ onOpen }: { onOpen(): void }): ReactNode {
  return (
    <div className="shrink-0 border-t border-line">
      <button type="button" onClick={() => { onOpen(); useStore.setState({ settingsOpen: 'models' }) }} className="flex h-10 w-full items-center px-3.5 text-left text-[13px] text-muted transition-colors hover:text-fg">
        <span>Configure models</span>
      </button>
    </div>
  )
}

function MenuHeading({ children }: { children: ReactNode }): ReactNode {
  return <div className="flex h-[26px] items-center px-2 text-[13px] text-subtle">{children}</div>
}

function MenuRow({ label, checked, onClick, className }: { label: ReactNode; checked: boolean; onClick(): void; className?: string }): ReactNode {
  return (
    <button type="button" onClick={onClick} className={cn('flex h-[30px] w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] transition-colors hover:bg-hover', className ?? 'text-fg')}>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {checked && <Check size={13} className="shrink-0 text-fg" />}
    </button>
  )
}

/** The Default style: every model in a list, with the picked model's context, effort and options in a menu beside it. */
type RunOptionsPatch = { effort?: Effort | null; ultra?: boolean; fast?: boolean; ultrafast?: boolean; context?: number | null }

/** Agents often prefix models with their provider; the picker only has room for the rest. */
function shortModelName(name: string): string {
  const slash = name.lastIndexOf('/')
  return slash >= 0 && slash < name.length - 1 ? name.slice(slash + 1) : name
}

/**
 * What the pickers list and change. Most chats pick from the model catalog; an ACP agent lists the models it reports
 * for its session, and its effort levels stand in for effort, so both picker styles work the same for it.
 */
function usePickerSource(): ReturnType<typeof useRunConfig> & {
  models: ResolvedModel[]
  acp: ReturnType<typeof useRunConfig>['acp']
  pick(key: string): void
  setOptions(patch: RunOptionsPatch): void
  reset(key: string): void
} {
  const config = useRunConfig()
  const catalog = useStore((s) => s.models)
  const pickModel = useStore((s) => s.pickModel)
  const setRunOptions = useStore((s) => s.setRunOptions)
  const setAcpOption = useStore((s) => s.setAcpOption)
  const chatId = useChatId()
  const { acp, model } = config
  if (!acp || !model) {
    return {
      ...config,
      models: catalog,
      pick: (key) => pickModel(key, chatId),
      setOptions: (patch) => setRunOptions(patch, chatId),
      reset: (key) => useStore.getState().resetModelOptions(key, chatId)
    }
  }
  const valueOf = (option: AcpConfigOption): string => acp.values[option.id] ?? option.currentValue
  const modelOption = acp.options.find((option) => option.category === 'model')
  const effortOption = acp.options.find((option) => option.category === 'thought_level')
  // Effort levels the agent names the way Galaxy Code does; others stay with the agent's other options.
  const efforts = new Map<Effort, string>()
  for (const choice of effortOption?.options ?? []) {
    const level = (Object.keys(EFFORT_LABELS) as Effort[]).find((key) => key === choice.value.toLowerCase() || EFFORT_LABELS[key].toLowerCase() === choice.name.toLowerCase())
    if (level && !efforts.has(level)) efforts.set(level, choice.value)
  }
  const effort = effortOption ? ([...efforts].find(([, value]) => value === valueOf(effortOption))?.[0] ?? null) : null
  const asModel = (id: string, name: string, description?: string): ResolvedModel => ({
    ...model,
    ...(modelOption && isAcpAutoName(name) ? { auto: true, description: description || 'Selects the best model for each request.' } : {}),
    key: `acp:${id}`,
    id,
    name,
    efforts: [...efforts.keys()],
    defaultEffort: effort,
    fastMode: false,
    ultrafastMode: false,
    contextOptions: undefined
  })
  // Agents can list a model more than once, and several providers can serve one model, so each value appears once
  // and a name keeps its provider prefix when dropping it would make two rows read the same.
  const choices = (modelOption?.options ?? []).filter((choice, index, all) => all.findIndex((other) => other.value === choice.value) === index)
  const shortCounts = new Map<string, number>()
  for (const choice of choices) shortCounts.set(shortModelName(choice.name), (shortCounts.get(shortModelName(choice.name)) ?? 0) + 1)
  const models = modelOption ? choices.map((choice) => asModel(choice.value, shortCounts.get(shortModelName(choice.name))! > 1 ? choice.name : shortModelName(choice.name), choice.description)) : [asModel(model.id, model.name)]
  const current = models.find((entry) => entry.id === (modelOption ? valueOf(modelOption) : model.id)) ?? models[0]
  return {
    ...config,
    model: current,
    effort,
    fast: false,
    ultrafast: false,
    context: null,
    models,
    pick: (key) => {
      if (modelOption) setAcpOption(modelOption.id, key.slice('acp:'.length), chatId)
    },
    setOptions: (patch) => {
      if (patch.ultra !== undefined) setRunOptions({ ultra: patch.ultra }, chatId)
      const value = patch.effort ? efforts.get(patch.effort) : undefined
      if (effortOption && value) setAcpOption(effortOption.id, value, chatId)
    },
    reset: () => {}
  }
}

function UltraModeSwitch({ checked, onChange, className }: { checked: boolean; onChange(on: boolean): void; className?: string }): ReactNode {
  return (
    <div className={cn('flex items-center justify-between', className ?? 'h-7 text-[12px]')}>
      <span className={cn(checked ? 'font-medium text-ultra' : 'text-fg')}>Ultra Mode</span>
      <Switch checked={checked} onChange={onChange} label="Ultra Mode" glow />
    </div>
  )
}

/** The last model picked by hand, so turning Auto off goes back to it instead of the top of the list. */
let lastManualKey: string | null = null

function ListPicker({ noUltra }: { noUltra: boolean }): ReactNode {
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  /** The model whose options menu is open; it opens from the row's Edit button. */
  const [editing, setEditing] = useState<string | null>(null)
  /** Top of the row whose Edit opened the options, measured in the list's content, so they stay level with it as the list scrolls. */
  const [editCenter, setEditCenter] = useState(0)
  const listBox = useRef<HTMLDivElement>(null)
  const sideBox = useRef<HTMLDivElement>(null)
  const [sideTop, setSideTop] = useState(0)
  const [sideOnLeft, setSideOnLeft] = useState(false)
  const [listScroll, setListScroll] = useState(0)
  /** The list's scroll thumb, drawn over the rows instead of taking a strip beside them. */
  const [thumb, setThumb] = useState<{ top: number; height: number } | null>(null)
  const updateThumb = useCallback((): void => {
    const list = listBox.current
    if (!list || list.scrollHeight <= list.clientHeight + 1) { setThumb(null); return }
    const height = Math.max(24, (list.clientHeight * list.clientHeight) / list.scrollHeight)
    const top = (list.scrollTop / (list.scrollHeight - list.clientHeight)) * (list.clientHeight - height)
    setThumb({ top, height })
  }, [])
  useLayoutEffect(() => {
    if (!open) return
    const list = listBox.current
    if (!list) return
    updateThumb()
    const observer = new ResizeObserver(updateThumb)
    observer.observe(list)
    if (list.firstElementChild) Array.from(list.children).forEach((child) => observer.observe(child))
    return () => observer.disconnect()
  }, [open, updateThumb])
  /** Height left for the models: the whole picker, search to Configure models, scrolls as one when the window is short. */
  const [listHeight, setListHeight] = useState(280)
  useLayoutEffect(() => {
    if (!open) return
    const measure = (): void => {
      const rect = anchor.current?.getBoundingClientRect()
      if (!rect) return
      // The popover opens below, or above when there is more room there; 16px of margins and gap, ~72px of search and Auto.
      const room = Math.max(window.innerHeight - rect.bottom, rect.top) - 16 - 72
      setListHeight(Math.max(80, Math.min(280, room)))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [open])
  const config = usePickerSource()
  const { model, models, subscription, effort, fast, ultrafast, context } = config
  const ultra = config.ultra && !noUltra
  const auto = !!model?.auto
  if (model && !auto) lastManualKey = model.key
  // Effort and speed in words, such as "High Fast", instead of the slider style's icons.
  const label = auto ? autoTier(model) : !model ? '' : optionSummary(model, { effort, fast, ultrafast, context })
  // With Auto on there is no search box, so a search left from before must not keep the list open.
  const needle = query.trim().toLowerCase()
  const autoKey = config.acp ? models.find((m) => m.auto)?.key : subscription === 'Default' ? AUTO_MODEL.key : undefined
  const showAuto = !!autoKey && !needle
  const showUltra = !!model && !auto && !noUltra
  const { locked, note, isLocked } = useCreditLock()
  // Searching lists every model, including the ones turned off; otherwise only the enabled ones of the subscription.
  const visible = models.filter((m) => !m.auto && (needle ? m.name.toLowerCase().includes(needle) || m.id.toLowerCase().includes(needle) : m.enabled && !isLocked(m) && m.subscription === subscription))
  const current = { effort, ultra, fast, ultrafast }
  // Open the options level with the Edit row, moved up only when they would run off the bottom of the window.
  useLayoutEffect(() => {
    if (!open || !editing) return
    const measure = (): void => {
      const side = sideBox.current?.offsetHeight ?? 0
      const list = listBox.current
      if (!list) return
      const rect = list.getBoundingClientRect()
      setSideTop(Math.max(8 - rect.top, Math.min(editCenter - list.scrollTop, window.innerHeight - 8 - rect.top - side)))
      setSideOnLeft(window.innerWidth - rect.right < 200 + 6 + 8 && rect.left > window.innerWidth - rect.right)
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [open, editing, editCenter, listScroll, model?.key])
  const hasOptions = (entry: ResolvedModel): boolean => entry.efforts.length > 0 || entry.fastMode || !!entry.contextOptions?.length
  const side = model && !auto && editing === model.key && hasOptions(model)
  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-expanded={open}
        onClick={() => { setEditing(null); setOpen((value) => !value) }}
        className={cn('flex h-6 min-w-0 items-center gap-1.5 rounded-full px-2 text-[13px] text-muted transition-colors hover:bg-hover hover:text-fg', open && 'bg-hover text-fg')}
      >
        <span className="truncate">{model ? (model.auto ? 'Auto' : model.name) : 'Select a model'}</span>
        {label && <span className="shrink-0 text-subtle">{label}</span>}
        {ultra && <span className="shrink-0 text-ultra">Ultra</span>}
        <ChevronDown size={12} className={cn('picker-chevron shrink-0 text-subtle', open && 'rotate-180')} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} placement="bottom-end" offset={8} className="flex! items-start gap-1.5 bg-transparent! shadow-none!">
        <div ref={listBox} onScroll={(event) => { updateThumb(); setListScroll(event.currentTarget.scrollTop) }} className="picker-scroll peer/list flex w-[228px] shrink-0 flex-col overflow-y-auto overscroll-contain rounded-2xl bg-elev shadow-pop" style={{ maxHeight: listHeight + 72 + 41 }}>
          {(
            <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3.5">
              <Search size={14} className="shrink-0 text-subtle" />
              <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search models" className="h-full min-w-0 flex-1 bg-transparent text-[13px] placeholder:text-subtle" />
            </div>
          )}
          {(showAuto || showUltra) && (
            <div className="mx-3 shrink-0 border-b border-line px-0.5 py-0.5 text-[13px]">
              {showAuto && (
                auto ? (
                  <div className="-mx-2 my-1 rounded-xl bg-active px-3 py-2.5">
                    <div className="flex h-6 items-center justify-between">
                      <span className="text-[13px] text-fg">Auto</span>
                      <Switch checked={auto} onChange={(on) => config.pick(on ? autoKey! : ((visible.find((m) => m.key === lastManualKey) ?? visible[0])?.key ?? autoKey!))} label="Auto" />
                    </div>
                    <p className="truncate text-[12.5px] leading-snug text-muted">{models.find((m) => m.key === autoKey)?.description ?? 'Balanced quality and speed for everyday work'}</p>
                  </div>
                ) : (
                  <div className="flex h-[30px] items-center justify-between">
                    <span>Auto</span>
                    <Switch checked={auto} onChange={(on) => config.pick(on ? autoKey! : ((visible.find((m) => m.key === lastManualKey) ?? visible[0])?.key ?? autoKey!))} label="Auto" />
                  </div>
                )
              )}
              {showUltra && <UltraModeSwitch checked={ultra} onChange={(on) => config.setOptions({ ultra: on })} className="h-[30px] text-[13px]" />}
              {/* With Auto on, the slider picks Free or an OpenRouter Auto Router tier. */}
              {auto && <>
                {!locked && !config.acp && model && <div className="pb-1 pt-1"><AutoTabs model={model} onPick={config.pick} /></div>}
                <p className="pb-2 pt-1 text-[11.5px] leading-snug text-subtle">{note && !config.acp ? CREDIT_LOCK_NOTE : model?.description}</p>
              </>}
            </div>
          )}
          {/* Auto and Premium pick the model themselves, so the list stays closed until it is turned off or a search starts. */}
          {(!auto || !!needle) && <div className="shrink-0 p-[5px]">
            {visible.length === 0 && <div className="px-3 py-6 text-center text-[12px] text-subtle">{subscription ? 'No models match.' : 'Choose a signed-in subscription or Galaxy.'}</div>}
            {visible.map((entry) => {
              const checked = entry.key === model?.key
              const options = checked ? { ...current, context } : rememberedRunOptions(entry)
              const summary = optionSummary(entry, options)
              const defaultFast = entry.fastMode && (entry.defaultSpeed === 'Fast' || entry.defaultSpeed === 'Ultrafast')
              const defaultUltrafast = defaultFast && entry.ultrafastMode && entry.defaultSpeed === 'Ultrafast'
              const isDefault = (options.effort ?? entry.defaultEffort) === entry.defaultEffort && options.fast === defaultFast && options.ultrafast === defaultUltrafast && (options.context == null || options.context === (entry.contextOptions?.[0] ?? entry.contextWindow))
              return (
                <div key={entry.key} className="group/model flex h-[30px] w-full items-center rounded-lg transition-colors hover:bg-hover">
                  <button type="button" onClick={() => { config.pick(entry.key); setEditing(null) }} className="flex h-full min-w-0 flex-1 items-center gap-2 pl-2 text-left text-[13px] text-fg">
                    <span className="min-w-0 flex-1 truncate">{entry.name}{summary && <span className="text-subtle"> {summary}</span>}</span>
                  </button>
                  {/* The far right shows a check on the picked model; hovering swaps it for Edit, which opens the model's options. */}
                  <span className="mx-1 flex h-6 min-w-5 shrink-0 items-center justify-end gap-0.5">
                    {hasOptions(entry) && !isDefault && (
                      <button
                        type="button"
                        title="Reset to defaults"
                        aria-label={`Reset ${entry.name} to defaults`}
                        onClick={() => config.reset(entry.key)}
                        className="hidden h-6 w-6 shrink-0 items-center justify-center rounded text-muted hover:text-fg group-hover/model:flex group-focus-within/model:flex"
                      >
                        <RotateCcw size={13} />
                      </button>
                    )}
                    {checked && editing !== entry.key && <Check size={13} className={cn('mr-0.5 text-muted', hasOptions(entry) && 'group-hover/model:hidden')} />}
                    {hasOptions(entry) && (
                      <button type="button" onClick={(event) => { if (!checked) config.pick(entry.key); const row = event.currentTarget.closest('.group\\/model') as HTMLElement; const box = listBox.current!.getBoundingClientRect(); const rect = row.getBoundingClientRect(); setEditCenter(rect.top - box.top + listBox.current!.scrollTop); setEditing((value) => value === entry.key ? null : entry.key) }} className={cn('h-6 rounded px-1 text-[13px] text-muted hover:text-fg', editing === entry.key ? 'text-fg' : 'hidden group-hover/model:block')}>Edit</button>
                    )}
                  </span>
                </div>
              )
            })}
          </div>}
          {(!auto || !!needle) && !config.acp && <ConfigureModels onOpen={() => setOpen(false)} />}
        </div>
        {thumb && <div aria-hidden="true" className="pointer-events-none absolute left-[222px] w-[4px] rounded-full bg-fg/15 opacity-0 transition-opacity peer-hover/list:opacity-100" style={{ top: thumb.top + 3, height: thumb.height - 6 }} />}
        {/* Keep options out of the popover's measured width so toggling Edit never moves the model list. */}
        {side && (
          <div ref={sideBox} style={{ top: sideTop, ...(sideOnLeft ? { right: 'calc(100% - 12px)' } : { left: 'calc(100% - 12px)' }) }} className="absolute w-[200px] rounded-2xl bg-elev p-[5px] shadow-pop">
            {!!model.contextOptions?.length && <>
              <MenuHeading>Context</MenuHeading>
              {model.contextOptions.map((size) => <MenuRow key={size} label={contextLabel(size)} checked={(context != null && model.contextOptions?.includes(context) ? context : model.contextOptions?.[0]) === size} onClick={() => config.setOptions({ context: size })} />)}
            </>}
            {model.efforts.length > 0 && <>
              {!!model.contextOptions?.length && <div className="mx-2 my-1 border-t border-line" />}
              <MenuHeading>Effort</MenuHeading>
              {model.efforts.map((value) => <MenuRow key={value} label={EFFORT_LABELS[value]} checked={!ultra && (effort ?? model.defaultEffort) === value} onClick={() => config.setOptions({ effort: value })} />)}
            </>}
            {model.fastMode && <>
              <div className="mx-2 my-1 border-t border-line" />
              <MenuHeading>Options</MenuHeading>
              <div className="flex h-[30px] items-center justify-between rounded-lg px-2 text-[13px] text-fg transition-colors hover:bg-hover"><span>Fast</span><Switch checked={fast && !ultrafast} onChange={(on) => config.setOptions({ fast: on, ultrafast: false })} label="Fast" /></div>
              {model.ultrafastMode && <div className="flex h-[30px] items-center justify-between rounded-lg px-2 text-[13px] text-fg transition-colors hover:bg-hover"><span>Ultrafast</span><Switch checked={ultrafast} onChange={(on) => config.setOptions({ fast: on, ultrafast: on })} label="Ultrafast" /></div>}
            </>}
          </div>
        )}
      </Popover>
    </>
  )
}

/** Picks the style chosen in Settings > General > Composer. `noUltra` hides Ultra, for modes that cannot run with it. */
export function ModelPicker({ noUltra = false }: { noUltra?: boolean }): ReactNode {
  const style = useStore((s) => s.settings.modelPickerStyle ?? 'default')
  return style === 'slider' ? <SliderPicker noUltra={noUltra} /> : <ListPicker noUltra={noUltra} />
}

/** The Slider style: one model, with an effort slider. */
function SliderPicker({ noUltra }: { noUltra: boolean }): ReactNode {
  const creditsLocked = useStore((s) => s.creditsLocked)
  const { note: creditNote } = useCreditLock()
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [listing, setListing] = useState(false)
  const config = usePickerSource()
  const { model, subscription, effort, fast, ultrafast } = config
  const ultra = config.ultra && !noUltra

  const close = useCallback(() => {
    setOpen(false)
  }, [])

  const auto = !!model?.auto
  const hasEffort = !!model && !auto && model.efforts.length > 0
  const label = !model ? '' : auto ? autoTier(model) : ultra ? 'Ultra' : effort ? EFFORT_LABELS[effort] : 'Standard'
  // Reset goes back to the model's DefaultSpeed from models.ts.
  const defaultFast = !!model?.fastMode && (model.defaultSpeed === 'Fast' || model.defaultSpeed === 'Ultrafast')
  const defaultUltrafast = defaultFast && !!model?.ultrafastMode && model.defaultSpeed === 'Ultrafast'
  const isDefault = !!model && fast === defaultFast && ultrafast === defaultUltrafast && effort === model.defaultEffort
  const speedIcon = ultrafast ? <UltrafastIcon /> : fast ? <FastIcon /> : null
  // Off, Fast, then Ultrafast where the model has it.
  const nextSpeed = (): { fast: boolean; ultrafast: boolean } =>
    !fast ? { fast: true, ultrafast: false } : !ultrafast && model?.ultrafastMode ? { fast: true, ultrafast: true } : { fast: false, ultrafast: false }
  const speedTitle = !model?.fastMode
    ? 'This model has no Fast mode'
    : ultrafast
      ? 'Ultrafast is on. Fastest output, billed at the highest rate.'
      : fast
        ? model.ultrafastMode
          ? 'Fast is on. Click again for Ultrafast.'
          : 'Fast is on. Faster output, billed at a higher rate.'
        : 'Turn on Fast'

  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-expanded={open}
        onClick={() => {
          if (open) close()
          else {
            setListing(false)
            setOpen(true)
          }
        }}
        className={cn(
          'flex h-6 min-w-0 items-center gap-1.5 rounded-full px-2 text-[13px] text-muted transition-colors hover:bg-hover hover:text-fg',
          open && 'bg-hover text-fg'
        )}
      >
        {!auto && speedIcon}
        <span className="truncate">{model ? (model.auto ? 'Auto' : model.name) : 'Select a model'}</span>
        {label && (auto || ultra || effort) && <span className={cn('shrink-0', ultra ? 'font-medium text-ultra' : 'text-subtle')}>{label}</span>}
        <ChevronDown size={12} className={cn('picker-chevron shrink-0 text-subtle', open && 'rotate-180')} />
      </button>
      <Popover open={open} onClose={close} anchor={anchor} placement="top-end" offset={8} className={cn('overflow-hidden rounded-2xl!', listing || !model ? 'w-[264px]' : 'w-[228px]')}>
        {listing || !model ? (
          <ModelList
            models={config.models}
            acp={!!config.acp}
            current={model}
            subscription={subscription}
            onBack={() => (model ? setListing(false) : close())}
            onClose={close}
            onPick={(key) => {
              config.pick(key)
              setListing(false)
            }}
          />
        ) : (
          <div className="picker-view picker-view-back px-3 pb-3 pt-2">
            <div className="flex items-start">
              {auto ? <span className="-ml-1 h-6 w-6 shrink-0" /> : <button
                type="button"
                title={speedTitle}
                disabled={!model.fastMode}
                aria-label={ultrafast ? 'Ultrafast mode' : 'Fast mode'}
                aria-pressed={fast}
                onClick={() => config.setOptions(nextSpeed())}
                className={cn(
                  '-ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors disabled:opacity-25',
                  fast ? 'text-fg hover:bg-hover' : 'text-muted hover:bg-hover hover:text-fg'
                )}
              >
                {ultrafast ? <UltrafastIcon size={13.5} /> : fast ? <FastIcon size={13.5} /> : <Zap size={13.5} strokeWidth={1.5} />}
              </button>}
              <button
                type="button"
                onClick={() => setListing(true)}
                aria-label="Choose a model"
                className="min-w-0 flex-1 rounded-lg px-1 pb-1 text-center transition-colors hover:bg-hover"
              >
                <span className={cn('block text-[13px] font-semibold leading-6', ultra ? 'text-ultra' : hasEffort ? 'text-[var(--slider)]' : 'text-fg')}>{label || 'Auto'}</span>
                <span className="-mt-1 flex max-w-full items-center justify-center gap-0.5 text-[11.5px] leading-4 text-muted">
                  <span className="truncate">{auto ? 'Choose a model' : model.name}</span>
                  <ChevronRight size={11} className="shrink-0 opacity-70" />
                </span>
              </button>
              <button
                type="button"
                title="Reset to default"
                disabled={auto || isDefault || (!hasEffort && fast === defaultFast && ultrafast === defaultUltrafast)}
                onClick={() => config.setOptions({ ...(model.defaultEffort ? { effort: model.defaultEffort } : {}), fast: defaultFast, ultrafast: defaultUltrafast })}
                className="-mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-fg disabled:opacity-25"
              >
                <RotateCcw size={13} />
              </button>
            </div>
            {auto && !config.acp && !creditsLocked && <div className="mt-2.5"><AutoSlider model={model} onPick={config.pick} /></div>}
            {(creditNote || model.description) && <p className="mt-2 px-1 text-center text-[11.5px] leading-snug text-subtle">{creditNote ? CREDIT_LOCK_NOTE : model.description}</p>}
            {hasEffort && (
              <div className="mt-2.5">
                <EffortSlider model={model} effort={effort} onChange={(next) => config.setOptions(next)} />
              </div>
            )}
            {!auto && !noUltra && <div className="mt-2"><UltraModeSwitch checked={ultra} onChange={(on) => config.setOptions({ ultra: on })} /></div>}
          </div>
        )}
      </Popover>
    </>
  )
}
