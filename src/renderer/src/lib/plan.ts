import { parseFrontMatter } from '@shared/artifacts'
import { useStore } from '../store'

/** The plan written in Plan mode is plan.md in the chat's artifacts folder. */
export const PLAN_FILE = /[/\\]\.galaxy[/\\][^/\\]+[/\\]artifacts[/\\]plan\.md$/i

/** The plan's name and overview from its front matter, and the body without it. */
export function planInfo(text: string): { name: string; overview: string; body: string; raw: string } {
  const front = parseFrontMatter(text)
  return { name: front.meta.name?.trim() || 'Plan', overview: front.meta.overview?.trim() ?? '', body: front.body, raw: front.raw }
}

/** Sends the saved plan to the agent, without a mode, so it starts carrying it out. */
export async function buildPlan(path: string, root: string | null): Promise<void> {
  const state = useStore.getState()
  const view = await window.galaxy.files.read(path)
  if (view.kind !== 'text' || !view.content?.trim()) {
    state.notify('The plan file is empty or could not be read.', 'error')
    return
  }
  const name = root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path
  state.setComposerMode(state.activeChatId ?? 'new', undefined)
  await state.send(`Build the plan in \`${name}\`. Follow it step by step and verify the result.\n\n${planInfo(view.content).body.trim()}`, [], undefined, false, undefined, path)
}
