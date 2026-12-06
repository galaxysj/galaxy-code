import { dirname, extname, relative, sep } from 'node:path'
import { run } from '../util'

const TS_EXT = /\.(tsx?|jsx?|mjs|cjs|mts|cts)$/
const PY_EXT = /\.py$/
const KEYWORDS = new Set('abstract any as async await boolean break case catch class const constructor continue debugger declare default delete do else enum export extends false finally for from function get if implements import in instanceof interface is keyof let module namespace never new null number object of package private protected public readonly require return set static string super switch symbol this throw true try type typeof undefined unique unknown var void while with yield and assert def del elif except global lambda nonlocal not or pass raise None True False self cls print len range str int float list dict set tuple bool'.split(' '))
const GLOBALS = new Set('console window document process Math JSON Object Array String Number Boolean Promise Map Set WeakMap Date Error RegExp Symbol fetch setTimeout clearTimeout setInterval clearInterval Buffer React'.split(' '))

export interface AutoImportRequest {
  path: string
  /** The whole file after the suggestion was accepted. */
  content: string
  /** The accepted text, where new names come from. */
  inserted: string
  python: boolean
}

/** Names the accepted text uses that the rest of the file never mentions. */
function newNames(content: string, inserted: string): string[] {
  const rest = content.replace(inserted, '')
  const names = new Set<string>()
  for (const match of inserted.matchAll(/(?<![.\w$'"`])([A-Za-z_$][\w$]*)\b(?!\s*:(?!:))/g)) {
    const name = match[1]
    if (name.length < 3 || KEYWORDS.has(name) || GLOBALS.has(name)) continue
    // Declared or imported elsewhere in the file, or declared by the new text itself.
    if (new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\b`).test(rest)) continue
    if (new RegExp(`(const|let|var|function|class|def|interface|type)\\s+${name.replace(/\$/g, '\\$')}\\b|\\b${name.replace(/\$/g, '\\$')}\\s*=[^=]`).test(inserted)) continue
    names.add(name)
  }
  return [...names].slice(0, 8)
}

async function projectRoot(path: string): Promise<string | null> {
  const result = await run('git', ['-C', dirname(path), 'rev-parse', '--show-toplevel'], { timeout: 4000 })
  return result.code === 0 ? result.stdout.trim() : null
}

/** Import lines to add so the accepted text's names resolve, found by where the project exports them. */
export async function autoImports(request: AutoImportRequest): Promise<string[]> {
  if (!(request.python ? PY_EXT : TS_EXT).test(request.path)) return []
  const names = newNames(request.content, request.inserted)
  if (!names.length) return []
  const root = await projectRoot(request.path)
  if (!root) return []
  const alternation = names.join('|')
  const pattern = request.python
    ? `^(def|class|async def) (${alternation})\\b|^(${alternation}) *=`
    : `export +(default +)?(async +)?(function\\*?|const|let|var|class|interface|type|enum|abstract class) +(${alternation})\\b`
  const globs = request.python ? ['*.py'] : ['*.ts', '*.tsx', '*.js', '*.jsx', '*.mjs', '*.mts']
  const found = await run('git', ['-C', root, 'grep', '-n', '-E', pattern, '--', ...globs, ':!*.d.ts', ':!node_modules', ':!dist', ':!build'], { timeout: 8000 })
  if (found.code !== 0) return []
  const self = relative(root, request.path)
  const best = new Map<string, string>()
  for (const line of found.stdout.split('\n')) {
    const [file, , ...rest] = line.split(':')
    if (!file || file === self) continue
    const text = rest.join(':')
    const name = names.find((entry) => new RegExp(`\\b${entry}\\b`).test(text))
    if (!name) continue
    // Prefer the definition closest to the current file.
    const current = best.get(name)
    const distance = (other: string): number => relative(dirname(self), other).split(sep).length
    if (!current || distance(file) < distance(current)) best.set(name, file)
  }
  const bySource = new Map<string, string[]>()
  for (const [name, file] of best) bySource.set(file, [...(bySource.get(file) ?? []), name])
  const lines: string[] = []
  for (const [file, imported] of bySource) {
    if (request.python) {
      const module = file.replace(/\.py$/, '').replace(/\/__init__$/, '').split('/').join('.')
      lines.push(`from ${module} import ${imported.sort().join(', ')}`)
    } else {
      let spec = relative(dirname(self), file).replace(/\\/g, '/')
      if (!spec.startsWith('.')) spec = `./${spec}`
      // ESM projects keep .js in relative imports; others drop the extension.
      const esmJs = /\.(mjs|mts)$/.test(file) || /\bfrom ['"]\.{1,2}\/[^'"]+\.js['"]/.test(request.content)
      spec = esmJs ? spec.replace(/\.(ts|mts)$/, '.js').replace(/\.tsx$/, '.js') : spec.replace(new RegExp(`${extname(file).replace('.', '\\.')}$`), '').replace(/\/index$/, '')
      lines.push(`import { ${imported.sort().join(', ')} } from '${spec}'`)
    }
  }
  return lines
}


/** Where `snippet` appears in another project file, for Tab's jump to the next edit. */
export async function findInProject(path: string, snippet: string, word = false): Promise<{ path: string; line: number } | null> {
  const text = word ? snippet : snippet.split('\n').find((line) => line.trim().length >= 6)?.trim()
  if (!text) return null
  const root = await projectRoot(path)
  if (!root) return null
  const found = await run('git', ['-C', root, 'grep', '-n', '-F', '-I', ...(word ? ['-w'] : []), '--max-count=1', text, '--', ':!node_modules', ':!dist', ':!build', ':!*.lock', ':!package-lock.json'], { timeout: 6000 })
  if (found.code !== 0) return null
  const self = relative(root, path)
  for (const line of found.stdout.split('\n')) {
    const [file, number] = line.split(':')
    if (file && file !== self && Number(number)) return { path: `${root}/${file}`, line: Number(number) }
  }
  return null
}
