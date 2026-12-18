// tmux: the pane Claude Code runs in, the folder the popup there reads,
// and which session it shows.

import type { EngineInterface } from 'claude-code'

import { cacheOf } from './cache'
import type { Where } from './state'

// The popup: the script tmux runs in it, and the most of one file's
// changes it keeps.
export const VIEWER = 'bin/code-map-view'
export const POPUP_TITLE = '#[align=centre] Code map '

// How long a popup may stay open: the call that opens it lasts as long.
export const POPUP_MS = 600_000

// How long tmux may take to say which pane you are typing in.
const TMUX_MS = 3_000

// A tmux pane's folder.
export const seated = (where: Where, pane: string | undefined): void => {
  where.pane = pane
  where.paneDir =
    pane === undefined || where.home === '' ? undefined : `${cacheOf(where.home)}/${pane.replace(/^%/, '')}`
}

// Points the pane's folder at this session: you typed to it there, so its
// map is the one the popup shows. Not taken back from another unless asked
// so: a session parked behind another, or reloaded, leaves it be.
export async function pointed($: EngineInterface, where: Where, isClaimed: boolean): Promise<void> {
  if (where.paneDir === undefined || where.session === '') return

  const at = `${where.paneDir}/owner`

  if (!isClaimed && String(await $.fs.read(at).catch(() => '')).trim() !== '') return

  await $.fs.write(at, `${where.session}\n`)
}

// The tmux pane you are typing in, for a background session: tmux answers
// for the client used last, which is yours as you type.
export async function paneTypedIn($: EngineInterface): Promise<string | undefined> {
  const ran = await $.process
    .run(['tmux', 'display-message', '-p', '#{pane_id}'], { timeoutMs: TMUX_MS })
    .catch(() => undefined)
  const pane = ran?.exitCode === 0 ? ran.stdout.trim() : ''

  return /^%\d+$/.test(pane) ? pane : undefined
}
