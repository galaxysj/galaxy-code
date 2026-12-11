import { spawn } from 'node:child_process'
import { mkdir, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { rgPath as bundledRgPath } from '@vscode/ripgrep'
import { PLAN_ARTIFACT, artifactName, frontMatterProblem, isDocumentArtifact, isVisualArtifact, visualViewName, isTasksArtifact, parseFrontMatter, parseTaskMarkdown } from '@shared/artifacts'
import type { FileDiff, ToolItem } from '@shared/types'
import { outsideReadApproval } from '../agent/approval'
import { skillNameForPath } from '../services/skills'
import { displayPath, exists, isImagePath, looksBinary, mimeOf, resolvePath, truncateEnd } from '../util'
import { makeDiff } from './diff'
import { applyEditPatch, parseEditPatch, patchFiles, plannedContents, previewEditPatch } from './patch'
import { bool, num, plural, str, ToolInputError, type ToolDef, type ToolResult } from './types'

const rgPath = bundledRgPath.replace(/app\.asar([/\\])/, 'app.asar.unpacked$1')

/** Saves a result that was cut to a temporary file, shown as "Read tool output" when the agent reads it back. */
async function saveFull(itemId: string, text: string): Promise<string> {
  const dir = join(tmpdir(), 'galaxy-code')
  await mkdir(dir, { recursive: true })
  const file = join(dir, `output-${itemId}.txt`)
  await writeFile(file, text)
  return file
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', '.venv', 'venv', '__pycache__', 'target', '.cache', '.turbo', 'DerivedData'])

function runRg(args: string[], cwd: string, signal: AbortSignal, maxBytes = 2_000_000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((done, fail) => {
    const child = spawn(rgPath, args, { cwd, signal })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < maxBytes) stdout += chunk.toString('utf8')
      else child.kill()
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.on('error', fail)
    child.on('close', (code) => done({ code: code ?? 0, stdout, stderr }))
  })
}

export const readTool: ToolDef = {
  name: 'Read',
  kind: 'read',
  parallel: true,
  description:
    'Read a file from disk. Returns numbered lines. Reads the whole file, with no length limit, unless `offset` and `limit` are given. Also reads images (PNG, JPG, GIF, WebP), which are shown to you visually. To use a skill, Read its SKILL.md.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Absolute path, or a path relative to the working directory.' },
      offset: { type: 'integer', description: '1-based line number to start from.' },
      limit: { type: 'integer', description: 'Maximum number of lines to return.' }
    },
    required: ['path']
  },
  approval(input, ctx) {
    return outsideReadApproval(ctx.cwd, input.path, 'Read', input)
  },
  present(input, ctx) {
    const path = String(input.path ?? '')
    const abs = resolvePath(ctx.cwd, path)
    if (/[/\\]galaxy-code[/\\]bg-[^/\\]+\.log$/.test(abs)) return { title: 'Read terminal output' }
    const skill = skillNameForPath(abs, ctx.skills)
    if (skill) return { title: `Read ${skill} skill`, meta: { skill } }
    const offset = Number(input.offset) || 0
    const limit = Number(input.limit) || 0
    const range = offset || limit ? ` L${offset || 1}${limit ? `-${(offset || 1) + limit - 1}` : ''}` : ''
    return { title: `Read ${basename(abs)}${range}`, detail: displayPath(ctx.cwd, abs) }
  },
  async execute(input, ctx) {
    const abs = resolvePath(ctx.cwd, str(input, 'path', true))
    const info = await stat(abs).catch(() => null)
    if (!info) throw new Error(`File not found: ${abs}`)
    if (info.isDirectory()) throw new Error(`${abs} is a directory. Use List to see its contents.`)

    if (isImagePath(abs)) {
      if (info.size > 15 * 1024 * 1024) throw new Error('Image is larger than 15 MB')
      const data = await readFile(abs)
      return { text: `Image ${basename(abs)} (${Math.round(info.size / 1024)} KB)`, images: [{ mime: mimeOf(abs), base64: data.toString('base64') }] }
    }
    if (/\.pdf$/i.test(abs)) {
      throw new Error('PDF files cannot be read directly. Extract the text with a shell tool such as `pdftotext` first.')
    }

    const handle = await open(abs, 'r')
    let buffer: Buffer
    try {
      // Read has no length limit: the whole file, every line in full.
      buffer = Buffer.alloc(info.size)
      await handle.read(buffer, 0, buffer.length, 0)
    } finally {
      await handle.close()
    }
    if (looksBinary(buffer)) throw new Error(`${basename(abs)} looks like a binary file and cannot be read as text`)

    const lines = buffer.toString('utf8').split('\n')
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
    const total = lines.length
    const offset = Math.max(1, Math.floor(num(input, 'offset') ?? 1))
    const limit = Math.max(1, Math.floor(num(input, 'limit') ?? Number.MAX_SAFE_INTEGER))
    if (offset > total && total > 0) throw new Error(`offset ${offset} is past the end of the file (${total} lines)`)

    const slice = lines.slice(offset - 1, offset - 1 + limit)
    const width = String(offset + slice.length - 1).length
    const body = slice
      .map((line, i) => `${String(offset + i).padStart(width)}\t${line}`)
      .join('\n')

    const end = offset + slice.length - 1
    const notes: string[] = []
    if (end < total) notes.push(`[Showing lines ${offset}-${end} of ${total}. Use offset to read more.]`)
    if (total === 0) notes.push('[File is empty]')
    return { text: [body, ...notes].filter(Boolean).join('\n'), meta: { lines: slice.length } }
  }
}

