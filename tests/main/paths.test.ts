import { describe, expect, it } from 'vitest'
import { displayPath, resolvePath } from '../../src/main/util'

const cwd = '/work/project'

describe('resolvePath', () => {
  it('resolves relative paths against the working directory', () => {
    expect(resolvePath(cwd, 'src/a.ts')).toBe('/work/project/src/a.ts')
  })

  it('keeps absolute paths', () => {
    expect(resolvePath(cwd, '/elsewhere/a.ts')).toBe('/elsewhere/a.ts')
  })
})

describe('displayPath', () => {
  it('shows paths inside the working directory relative to it', () => {
    expect(displayPath(cwd, '/work/project/src/a.ts')).toBe('src/a.ts')
    expect(displayPath(cwd, cwd)).toBe('.')
  })

  it('shows a relative path as given, resolved against the working directory', () => {
    expect(displayPath(cwd, 'src/a.ts')).toBe('src/a.ts')
  })

  it('round-trips a relative file name through resolvePath', () => {
    expect(displayPath(cwd, resolvePath(cwd, 'lib/b.ts'))).toBe('lib/b.ts')
  })
})
