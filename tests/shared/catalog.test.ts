import { describe, expect, it } from 'vitest'
import { AUTO_STOP_IDS, autoRouterOf, byokProvider, directModelId, isAutoId, needsCredits, routableModelName } from '@shared/catalog'
import type { SecretState } from '@shared/types'

const noKeys = { providerKeys: {} } as unknown as SecretState
const withDeepSeekKey = { providerKeys: { deepseek: 'key' } } as unknown as SecretState
const settings = { disabledProviders: [] }

describe('Auto identity', () => {
  it('treats the free router and Free-marked models as Auto', () => {
    expect(isAutoId('openrouter/free')).toBe(true)
    expect(isAutoId('meta/muse-ember-1.1:free')).toBe(true)
    expect(isAutoId('anthropic/claude-opus-5.5')).toBe(false)
  })
})

describe('autoRouterOf', () => {
  it('shows every stop with each tier\'s registry models by default', () => {
    const router = autoRouterOf({})
    expect(router.tiers).toEqual(AUTO_STOP_IDS)
    expect(router.tierModels.performance).toContain('anthropic/claude-opus-5.5')
  })

  it('keeps saved stops in picker order and drops unknown ones', () => {
    const router = autoRouterOf({ autoRouter: { tiers: ['ultimate', 'bogus', 'free'], tierModels: {} } })
    expect(router.tiers).toEqual(['free', 'ultimate'])
  })

  it('falls back to every stop when none saved are known', () => {
    expect(autoRouterOf({ autoRouter: { tiers: ['bogus'], tierModels: {} } }).tiers).toEqual(AUTO_STOP_IDS)
  })
})

describe('byokProvider and direct IDs', () => {
  it('finds the provider from the model prefix', () => {
    expect(byokProvider('deepseek/deepseek-v4.1-flash')?.id).toBe('deepseek')
    expect(byokProvider('galaxycode/galaxy-1')).toBeNull()
  })

  it('strips the provider prefix for the direct API', () => {
    const provider = byokProvider('deepseek/deepseek-v4.1-flash')!
    expect(directModelId(provider, 'deepseek/deepseek-v4.1-flash')).toBe('deepseek-v4.1-flash')
  })
})

describe('needsCredits', () => {
  it('charges Galaxy-1 credits even with a DeepSeek key saved', () => {
    expect(needsCredits({ id: 'galaxycode/galaxy-1', subscription: 'Default' }, withDeepSeekKey, settings)).toBe(true)
  })

  it('lets a DeepSeek model run on its own key', () => {
    expect(needsCredits({ id: 'deepseek/deepseek-v4.1-flash', subscription: 'Default' }, withDeepSeekKey, settings)).toBe(false)
    expect(needsCredits({ id: 'deepseek/deepseek-v4.1-flash', subscription: 'Default' }, noKeys, settings)).toBe(true)
  })

  it('never charges Auto', () => {
    expect(needsCredits({ id: 'openrouter/free', subscription: 'Default' }, noKeys, settings)).toBe(false)
  })
})

describe('routableModelName', () => {
  it('returns the ID itself now that the name map is empty', () => {
    expect(routableModelName('meta/muse-wonder')).toBe('meta/muse-wonder')
  })
})