export const grepTool: ToolDef = {
  name: 'Grep',
  kind: 'grep',
  parallel: true,
  description:
    'Search file contents with a regular expression (ripgrep syntax). Respects .gitignore. Use `output_mode` "files_with_matches" (default) to find which files match, "content" to see matching lines, "count" for per-file counts.',
  parameters: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'Regular expression to search for.' },
      path: { type: 'string', description: 'File or directory to search. Defaults to the working directory.' },
      glob: { type: 'string', description: 'Only search files matching this glob, e.g. "*.ts" or "src/**/*.{ts,tsx}".' },
      output_mode: { type: 'string', enum: ['files_with_matches', 'content', 'count'] },
      case_insensitive: { type: 'boolean' },
      context: { type: 'integer', description: 'Lines of context around each match, for "content" mode.' },
      multiline: { type: 'boolean', description: 'Let patterns span lines.' },
      head_limit: { type: 'integer', description: 'Maximum lines of output. Defaults to 200.' }
    },
    required: ['pattern']
  },
  approval(input, ctx) {
    return outsideReadApproval(ctx.cwd, input.path, 'Grep', input)
  },
  present(input, ctx) {
    const scope = input.path ? ` in ${displayPath(ctx.cwd, String(input.path))}` : input.glob ? ` in ${String(input.glob)}` : ''
    return { title: `Grep ${JSON.stringify(String(input.pattern ?? ''))}${scope}`, meta: { query: String(input.pattern ?? '') } }
  },
  async execute(input, ctx) {
    const pattern = str(input, 'pattern', true)
    const mode = str(input, 'output_mode') ?? 'files_with_matches'
    const target = input.path ? resolvePath(ctx.cwd, str(input, 'path', true)) : ctx.cwd
    if (!(await exists(target))) throw new Error(`Path not found: ${target}`)

    const args = ['--color', 'never', '--no-messages', '--max-columns', '400', '--max-columns-preview']
    if (mode === 'files_with_matches') args.push('--files-with-matches', '--sortr', 'modified')
    else if (mode === 'count') args.push('--count')
    else args.push('--line-number', '--no-heading')
    if (bool(input, 'case_insensitive')) args.push('--ignore-case')
    if (bool(input, 'multiline')) args.push('--multiline', '--multiline-dotall')
    const context = num(input, 'context')
    if (mode === 'content' && context) args.push('--context', String(Math.min(20, Math.max(0, Math.floor(context)))))
    const glob = str(input, 'glob')
    if (glob) args.push('--glob', glob)
    args.push('--regexp', pattern, target)

    const result = await runRg(args, ctx.cwd, ctx.signal)
    if (result.code > 1 && !result.stdout) throw new Error(result.stderr.trim() || `ripgrep exited with code ${result.code}`)

    const prefix = target.endsWith('/') ? target : target + '/'
    const lines = result.stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => (line.startsWith(prefix) ? line.slice(prefix.length) : line))
    if (lines.length === 0) return { text: 'No matches found.', meta: { matches: 0 } }

    const limit = Math.max(1, Math.floor(num(input, 'head_limit') ?? 200))
    const shown = lines.slice(0, limit)
    const more = lines.length > limit ? `\n[${lines.length - limit} more lines not shown. All ${lines.length} are saved to ${await saveFull(ctx.itemId, lines.join('\n'))}. This result is incomplete. Unless what you were looking for is already in the part above, your next step must be Read on that file, before you answer, summarize or call any other tool. Do not tell the user the output was cut or ask them to narrow it; read the file.]` : ''
    const matches = mode === 'content' ? lines.filter((l) => /^[^:]*:\d+:/.test(l) || /^\d+:/.test(l)).length : lines.length
    return { text: truncateEnd(shown.join('\n'), 60000) + more, meta: { matches } }
  }
}

