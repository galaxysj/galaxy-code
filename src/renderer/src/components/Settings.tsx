import {
  AppWindow,
  ArrowLeft,
  Box,
  Gauge,
  Boxes,
  Check,
  ChevronDown,
  CircleAlert,
  Cpu,
  Globe,
  KeyRound,
  Monitor,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  UserRound,
  X,
  Search,
  Sparkles
} from 'lucide-react'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ACCOUNT_LABELS,
  ACP_ACCOUNTS,
  KEYLESS_ACCOUNTS,
  RESERVED_AGENT_NAMES,
  libraryAcpAgent,
  SUBSCRIPTIONS,
  acpAgentFor,
  accountSubscription,
  type AccountId,
  type AnalyticsRow,
  type AutoRouterSettings,
  type BrowserDataKind,
  type BrowserLinkTarget,
  type BrowserSearchEngine,
  type ComputerMode,
  type ComputerImageFormat,
  type ComputerPermission,
  type ComputerPermissions,
  type AcpAgentConfig,
  type AcpRegistryAgent,
  type CustomProvider,
  type CustomProviderApi,
  type McpServerConfig,
  type PermissionMode,
  type PlanUsage,
  type SkillInfo,
  type Subscription,
  type TerminalOutputMode,
  type StatusBarType,
  type ToolDensity,
  type ThemeMode,
  type UsageReport,
  type UsageWindow
} from '@shared/types'
import { AUTO_FREE_STOP, AUTO_MODEL, AUTO_STOP_IDS, autoRouterOf, isAutoId, isLatestAlias, latestOwner, BYOK_PROVIDERS, customModelId, REQUIRED_DOMAINS, resolveImageModels, routableModelName, unavailableAccounts, type ByokProvider } from '@shared/catalog'
import { AcpAgents, AcpLibrary } from '@shared/acp-registry'
import { AutoApprovalModel, AutoTiers, CommitMessageModel, CompletionModel, InlineModel, resolveAutoApprovalModel, shownModelId, usableUtilityModels, utilityModelLabel } from '@shared/models'
import { cn, tildify } from '../lib/utils'
import { useStore, type SettingsSection } from '../store'
import { LiveMarkdown } from './LiveMarkdown'
import { Markdown } from './Markdown'
import { SUBSCRIPTION_LABELS } from './ModelPicker'
import { Resizer, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from './Resizer'
import { AccountIcon, RegistryIcon } from './SubscriptionIcon'
import { Button, Dropdown, IconButton, MenuItem, MenuSeparator, Modal, Segmented, Spinner, Switch, TextInput, type DropdownOption } from './ui'

const SECTIONS: { id: SettingsSection; label: string; icon: typeof Cpu; dividerBefore?: boolean; beta?: boolean }[] = [
  { id: 'general', label: 'General', icon: SlidersHorizontal },
  { id: 'models', label: 'Models', icon: Boxes },
  { id: 'providers', label: 'Providers', icon: KeyRound },
  { id: 'subscriptions', label: 'Subscriptions', icon: UserRound },
  { id: 'usage', label: 'Usage', icon: Gauge },
  { id: 'browser', label: 'Browser & Network', icon: Globe, dividerBefore: true },
  { id: 'ai', label: 'AI Features', icon: Sparkles },
  { id: 'computer', label: 'Computer Use', icon: Monitor, beta: true },
  { id: 'appContext', label: 'App Context', icon: AppWindow },
  { id: 'customize', label: 'Customize', icon: Plug }
]

function BetaBadge(): ReactNode {
  return <span className="shrink-0 rounded-full border border-line-strong px-1.5 py-px text-[10px] font-medium leading-[14px] text-muted">Beta</span>
}

function Section({ title, description, children, action }: { title: string; description?: ReactNode; children: ReactNode; action?: ReactNode }): ReactNode {
  return (
    <section className="mb-8 last:mb-0">
      <div className="mb-2 flex items-end gap-3 px-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-[12.5px] text-muted">{title}</h3>
          {description && <p className="mt-0.5 text-[12px] leading-relaxed text-subtle">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

function Card({ children, className }: { children: ReactNode; className?: string }): ReactNode {
  return <div className={cn('settings-card divide-y divide-line rounded-xl', className)}>{children}</div>
}

function RowItem({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children?: ReactNode }): ReactNode {
  return (
    <div className="flex min-h-[60px] items-center gap-4 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] text-fg">{label}</div>
        {hint && <div className="mt-0.5 text-[12.5px] leading-snug text-muted">{hint}</div>}
      </div>
      {children}
    </div>
  )
}

function Select<T extends string>({ className, ...rest }: { label: string; value: T; options: DropdownOption<T>[]; onChange(value: T): void; className?: string }): ReactNode {
  return <Dropdown placement="bottom-end" className={cn('h-7.5! max-w-[240px] border border-line-strong bg-inset! text-[12.5px]! hover:bg-hover!', className)} {...rest} />
}

function cleanError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

// General

export const ACCENTS: { id: string; label: string; swatch: string; light?: string; dark?: string }[] = [
  { id: 'default', label: 'Default', swatch: 'var(--fg)' },
  { id: 'blue', label: 'Blue', swatch: '#2f7cf6', light: '#2f6fe0', dark: '#5b9bff' },
  { id: 'purple', label: 'Purple', swatch: '#8b5cf6', light: '#7c4ddb', dark: '#a78bfa' },
  { id: 'pink', label: 'Pink', swatch: '#e8489a', light: '#d43a87', dark: '#f472b6' },
  { id: 'red', label: 'Red', swatch: '#e5484d', light: '#d63c41', dark: '#f87171' },
  { id: 'orange', label: 'Orange', swatch: '#f2761d', light: '#df6a12', dark: '#fb923c' },
  { id: 'yellow', label: 'Yellow', swatch: '#eab308', light: '#c99a06', dark: '#facc15' },
  { id: 'green', label: 'Green', swatch: '#22a55b', light: '#1e9151', dark: '#4ade80' },
  { id: 'teal', label: 'Teal', swatch: '#14a3a3', light: '#0e8f8f', dark: '#2dd4bf' },
  { id: 'graphite', label: 'Graphite', swatch: '#8e8e93', light: '#6e6e73', dark: '#a1a1a6' }
]

function GeneralSection(): ReactNode {
  const settings = useStore((s) => s.settings)
  const update = useStore((s) => s.updateSettings)
  const version = useStore((s) => s.version)
  const commitModels = usableUtilityModels(CommitMessageModel, settings.accounts, unavailableAccounts(settings))
  const decisionModels = settings.customProviders
    .filter((provider) => provider.enabled && provider.api === 'decisions')
    .flatMap((provider) => provider.models.map((model) => ({ value: customModelId(provider.id, model), label: `${provider.name} · ${model}` })))
  return (
    <>
      <Section title="Appearance">
        <Card>
          <RowItem label="Accent color">
            <div className="flex items-center gap-1.5">
              {ACCENTS.map((accent) => (
                <button key={accent.id} type="button" title={accent.label} aria-label={accent.label} aria-pressed={(settings.accentColor ?? 'default') === accent.id} onClick={() => void update({ accentColor: accent.id })} className={cn('h-5 w-5 rounded-full ring-offset-2 ring-offset-[var(--bg)] transition-shadow', (settings.accentColor ?? 'default') === accent.id ? 'ring-2 ring-fg/40' : 'hover:ring-2 hover:ring-fg/15')} style={{ background: accent.swatch }} />
              ))}
            </div>
          </RowItem>
          <RowItem label="Theme">
            <Segmented<ThemeMode>
              value={settings.theme}
              onChange={(theme) => void update({ theme })}
              options={[
                { value: 'system', label: 'System' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' }
              ]}
            />
          </RowItem>
          <RowItem label="Tool density" hint="How much of each tool call to show.">
            <Segmented<ToolDensity>
              value={settings.toolDensity}
              onChange={(toolDensity) => void update({ toolDensity })}
              options={[
                { value: 'default', label: 'Default' },
                { value: 'medium', label: 'Medium' },
                { value: 'compact', label: 'Compact' }
              ]}
            />
          </RowItem>
          {/* Medium and Compact show commands and edits as lines that stay closed, so this only applies to Default. */}
          {settings.toolDensity === 'default' && (
            <RowItem label="Expand tool outputs" hint="Command output and edit previews.">
              <Segmented<TerminalOutputMode>
                value={settings.terminalOutput}
                onChange={(value) => void update({ terminalOutput: value })}
                options={[
                  { value: 'preview', label: 'Always' },
                  { value: 'foreground', label: 'While running' },
                  { value: 'collapsed', label: 'Never' }
                ]}
              />
            </RowItem>
          )}
          <RowItem label="Expand tool calls" hint="Open tool groups while they run.">
            <Switch checked={settings.expandToolCalls !== false} onChange={(expandToolCalls) => void update({ expandToolCalls })} label="Expand tool calls" />
          </RowItem>
          <RowItem label="Status Bar Type" hint="The word shown while the agent works. With Expand tool calls on, it is the only one.">
            <Segmented<StatusBarType>
              value={settings.statusBarType ?? 'planning'}
              onChange={(statusBarType) => void update({ statusBarType })}
              options={[
                { value: 'planning', label: 'Planning Next Moves' },
                { value: 'working', label: 'Working' },
                { value: 'thinking', label: 'Thinking' }
              ]}
            />
          </RowItem>
          <RowItem label="Fold finished work" hint="Collapse a finished turn's steps.">
            <Switch checked={settings.foldWork} onChange={(foldWork) => void update({ foldWork })} label="Fold finished work" />
          </RowItem>
        </Card>
      </Section>
      <Section title="Composer">
        <Card>
          <RowItem label="Ultra Mode" hint="Show the Ultra Mode switch when Auto is off, across subscriptions and ACP agents.">
            <Switch checked={settings.ultraMode !== false} onChange={(ultraMode) => void update({ ultraMode })} label="Ultra Mode" />
          </RowItem>
        </Card>
      </Section>
      <Section title="Git">
        <Card>
          <RowItem label="Instant commit" hint="Commit right away with a generated message.">
            <Switch checked={settings.instantCommit} onChange={(instantCommit) => void update({ instantCommit })} label="Instant commit" />
          </RowItem>
          {settings.instantCommit && (
            <RowItem label="Commit message model" hint="Writes the commit message.">
              <Select
                label="Commit message model"
                value={commitModels.some((m) => m.ID === settings.commitMessageModelId) ? (settings.commitMessageModelId as string) : commitModels[0].ID}
                onChange={(value) => void update({ commitMessageModelId: value })}
                options={commitModels.map((model) => ({ value: model.ID, label: utilityModelLabel(model) }))}
              />
            </RowItem>
          )}
          <RowItem label="Instant push" hint="Push right away without asking the agent.">
            <Switch checked={settings.instantPush} onChange={(instantPush) => void update({ instantPush })} label="Instant push" />
          </RowItem>
        </Card>
      </Section>
      <Section title="Permissions" description="How new chats start.">
        <Card>
          <RowItem label="Default permission mode">
            <Select<PermissionMode>
              label="Default permission mode"
              value={settings.defaultPermissionMode}
              onChange={(value) => void update({ defaultPermissionMode: value })}
              options={[
                { value: 'auto', label: 'Auto' },
                { value: 'ask', label: 'Ask for Approval' },
                { value: 'accept-edits', label: 'Accept Edits' },
                { value: 'full', label: 'Full Access' }
              ]}
            />
          </RowItem>
          <RowItem
            label="Auto approval model"
            hint="Reviews each action in Auto mode."
          >
            <Select
              label="Auto approval model"
              value={decisionModels.some((model) => model.value === settings.autoApprovalModelId) ? settings.autoApprovalModelId! : resolveAutoApprovalModel(settings.autoApprovalModelId).ID}
              onChange={(value) => void update({ autoApprovalModelId: value })}
              options={[...AutoApprovalModel.map((model) => ({ value: model.ID, label: model.DisplayName })), ...decisionModels]}
            />
          </RowItem>
        </Card>
      </Section>
      <Section title="About">
        <Card>
          <RowItem label="Galaxy Code" hint="A desktop agent manager for coding agents.">
            <span className="shrink-0 font-mono text-[11.5px] text-muted">v{version}</span>
          </RowItem>
        </Card>
      </Section>
    </>
  )
}

// Models

/** ACP agents report their own models, so the model list leaves them out. */
const MODEL_SUBSCRIPTIONS = SUBSCRIPTIONS.filter((sub) => !acpAgentFor(sub))

function ModelsSection(): ReactNode {
  const settings = useStore((s) => s.settings)
  const models = useStore((s) => s.models)
  const update = useStore((s) => s.updateSettings)
  const notify = useStore((s) => s.notify)
  // Rebuilt from settings so a custom Images provider's models show up as soon as it is added.
  const imageModels = resolveImageModels(settings)
  const [name, setName] = useState('')
  const [id, setId] = useState('')
  const [subscription, setSubscription] = useState<Subscription>('Default')
  const [adding, setAdding] = useState(false)
  const [routing, setRouting] = useState(false)
  /** Under Galaxy: 'openrouter', a built-in provider's id, or 'custom:<id>' for a custom provider. */
  const [provider, setProvider] = useState('openrouter')
  const customApis = settings.customProviders.filter((entry) => entry.enabled && entry.api !== 'decisions')
  const providerOptions: DropdownOption<string>[] = [
    { value: 'openrouter', label: 'OpenRouter' },
    ...BYOK_PROVIDERS.map((entry) => ({ value: entry.id, label: entry.name })),
    ...customApis.map((entry) => ({ value: `custom:${entry.id}`, label: entry.name }))
  ]
  const providerValue = providerOptions.some((option) => option.value === provider) ? provider : 'openrouter'

  const toggle = (key: string, enabled: boolean): void => {
    if (models.find((m) => m.key === key)?.defaultOff) {
      const on = new Set(settings.enabledModels ?? [])
      if (enabled) on.add(key)
      else on.delete(key)
      void update({ enabledModels: [...on] })
      return
    }
    const disabled = new Set(settings.disabledModels)
    if (enabled) disabled.delete(key)
    else disabled.add(key)
    void update({ disabledModels: [...disabled] })
  }

  const add = (): void => {
    const typed = id.trim()
    const display = name.trim() || typed
    if (!typed) return
    // Under Galaxy the provider decides how the id is written: a built-in provider's prefix, or the custom provider's own form.
    const builtIn = subscription === 'Default' ? BYOK_PROVIDERS.find((entry) => entry.id === providerValue) : undefined
    const custom = subscription === 'Default' && providerValue.startsWith('custom:') ? providerValue.slice('custom:'.length) : null
    const modelId = builtIn ? (typed.startsWith(builtIn.prefix) ? typed : builtIn.prefix + typed) : custom ? customModelId(custom, typed) : typed
    if (models.some((m) => m.id === modelId && m.subscription === subscription)) {
      notify('That model is already in the list', 'error')
      return
    }
    void update({ customModels: [...settings.customModels, { name: display, id: modelId, subscription }] })
    setName('')
    setId('')
    setAdding(false)
  }

  const remove = (modelId: string, sub: Subscription): void => {
    void update({
      customModels: settings.customModels.filter((m) => !(m.id === modelId && m.subscription === sub)),
      disabledModels: settings.disabledModels.filter((key) => key !== `${sub}:${modelId}`)
    })
  }

  // Enabled models lead each group; the order is fixed when the page opens so rows don't jump on toggle.
  const [leading] = useState(() => new Set(models.filter((m) => m.enabled).map((m) => m.key)))
  const ranked = models.filter((m) => !m.auto).sort((a, b) => Number(leading.has(b.key)) - Number(leading.has(a.key)))
  const groups = MODEL_SUBSCRIPTIONS.map((sub) => ({ sub, models: ranked.filter((m) => m.subscription === sub) })).filter((g) => g.models.length > 0)
  const imageKey = imageModels.some((m) => m.key === settings.imageModelKey) ? (settings.imageModelKey as string) : (imageModels[0]?.key ?? '')

  if (routing) return <AutoRouterPage onBack={() => setRouting(false)} />

  return (
    <>
      <Section title="Auto router" description="Auto sends each request to a model from one of its tiers. Choose which tiers the picker shows and which models each tier may use.">
        <Card>
          <RowItem label="Stops and routable models" hint={autoRouterOf(settings).tiers.map((id) => (id === AUTO_FREE_STOP ? 'Free' : AutoTiers.find((tier) => tier.ID === id)?.DisplayName)).join(', ')}>
            <Button size="sm" onClick={() => setRouting(true)}>Configure</Button>
          </RowItem>
        </Card>
      </Section>

      <Section title="Image generation" description="The model the ImageGeneration tool uses.">
        <Card>
          <RowItem label="Image Generation Model">
            <Select label="Image model" value={imageKey} onChange={(value) => void update({ imageModelKey: value })} options={imageModels.map((model) => ({ value: model.key, label: model.name }))} />
          </RowItem>
        </Card>
      </Section>

      <Section
        title="Agent models"
        description="Turn a model off to hide it from the model picker."
        action={
          <IconButton label="Add a custom model" active={adding} onClick={() => setAdding(!adding)}>
            <Plus size={15} />
          </IconButton>
        }
      >
        {adding && (
          <div className="activity-reveal mb-4 rounded-xl border border-line bg-elev p-4">
            <div className="mb-3">
              <div className="text-[12.5px] font-medium text-fg">Add a custom model</div>
              <div className="mt-0.5 text-[11.5px] text-muted">Any model id your subscription accepts.</div>
            </div>
            <div className="space-y-2.5">
              <label className="flex items-center gap-3">
                <span className="w-24 shrink-0 text-[12px] text-muted">Name</span>
                <TextInput autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Display name" className="flex-1" />
              </label>
              <label className="flex items-center gap-3">
                <span className="w-24 shrink-0 text-[12px] text-muted">Model ID</span>
                <TextInput
                  value={id}
                  onChange={(event) => setId(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') add()
                  }}
                  placeholder="vendor/model-name"
                  className="flex-1 font-mono text-[12px]"
                />
              </label>
              <label className="flex items-center gap-3">
                <span className="w-24 shrink-0 text-[12px] text-muted">Subscription</span>
                <Select<Subscription>
                  label="Subscription"
                  value={subscription}
                  onChange={setSubscription}
                  className="max-w-none flex-1"
                  options={MODEL_SUBSCRIPTIONS.map((sub) => ({ value: sub, label: SUBSCRIPTION_LABELS[sub] ?? sub }))}
                />
              </label>
              {subscription === 'Default' && (
                <label className="flex items-center gap-3">
                  <span className="w-24 shrink-0 text-[12px] text-muted">Provider</span>
                  <Select<string> label="Provider" value={providerValue} onChange={setProvider} className="max-w-none flex-1" options={providerOptions} />
                </label>
              )}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button size="sm" onClick={() => setAdding(false)}>Cancel</Button>
              <Button variant="primary" size="sm" disabled={!id.trim()} onClick={add}>
                <Plus size={13} /> Add model
              </Button>
            </div>
          </div>
        )}
        <div className="space-y-3">
          {groups.map((group) => (
            <div key={group.sub}>
              <div className="mb-1 px-1 text-[11px] font-medium text-subtle">{(SUBSCRIPTION_LABELS[group.sub] ?? group.sub)}</div>
              <Card>
                {group.models.map((model) => (
                  <div key={model.key} className="flex h-10 items-center gap-3 px-3.5">
                    <div className="min-w-0 flex-1">
                      <span className={cn('text-[12.5px]', model.enabled ? 'text-fg' : 'text-subtle')}>{model.name}</span>
                      <span className="ml-2 font-mono text-[11px] text-subtle">{shownModelId(model.id)}</span>
                    </div>
                    {model.custom && <span className="shrink-0 rounded bg-hover px-1.5 py-px text-[10.5px] text-muted">Custom</span>}
                    {model.custom && settings.customModels.some((entry) => entry.id === model.id && entry.subscription === model.subscription) && (
                      <IconButton label="Remove model" size="sm" onClick={() => remove(model.id, model.subscription)}>
                        <Trash2 size={12.5} />
                      </IconButton>
                    )}
                    <Switch checked={model.enabled} onChange={(next) => toggle(model.key, next)} label={`Show ${model.name}`} />
                  </div>
                ))}
              </Card>
            </div>
          ))}
        </div>
      </Section>

    </>
  )
}

/** Auto's router, opened from Models: which tiers the picker shows, and the models each tier may route to. */
function AutoRouterPage({ onBack }: { onBack(): void }): ReactNode {
  const settings = useStore((s) => s.settings)
  const models = useStore((s) => s.models)
  const update = useStore((s) => s.updateSettings)
  const notify = useStore((s) => s.notify)
  const router = autoRouterOf(settings)
  const [tierId, setTierId] = useState(AutoTiers[0].ID)
  const selected = AutoTiers.find((tier) => tier.ID === tierId) ?? AutoTiers[0]
  // Every model a tier may route to: the AutoTiers defaults and the models the user can pick under Default. The '-latest' aliases lead, the rest keep their order.
  const pool = useMemo(() => {
    const ids = [...new Set([...AutoTiers.flatMap((tier) => tier.Models), ...models.filter((m) => !m.auto && m.subscription === 'Default').map((m) => m.id)])]
    return [...ids.filter(isLatestAlias), ...ids.filter((id) => !isLatestAlias(id))]
  }, [models])
  const nameOf = (id: string): string => models.find((m) => m.id === id && m.subscription === 'Default')?.name ?? routableModelName(id)
  const save = (next: AutoRouterSettings): void => void update({ autoRouter: next })

  const setTier = (id: string, on: boolean): void => {
    const tiers = AUTO_STOP_IDS.filter((stop) => (stop === id ? on : router.tiers.includes(stop)))
    if (!tiers.length) {
      notify('Keep at least one tier in the picker', 'error')
      return
    }
    save({ ...router, tiers })
  }

  const setModel = (tier: string, id: string, on: boolean): void => {
    const next = on ? [...router.tierModels[tier], id] : router.tierModels[tier].filter((m) => m !== id)
    if (!next.length) {
      notify('A tier needs at least one model to route to', 'error')
      return
    }
    save({ ...router, tierModels: { ...router.tierModels, [tier]: next } })
  }

  const reset = (tier: string): void => {
    const defaults = AutoTiers.find((entry) => entry.ID === tier)?.Models ?? []
    save({ ...router, tierModels: { ...router.tierModels, [tier]: [...defaults] } })
  }

  return (
    <>
      <div className="mb-5 flex items-center gap-2">
        <IconButton label="Back to models" onClick={onBack}>
          <ArrowLeft size={15} />
        </IconButton>
        <span className="text-[13px] font-semibold text-fg">Auto router</span>
      </div>

      <Section title="Stops in the picker" description="Auto offers these stops. Up to three, Free included, show their full names in the picker when the names fit on one line.">
        <Card>
          <RowItem label="Free" hint={AUTO_MODEL.description}>
            <Switch checked={router.tiers.includes(AUTO_FREE_STOP)} onChange={(on) => setTier(AUTO_FREE_STOP, on)} label="Show Free" />
          </RowItem>
          {AutoTiers.map((tier) => (
            <RowItem key={tier.ID} label={tier.DisplayName} hint={tier.Description}>
              <Switch checked={router.tiers.includes(tier.ID)} onChange={(on) => setTier(tier.ID, on)} label={`Show ${tier.DisplayName}`} />
            </RowItem>
          ))}
        </Card>
      </Section>

      <Section title="Routable models" description={selected.Description} action={<Button size="sm" onClick={() => reset(selected.ID)}>Reset</Button>}>
        <div className="mb-2.5">
          <Select<string>
            label="Tier"
            value={selected.ID}
            onChange={setTierId}
            className="max-w-none"
            options={AutoTiers.map((tier) => ({ value: tier.ID, label: tier.DisplayName }))}
          />
        </div>
        <Card>
          {pool.filter((id) => !isLatestAlias(id) || latestOwner(id) === selected.ID).map((id) => (
            <div key={id} className="flex h-10 items-center gap-3 px-3.5">
              <div className="min-w-0 flex-1">
                <span className="text-[12.5px] text-fg">{nameOf(id)}</span>
                <span className="ml-2 font-mono text-[11px] text-subtle">{shownModelId(id)}</span>
              </div>
              <Switch checked={router.tierModels[selected.ID].includes(id)} onChange={(on) => setModel(selected.ID, id, on)} label={`Route ${selected.DisplayName} to ${nameOf(id)}`} />
            </div>
          ))}
        </Card>
      </Section>
    </>
  )
}

// Usage

function UsageBar({ window }: { window: UsageWindow }): ReactNode {
  const used = Math.max(0, Math.min(100, window.usedPercent))
  const resets = window.resetsAt ? new Date(window.resetsAt) : null
  return (
    <div className="px-3.5 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[12.5px] text-fg">{window.label}</span>
        <span className="text-[12px] tabular-nums text-muted">{Math.round(used)}% used</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-hover">
        <div className={cn('h-full rounded-full', used >= 90 ? 'bg-danger' : used >= 70 ? 'bg-warn' : 'bg-[var(--slider)]')} style={{ width: `${used}%` }} />
      </div>
      {resets && !Number.isNaN(resets.getTime()) && <div className="mt-1.5 text-[11.5px] text-subtle">Resets {resets.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>}
    </div>
  )
}

function PlanCard({ usage }: { usage: PlanUsage }): ReactNode {
  return (
    <Card>
      {usage.plan && <RowItem label="Plan"><span className="text-[12.5px] capitalize text-muted">{usage.plan}</span></RowItem>}
      {usage.windows.map((window) => <UsageBar key={window.label} window={window} />)}
      {usage.error && <div className="px-3.5 py-3 text-[12px] text-muted">{usage.error}</div>}
    </Card>
  )
}

type AnalyticsRange = '7' | '30' | 'all'

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}K`
  return String(Math.round(value))
}

function cost(value: number): string {
  return value > 0 && value < 0.01 ? '<$0.01' : `$${value.toFixed(2)}`
}

/** Spend and tokens per model, from what Galaxy Code recorded on this computer. */
function AnalyticsSection({ rows }: { rows: AnalyticsRow[] | null }): ReactNode {
  const [range, setRange] = useState<AnalyticsRange>('30')
  const view = useMemo(() => {
    const all = rows ?? []
    const days = range === 'all' ? null : Number(range)
    const since = days ? dayKey(new Date(Date.now() - (days - 1) * 86_400_000)) : ''
    const picked = all.filter((row) => row.day >= since)
    const byModel = new Map<string, { name: string; subscription: string; input: number; output: number; cost: number; equivalent: number; calls: number }>()
    for (const row of picked) {
      const entry = byModel.get(row.modelKey) ?? { name: row.name, subscription: row.subscription, input: 0, output: 0, cost: 0, equivalent: 0, calls: 0 }
      entry.input += row.input
      entry.output += row.output
      entry.cost += row.cost
      entry.equivalent += row.equivalent
      entry.calls += row.calls
      byModel.set(row.modelKey, entry)
    }
    const models = [...byModel.entries()].map(([key, entry]) => ({ key, ...entry, tokens: entry.input + entry.output })).sort((a, b) => b.cost + b.equivalent - a.cost - a.equivalent || b.tokens - a.tokens)
    const chartDays = days ?? Math.min(90, Math.max(7, picked.length ? Math.ceil((Date.now() - new Date(picked.reduce((min, row) => (row.day < min ? row.day : min), picked[0].day)).getTime()) / 86_400_000) + 1 : 7))
    const daily = Array.from({ length: chartDays }, (_, index) => {
      const day = dayKey(new Date(Date.now() - (chartDays - 1 - index) * 86_400_000))
      const today = picked.filter((row) => row.day === day)
      return { day, cost: today.reduce((sum, row) => sum + row.cost + row.equivalent, 0), tokens: today.reduce((sum, row) => sum + row.input + row.output, 0) }
    })
    return {
      models,
      daily,
      cost: models.reduce((sum, m) => sum + m.cost, 0),
      equivalent: models.reduce((sum, m) => sum + m.equivalent, 0),
      tokens: models.reduce((sum, m) => sum + m.tokens, 0),
      calls: models.reduce((sum, m) => sum + m.calls, 0)
    }
  }, [rows, range])
  // The chart counts what was paid plus what subscriptions would have cost; with no prices at all it falls back to tokens.
  const byCost = view.cost + view.equivalent > 0
  const peak = Math.max(...view.daily.map((d) => (byCost ? d.cost : d.tokens)), 0)
  const topShare = Math.max(...view.models.map((m) => (byCost ? m.cost + m.equivalent : m.tokens)), 0)

  return (
    <Section
      title="Analytics"
      description="Recorded on this computer."
      action={<Segmented<AnalyticsRange> value={range} onChange={setRange} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: 'all', label: 'All' }]} />}
    >
      {!rows ? (
        <div className="flex justify-center py-6"><Spinner size={16} className="text-subtle" /></div>
      ) : (
        <Card>
          <div className="grid grid-cols-4 px-4 pb-3 pt-4">
            {[['Spent', cost(view.cost)], ['Equivalent', cost(view.equivalent)], ['Tokens', compactNumber(view.tokens)], ['Requests', compactNumber(view.calls)]].map(([label, value]) => (
              <div key={label}>
                <div className="text-[11.5px] text-muted">{label}</div>
                <div className="mt-0.5 text-[15px] font-semibold tabular-nums text-fg">{value}</div>
              </div>
            ))}
          </div>
          <div className="px-4 pb-5 pt-3">
            <div className="flex h-16 items-end gap-[2px]">
              {view.daily.map((d) => {
                const value = byCost ? d.cost : d.tokens
                return (
                  <div
                    key={d.day}
                    title={`${new Date(`${d.day}T00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${byCost ? cost(d.cost) : `${compactNumber(d.tokens)} tokens`}`}
                    className="flex h-full min-w-0 flex-1 items-end rounded-[2px] hover:bg-hover"
                  >
                    <div className="w-full rounded-[2px] bg-[var(--slider)]" style={{ height: peak > 0 && value > 0 ? `${Math.max(4, (value / peak) * 100)}%` : '0%' }} />
                  </div>
                )
              })}
            </div>
            <div className="mt-1 flex justify-between text-[10.5px] text-subtle">
              <span>{new Date(`${view.daily[0].day}T00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
              <span>Today</span>
            </div>
          </div>
          {view.models.length === 0 ? (
            <div className="px-3.5 py-3 text-[12px] text-muted">No usage in this period yet.</div>
          ) : (
            view.models.map((model) => {
              const value = byCost ? model.cost + model.equivalent : model.tokens
              return (
                <div key={model.key} className="px-3.5 py-2.5">
                  <div className="flex items-baseline gap-2">
                    <span className="min-w-0 truncate text-[12.5px] text-fg">{model.name}</span>
                    <span className="shrink-0 text-[11px] text-subtle">{SUBSCRIPTION_LABELS[model.subscription] ?? model.subscription}</span>
                    <span className="ml-auto shrink-0 text-[12px] tabular-nums text-muted">
                      {compactNumber(model.input)} in · {compactNumber(model.output)} out
                    </span>
                    <span className="w-20 shrink-0 text-right text-[12.5px] tabular-nums text-fg">{model.cost > 0 ? cost(model.cost) : model.equivalent > 0 ? `≈ ${cost(model.equivalent)}` : '—'}</span>
                  </div>
                  <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-hover">
                    <div className="h-full rounded-full bg-[var(--slider)]" style={{ width: `${topShare > 0 ? (value / topShare) * 100 : 0}%` }} />
                  </div>
                </div>
              )
            })
          )}
          {view.equivalent > 0 && <div className="px-3.5 py-2.5 text-[11.5px] text-subtle">Equivalent is an estimate at today's standard API prices. Cached tokens count at full price, so it can run higher than an actual API bill.</div>}
        </Card>
      )}
    </Section>
  )
}

/** Usage is measured against everything bought, so a limit above that could never be reached. */
function CreditLimit({ max }: { max: number }): ReactNode {
  const limit = useStore((s) => s.settings.creditLimit)
  const update = useStore((s) => s.updateSettings)
  const [value, setValue] = useState(limit === null ? '' : String(limit))
  const commit = (): void => {
    const amount = Math.min(parseFloat(value), max)
    setValue(amount > 0 ? String(amount) : '')
    void update({ creditLimit: amount > 0 ? amount : null })
  }
  return (
    <RowItem label="Credit limit" hint="Stop agent turns at this total usage.">
      <div className="w-24 shrink-0">
        <TextInput
          inputMode="decimal"
          value={value}
          onChange={(event) => setValue(event.target.value.replace(/[^\d.]/g, ''))}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
          placeholder="No limit"
          className="text-right text-[12px] tabular-nums"
        />
      </div>
    </RowItem>
  )
}

/** Free router requests sent today. OpenRouter allows 1,000 a day once credits are bought, 50 before. Each agent loop step is one request. */
function AutoUsage({ rows, freeTier }: { rows: AnalyticsRow[] | null; freeTier: boolean }): ReactNode {
  const limit = freeTier ? 50 : 1000
  const today = dayKey(new Date())
  const count = (rows ?? []).filter((row) => row.day === today && isAutoId(row.modelKey.slice(row.modelKey.indexOf(':') + 1))).reduce((sum, row) => sum + row.calls, 0)
  const used = Math.min(100, (count / limit) * 100)
  return (
    <div className="px-3.5 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[12.5px] text-fg">Auto & Free models</span>
        <span className="text-[12px] tabular-nums text-muted">{Math.round(used)}% used</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-hover">
        <div className={cn('h-full rounded-full', used >= 90 ? 'bg-danger' : used >= 70 ? 'bg-warn' : 'bg-[var(--slider)]')} style={{ width: `${used}%` }} />
      </div>
      <div className="mt-1.5 text-[11.5px] text-subtle">{freeTier ? 'Free tier' : 'Paid tier'}</div>
    </div>
  )
}

function UsageSection(): ReactNode {
  const [report, setReport] = useState<UsageReport | null>(null)
  const [rows, setRows] = useState<AnalyticsRow[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    setLoading(true)
    setError('')
    void window.galaxy.settings.analytics().then(setRows).catch(() => setRows([]))
    window.galaxy.settings.usage().then(setReport).catch((err: unknown) => setError(cleanError(err))).finally(() => setLoading(false))
  }, [])
  useEffect(load, [load])
  const money = (value: number): string => `$${value.toFixed(2)}`
  const creditLimit = useStore((s) => s.settings.creditLimit)
  const openrouter = report?.openrouter
  return (
    <>
      <div className="-mt-3 mb-5 flex items-center justify-between gap-3">
        <p className="text-[12px] text-muted">Balances and plan limits.</p>
        <Button size="sm" disabled={loading} onClick={load}>
          {loading ? <Spinner size={12} /> : <RefreshCw size={12.5} />} Refresh
        </Button>
      </div>
      {error && <p className="mb-4 text-[12px] text-danger">{error}</p>}
      {!report && loading && <div className="flex justify-center py-10"><Spinner size={16} className="text-subtle" /></div>}
      {report && (
        <>
          <Section title="OpenRouter">
            {!openrouter ? (
              <Card><div className="px-3.5 py-3 text-[12px] text-muted">Add an API key in Providers to see your credits.</div></Card>
            ) : 'error' in openrouter ? (
              <Card><div className="px-3.5 py-3 text-[12px] text-danger">{openrouter.error}</div></Card>
            ) : (
              <Card>
                {openrouter.total > 0 && (
                  <>
                    <RowItem label="Credit balance"><span className="text-[15px] font-semibold tabular-nums text-fg">{money(openrouter.total - openrouter.used)}</span></RowItem>
                    <div className="px-3.5 py-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-[12.5px] text-fg">{money(openrouter.used)} used</span>
                        <span className="text-[12px] tabular-nums text-muted">{creditLimit !== null ? `of ${money(creditLimit)} limit` : `of ${money(openrouter.total)} purchased`}</span>
                      </div>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-hover">
                        {(() => {
                          const used = Math.min(100, (openrouter.used / (creditLimit ?? openrouter.total)) * 100)
                          return <div className={cn('h-full rounded-full', used >= 90 ? 'bg-danger' : used >= 70 ? 'bg-warn' : 'bg-[var(--slider)]')} style={{ width: `${used}%` }} />
                        })()}
                      </div>
                    </div>
                  </>
                )}
                <AutoUsage rows={rows} freeTier={openrouter.freeTier} />
                {openrouter.total > 0 && openrouter.keyLimit !== null && (
                  <RowItem label="This key's limit" hint={openrouter.keyRemaining !== null ? `${money(openrouter.keyRemaining)} left on this key` : undefined}>
                    <span className="text-[12.5px] tabular-nums text-muted">{money(openrouter.keyLimit)}</span>
                  </RowItem>
                )}
                {openrouter.total > 0 && <CreditLimit max={openrouter.total} />}
              </Card>
            )}
          </Section>
          {report.claude && <Section title="Claude"><PlanCard usage={report.claude} /></Section>}
          {report.codex && <Section title="Codex"><PlanCard usage={report.codex} /></Section>}
        </>
      )}
      <AnalyticsSection rows={rows} />
    </>
  )
}

// Providers

function ProviderKeyRow({ provider }: { provider: ByokProvider }): ReactNode {
  const hint = useStore((s) => s.secrets.providerKeys[provider.id])
  const disabled = useStore((s) => s.settings.disabledProviders)
  const update = useStore((s) => s.updateSettings)
  const [key, setKey] = useState('')
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null)
  const [testing, setTesting] = useState(false)

  const test = async (): Promise<void> => {
    setTesting(true)
    setStatus(await window.galaxy.settings.testProviderKey(provider.id))
    setTesting(false)
  }
  const save = async (): Promise<void> => {
    if (!key.trim()) return
    await window.galaxy.settings.setProviderKey(provider.id, key.trim())
    setKey('')
    await test()
  }

  return (
    <div>
      <RowItem label={provider.name} hint={hint ? 'Key saved' : 'No key saved'}>
        {hint ? (
          <div className="flex shrink-0 items-center gap-1.5">
            <Button size="sm" disabled={testing} onClick={() => void test()}>
              {testing ? <Spinner size={12} /> : null} Test
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                await window.galaxy.settings.setProviderKey(provider.id, null)
                setStatus(null)
              }}
            >
              Remove
            </Button>
            <Switch
              checked={!disabled.includes(provider.id)}
              onChange={(on) => void update({ disabledProviders: on ? disabled.filter((id) => id !== provider.id) : [...disabled, provider.id] })}
              label={`Use ${provider.name} key`}
            />
          </div>
        ) : (
          <button type="button" className="shrink-0 text-[12px] text-link hover:underline" onClick={() => void window.galaxy.files.openExternal(provider.keysUrl)}>
            Get a key
          </button>
        )}
      </RowItem>
      <div className="px-3.5 pb-3">
        <div className="flex gap-2">
          <TextInput
            type="password"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void save()
            }}
            placeholder={hint ?? provider.placeholder}
            className="font-mono text-[12px]"
          />
          <Button variant="primary" disabled={!key.trim()} onClick={() => void save()}>
            Save
          </Button>
        </div>
        {status && (
          <div className={cn('mt-2 flex min-w-0 items-center gap-1.5 text-[12px]', status.ok ? 'text-ok' : 'text-danger')}>
            {status.ok ? <Check size={13} className="shrink-0" /> : <CircleAlert size={13} className="shrink-0" />}
            <span className="truncate">{status.message}</span>
          </div>
        )}
      </div>
    </div>
  )
}

const CUSTOM_APIS: DropdownOption<CustomProviderApi>[] = [
  { value: 'chat', label: 'Chat Completions' },
  { value: 'responses', label: 'Responses' },
  { value: 'decisions', label: 'Decisions' },
  { value: 'images', label: 'Images' }
]

const parseModels = (text: string): string[] => [...new Set(text.split(',').map((model) => model.trim()).filter(Boolean))]

function CustomProviderRow({ provider, onChange, onRemove }: { provider: CustomProvider; onChange(patch: Partial<CustomProvider>): void; onRemove(): void }): ReactNode {
  const hint = useStore((s) => s.secrets.providerKeys[provider.id])
  const [models, setModels] = useState(provider.models.join(', '))
  const [key, setKey] = useState('')
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null)
  const [testing, setTesting] = useState(false)

  const test = async (): Promise<void> => {
    setTesting(true)
    setStatus(await window.galaxy.settings.testProviderKey(provider.id))
    setTesting(false)
  }
  const saveKey = async (): Promise<void> => {
    if (!key.trim()) return
    await window.galaxy.settings.setProviderKey(provider.id, key.trim())
    setKey('')
    await test()
  }

  return (
    <div>
      <RowItem label={provider.name} hint={<>{CUSTOM_APIS.find((api) => api.value === (provider.api ?? 'chat'))?.label} · <span className="font-mono">{provider.baseUrl}</span></>}>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button size="sm" disabled={testing} onClick={() => void test()}>
            {testing ? <Spinner size={12} /> : null} Test
          </Button>
          <Button size="sm" variant="danger" onClick={onRemove}>Remove</Button>
          <Switch checked={provider.enabled} onChange={(enabled) => onChange({ enabled })} label={`Use ${provider.name}`} />
        </div>
      </RowItem>
      <div className="space-y-2 px-3.5 pb-3">
        {(provider.api === 'decisions' || provider.api === 'images') && (
          <TextInput
            value={models}
            onChange={(event) => setModels(event.target.value)}
            onBlur={() => onChange({ models: parseModels(models) })}
            placeholder="Model ids, separated by commas"
            className="font-mono text-[12px]"
          />
        )}
        <div className="flex gap-2">
          <TextInput
            type="password"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void saveKey()
            }}
            placeholder={hint ?? 'API key (optional)'}
            className="font-mono text-[12px]"
          />
          <Button variant="primary" disabled={!key.trim()} onClick={() => void saveKey()}>
            Save
          </Button>
        </div>
        {status && (
          <div className={cn('flex min-w-0 items-center gap-1.5 text-[12px]', status.ok ? 'text-ok' : 'text-danger')}>
            {status.ok ? <Check size={13} className="shrink-0" /> : <CircleAlert size={13} className="shrink-0" />}
            <span className="truncate">{status.message}</span>
          </div>
        )}
      </div>
    </div>
  )
}

function CustomProviders(): ReactNode {
  const providers = useStore((s) => s.settings.customProviders)
  const update = useStore((s) => s.updateSettings)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [api, setApi] = useState<CustomProviderApi>('chat')
  const [models, setModels] = useState('')
  const [key, setKey] = useState('')
  const validUrl = /^https?:\/\/\S+$/i.test(baseUrl.trim())

  const add = async (): Promise<void> => {
    if (!name.trim() || !validUrl) return
    const id = crypto.randomUUID().slice(0, 8)
    if (key.trim()) await window.galaxy.settings.setProviderKey(id, key.trim())
    await update({ customProviders: [...providers, { id, name: name.trim(), api, baseUrl: baseUrl.trim(), models: api === 'decisions' || api === 'images' ? parseModels(models) : [], enabled: true }] })
    setName('')
    setBaseUrl('')
    setApi('chat')
    setModels('')
    setKey('')
    setAdding(false)
  }
  const change = (id: string, patch: Partial<CustomProvider>): void => {
    void update({ customProviders: providers.map((provider) => provider.id === id ? { ...provider, ...patch } : provider) })
  }
  const remove = (id: string): void => {
    void window.galaxy.settings.setProviderKey(id, null)
    void update({ customProviders: providers.filter((provider) => provider.id !== id) })
  }

  return (
    <Section
      title="Custom"
      description="Any OpenAI-format API. Add its models under Settings > Models."
      action={
        <IconButton label="Add a custom provider" active={adding} onClick={() => setAdding(!adding)}>
          <Plus size={15} />
        </IconButton>
      }
    >
      {adding && (
        <div className="activity-reveal mb-4 rounded-xl border border-line bg-elev p-4">
          <div className="mb-3">
            <div className="text-[12.5px] font-medium text-fg">Add a custom provider</div>
            <div className="mt-0.5 text-[11.5px] text-muted">Any server that follows the OpenAI format.</div>
          </div>
          <div className="space-y-2.5">
            <label className="flex items-center gap-3">
              <span className="w-24 shrink-0 text-[12px] text-muted">Name</span>
              <TextInput autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Display name" className="flex-1" />
            </label>
            <div className="flex items-center gap-3">
              <span className="w-24 shrink-0 text-[12px] text-muted">Base URL</span>
              <TextInput aria-label="Base URL" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://api.example.com/v1" className="min-w-0 flex-1 font-mono text-[12px]" />
              <Select<CustomProviderApi> label="API format" value={api} onChange={setApi} options={CUSTOM_APIS} className="w-[150px] shrink-0" />
            </div>
            {(api === 'decisions' || api === 'images') && <label className="flex items-center gap-3">
              <span className="w-24 shrink-0 text-[12px] text-muted">Model IDs</span>
              <TextInput value={models} onChange={(event) => setModels(event.target.value)} placeholder="Separated by commas" className="flex-1 font-mono text-[12px]" />
            </label>}
            <label className="flex items-center gap-3">
              <span className="w-24 shrink-0 text-[12px] text-muted">API key</span>
              <TextInput
                type="password"
                value={key}
                onChange={(event) => setKey(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void add()
                }}
                placeholder="Optional"
                className="flex-1 font-mono text-[12px]"
              />
            </label>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button size="sm" onClick={() => setAdding(false)}>Cancel</Button>
            <Button variant="primary" size="sm" disabled={!name.trim() || !validUrl} onClick={() => void add()}>
              <Plus size={13} /> Add provider
            </Button>
          </div>
        </div>
      )}
      {providers.length > 0 ? (
        <Card>
          {providers.map((provider) => (
            <CustomProviderRow key={provider.id} provider={provider} onChange={(patch) => change(provider.id, patch)} onRemove={() => remove(provider.id)} />
          ))}
        </Card>
      ) : !adding && (
        <div className="rounded-xl border border-dashed border-line-strong px-4 py-8 text-center text-[12.5px] text-subtle">No custom providers yet.</div>
      )}
    </Section>
  )
}

function ProvidersSection(): ReactNode {
  const secrets = useStore((s) => s.secrets)
  const [key, setKey] = useState('')
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null)
  const [busy, setBusy] = useState<'test' | 'signin' | null>(null)

  const save = async (): Promise<void> => {
    if (!key.trim()) return
    await window.galaxy.settings.setOpenRouterKey(key.trim())
    setKey('')
    setBusy('test')
    setStatus(await window.galaxy.settings.testOpenRouterKey())
    setBusy(null)
  }

  return (
    <>
      <Section
        title="OpenRouter"
        description="The default provider. Keys are stored encrypted on this computer."
      >
        <Card>
          <RowItem
            label="API key"
            hint={secrets.openRouterKey ? 'Key saved' : 'No key saved'}
          >
            {secrets.openRouterKey ? (
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="sm"
                  disabled={busy !== null}
                  onClick={async () => {
                    setBusy('test')
                    setStatus(await window.galaxy.settings.testOpenRouterKey())
                    setBusy(null)
                  }}
                >
                  {busy === 'test' ? <Spinner size={12} /> : null} Test
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    await window.galaxy.settings.setOpenRouterKey(null)
                    setStatus(null)
                  }}
                >
                  Remove
                </Button>
              </div>
            ) : (
              <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-warn">
                <CircleAlert size={13} /> Required
              </span>
            )}
          </RowItem>
          <div className="px-3.5 py-3">
            <div className="flex gap-2">
              <TextInput
                type="password"
                value={key}
                onChange={(event) => setKey(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void save()
                }}
                placeholder={secrets.openRouterKeyHint ?? 'sk-or-v1-…'}
                className="font-mono text-[12px]"
              />
              <Button variant="primary" disabled={!key.trim()} onClick={() => void save()}>
                Save
              </Button>
            </div>
            <div className="mt-2.5 flex items-center gap-2">
              <Button
                size="sm"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy('signin')
                  setStatus({ ok: true, message: 'Waiting for you to approve in the browser…' })
                  setStatus(await window.galaxy.settings.signInOpenRouter())
                  setBusy(null)
                }}
              >
                {busy === 'signin' ? <Spinner size={12} /> : null} Sign in with OpenRouter
              </Button>
              <button type="button" className="text-[12px] text-link hover:underline" onClick={() => void window.galaxy.files.openExternal('https://openrouter.ai/settings/keys')}>
                Get a key
              </button>
              {status && (
                <span className={cn('ml-auto flex min-w-0 items-center gap-1.5 text-[12px]', status.ok ? 'text-ok' : 'text-danger')}>
                  {status.ok ? <Check size={13} className="shrink-0" /> : <CircleAlert size={13} className="shrink-0" />}
                  <span className="truncate">{status.message}</span>
                </span>
              )}
            </div>
          </div>
        </Card>
      </Section>

      <Section title="Your own API keys" description="A saved key runs that provider's models directly.">
        <Card>
          {BYOK_PROVIDERS.map((provider) => <ProviderKeyRow key={provider.id} provider={provider} />)}
        </Card>
      </Section>

      <CustomProviders />
    </>
  )
}

// Accounts

function accountNote(id: AccountId): string {
  if (id === 'claude') return 'Your Claude Code login.'
  if (id === 'codex') return 'Your ChatGPT login.'
  const agent = AcpAgents.find((entry) => entry.ID === id)
  return agent?.Custom && !agent.Registry ? [...agent.Binaries, ...agent.Args].join(' ') : (agent?.Description ?? '')
}

/** Whether Galaxy Code can start a sign-in for an account. Every ACP agent can be asked for its sign-in methods. */
function canSignIn(id: AccountId): boolean {
  return id === 'claude' || id === 'codex' || ACP_ACCOUNTS.includes(id)
}

interface AcpRowActions {
  /** A custom agent's editor, shown in place of its row while it is being edited. */
  editor(id: AccountId): ReactNode | null
  edit(id: AccountId): void
  remove(id: AccountId): void
}

/** `off` dims every row while AI subscriptions are turned off. */
function AccountList({ ids, off: acpOff = false, acp }: { ids: AccountId[]; off?: boolean; acp?: AcpRowActions }): ReactNode {
  const settings = useStore((s) => s.settings)
  const update = useStore((s) => s.updateSettings)
  const models = useStore((s) => s.models)
  const notify = useStore((s) => s.notify)
  const homeDir = useStore((s) => s.homeDir)
  const statuses = useStore((s) => s.accountStatuses)
  const refresh = useStore((s) => s.refreshAccounts)
  const [editing, setEditing] = useState<AccountId | null>(null)
  const [path, setPath] = useState('')
  const [signingIn, setSigningIn] = useState<AccountId | null>(null)

  // Terminal sign-ins finish outside the app, so check again when the user comes back.
  useEffect(() => {
    const onFocus = (): void => void refresh()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refresh])

  const patchAccount = async (id: AccountId, patch: Partial<{ enabled: boolean; binaryPath: string }>): Promise<void> => {
    await update({ accounts: { ...settings.accounts, [id]: { ...settings.accounts[id], ...patch } } })
    if (patch.binaryPath !== undefined) void refresh()
  }

  const login = async (id: AccountId): Promise<void> => {
    setSigningIn(id)
    try {
      const result = await window.galaxy.accounts.login(id)
      notify(result.message, result.ok ? 'info' : 'error')
      void refresh()
    } finally {
      setSigningIn(null)
    }
  }

  return (
    <Card>
      {ids.map((id) => {
        const off = acpOff
        const editor = acp?.editor(id)
        if (editor) return <div key={id} className="p-2">{editor}</div>
        const status = statuses?.find((s) => s.id === id)
        const config = settings.accounts[id] ?? { enabled: true, binaryPath: '' }
        const spec = AcpAgents.find((agent) => agent.ID === id)
        const custom = spec?.Custom === true
        const subscription = accountSubscription(id)
        const count = ACP_ACCOUNTS.includes(id) ? 0 : models.filter((m) => m.subscription === subscription).length
        const state = !status
          ? { text: 'Checking…', tone: 'text-subtle' }
          : !status.installed
            ? { text: 'CLI not found', tone: 'text-subtle' }
            : status.authenticated !== true && KEYLESS_ACCOUNTS.includes(id)
              ? { text: 'Free models only', tone: 'text-muted' }
              : status.authenticated === false
                ? { text: 'Not signed in', tone: 'text-warn' }
                : status.authenticated === true
                  ? { text: status.detail ?? 'Signed in', tone: 'text-ok' }
                  : { text: status.detail ?? 'Installed', tone: 'text-muted' }
        return (
          <div key={id} className={cn('px-3.5 py-3', off && 'opacity-50')}>
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <AccountIcon id={id} />
                  <span className="text-[12.5px] font-medium text-fg">{ACCOUNT_LABELS[id]}</span>
                  <span className={cn('text-[11.5px]', state.tone)}>{state.text}</span>
                  {status?.version && <span className="font-mono text-[11px] text-subtle">v{status.version}</span>}
                </div>
                <div className={cn('mt-0.5 text-[11.5px] leading-snug text-muted', custom && !spec?.Registry && 'truncate font-mono text-[11px] text-subtle')}>
                  {accountNote(id)} {count > 0 ? `${count} model${count === 1 ? '' : 's'} in the picker.` : ''}
                </div>
              </div>
              {status?.installed && status.authenticated !== true && canSignIn(id) && (
                <Button size="sm" disabled={off || signingIn !== null} onClick={() => void login(id)}>
                  {signingIn === id ? <Spinner size={12} /> : null} Sign in
                </Button>
              )}
              <IconButton
                label={custom ? 'Edit' : 'Set CLI path'}
                size="sm"
                active={editing === id}
                disabled={off}
                onClick={() => {
                  if (custom && acp) return acp.edit(id)
                  setEditing(editing === id ? null : id)
                  setPath(config.binaryPath)
                }}
              >
                <Pencil size={12.5} />
              </IconButton>
              {acp && (
                <IconButton label="Remove" size="sm" disabled={off} onClick={() => acp.remove(id)}>
                  <Trash2 size={12.5} />
                </IconButton>
              )}
              <Switch checked={config.enabled} disabled={off} onChange={(enabled) => void patchAccount(id, { enabled })} label={`Enable ${ACCOUNT_LABELS[id]}`} />
            </div>
            {editing === id && !off && (
              <div className="mt-2.5 flex gap-2">
                <TextInput
                  autoFocus
                  value={path}
                  onChange={(event) => setPath(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      void patchAccount(id, { binaryPath: path.trim() })
                      setEditing(null)
                    }
                  }}
                  placeholder={status?.binary ? tildify(status.binary, homeDir) : 'Path to the CLI, leave empty to search PATH'}
                  className="font-mono text-[12px]"
                />
                <Button
                  size="md"
                  onClick={() => {
                    void patchAccount(id, { binaryPath: path.trim() })
                    setEditing(null)
                  }}
                >
                  Save
                </Button>
              </div>
            )}
          </div>
        )
      })}
    </Card>
  )
}

function RefreshAccountsButton(): ReactNode {
  const loading = useStore((s) => s.accountsLoading)
  const refresh = useStore((s) => s.refreshAccounts)
  useEffect(() => {
    void refresh()
  }, [refresh])
  return (
    <Button size="sm" onClick={() => void refresh()} disabled={loading}>
      {loading ? <Spinner size={12} /> : <RefreshCw size={12} />} Check again
    </Button>
  )
}

/** The subscriptions Galaxy Code knows: Claude Code, Codex, and the agents in the ACP library. */
const SUBSCRIPTION_IDS: AccountId[] = ['claude', 'codex', ...AcpLibrary.map((entry) => entry.ID)]

/** Claude Code and Codex are removed by a flag; library agents by dropping their entry. Both come back from Add. */
const BUILT_IN_ACCOUNTS: AccountId[] = ['claude', 'codex']

function useAgentEditing(): {
  agents: AcpAgentConfig[]
  add(agent: AcpAgentConfig): void
  remove(id: string): void
} {
  const settings = useStore((s) => s.settings)
  const update = useStore((s) => s.updateSettings)
  const agents = settings.acpAgents ?? []
  return {
    agents,
    add: (agent) => void update({ acpAgents: [...agents, agent], accounts: { ...settings.accounts, [agent.id]: { enabled: true, binaryPath: '' } } }),
    remove: (id) => {
      // A built-in agent keeps its account settings, so adding it back restores its CLI path.
      if (BUILT_IN_ACCOUNTS.includes(id)) {
        void update({ removedAccounts: [...(settings.removedAccounts ?? []), id] })
        return
      }
      const accounts = { ...settings.accounts }
      delete accounts[id]
      void update({ acpAgents: agents.filter((a) => a.id !== id), accounts })
    }
  }
}

/**
 * Every agent in one list: Claude, Codex, Cursor, Antigravity, OpenCode and Grok first, then agents from the ACP
 * registry and custom commands, under the switch that turns them all on or off.
 */
function AgentsSection(): ReactNode {
  const settings = useStore((s) => s.settings)
  const update = useStore((s) => s.updateSettings)
  const enabled = settings.acpEnabled !== false
  const { agents, add, remove } = useAgentEditing()
  const [editing, setEditing] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [others, setOthers] = useState(false)
  /** The custom agent form, shown inside the Add agent modal. */
  const [custom, setCustom] = useState(false)
  const anchor = useRef<HTMLSpanElement>(null)
  const removedBuiltIns = BUILT_IN_ACCOUNTS.filter((id) => settings.removedAccounts?.includes(id))
  const subscriptions = SUBSCRIPTION_IDS.filter((id) => BUILT_IN_ACCOUNTS.includes(id) ? !removedBuiltIns.includes(id) : AcpAgents.some((agent) => agent.ID === id))
  const ids = [...subscriptions, ...AcpAgents.filter((agent) => !SUBSCRIPTION_IDS.includes(agent.ID)).map((agent) => agent.ID)]

  const takenBy = (id: string | null): string[] => [
    ...RESERVED_AGENT_NAMES,
    ...AcpAgents.filter((agent) => agent.ID !== id).map((agent) => agent.DisplayName.toLowerCase())
  ]

  const save = (agent: AcpAgentConfig): void => {
    if (agents.some((a) => a.id === agent.id)) void update({ acpAgents: agents.map((a) => (a.id === agent.id ? agent : a)) })
    else add(agent)
    setEditing(null)
  }

  return (
    <Section
      title="AI subscriptions"
      description="Coding agents you already pay for or sign in to, run with your own login. Add more from the ACP registry, or any agent that speaks ACP on stdio."
      action={
        <div className="flex gap-1.5">
          <RefreshAccountsButton />
          <span ref={anchor} className="inline-flex">
            <Button size="sm" disabled={!enabled || editing === 'new'} onClick={() => setMenuOpen(true)}>
              <Plus size={13} /> Add agent
            </Button>
          </span>
          {menuOpen && (
            <Modal onClose={() => { setMenuOpen(false); setOthers(false); setCustom(false) }} className="w-[420px]" backdrop="bg-black/20">
              <div className="flex max-h-[80vh] flex-col">
                <div className="px-5 pb-3 pt-5">
                  <div className="text-[14px] font-semibold text-fg">Add an agent</div>
                  <div className="mt-0.5 text-[12px] text-muted">Sign in with a subscription you already have.</div>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
                  {custom ? (
                    <CustomAcpEditor
                      initial={null}
                      taken={takenBy(null)}
                      onSave={(agent) => { save(agent); setMenuOpen(false); setOthers(false); setCustom(false) }}
                      onCancel={() => setCustom(false)}
                    />
                  ) : <>
                  <div className="grid grid-cols-3 gap-2.5">
                    {SUBSCRIPTION_IDS.map((id) => {
                      const entry = AcpLibrary.find((library) => library.ID === id)
                      const added = subscriptions.includes(id)
                      const name = ACCOUNT_LABELS[id] ?? entry?.DisplayName ?? id
                      return (
                        <button
                          key={id}
                          type="button"
                          disabled={added}
                          onClick={() => {
                            setMenuOpen(false)
                            setOthers(false)
                            if (BUILT_IN_ACCOUNTS.includes(id)) void update({ removedAccounts: (settings.removedAccounts ?? []).filter((removed) => removed !== id) })
                            else if (entry) add(libraryAcpAgent(entry))
                          }}
                          className={cn('relative flex flex-col items-center gap-2 rounded-xl border border-line bg-elev px-2 py-4 text-[12px] transition-colors', added ? 'opacity-45' : 'hover:bg-hover')}
                        >
                          <AccountIcon id={id} size={26} />
                          <span className="max-w-full truncate text-fg">{name}</span>
                          {added && <Check size={12} className="absolute right-2 top-2 text-muted" />}
                        </button>
                      )
                    })}
                  </div>
                  <button
                    type="button"
                    aria-expanded={others}
                    onClick={() => setOthers(!others)}
                    className="mt-3 flex h-8 w-full items-center justify-between rounded-lg px-2 text-[12.5px] text-muted transition-colors hover:bg-hover hover:text-fg"
                  >
                    <span>Others…</span>
                    <ChevronDown size={13} className={cn('transition-transform', others && 'rotate-180')} />
                  </button>
                  {others && (
                    <div className="activity-reveal mt-1 rounded-xl border border-line p-1">
                      <AcpAddMenu
                        onRegistry={(agent) => {
                          setMenuOpen(false)
                          setOthers(false)
                          add(agent)
                        }}
                        onCustom={() => setCustom(true)}
                      />
                    </div>
                  )}
                  </>}
                </div>
              </div>
            </Modal>
          )}
        </div>
      }
    >
      <Card className="mb-2.5">
        <RowItem label="Use AI subscriptions" hint="Turns every agent below on or off.">
          <Switch checked={enabled} onChange={(acpEnabled) => void update({ acpEnabled })} label="Use AI subscriptions" />
        </RowItem>
        <RowItem label="Show ACP options" hint="Show an agent's own options, such as its mode, in the message box. They stay hidden in the one-line box. Sign-in prompts always show.">
          <Switch checked={settings.showAcpOptions === true} onChange={(showAcpOptions) => void update({ showAcpOptions })} label="Show ACP options" />
        </RowItem>
      </Card>
      {editing === 'new' && (
        <div className="mb-2.5">
          <CustomAcpEditor initial={null} taken={takenBy(null)} onSave={save} onCancel={() => setEditing(null)} />
        </div>
      )}
      {ids.length > 0 ? (
        <AccountList
          ids={ids}
          off={!enabled}
          acp={{
            editor: (id) => {
              const agent = agents.find((a) => a.id === id)
              return editing === id && agent ? <CustomAcpEditor initial={agent} taken={takenBy(id)} onSave={save} onCancel={() => setEditing(null)} /> : null
            },
            edit: setEditing,
            remove
          }}
        />
      ) : (
        editing !== 'new' && <div className="rounded-xl border border-dashed border-line-strong px-4 py-8 text-center text-[12.5px] text-subtle">No agents yet.</div>
      )}
    </Section>
  )
}

/** The public ACP registry, then a custom command. */
function AcpAddMenu({ onRegistry, onCustom }: { onRegistry(agent: AcpAgentConfig): void; onCustom(): void }): ReactNode {
  const notify = useStore((s) => s.notify)
  const [registry, setRegistry] = useState<AcpRegistryAgent[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [installing, setInstalling] = useState<string | null>(null)

  useEffect(() => {
    window.galaxy.acp.registry().then(setRegistry, (err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [])

  // Names already in use, by an added agent, a library entry or Galaxy Code itself, cannot be added twice.
  const taken = new Set([...RESERVED_AGENT_NAMES, ...AcpAgents.map((agent) => agent.DisplayName.toLowerCase()), ...AcpLibrary.map((entry) => entry.DisplayName.toLowerCase())])
  const needle = query.trim().toLowerCase()
  const listed = (registry ?? []).filter((agent) => !taken.has(agent.name.toLowerCase()) && (!needle || `${agent.name} ${agent.description}`.toLowerCase().includes(needle)))

  const install = async (agent: AcpRegistryAgent): Promise<void> => {
    setInstalling(agent.id)
    try {
      onRegistry(await window.galaxy.acp.install(agent.id))
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setInstalling(null)
    }
  }

  return (
    <>
      <div className="px-2 pt-1 pb-1.5 text-[11px] font-medium text-subtle">ACP registry</div>
      <input
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search agents"
        className="mb-1 h-7 w-full rounded-md bg-inset px-2 text-[12px] placeholder:text-subtle"
      />
      <div className="max-h-[260px] overflow-y-auto">
        {error ? (
          <div className="px-2 py-2 text-[11.5px] text-danger">{error}</div>
        ) : !registry ? (
          <div className="flex items-center gap-2 px-2 py-2 text-[11.5px] text-subtle">
            <Spinner size={12} /> Loading the registry…
          </div>
        ) : listed.length === 0 ? (
          <div className="px-2 py-2 text-[11.5px] text-subtle">No agents to add.</div>
        ) : (
          listed.map((agent) => (
            <MenuItem
              key={agent.id}
              icon={installing === agent.id ? <Spinner size={12} /> : agent.icon ? <RegistryIcon src={agent.icon} size={13} /> : undefined}
              label={agent.name}
              hint={agent.distribution === 'binary' ? 'Download' : agent.distribution}
              disabled={installing !== null}
              onClick={() => void install(agent)}
            />
          ))
        )}
      </div>
      <MenuSeparator />
      <MenuItem icon={<Plus size={13} />} label="Custom agent…" disabled={installing !== null} onClick={onCustom} />
    </>
  )
}

function CustomAcpEditor({ initial, taken, onSave, onCancel }: { initial: AcpAgentConfig | null; taken: string[]; onSave(agent: AcpAgentConfig): void; onCancel(): void }): ReactNode {
  const [name, setName] = useState(initial?.name ?? '')
  const [command, setCommand] = useState(initial ? [initial.command, ...initial.args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a))].join(' ') : '')
  const [env, setEnv] = useState(Object.entries(initial?.env ?? {}).map(([k, v]) => `${k}=${v}`).join('\n'))
  const clash = taken.includes(name.trim().toLowerCase())
  const valid = name.trim() !== '' && !clash && splitArgs(command).length > 0

  const save = (): void => {
    const [bin, ...args] = splitArgs(command)
    onSave({ id: initial?.id ?? `acp_${Date.now().toString(36)}`, name: name.trim(), command: bin, args, env: parsePairs(env, /=/) })
  }

  return (
    <Card className="p-3.5">
      <label className="block">
        <span className="mb-1 block text-[11.5px] text-muted">Name</span>
        <TextInput autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Gemini CLI" />
        {clash && <span className="mt-1 block text-[11.5px] text-danger">Another agent already uses this name.</span>}
      </label>
      <label className="mt-2.5 block">
        <span className="mb-1 block text-[11.5px] text-muted">Command that starts the agent's ACP server on stdio</span>
        <TextInput value={command} onChange={(event) => setCommand(event.target.value)} placeholder="gemini --experimental-acp" className="font-mono text-[12px]" />
      </label>
      <label className="mt-2.5 block">
        <span className="mb-1 block text-[11.5px] text-muted">Environment variables, one KEY=value per line</span>
        <textarea
          value={env}
          onChange={(event) => setEnv(event.target.value)}
          rows={2}
          spellCheck={false}
          className="w-full resize-y rounded-md border border-line-strong bg-inset px-2.5 py-1.5 font-mono text-[12px] placeholder:text-subtle focus:border-fg/40"
          placeholder="API_KEY=..."
        />
      </label>
      <div className="mt-3 flex justify-end gap-1.5">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" size="sm" disabled={!valid} onClick={save}>
          {initial ? 'Save changes' : 'Add agent'}
        </Button>
      </div>
    </Card>
  )
}

// MCP

function splitArgs(line: string): string[] {
  const out: string[] = []
  const pattern = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(line))) out.push(match[1] !== undefined ? match[1].replace(/\\(.)/g, '$1') : (match[2] ?? match[3]))
  return out
}

function parsePairs(text: string, separator: RegExp): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const index = trimmed.search(separator)
    if (index <= 0) continue
    out[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim()
  }
  return out
}

function McpEditor({ initial, onSave, onCancel }: { initial: McpServerConfig | null; onSave(config: McpServerConfig): void; onCancel(): void }): ReactNode {
  const [name, setName] = useState(initial?.name ?? '')
  const [transport, setTransport] = useState<'stdio' | 'http'>(initial?.transport ?? 'stdio')
  const [command, setCommand] = useState(initial ? [initial.command ?? '', ...(initial.args ?? []).map((a) => (/\s/.test(a) ? JSON.stringify(a) : a))].join(' ').trim() : '')
  const [env, setEnv] = useState(Object.entries(initial?.env ?? {}).map(([k, v]) => `${k}=${v}`).join('\n'))
  const [url, setUrl] = useState(initial?.url ?? '')
  const [headers, setHeaders] = useState(Object.entries(initial?.headers ?? {}).map(([k, v]) => `${k}: ${v}`).join('\n'))
  const valid = name.trim() !== '' && (transport === 'stdio' ? command.trim() !== '' : /^https?:\/\//.test(url.trim()))

  const save = (): void => {
    const [bin, ...args] = splitArgs(command)
    onSave({
      id: initial?.id ?? `mcp_${Date.now().toString(36)}`,
      name: name.trim(),
      enabled: initial?.enabled ?? true,
      transport,
      ...(transport === 'stdio' ? { command: bin, args, env: parsePairs(env, /=/) } : { url: url.trim(), headers: parsePairs(headers, /:/) })
    })
  }

  return (
    <Card className="p-3.5">
      <div className="flex gap-2">
        <label className="block flex-1">
          <span className="mb-1 block text-[11.5px] text-muted">Name</span>
          <TextInput autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="github" />
        </label>
        <div>
          <span className="mb-1 block text-[11.5px] text-muted">Transport</span>
          <Segmented<'stdio' | 'http'> value={transport} onChange={setTransport} options={[{ value: 'stdio', label: 'Command' }, { value: 'http', label: 'HTTP' }]} />
        </div>
      </div>
      {transport === 'stdio' ? (
        <>
          <label className="mt-2.5 block">
            <span className="mb-1 block text-[11.5px] text-muted">Command</span>
            <TextInput value={command} onChange={(event) => setCommand(event.target.value)} placeholder="npx -y @modelcontextprotocol/server-filesystem ~/Documents" className="font-mono text-[12px]" />
          </label>
          <label className="mt-2.5 block">
            <span className="mb-1 block text-[11.5px] text-muted">Environment variables, one KEY=value per line</span>
            <textarea
              value={env}
              onChange={(event) => setEnv(event.target.value)}
              rows={2}
              spellCheck={false}
              className="w-full resize-y rounded-md border border-line-strong bg-inset px-2.5 py-1.5 font-mono text-[12px] placeholder:text-subtle focus:border-fg/40"
              placeholder="API_TOKEN=..."
            />
          </label>
        </>
      ) : (
        <>
          <label className="mt-2.5 block">
            <span className="mb-1 block text-[11.5px] text-muted">URL</span>
            <TextInput value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com/mcp" className="font-mono text-[12px]" />
          </label>
          <label className="mt-2.5 block">
            <span className="mb-1 block text-[11.5px] text-muted">Headers, one Name: value per line</span>
            <textarea
              value={headers}
              onChange={(event) => setHeaders(event.target.value)}
              rows={2}
              spellCheck={false}
              className="w-full resize-y rounded-md border border-line-strong bg-inset px-2.5 py-1.5 font-mono text-[12px] placeholder:text-subtle focus:border-fg/40"
              placeholder="Authorization: Bearer ..."
            />
          </label>
        </>
      )}
      <div className="mt-3 flex justify-end gap-1.5">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" size="sm" disabled={!valid} onClick={save}>
          {initial ? 'Save changes' : 'Add server'}
        </Button>
      </div>
    </Card>
  )
}

function McpSection(): ReactNode {
  const servers = useStore((s) => s.settings.mcpServers)
  const statuses = useStore((s) => s.mcp)
  const update = useStore((s) => s.updateSettings)
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)

  const save = (config: McpServerConfig): void => {
    const exists = servers.some((s) => s.id === config.id)
    void update({ mcpServers: exists ? servers.map((s) => (s.id === config.id ? config : s)) : [...servers, config] })
    setEditing(null)
  }

  return (
    <Section
      title="MCP servers"
      description="Connect tools and data through the Model Context Protocol."
      action={
        editing === null ? (
          <Button size="sm" onClick={() => setEditing('new')}>
            <Plus size={13} /> Add server
          </Button>
        ) : null
      }
    >
      {editing === 'new' && (
        <div className="mb-3">
          <McpEditor initial={null} onSave={save} onCancel={() => setEditing(null)} />
        </div>
      )}
      {servers.length === 0 && editing !== 'new' ? (
        <div className="rounded-xl border border-dashed border-line-strong px-4 py-8 text-center text-[12.5px] text-subtle">No MCP servers yet.</div>
      ) : (
        <div className="space-y-2">
          {servers.map((server) => {
            const status = statuses.find((s) => s.id === server.id)
            if (editing === server.id) return <McpEditor key={server.id} initial={server} onSave={save} onCancel={() => setEditing(null)} />
            const state = !server.enabled ? 'disabled' : (status?.state ?? 'connecting')
            return (
              <Card key={server.id}>
                <div className="flex items-center gap-3 px-3.5 py-2.5">
                  <span
                    className={cn(
                      'h-[7px] w-[7px] shrink-0 rounded-full',
                      state === 'ready' ? 'bg-ok' : state === 'error' ? 'bg-danger' : state === 'connecting' ? 'bg-warn' : 'bg-line-strong'
                    )}
                  />
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setExpanded(expanded === server.id ? null : server.id)}>
                    <div className="flex items-center gap-2">
                      <span className="text-[12.5px] font-medium text-fg">{server.name}</span>
                      <span className="text-[11.5px] text-muted">
                        {state === 'ready' ? `${status?.tools.length ?? 0} tools` : state === 'error' ? 'Failed to connect' : state === 'connecting' ? 'Connecting…' : 'Off'}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-subtle">
                      {server.transport === 'stdio' ? [server.command, ...(server.args ?? [])].join(' ') : server.url}
                    </div>
                  </button>
                  {server.enabled && (
                    <IconButton label="Reconnect" size="sm" onClick={() => void window.galaxy.mcp.reconnect(server.id)}>
                      <RefreshCw size={12.5} />
                    </IconButton>
                  )}
                  <IconButton label="Edit" size="sm" onClick={() => setEditing(server.id)}>
                    <Pencil size={12.5} />
                  </IconButton>
                  <IconButton label="Remove" size="sm" onClick={() => void update({ mcpServers: servers.filter((s) => s.id !== server.id) })}>
                    <Trash2 size={12.5} />
                  </IconButton>
                  <Switch
                    checked={server.enabled}
                    onChange={(enabled) => void update({ mcpServers: servers.map((s) => (s.id === server.id ? { ...s, enabled } : s)) })}
                    label={`Enable ${server.name}`}
                  />
                </div>
                {state === 'error' && status?.error && <div className="selectable px-3.5 py-2 font-mono text-[11.5px] text-danger">{status.error}</div>}
                {expanded === server.id && status && status.tools.length > 0 && (
                  <div className="space-y-1.5 px-3.5 py-2.5">
                    {status.tools.map((tool) => (
                      <div key={tool.name} className="text-[12px]">
                        <span className="font-mono text-fg">{tool.name}</span>
                        {tool.description && <span className="ml-2 text-muted">{tool.description.split('\n')[0].slice(0, 140)}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            )
          })}
        </div>
      )}
    </Section>
  )
}

// Skills

/** Reads a skill in place; its frontmatter only repeats the name and description in the header. */
function SkillViewer({ skill, onClose, onEdit }: { skill: SkillInfo; onClose(): void; onEdit?: () => void }): ReactNode {
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    void window.galaxy.files.read(skill.path).then((view) => {
      if (view.kind === 'text') setText((view.content ?? '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, ''))
      else setError('This skill could not be read.')
    }).catch((err: unknown) => setError(cleanError(err)))
  }, [skill.path])
  return (
    <Modal onClose={onClose} className="flex h-[80vh] w-[720px] max-w-full flex-col">
      <div role="dialog" aria-label={skill.name} className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-start gap-3 border-b border-line px-5 py-3.5">
          {(skill.iconLarge ?? skill.icon) && <img src={skill.iconLarge ?? skill.icon} alt="" className="mt-0.5 h-5 w-5 shrink-0" />}
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-semibold text-fg">{skill.displayName ?? skill.name}</div>
            {skill.description && <div className="mt-0.5 text-[12px] leading-snug text-muted">{skill.description}</div>}
          </div>
          {onEdit && (
            <IconButton label="Open in editor" onClick={onEdit}>
              <Pencil size={13.5} />
            </IconButton>
          )}
          <IconButton label="Close" onClick={onClose}>
            <X size={15} />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error ? <div className="text-[12.5px] text-danger">{error}</div>
            : text === null ? <div className="flex justify-center py-10"><Spinner size={16} className="text-subtle" /></div>
            : <Markdown text={text} root={skill.path.replace(/[/\\][^/\\]*$/, '')} html />}
        </div>
      </div>
    </Modal>
  )
}

function MemoryEditor({ path, onClose }: { path: string; onClose(): void }): ReactNode {
  const [text, setText] = useState<string | null>(null)
  const [saved, setSaved] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const dirty = text !== null && text !== saved
  useEffect(() => {
    // A memory the agent has not written yet opens empty.
    void window.galaxy.files.read(path).then((view) => {
      const content = view.kind === 'text' ? view.content ?? '' : ''
      setText(content)
      setSaved(content)
    }).catch((err: unknown) => setError(cleanError(err)))
  }, [path])
  const save = async (value = text): Promise<void> => {
    if (value === null) return
    setSaving(true)
    setError('')
    try {
      await window.galaxy.files.write(path, value)
      onClose()
    } catch (err) {
      setError(cleanError(err))
      setSaving(false)
    }
  }
  return (
    // Unsaved edits stay until Cancel or Save, so a stray click or Escape cannot lose them.
    <Modal onClose={dirty ? () => {} : onClose} className="flex h-[80vh] w-[720px] max-w-full flex-col">
      <div role="dialog" aria-label="Memory" className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0 flex-1 truncate text-[14px] font-semibold text-fg">Memory</div>
          <IconButton label="Close" disabled={dirty} onClick={onClose}>
            <X size={15} />
          </IconButton>
        </div>
        {text === null ? (
          <div className="flex flex-1 justify-center py-10">{error ? null : <Spinner size={16} className="text-subtle" />}</div>
        ) : (
          <LiveMarkdown initial={saved} onChange={setText} onSave={(value) => void save(value)} />
        )}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-5 py-3">
          {error && <span className="mr-auto min-w-0 truncate text-[12px] text-danger">{error}</span>}
          <Button size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="primary" size="sm" disabled={!dirty || saving} onClick={() => void save()}>
            {saving ? <Spinner size={12} /> : null} Save
          </Button>
        </div>
      </div>
    </Modal>
  )
}

function SkillsSection(): ReactNode {
  const homeDir = useStore((s) => s.homeDir)
  const projects = useStore((s) => s.projects)
  const activeProjectId = useStore((s) => (s.activeChatId ? (s.chats[s.activeChatId]?.projectId ?? null) : s.draft.projectId))
  const openFile = useStore((s) => s.openFile)
  const [projectId, setProjectId] = useState<string | null>(activeProjectId)
  const [skills, setSkills] = useState<SkillInfo[] | null>(null)
  const [viewing, setViewing] = useState<SkillInfo | null>(null)
  const [editingMemory, setEditingMemory] = useState(false)
  const project = projects.find((p) => p.id === projectId) ?? null

  const load = useCallback(() => {
    void window.galaxy.skills.list(projectId).then(setSkills)
  }, [projectId])
  useEffect(load, [load])

  const skillCreator = skills?.find((skill) => skill.name === 'skill-creator')
  const memoryFile = `${homeDir}/.galaxy/MEMORY.md`
  const grouped = useMemo(
    () => ({ project: (skills ?? []).filter((s) => s.scope === 'project'), user: (skills ?? []).filter((s) => s.scope === 'user'), builtin: (skills ?? []).filter((s) => s.scope === 'builtin') }),
    [skills]
  )

  const list = (items: SkillInfo[]): ReactNode =>
    items.length === 0 ? (
      <div className="px-3.5 py-3 text-[12px] text-subtle">None found.</div>
    ) : (
      items.map((skill) => (
        <button
          key={skill.path}
          type="button"
          className="flex w-full items-start gap-3 px-3.5 py-2.5 text-left"
          onClick={() => setViewing(skill)}
        >
          {skill.iconLarge ?? skill.icon ? <img src={skill.iconLarge ?? skill.icon} alt="" className="mt-[2px] h-4 w-4 shrink-0" /> : <Box size={13.5} className="mt-[2px] shrink-0 text-muted" />}
          <span className="min-w-0 flex-1">
            <span className="block text-[12.5px] text-fg">{skill.displayName ?? skill.name}</span>
            {(skill.shortDescription ?? skill.description) && <span className="block text-[11.5px] leading-snug text-muted">{skill.shortDescription ?? skill.description}</span>}
          </span>
        </button>
      ))
    )

  return (
    <>
      {editingMemory && <MemoryEditor path={memoryFile} onClose={() => setEditingMemory(false)} />}
      {viewing && (
        <SkillViewer
          skill={viewing}
          onClose={() => setViewing(null)}
          onEdit={viewing.scope === 'builtin' ? undefined : () => {
            openFile(viewing.path)
            useStore.setState({ settingsOpen: null })
          }}
        />
      )}
      <Section
        title="Skills"
        description="Instructions the agent reads when a task calls for them."
        action={
          <div className="flex items-center gap-1.5">
            {projects.length > 0 && (
              <Select
                label="Project"
                value={projectId ?? ''}
                onChange={(value) => setProjectId(value || null)}
                className="max-w-[160px]"
                options={[{ value: '', label: 'No project' }, ...projects.map((p) => ({ value: p.id, label: p.name }))]}
              />
            )}
            <IconButton
              label="Create a skill"
              disabled={!skillCreator}
              onClick={() => {
                if (!skillCreator) return
                useStore.getState().queueMention({ kind: 'skill', skill: skillCreator, text: 'Help me create a skill' })
                useStore.setState({ settingsOpen: null })
              }}
            >
              <Plus size={15} />
            </IconButton>
          </div>
        }
      >
        <div className="space-y-3">
          <div>
            <div className="mb-1 flex items-center justify-between px-1">
              <span className="font-mono text-[11px] text-subtle">~/.galaxy/skills</span>
              <button type="button" className="text-[11.5px] text-link hover:underline" onClick={() => void window.galaxy.skills.openFolder('user', null)}>
                Open folder
              </button>
            </div>
            <Card>{list(grouped.user)}</Card>
          </div>
          {project && (
            <div>
              <div className="mb-1 flex items-center justify-between px-1">
                <span className="font-mono text-[11px] text-subtle">{project.name}/.galaxy/skills</span>
                <button type="button" className="text-[11.5px] text-link hover:underline" onClick={() => void window.galaxy.skills.openFolder('project', project.id)}>
                  Open folder
                </button>
              </div>
              <Card>{list(grouped.project)}</Card>
            </div>
          )}
          {grouped.builtin.length > 0 && (
            <div>
              <div className="mb-1 px-1 text-[11px] text-subtle">Built-in</div>
              <Card>{list(grouped.builtin)}</Card>
            </div>
          )}
        </div>
      </Section>
      <Section title="Memory" description="Notes the agent keeps between chats.">
        <Card>
          <RowItem label="Memory" hint={<span className="font-mono">{tildify(memoryFile, homeDir)}</span>}>
            <Button size="sm" onClick={() => setEditingMemory(true)}>
              Open
            </Button>
          </RowItem>
        </Card>
      </Section>
    </>
  )
}

// Browser

function BrowserSection(): ReactNode {
  const settings = useStore((s) => s.settings)
  const update = useStore((s) => s.updateSettings)
  const notify = useStore((s) => s.notify)
  const [clearing, setClearing] = useState<BrowserDataKind | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [chromeBusy, setChromeBusy] = useState<'open' | 'clear' | null>(null)
  const [confirmingChrome, setConfirmingChrome] = useState(false)

  const runChrome = async (task: 'open' | 'clear'): Promise<void> => {
    setConfirmingChrome(false)
    setChromeBusy(task)
    try {
      if (task === 'open') await window.galaxy.browser.openChrome()
      else {
        await window.galaxy.browser.clearChromeData()
        notify('Chrome profile data cleared')
      }
    } catch (err) {
      notify(cleanError(err), 'error')
    } finally {
      setChromeBusy(null)
    }
  }

  const clear = async (kind: BrowserDataKind): Promise<void> => {
    setConfirming(false)
    setClearing(kind)
    try {
      await window.galaxy.browser.clearData(kind)
      notify(kind === 'cache' ? 'Browser cache cleared' : 'Cookies and site data cleared')
    } catch (err) {
      notify(cleanError(err), 'error')
    } finally {
      setClearing(null)
    }
  }

  return (
    <>
      <Card className="mb-8">
        <RowItem label="Browser Automation" hint={!settings.browserAgentControl ? 'Agents cannot use a browser' : settings.browserChromeControl ? 'Connected to Browser Tab and Google Chrome' : 'Connected to Browser Tab'}>
          <Select<'off' | 'tab' | 'chrome'>
            label="Browser Automation"
            value={!settings.browserAgentControl ? 'off' : settings.browserChromeControl ? 'chrome' : 'tab'}
            onChange={(value) => void update({ browserAgentControl: value !== 'off', browserChromeControl: value === 'chrome' })}
            options={[
              { value: 'tab', label: 'Browser Tab' },
              { value: 'chrome', label: 'Browser Tab and Chrome' },
              { value: 'off', label: 'Off' }
            ]}
          />
        </RowItem>
        <RowItem label="Open Local Links in Galaxy Code Browser" hint="Automatically open localhost links in the Browser Tab">
          <Switch checked={settings.browserOpenLocalLinks !== false} onChange={(browserOpenLocalLinks) => void update({ browserOpenLocalLinks })} label="Open Local Links in Galaxy Code Browser" />
        </RowItem>
        <RowItem label="Open Web Links in Galaxy Code Browser" hint="Automatically open http and https links in the Browser Tab">
          <Switch checked={settings.browserOpenLinks !== 'default'} onChange={(on) => void update({ browserOpenLinks: on ? 'built-in' : 'default' })} label="Open Web Links in Galaxy Code Browser" />
        </RowItem>
      </Card>
      <Section title="Browsing">
        <Card>
          <RowItem label="Search engine" hint="Answers address bar text that is not a URL.">
            <Select<BrowserSearchEngine>
              label="Search engine"
              value={settings.browserSearchEngine}
              onChange={(browserSearchEngine) => void update({ browserSearchEngine })}
              options={[
                { value: 'duckduckgo', label: 'DuckDuckGo' },
                { value: 'google', label: 'Google' },
                { value: 'bing', label: 'Bing' },
                { value: 'brave', label: 'Brave Search' }
              ]}
            />
          </RowItem>
          <RowItem label="Block pop-ups" hint="Links that open in a new tab still work. Some sign-in pages need pop-ups.">
            <Switch checked={settings.browserBlockPopups} onChange={(browserBlockPopups) => void update({ browserBlockPopups })} label="Block pop-ups" />
          </RowItem>
          <RowItem label="Save screenshots" hint="After each browser action, keep a PNG with the cursor and glow in the chat's artifacts folder.">
            <Switch checked={settings.saveBrowserScreenshots !== false} onChange={(saveBrowserScreenshots) => void update({ saveBrowserScreenshots })} label="Save screenshots" />
          </RowItem>
        </Card>
      </Section>
      <Section title="Google Chrome" description="Agents use a separate Chrome profile. Your own tabs, bookmarks and sign-ins are not in it.">
        <Card>
          <RowItem label="Agent profile" hint="Open it to sign in to sites before a task. Sign-ins stay for later tasks.">
            <Button size="sm" disabled={chromeBusy !== null} onClick={() => void runChrome('open')}>
              {chromeBusy === 'open' ? <Spinner size={12} /> : 'Open Chrome'}
            </Button>
          </RowItem>
          <RowItem label="Profile data" hint="Closes the agent's Chrome and removes its sign-ins, history and site data.">
            <Button size="sm" variant="danger" disabled={chromeBusy !== null} onClick={() => setConfirmingChrome(true)}>
              {chromeBusy === 'clear' ? <Spinner size={12} /> : 'Clear'}
            </Button>
          </RowItem>
        </Card>
      </Section>
      <Section title="Site data" description="Stored only in the built-in browser. Your default browser is not affected.">
        <Card>
          <RowItem label="Cache" hint="Saved copies of pages and images.">
            <Button size="sm" disabled={clearing !== null} onClick={() => void clear('cache')}>
              {clearing === 'cache' ? <Spinner size={12} /> : 'Clear'}
            </Button>
          </RowItem>
          <RowItem label="Cookies and site data" hint="Signs you out of sites in the built-in browser.">
            <Button size="sm" variant="danger" disabled={clearing !== null} onClick={() => setConfirming(true)}>
              {clearing === 'site-data' ? <Spinner size={12} /> : 'Clear'}
            </Button>
          </RowItem>
        </Card>
      </Section>
      {confirmingChrome && (
        <Modal onClose={() => setConfirmingChrome(false)} className="w-[400px] max-w-full p-5">
          <div role="dialog" aria-label="Clear Chrome profile data">
            <div className="text-[14px] font-semibold text-fg">Clear Chrome profile data?</div>
            <div className="mt-1.5 text-[12.5px] leading-relaxed text-muted">This closes the agent's Chrome, stopping any task that is using it, and deletes its sign-ins, history and site data. Your own Chrome profile is not affected.</div>
            <div className="mt-5 flex justify-end gap-2">
              <Button size="sm" onClick={() => setConfirmingChrome(false)}>Cancel</Button>
              <Button variant="danger" size="sm" autoFocus onClick={() => void runChrome('clear')}>Clear</Button>
            </div>
          </div>
        </Modal>
      )}
      {confirming && (
        <Modal onClose={() => setConfirming(false)} className="w-[400px] max-w-full p-5">
          <div role="dialog" aria-label="Clear cookies and site data">
            <div className="text-[14px] font-semibold text-fg">Clear cookies and site data?</div>
            <div className="mt-1.5 text-[12.5px] leading-relaxed text-muted">This signs you out of every site in the built-in browser and removes what those sites stored.</div>
            <div className="mt-5 flex justify-end gap-2">
              <Button size="sm" onClick={() => setConfirming(false)}>Cancel</Button>
              <Button variant="danger" size="sm" autoFocus onClick={() => void clear('site-data')}>Clear</Button>
            </div>
          </div>
        </Modal>
      )}
      <NetworkSection />
    </>
  )
}

function NetworkSection(): ReactNode {
  const notify = useStore((s) => s.notify)
  const [showDomains, setShowDomains] = useState(false)
  const [results, setResults] = useState<{ host: string; ok: boolean; ms: number; error?: string }[] | null>(null)
  const [running, setRunning] = useState(false)
  const diagnose = async (): Promise<void> => {
    setRunning(true)
    try { setResults(await window.galaxy.browser.diagnose()) } catch (err) { notify(cleanError(err), 'error') } finally { setRunning(false) }
  }
  return (
    <Section title="Network">
      <Card>
        <RowItem label="Required Domains" hint="These domains must be accessible for Galaxy Code to function. Add them to your firewall or proxy allowlist.">
          <Button size="sm" variant="ghost" onClick={() => { void navigator.clipboard.writeText(REQUIRED_DOMAINS.join('\n')); notify('Domains copied') }}>Copy Domains</Button>
          <Button size="sm" variant="ghost" onClick={() => setShowDomains(!showDomains)}>{showDomains ? 'Hide' : 'Show'}</Button>
        </RowItem>
        {showDomains && <div className="selectable px-3 py-2.5 font-mono text-[12px] leading-relaxed text-muted">{REQUIRED_DOMAINS.map((host) => <div key={host}>{host}</div>)}</div>}
        <RowItem label="Network Diagnostics" hint="Check network connectivity to all Galaxy Code services">
          <Button size="sm" variant="ghost" disabled={running} onClick={() => void diagnose()}>{running ? <Spinner size={12} /> : 'Run Diagnostic'}</Button>
        </RowItem>
        {results && <div className="px-3 py-2.5 text-[12.5px]">{results.map((result) => (
          <div key={result.host} className="flex h-6 items-center gap-2">
            <span className={cn('h-2 w-2 shrink-0 rounded-full', result.ok ? 'bg-[#22a55b]' : 'bg-[#e5484d]')} />
            <span className="font-mono text-fg">{result.host}</span>
            <span className="ml-auto truncate text-muted" title={result.error}>{result.ok ? `${result.ms} ms` : result.error ?? 'Failed'}</span>
          </div>
        ))}</div>}
      </Card>
    </Section>
  )
}

// Computer Use

const KEY_SYMBOLS: Record<string, string> = { CommandOrControl: '⌘', Command: '⌘', Control: '⌃', Alt: '⌥', Shift: '⇧' }

/** Reads one key combination for an Electron accelerator. A combination needs a modifier, or it would take over typing. */
function ShortcutField({ value, onChange }: { value: string; onChange: (accelerator: string) => void }): ReactNode {
  const [recording, setRecording] = useState(false)

  useEffect(() => {
    if (!recording) return
    const onKey = (event: KeyboardEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') { setRecording(false); return }
      // The code, because Shift turns the 7 key into &, which is not what the accelerator means.
      const key = /^Key[A-Z]$/.test(event.code) ? event.code.slice(3) : /^Digit\d$/.test(event.code) ? event.code.slice(5) : /^F\d+$/.test(event.code) ? event.code : event.code === 'Space' ? 'Space' : null
      const modifiers = [event.metaKey && 'CommandOrControl', event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift'].filter((name): name is string => !!name)
      if (!key || !modifiers.length) return
      setRecording(false)
      onChange([...modifiers, key].join('+'))
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recording, onChange])

  return (
    <Button size="sm" onClick={() => setRecording(!recording)}>
      {recording ? 'Press keys…' : value.split('+').map((part) => KEY_SYMBOLS[part] ?? part).join('')}
    </Button>
  )
}

/** Deletes every chat after a confirmation. Going through the normal delete stops running work and cleans up each chat. */
function DeleteAllChats(): ReactNode {
  const count = useStore((s) => Object.values(s.chats).filter((chat) => !chat.side).length)
  const [confirming, setConfirming] = useState(false)
  const removeAll = (): void => {
    setConfirming(false)
    for (const chat of Object.values(useStore.getState().chats)) void window.galaxy.chats.remove(chat.id)
  }
  return (
    <Section title="Chats" description="Projects and files on disk are kept.">
      <Card>
        <RowItem label="Delete all chats" hint={`${count} chat${count === 1 ? '' : 's'} on this computer.`}>
          <Button variant="danger" size="sm" disabled={count === 0} onClick={() => setConfirming(true)}>Delete all</Button>
        </RowItem>
      </Card>
      {confirming && (
        <Modal onClose={() => setConfirming(false)} className="w-[400px] max-w-full p-5">
          <div className="text-[14px] font-semibold text-fg">Delete all chats?</div>
          <div className="mt-1.5 text-[12.5px] leading-relaxed text-muted">All {count} chats will be deleted and any work still running will stop. This can't be undone.</div>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" size="sm" autoFocus onClick={() => setConfirming(false)}>Cancel</Button>
            <Button variant="danger" size="sm" onClick={removeAll}>Delete all</Button>
          </div>
        </Modal>
      )}
    </Section>
  )
}

function AppContextSection(): ReactNode {
  const settings = useStore((s) => s.settings)
  const update = useStore((s) => s.updateSettings)
  return (
    <Section title="App Context" description="Attach the app you are in to your message: a screenshot of its window and its accessibility tree.">
      <Card>
        <RowItem label="App Context" hint="Works from any app. It needs the permissions in Computer Use.">
          <Switch checked={settings.appContext} onChange={(appContext) => void update({ appContext })} label="App Context" />
        </RowItem>
        {settings.appContext && (
          <RowItem label="Shortcut" hint="Click, then press the keys.">
            <ShortcutField value={settings.appContextShortcut} onChange={(appContextShortcut) => void update({ appContextShortcut })} />
          </RowItem>
        )}
      </Card>
    </Section>
  )
}

function ComputerSection(): ReactNode {
  const settings = useStore((s) => s.settings)
  const update = useStore((s) => s.updateSettings)
  const notify = useStore((s) => s.notify)
  const [permissions, setPermissions] = useState<ComputerPermissions | null>(null)

  // Permissions change in System Settings, so look again when the user comes back.
  useEffect(() => {
    const refresh = (): void => void window.galaxy.computer.permissions().then(setPermissions).catch(() => {})
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])

  const permissionRow = (kind: ComputerPermission, label: string, hint: string): ReactNode => (
    <RowItem label={label} hint={hint}>
      {permissions?.[kind] ? (
        <span className="flex shrink-0 items-center gap-1 text-[12px] text-muted">
          <Check size={13} />
          Granted
        </span>
      ) : (
        <Button size="sm" onClick={() => void window.galaxy.computer.requestPermission(kind).catch((err) => notify(cleanError(err), 'error'))}>
          Open Settings
        </Button>
      )}
    </RowItem>
  )

  return (
    <>
      <Section title="Agents" description="Agents work in other apps in the background with a cursor of their own. To draw or drag they ask you first, then have the whole screen until the turn ends. Press Esc to take it back.">
        <Card>
          <RowItem label="Computer control" hint="Each chat asks first, unless it runs with Full Access. Stop the chat to stop the agent.">
            <Switch checked={settings.computerUse} onChange={(computerUse) => void update({ computerUse })} label="Computer control" />
          </RowItem>
          {settings.computerUse && (
            <RowItem label="Default control mode" hint="Full screen asks for full access when an agent starts on the computer.">
              <Segmented<ComputerMode>
                value={settings.computerMode}
                onChange={(computerMode) => void update({ computerMode })}
                options={[
                  { value: 'background', label: 'Background' },
                  { value: 'full', label: 'Full screen' }
                ]}
              />
            </RowItem>
          )}
          <RowItem label="Image format" hint="How window pictures and screenshots are captured. PNG keeps rounded corners transparent; JPEG is much lighter but shows them black. Applies to newly opened views.">
            <Segmented<ComputerImageFormat>
              value={settings.computerImageFormat}
              onChange={(computerImageFormat) => void update({ computerImageFormat })}
              options={[
                { value: 'png', label: 'PNG' },
                { value: 'jpeg', label: 'JPEG' }
              ]}
            />
          </RowItem>
        </Card>
      </Section>
      <Section title="macOS permissions" description="You may need to restart Galaxy Code after granting these.">
        <Card>
          {permissionRow('accessibility', 'Accessibility', 'Sends clicks and keys to apps.')}
          {permissionRow('screen', 'Screen Recording', 'Captures app windows.')}
        </Card>
      </Section>
    </>
  )
}

export function SettingsPage(): ReactNode {
  const section = useStore((s) => s.settingsOpen)
  const platform = useStore((s) => s.platform)
  const savedWidth = useStore((s) => s.settings.sidebarWidth)
  const updateSettings = useStore((s) => s.updateSettings)
  const [width, setWidth] = useState(savedWidth)
  const [query, setQuery] = useState('')
  useEffect(() => setWidth(savedWidth), [savedWidth])
  const close = useCallback(() => useStore.setState({ settingsOpen: null }), [])
  useEffect(() => {
    if (!section) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !document.querySelector('[role="dialog"], [role="alertdialog"]')) close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [section, close])
  if (!section) return null
  return (
    // No background of its own: the app behind hides, so the window's see-through tint carries through here too.
    <div className="fixed inset-0 z-30 flex text-fg">
      <nav className="settings-nav sidebar-surface flex shrink-0 flex-col gap-0.5 px-2.5 pb-3" style={{ width }}>
        <div className={cn('drag h-[46px] shrink-0', platform === 'darwin' && 'ml-[74px]')} />
        <button
          type="button"
          onClick={close}
          className="no-drag mb-1.5 flex h-[30px] items-center gap-2.5 rounded-lg px-2 text-left text-[13px] text-muted transition-colors hover:bg-hover hover:text-fg"
        >
          <span className="flex w-4 shrink-0 justify-center"><ArrowLeft size={14} /></span>
          Back
        </button>
        <label className="no-drag mb-3 flex h-[30px] items-center gap-2.5 rounded-lg border border-line bg-elev px-[7px] text-muted">
          <span className="flex w-4 shrink-0 justify-center"><Search size={14} /></span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search Settings" aria-label="Search Settings" className="min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-subtle" />
        </label>
        {SECTIONS.filter((entry) => entry.label.toLowerCase().includes(query.trim().toLowerCase())).map((entry) => {
          const Icon = entry.icon
          return (
            <Fragment key={entry.id}>
              {entry.dividerBefore && !query && <div className="h-3 shrink-0" />}
              <button
                type="button"
                onClick={() => useStore.setState({ settingsOpen: entry.id })}
                className={cn(
                  'flex h-[30px] items-center gap-2.5 rounded-lg px-2 text-left text-[13px] transition-colors',
                  section === entry.id ? 'bg-active text-fg' : 'text-fg/80 hover:bg-hover hover:text-fg'
                )}
              >
                <span className="flex w-4 shrink-0 justify-center"><Icon size={14} /></span>
                <span className="min-w-0 truncate">{entry.label}</span>
                {entry.beta && <BetaBadge />}
              </button>
            </Fragment>
          )
        })}
      </nav>
      <Resizer gutter={width} width={width} min={SIDEBAR_MIN_WIDTH} max={SIDEBAR_MAX_WIDTH} direction={1} onChange={setWidth} onCommit={(next) => void updateSettings({ sidebarWidth: Math.round(next) })} />
      <main className="settings-surface min-w-0 flex-1 overflow-hidden">
        <div className="h-full overflow-y-auto">
          <div className="mx-auto w-full max-w-[700px] px-8 pb-12 pt-12">
            <h2 className="mb-4 flex items-center gap-2 px-2 text-[17px] font-medium text-fg">
              {SECTIONS.find((entry) => entry.id === section)?.label}
              {SECTIONS.find((entry) => entry.id === section)?.beta && <BetaBadge />}
            </h2>
            {section === 'general' && <><GeneralSection /><DeleteAllChats /></>}
            {section === 'models' && <ModelsSection />}
            {section === 'providers' && <ProvidersSection />}
            {section === 'subscriptions' && (
              <>
                <AgentsSection />
              </>
            )}
            {section === 'usage' && <UsageSection />}
            {section === 'customize' && (
              <>
                <McpSection />
                <SkillsSection />
              </>
            )}
            {section === 'browser' && <BrowserSection />}
            {section === 'ai' && <AiFeaturesSection />}
            {section === 'computer' && <ComputerSection />}
            {section === 'appContext' && <AppContextSection />}
          </div>
        </div>
      </main>
    </div>
  )
}

export { cleanError }

function AiFeaturesSection(): ReactNode {
  const settings = useStore((s) => s.settings)
  const update = useStore((s) => s.updateSettings)
  const completionModels = usableUtilityModels(CompletionModel, settings.accounts, unavailableAccounts(settings))
  const inlineModels = usableUtilityModels(InlineModel, settings.accounts, unavailableAccounts(settings))
  const [ignored, setIgnored] = useState(settings.tabIgnoredFiles ?? '')
  useEffect(() => setIgnored(settings.tabIgnoredFiles ?? ''), [settings.tabIgnoredFiles])
  const tab = settings.tabCompletion !== false
  return (
    <>
      <Section title="Tab">
        <Card>
          <RowItem label="Galaxy Code Tab" hint="Context-aware, multi-line suggestions around your cursor based on recent edits">
            <Switch checked={tab} onChange={(tabCompletion) => void update({ tabCompletion })} label="Galaxy Code Tab" />
          </RowItem>
          <RowItem label="Partial Accepts" hint="Accept the next word of a suggestion via ⌘→">
            <Switch checked={settings.tabPartialAccepts === true} disabled={!tab} onChange={(tabPartialAccepts) => void update({ tabPartialAccepts })} label="Partial Accepts" />
          </RowItem>
          <RowItem label="Suggestions While Commenting" hint="Allow Tab to trigger while in a comment region">
            <Switch checked={settings.tabInComments !== false} disabled={!tab} onChange={(tabInComments) => void update({ tabInComments })} label="Suggestions While Commenting" />
          </RowItem>
          <RowItem label="Whitespace-Only Suggestions" hint="Suggest edits like new lines and indentation that modify whitespace only">
            <Switch checked={settings.tabWhitespaceOnly === true} disabled={!tab} onChange={(tabWhitespaceOnly) => void update({ tabWhitespaceOnly })} label="Whitespace-Only Suggestions" />
          </RowItem>
          <RowItem label="Imports" hint="Automatically import necessary modules for TypeScript">
            <Switch checked={settings.tabImports !== false} disabled={!tab} onChange={(tabImports) => void update({ tabImports })} label="Imports" />
          </RowItem>
          <RowItem label={<span className="flex items-center gap-1.5">Auto Import for Python <BetaBadge /></span>} hint="Enable auto import for Python. This is a beta feature.">
            <Switch checked={settings.tabPythonImports === true} disabled={!tab} onChange={(tabPythonImports) => void update({ tabPythonImports })} label="Auto Import for Python" />
          </RowItem>
          <RowItem label="Ignored Files" hint="Glob patterns for files where Galaxy Code Tab will not suggest">
            <input
              value={ignored}
              onChange={(event) => setIgnored(event.target.value)}
              onBlur={() => { if (ignored !== (settings.tabIgnoredFiles ?? '')) void update({ tabIgnoredFiles: ignored }) }}
              placeholder="e.g., *.md, **/generated/**"
              aria-label="Ignored Files"
              className="h-7 w-[180px] rounded-md border border-line bg-elev px-2 text-[12px] text-fg outline-none placeholder:text-subtle focus:border-line-strong"
            />
          </RowItem>
          <RowItem label="Tab Model" hint="Writes tab suggestions">
            <Select
              label="Tab Model"
              value={completionModels.some((m) => m.ID === settings.completionModelId) ? (settings.completionModelId as string) : completionModels[0].ID}
              onChange={(value) => void update({ completionModelId: value })}
              options={completionModels.map((model) => ({ value: model.ID, label: utilityModelLabel(model) }))}
            />
          </RowItem>
        </Card>
      </Section>
      <Section title="Inline Edit">
        <Card>
          <RowItem label="Inline Edit Model" hint="Used by Ctrl+I in the editor">
            <Select
              label="Inline Edit Model"
              value={inlineModels.some((m) => m.ID === settings.inlineModelId) ? (settings.inlineModelId as string) : inlineModels[0].ID}
              onChange={(value) => void update({ inlineModelId: value })}
              options={inlineModels.map((model) => ({ value: model.ID, label: utilityModelLabel(model) }))}
            />
          </RowItem>
        </Card>
      </Section>
    </>
  )
}
