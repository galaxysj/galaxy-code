import { isAbsolute, relative } from 'node:path'
import { resolvePath } from '../util'

/** Commands that only show what is on disk. Anything not listed here asks for approval. */
const READERS = new Set([
  'cat', 'head', 'tail', 'ls', 'pwd', 'wc', 'grep', 'egrep', 'fgrep', 'rg', 'file', 'stat', 'tree', 'du', 'echo',
  'cut', 'tr', 'nl', 'basename', 'dirname', 'realpath', 'readlink', 'which', 'diff', 'cmp', 'jq', 'date', 'sort', 'uniq', 'find', 'sed'
])

const GIT_READS = new Set(['status', 'log', 'diff', 'show', 'ls-files', 'ls-tree', 'rev-parse', 'blame', 'shortlog', 'describe', 'grep', 'cat-file'])

/** Options that make an otherwise harmless command write a file or run another program. */
const UNSAFE_OPTION = /^(-o|--output(=.*)?|--pre(=.*)?|--pre-glob(=.*)?|--hostname-bin(=.*)?|--ext-diff|--textconv|-exec|-execdir|-ok|-okdir|-delete|-fprint0?|-fprintf|-fls|--in-place(=.*)?)$/

function inside(root: string, path: string): boolean {
  const rel = relative(root, path)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function words(segment: string): string[] | null {
  const out: string[] = []
  const pattern = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(segment))) out.push(match[1] ?? match[2] ?? match[3])
  return out
}

/** Every word that is or could be a path stays inside the project. Words with variables or substitutions never pass. */
function pathsInside(args: string[], cwd: string): boolean {
  for (const arg of args) {
    if (/[$`]/.test(arg)) return false
    if (arg.startsWith('-') && !arg.includes('/')) continue
    if (!arg.startsWith('/') && !arg.startsWith('~') && !arg.split('/').includes('..')) continue
    if (!inside(cwd, resolvePath(cwd, arg))) return false
  }
  return true
}

function readSegment(segment: string, cwd: string): boolean {
  const parts = words(segment.trim())
  if (!parts || parts.length === 0) return false
  const [program, ...args] = parts
  if (!READERS.has(program) && program !== 'git') return false
  if (args.some((arg) => UNSAFE_OPTION.test(arg))) return false
  if (program === 'git') {
    // An option before the subcommand, such as -C or -c, could point anywhere or run anything.
    if (!args[0] || args[0].startsWith('-') || !GIT_READS.has(args[0])) return false
  }
  if (program === 'sed') {
    // Printing lines is reading; any other script could write or run something.
    const script = args.filter((arg) => !arg.startsWith('-'))[0]
    if (args.some((arg) => /^-i/.test(arg)) || !args.includes('-n') || !script || !/^\d+(,(\d+|\$))?p(;\d+(,(\d+|\$))?p)*$/.test(script)) return false
  }
  if (program === 'sort' && args.some((arg) => /^-[a-zA-Z]*o/.test(arg))) return false
  if (program === 'uniq' && args.filter((arg) => !arg.startsWith('-')).length > 1) return false
  return pathsInside(args, cwd)
}

/**
 * Whether a shell command only reads files inside the project: a listing, a search, a file shown, a git log.
 * Pipes and && chains count when every part does. Writes, redirections, substitutions, background jobs and
 * paths outside the project do not.
 */
export async function readsOnlyInProject(command: string, cwd: string): Promise<boolean> {
  if (!command.trim() || /[`\r]|\$\(|<\(|>\(|\$\{/.test(command)) return false
  // Only discarding output is allowed as a redirection.
  const bare = command.replace(/\s2>&1|\s\d?>\s?\/dev\/null/g, '')
  if (/[<>&]/.test(bare.replace(/&&/g, ''))) return false
  return command.split(/&&|\|\||;|\||\n/).every((segment) => readSegment(segment, cwd))
}