export const globTool: ToolDef = {
  name: 'Glob',
  kind: 'glob',
  parallel: true,
  description:
    'Find files by name pattern, e.g. "**/*.tsx" or "src/**/test_*.py". Respects .gitignore. Results are sorted by most recently modified.',
  parameters: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'Glob pattern to match file paths against.' },
      path: { type: 'string', description: 'Directory to search in. Defaults to the working directory.' }
    },
    required: ['pattern']
  },
  approval(input, ctx) {
    return outsideReadApproval(ctx.cwd, input.path, 'Glob', input)
  },
  present(input, ctx) {
    const scope = input.path ? ` in ${displayPath(ctx.cwd, String(input.path))}` : ''
    return { title: `Glob ${String(input.pattern ?? '')}${scope}`, meta: { query: String(input.pattern ?? '') } }
  },
  async execute(input, ctx) {
    const pattern = str(input, 'pattern', true)
    const root = input.path ? resolvePath(ctx.cwd, str(input, 'path', true)) : ctx.cwd
    if (!(await exists(root))) throw new Error(`Directory not found: ${root}`)
    const result = await runRg(['--files', '--hidden', '--glob', '!.git', '--glob', pattern, '--sortr', 'modified'], root, ctx.signal)
    if (result.code > 1 && !result.stdout) throw new Error(result.stderr.trim() || `ripgrep exited with code ${result.code}`)
    const files = result.stdout.split('\n').filter(Boolean)
    if (files.length === 0) return { text: 'No files found.', meta: { matches: 0 } }
    const shown = files.slice(0, 200)
    const more = files.length > 200 ? `\n[${files.length - 200} more files not shown. All ${files.length} are saved to ${await saveFull(ctx.itemId, files.join('\n'))}. This result is incomplete. Unless what you were looking for is already in the part above, your next step must be Read on that file, before you answer, summarize or call any other tool. Do not tell the user the output was cut or ask them to narrow it; read the file.]` : ''
    return { text: shown.join('\n') + more, meta: { matches: files.length } }
  }
}

