import { describe, expect, it } from 'vitest'
import { AgentModel, AutoTiers } from '@shared/models'

describe('model registry', () => {
  it('gives every model a unique, non-empty ID', () => {
    const ids = AgentModel.map((model) => model.ID)
    expect(ids.every((id) => id.length > 0)).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('keeps each default effort among the model efforts', () => {
    for (const model of AgentModel) {
      if (model.DefaultEffort) expect(model.Efforts, model.ID).toContain(model.DefaultEffort)
    }
  })

  it('lists Galaxy-1 only under its public ID', () => {
    const galaxy = AgentModel.filter((model) => model.DisplayName === 'Galaxy-1')
    expect(galaxy.map((model) => model.ID)).toEqual(['galaxycode/galaxy-1'])
    expect(AgentModel.some((model) => model.ID === 'deepseek/deepseek-v4.1-flash-1017')).toBe(false)
  })

  it('resolves every Auto tier entry to a registry model', () => {
    const ids = new Set(AgentModel.map((model) => model.ID))
    for (const tier of AutoTiers) {
      for (const id of tier.Models) {
        expect(id.startsWith('~'), `${tier.ID}: ${id}`).toBe(false)
        expect(ids.has(id), `${tier.ID}: ${id}`).toBe(true)
      }
    }
  })
})
