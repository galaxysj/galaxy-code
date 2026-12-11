import { describe, expect, it } from 'vitest'
import { GALAXY_1_ID, galaxy1Upstream } from '../../src/main/agent/galaxy1'

describe('galaxy1Upstream', () => {
  it('rewrites Galaxy-1 to its base model', () => {
    expect(GALAXY_1_ID).toBe('galaxycode/galaxy-1')
    expect(galaxy1Upstream(GALAXY_1_ID)).toBe('deepseek/deepseek-v4.1-flash-1017')
  })

  it('passes every other model through unchanged', () => {
    expect(galaxy1Upstream('anthropic/claude-opus-5.5')).toBe('anthropic/claude-opus-5.5')
  })
})