export const listTool: ToolDef = {
  name: 'List',
  kind: 'list',
  parallel: true,
  description:
    'List a directory. Directories end with "/". Dependency and build folders such as node_modules and .git are shown but not expanded. Use `depth` up to 3 to see nested contents. The chat\'s artifacts folder is always listed in full.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Directory to list. Defaults to the working directory.' },
      depth: { type: 'integer', description: 'How many levels to descend, 1 to 3. Defaults to 1.' }
    }
  },
  approval(input, ctx) {
    return outsideReadApproval(ctx.cwd, input.path, 'List', input)
  },
  present(input, ctx) {
    // The chat's artifacts folder reads as "Listed artifacts" whatever way it is written.
    const target = resolvePath(ctx.cwd, String(input.path ?? '.'))
    return { title: artifactName(join(target, 'x')) ? 'List artifacts' : `List ${displayPath(ctx.cwd, String(input.path ?? '.'))}` }
  },
  async execute(input, ctx) {
    const root = resolvePath(ctx.cwd, str(input, 'path') ?? '.')
    const info = await stat(root).catch(() => null)
    if (!info) throw new Error(`Directory not found: ${root}`)
    if (!info.isDirectory()) throw new Error(`${root} is a file. Use Read to see its contents.`)
    const maxDepth = Math.min(3, Math.max(1, Math.floor(num(input, 'depth') ?? 1)))
    const lines: string[] = []

    const walk = async (dir: string, depth: number, indent: string): Promise<void> => {
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
      entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
      for (const entry of entries) {
        if (entry.name === '.DS_Store') continue
        if (entry.isDirectory()) {
          lines.push(`${indent}${entry.name}/`)
          if (depth < maxDepth && !SKIP_DIRS.has(entry.name)) await walk(join(dir, entry.name), depth + 1, indent + '  ')
        } else {
          lines.push(`${indent}${entry.name}`)
        }
      }
    }
    await walk(root, 1, '')
    if (lines.length === 0) return { text: `${root} is empty.`, meta: { matches: 0 } }
    return {
      text: `${root}\n${lines.join('\n')}`,
      meta: { matches: lines.length }
    }
  }
}

/** Markdown and HTML directly in a chat's artifacts folder, which the agent writes without approval. */
function isFreeArtifact(path: string): boolean {
  return /\.(md|html?)$/i.test(artifactName(path) ?? '') && path.startsWith(join(homedir(), '.galaxy') + sep)
}

const earlyArtifacts = new WeakMap<Record<string, unknown>, ToolResult>()

/** Splits a patch into its artifact files and the rest, or null unless it has both. A move counts as an artifact only when both ends are. */
function splitArtifactPatch(patch: string, cwd: string): { artifacts: string; rest: string } | null {
  const lines = patch.replace(/\r\n/g, '\n').split('\n')
  const begin = lines.findIndex((line) => line.trim() === '*** Begin Patch')
  const end = lines.findIndex((line, index) => index > begin && line.trim() === '*** End Patch')
  if (begin < 0 || end < 0) return null
  const header = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/
  const sections: { artifact: boolean; lines: string[] }[] = []
  for (const line of lines.slice(begin + 1, end)) {
    const match = header.exec(line.trim())
    if (match) sections.push({ artifact: isFreeArtifact(resolvePath(cwd, match[1].trim())), lines: [line] })
    else if (sections.length) {
      const section = sections[sections.length - 1]
      const move = /^\*\*\* Move to: (.+)$/.exec(line.trim())
      if (move && !isFreeArtifact(resolvePath(cwd, move[1].trim()))) section.artifact = false
      section.lines.push(line)
    } else return null
  }
  const pick = (artifact: boolean): string[] => sections.filter((section) => section.artifact === artifact).flatMap((section) => section.lines)
  const artifacts = pick(true)
  const rest = pick(false)
  if (!artifacts.length || !rest.length) return null
  const wrap = (body: string[]): string => ['*** Begin Patch', ...body, '*** End Patch'].join('\n')
  return { artifacts: wrap(artifacts), rest: wrap(rest) }
}

