// The key that gives the pane the keys from the prompt, as you bound it in
// ~/.claude/keybindings.json, for the pane's hints and toasts.

import type { EngineInterface } from 'claude-code'

// The key that gives a pane the keys from the prompt: Claude Code's own,
// unless ~/.claude/keybindings.json binds another.
export const FOCUS_KEY = 'ctrl+x tab'

// The key you give a pane the keys with, at the prompt: the first your
// ~/.claude/keybindings.json binds to it, else Claude Code's own.
export async function focusKeyOf($: EngineInterface, home: string): Promise<string> {
  if (home === '') return FOCUS_KEY

  try {
    const blocks: unknown = JSON.parse(String(await $.fs.read(`${home}/.claude/keybindings.json`)))?.bindings

    for (const block of Array.isArray(blocks) ? blocks : []) {
      if (block?.context !== 'Chat' || typeof block.bindings !== 'object' || block.bindings === null) continue

      const key = Object.entries(block.bindings).find(([, action]) => action === 'abovePrompt:focus')?.[0]

      if (key !== undefined) return key
    }
  } catch {
    // No file, or not JSON: Claude Code's own key.
  }

  return FOCUS_KEY
}
