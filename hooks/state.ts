// What the map holds of the session's own, in Where, and the types of what
// it builds; with the queue its file writes take turns on, and its debug
// log. The plugin state the engine keeps (its atoms) is in register.tsx:
// the engine reads and writes an atom only in the file that makes it.

import type { Caught, EngineInterface } from 'claude-code'

import type { Colours } from './colours'

// What the small model is told and has been asked, kept for the session:
// your last few messages, so a change's one line can say what it was for;
// each item's newest call, so a slower reply about an older change is not
// kept; and how many calls for lines, and plans you approved, so far, so
// only the last plan's reading is kept.
export type Told = {
  asked: string[]
  latest: Map<string, number>
  calls: number
  plans: number
}

// What the pane browses: the row highlighted, by its key and its file's,
// absent for the file changed last; the files l opened while the pane has
// the keys; the files h closed, the file changed last among them, which
// stay closed until l; whether the highlighted row's code shows beside the
// list, and from which line. Then the list as last drawn while browsing:
// its first row the highlight stops on, by its place among those rows, and
// the rows it had room for; the slot the pane's focus ring is on, as far as
// the map knows, absent off the rows; and whether the pane had the keys.
// And in a walkthrough: whether the code is to start at the lines a step
// points at, when next drawn; and whether n has asked for the next step,
// which comes with the tool's next call.
export type Browse = {
  cursor?: { path: string; key: string }
  opened: Set<string>
  shut: Set<string>
  isCodeShown: boolean
  codeTop: number
  first?: number
  listRoom: number
  ring?: number
  isFocused: boolean
  isSeeking: boolean
  isNextAsked: boolean
  // Whether the pane is to ask for the keys when Claude's turn ends: a walk
  // begun, or a step asked of Claude, in a turn, when the keys go nowhere.
  wantsKeys: boolean
}

// What the map has built, kept until the file or the turn changes: each
// file's diff this session, kept here too, so the pane shows it outside
// tmux; each file's diff as last built; its whole diff, every line of it
// in it, for a method's code; and each folder's repository, as found, null
// for none.
export type Built = {
  diffs: Map<string, string>
  views: Map<string, DiffView>
  wholes: Map<string, Whole | null>
  roots: Map<string, string | null>
}

// The session as the map sees it, what the pane browses, and what it has
// built.
export type Where = {
  cwd: string
  home: string
  // This session's id, and its own folder: the popup's list, each file's
  // diff, and each file as it was before this session first changed it.
  session: string
  dir?: string
  // The tmux pane showing this session, and that pane's folder, whose
  // `owner` names the session the popup there shows; absent outside tmux.
  pane?: string
  paneDir?: string
  // A background session has no tmux pane of its own: it is shown in the
  // pane you type to it from, which tmux names.
  isBackground: boolean
  // The folder's writes, one at a time, in order.
  queue: Promise<unknown>
  // Resolves once a starting session has read back its saved map, or could
  // not: a change or plan mapped before then would have the map saved over.
  // `restoredNow` resolves it.
  restoring?: Promise<void>
  restoredNow?: () => void
  // The key that gives the pane the keys from the prompt, as you bound it.
  focusKey: string
  // The map's colours, from the options.
  colours: Colours
  // The walkthrough tool's name, as registered.
  walkTool?: string
  // Said once a session: the pane opened but not drawn, the terminal too
  // narrow for Claude Code to place it unasked.
  isNarrowTold: boolean
  browse: Browse
  built: Built
}

// A file's diff as the pane and the popup show it: its lines from the
// first hunk, and where they came from when not this session's own.
export type DiffView = {
  lines: string[]
  note?: string
  // This session's own change: from its copy of the file, from git's
  // changes not yet committed, from the changes it kept one by one, or the
  // file's last commit.
  source: 'session' | 'uncommitted' | 'kept' | 'commit' | 'none'
}

// A file's whole diff, read line by line: each line marked as the diff
// marks it, and numbered as in the file now. A line removed takes the
// number of the line it was just above.
export type Whole = { mark: ' ' | '+' | '-'; text: string; line: number }[]

// What shows beside the list for the highlighted row: lines of a diff or
// of code, a line saying where they came from, or why there are none.
// Each line's number in the file now, where it has one, for pointing at:
// shown beside a method's lines, not beside a file's diff.
export type CodeLine = { number?: string; line?: number; text: string; colour?: 'added' | 'removed' | 'quiet' }

export type CodeView = { lines: CodeLine[]; note?: string; empty?: string }

// The popup folder's writes, one at a time, in order. One that fails goes
// to the debug log, and the next still runs.
export function queued(
  $: EngineInterface,
  where: Where,
  what: string,
  work: () => Promise<unknown>,
): Promise<unknown> {
  where.queue = where.queue.then(work).catch(error => logged($, what, error))

  return where.queue
}

// What went wrong in the map's own work, to the debug log alone: the map is
// only a view, so it never stops Claude or fills the transcript.
export function logged($: EngineInterface, what: string, error: unknown): void {
  $.ui.log(`${what}: ${error instanceof Error ? error.message : String(error)}`, { to: 'debug' })
}

// A hook of the map's that throws or runs out of time: to the debug log,
// and the event goes on as if the map were not there. Called from each
// hook's `.catch`, so no path of the map's is left unlogged. The engine
// takes only a function literal there.
export function failed<E, R>($: EngineInterface, what: string, e: E, next: ((e: E) => R) & Caught): R {
  logged($, what, next.error.message ?? `it took longer than ${next.error.budget} ms`)

  return next(e)
}

// Runs work at most `most` at a time, the rest waiting their turn in order.
export const limiter = (most: number) => {
  let running = 0
  const waiting: (() => void)[] = []

  return async <T,>(work: () => Promise<T>): Promise<T> => {
    if (running >= most) await new Promise<void>(go => waiting.push(go))

    running += 1

    try {
      return await work()
    } finally {
      running -= 1
      waiting.shift()?.()
    }
  }
}