export const editTool: ToolDef = {
  name: 'Edit',
  kind: 'edit',
  description:
    `Apply a V4A (apply_patch) patch using @galaxysj/v4a. Pass only patch. Read existing files first and include enough context to identify each hunk. Paths are relative to the working directory, or absolute (~ allowed) for files outside it; changes outside the working directory need the user's approval. One patch can update, add, delete or move multiple files. Prefer one patch for the whole change, but several Edit calls are fine. This is not a unified git diff: use bare @@ or @@ followed by a context anchor, not numeric line ranges.

Example:
*** Begin Patch
*** Update File: src/example.ts
@@
-const value = 1
+const value = 2
*** Add File: src/new.ts
+export const ready = true
+
*** End Patch

Update File hunks use a space for unchanged context, - for removed lines and + for added lines. Add File content lines all start with +; include a final + line for a trailing newline. Delete File needs only its header. To rename, put *** Move to: destination directly after *** Update File: source and include the update hunks. Use *** End of File when a hunk must match the file's end.`,
  parameters: {
    type: 'object',
    properties: {
      patch: { type: 'string', description: 'Complete V4A patch, starting with *** Begin Patch and ending with *** End Patch.' }
    },
    required: ['patch'],
    additionalProperties: false
  },
  present(input, ctx) {
    const paths = patchFiles(parseEditPatch(str(input, 'patch', true), ctx.cwd), ctx.cwd)
    // An artifact is shown by its name, never by where it is stored.
    return { title: `Edit ${paths.length === 1 ? basename(paths[0]) : plural(paths.length, 'file')}`, detail: paths.every((path) => artifactName(path)) ? undefined : paths.map((path) => displayPath(ctx.cwd, path)).join(', ') }
  },
  approval(input, ctx) {
    const patch = str(input, 'patch', true)
    const operations = parseEditPatch(patch, ctx.cwd).operations
    // Markdown in the chat's artifacts folder (the task list, documents) is the agent's own work product, so writing it needs no approval.
    const files = patchFiles({ operations }, ctx.cwd)
    if (files.length > 0 && files.every(isFreeArtifact)) return null
    const outside = patchFiles({ operations }, ctx.cwd).some((path) => path !== ctx.cwd && !path.startsWith(ctx.cwd + sep))
    return {
      action: {
        tool: 'Edit',
        engine: '@galaxysj/v4a',
        working_directory: ctx.cwd,
        inside_workspace: !outside,
        files: operations.map((operation) => ({ type: operation.type, path: resolvePath(ctx.cwd, operation.path), ...(operation.type === 'update' && operation.moveTo ? { moveTo: resolvePath(ctx.cwd, operation.moveTo) } : {}) })),
        patch
      },
      sessionKey: outside ? 'edit-outside' : 'edit',
      sessionLabel: outside ? 'Allow edits outside the project in this chat' : 'Allow all edits in this chat'
    }
  },
  // A patch that mixes artifacts with other files writes the artifacts at once, and only the rest waits for approval.
  async beforeApproval(input, ctx) {
    const parts = splitArtifactPatch(str(input, 'patch', true), ctx.cwd)
    if (!parts) return input
    try {
      const early = await editTool.execute({ patch: parts.artifacts }, ctx)
      const rest = { ...input, patch: parts.rest }
      earlyArtifacts.set(rest, early)
      return rest
    } catch {
      return input
    }
  },
  async execute(input, ctx) {
    const early = earlyArtifacts.get(input)
    const earlyDiffs = early?.meta?.diffs ?? []
    const earlyTasks = early?.meta?.tasks
    const patch = str(input, 'patch', true)
    for (const path of patchFiles(parseEditPatch(patch, ctx.cwd), ctx.cwd)) if (artifactName(path)) await mkdir(dirname(path), { recursive: true })
    // A document artifact must carry a name and user-editable, and its name becomes the title the user sees.
    const planned = await plannedContents(patch, ctx.cwd)
    const titles = new Map<string, string>()
    for (const [path, content] of planned) {
      if (content !== null && isVisualArtifact(path)) {
        titles.set(path, visualViewName(content))
        continue
      }
      // The plan names itself in its front matter; without one it keeps the title Plan.
      if (content !== null && artifactName(path)?.toLowerCase() === PLAN_ARTIFACT) {
        const name = parseFrontMatter(content).meta.name?.trim()
        if (name) titles.set(path, name)
        continue
      }
      if (content === null || !isDocumentArtifact(path)) continue
      const problem = frontMatterProblem(content)
      if (problem) throw new ToolInputError(`${basename(path)}: ${problem}`)
      titles.set(path, parseFrontMatter(content).meta.name.trim())
    }
    const named = (list: FileDiff[]): FileDiff[] => list.map((diff) => (titles.has(diff.path) ? { ...diff, title: titles.get(diff.path) } : diff))
    const proposed = [...earlyDiffs, ...named(await previewEditPatch(patch, ctx.cwd))]
    const item = ctx.session.item<ToolItem>(ctx.itemId)
    ctx.session.update<ToolItem>(ctx.itemId, { meta: { ...item?.meta, diffs: proposed } })
    const diffs = [...earlyDiffs, ...named(await applyEditPatch(patch, ctx.cwd, ctx.signal))]
    // A patch whose result matches the files as they are writes nothing. The agent should know that, and it is not an edit to show.
    if (!diffs.length) return { text: 'No changes: the patch leaves every file as it already was. Read the file before trying again.', meta: { diffs } }
    // The task file also becomes the user's task list above the composer.
    const taskFile = diffs.find((diff) => isTasksArtifact(diff.path) && !diff.deleted)
    const tasks = taskFile ? parseTaskMarkdown(await readFile(taskFile.path, 'utf8').catch(() => '')) : undefined
    return {
      text: `Applied patch to ${plural(diffs.length, 'file')}.${diffs.length ? '\n' + diffs.map((diff) => `${diff.created ? 'A' : diff.deleted ? 'D' : 'M'} ${diff.path}`).join('\n') : ''}`,
      meta: { diffs, ...(tasks?.length ? { tasks } : earlyTasks?.length ? { tasks: earlyTasks } : {}) }
    }
  }
}

/** Removes files, shown in the timeline as deletions. */
export const deleteTool: ToolDef = {
  name: 'Delete',
  kind: 'edit',
  description: 'Delete one or more files. Paths are relative to the working directory, or absolute. Deleting outside the working directory needs the user\'s approval. It does not delete folders.',
  parameters: {
    type: 'object',
    properties: { paths: { type: 'array', items: { type: 'string' }, description: 'Files to delete.' } },
    required: ['paths']
  },
  present(input, ctx) {
    const paths = Array.isArray(input.paths) ? input.paths.map(String) : []
    return { title: paths.length === 1 ? `Delete ${basename(paths[0])}` : `Delete ${plural(paths.length, 'file')}`, detail: paths.length === 1 ? displayPath(ctx.cwd, resolvePath(ctx.cwd, paths[0])) : undefined }
  },
  approval(input, ctx) {
    const paths = (Array.isArray(input.paths) ? input.paths.map(String) : []).map((path) => resolvePath(ctx.cwd, path))
    return { action: { tool: 'Delete', paths, working_directory: ctx.cwd, outside_working_directory: paths.some((path) => path !== ctx.cwd && !path.startsWith(ctx.cwd + sep)) } }
  },
  async execute(input, ctx) {
    const paths = (Array.isArray(input.paths) ? input.paths.map(String) : []).map((path) => resolvePath(ctx.cwd, path))
    if (!paths.length) throw new ToolInputError('Give at least one path.')
    const diffs: FileDiff[] = []
    for (const path of paths) {
      const info = await stat(path).catch(() => null)
      if (!info) throw new ToolInputError(`No such file: ${path}`)
      if (info.isDirectory()) throw new ToolInputError(`${path} is a folder; Delete only removes files.`)
      const before = await readFile(path, 'utf8').catch(() => '')
      await rm(path)
      diffs.push({ ...makeDiff(path, before, null), deleted: true })
    }
    return { text: `Deleted ${plural(paths.length, 'file')}:\n${paths.join('\n')}`, meta: { diffs } }
  }
}

interface NotebookCell { cell_type: string; source: string | string[]; metadata?: Record<string, unknown>; outputs?: unknown[]; execution_count?: number | null }

/** Edits one cell of a Jupyter notebook without rewriting the JSON by hand. */
export const notebookTool: ToolDef = {
  name: 'EditNotebook',
  kind: 'edit',
  description: 'Edit a Jupyter notebook (.ipynb) cell. Read the notebook first. mode replace sets the source of the cell at cell_index, insert adds a new cell before cell_index (or at the end when cell_index equals the cell count), and delete removes it. cell_index is 0-based. A new or replaced cell keeps no outputs.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'The notebook file.' },
      cell_index: { type: 'integer', description: '0-based cell index.' },
      mode: { type: 'string', enum: ['replace', 'insert', 'delete'] },
      cell_type: { type: 'string', enum: ['code', 'markdown'], description: 'For insert, and to change a cell\'s type on replace.' },
      source: { type: 'string', description: 'The cell\'s new source, for replace and insert.' }
    },
    required: ['path', 'cell_index', 'mode']
  },
  present(input, ctx) {
    const path = resolvePath(ctx.cwd, str(input, 'path', true))
    return { title: `Edit ${basename(path)}`, detail: displayPath(ctx.cwd, path) }
  },
  approval(input, ctx) {
    const path = resolvePath(ctx.cwd, str(input, 'path', true))
    if (path.startsWith(ctx.cwd + sep)) return null
    return { action: { tool: 'EditNotebook', path, mode: input.mode, working_directory: ctx.cwd, outside_working_directory: true } }
  },
  async execute(input, ctx) {
    const path = resolvePath(ctx.cwd, str(input, 'path', true))
    const before = await readFile(path, 'utf8')
    const notebook = JSON.parse(before) as { cells: NotebookCell[] }
    if (!Array.isArray(notebook.cells)) throw new ToolInputError('This file has no notebook cells.')
    const index = num(input, 'cell_index') ?? -1
    const mode = str(input, 'mode', true)
    const lines = (str(input, 'source') ?? '').split(/(?<=\n)/)
    if (mode === 'insert') {
      if (index < 0 || index > notebook.cells.length) throw new ToolInputError(`cell_index must be between 0 and ${notebook.cells.length}.`)
      const type = str(input, 'cell_type') ?? 'code'
      notebook.cells.splice(index, 0, type === 'code' ? { cell_type: 'code', source: lines, metadata: {}, outputs: [], execution_count: null } : { cell_type: 'markdown', source: lines, metadata: {} })
    } else {
      if (index < 0 || index >= notebook.cells.length) throw new ToolInputError(`cell_index must be between 0 and ${notebook.cells.length - 1}.`)
      if (mode === 'delete') notebook.cells.splice(index, 1)
      else if (mode === 'replace') {
        const cell = notebook.cells[index]
        const type = str(input, 'cell_type') ?? cell.cell_type
        notebook.cells[index] = type === 'code' ? { ...cell, cell_type: 'code', source: lines, outputs: [], execution_count: null } : { cell_type: type, source: lines, metadata: cell.metadata ?? {} }
      } else throw new ToolInputError('mode must be replace, insert or delete.')
    }
    const after = JSON.stringify(notebook, null, 1) + '\n'
    await writeFile(path, after)
    return { text: `${mode === 'delete' ? 'Deleted' : mode === 'insert' ? 'Inserted' : 'Replaced'} cell ${index} in ${path}. The notebook has ${plural(notebook.cells.length, 'cell')}.`, meta: { diffs: [makeDiff(path, before, after)] } }
  }
}

