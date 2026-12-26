import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, ToolSpec } from 'claude-code'

import type { MapFile, Walk, WalkStep } from '../types'
import { languageOf, outline } from './outline'
import { changeOf, changeText, compared, fingerprint, hunks, laid, merged, placesOf } from './changes'
import type { Written } from './changes'
import { ASKED_KEPT, MAX_ASKED, MAX_CHANGE, MAX_MODEL_CALLS, MODEL, MODEL_MS } from './limits'
import { lowered, oneLine, parsed, planned, structured } from './plan'
import { isClaudesOwn, shown } from './paths'
import { badColours, coloursOf, sgrOf } from './colours'
import { listing, rowsOf, stepRows } from './rows'
import type { Row } from './rows'
import { popupList } from './popup'
import { MAP_FILE, beforeName, cacheOf, diffName, oldDiffName, tidied } from './cache'
import { failed, limiter, logged, queued } from './state'
import type { CodeView, Told, Where } from './state'
import { mapRead } from './saved'
import type { SavedMap } from './saved'
import {
  codeFor,
  countsOf,
  diffOf,
  diffsFor,
  headOf,
  keptBefore,
  rootOf,
  savedDiff,
} from './diffs'
import {
  NO_WALK,
  TRY_KEY,
  WALK_GIVEN,
  WALK_NEXT,
  WALK_SPEC,
  WALK_TOOL_NAMES,
  codeText,
  argsOf,
  isNone,
  isShowable,
  isWalkOf,
  isWalkOn,
  notesOf,
  rangesOf,
  isMissed,
  routeOf,
  stepAsked,
  stepKey,
  stepLabel,
  walkAnswer,
  walkContext,
  walkTo,
  goalOf,
  workOf,
} from './walkthrough'
import type { WalkAnswer, WalkInput } from './walkthrough'
import { POPUP_MS, POPUP_TITLE, VIEWER, paneTypedIn, pointed, seated } from './tmux'
import {
  codeColumn,
  codeHeadOf,
  codeLayout,
  framed,
  filePlace,
  keyRow,
  listColumn,
  listLayout,
  slotKey,
  slotOf,
  stepView,
} from './pane'
import type { PaneActions, PaneView, Room } from './pane'
import { planAsked, whyAsked } from './asks'
import type { Explaining, Reading } from './asks'
import { FOCUS_KEY, focusKeyOf } from './keys'

// The plugin state the engine keeps: here, beside every read and write of
// it, as the engine reads and writes an atom only in the file that makes it.
// The session's files, as the map shows them.
const files = atom({ plugin: 'cc-code-map', key: 'files' } as const, [], {
  shape: 'files-1',
})

// Set when you hide the pane: a change then leaves it hidden, and
// /code-map show shows it again.
const closed = atom({ plugin: 'cc-code-map', key: 'closed' } as const, false, {
  shape: 'closed-1',
})

// The last plan you approved, by file.
const plan = atom({ plugin: 'cc-code-map', key: 'plan' } as const, [], {
  shape: 'plan-1',
})

// A walkthrough under way, which /walkthrough has Claude drive with the
// walkthrough tool: no steps for none.
const walk = atom({ plugin: 'cc-code-map', key: 'walk' } as const, NO_WALK, {
  shape: 'walk-1',
})

const PANE = 'code-map'
const TITLE = 'Code map'
const COMMAND = 'code-map'
// What /code-map takes after it: for the pane, and for the popup.
const PANE_ARGS = ['hide', 'show', 'pane']
const ARGS = ['', 'popup', 'help', ...PANE_ARGS]
// How long after /code-map the keys move into the pane: once the prompt
// that ran it is empty again.
const FOCUS_DELAY_MS = 300
// The pane before any change: what will show there, and where to read more.
const EMPTY = 'No code changed yet. /code-map help says more. Each file Claude changes shows here, with its classes and methods.'

// /code-map help: the commands, then the pane's keys, as you bound yours.
const helpText = (focusKey: string): string =>
  [
    `/code-map, or ${focusKey}: browse the pane, with the keys in it.`,
    '/code-map popup: the map in a tmux popup; outside tmux, as text here.',
    '/code-map hide, show or pane: hide the pane, show it, or swap. Hidden, it stays hidden until shown.',
    '/walkthrough: Claude walks you through the changes, a step at a time, in the pane.',
    'In the pane: j and k, or the arrows, move; l opens a file, then shows the code; h hides it, then closes the file; Enter shows or hides the row\'s code; d and u scroll the code; Esc goes back.',
    'In a walkthrough: n is the next step, p the one before, and q ends it; Enter on a step goes there.',
  ].join('\n')
const WALKTHROUGH = 'cc-code-map:walkthrough'
// Above the prompt, the pane asks for this many rows, not a third of the
// screen, and more, up to the most, for the file changed last to fit.
// Docked beside a fullscreen transcript, it takes the dock's height.
const ROWS = 8
const MAX_ROWS = 16
// A walkthrough's pane: room for Claude's notes on a step above its code,
// and as much of the code as fits, so d is pressed less. Claude Code gives
// a pane no more than the screen spares, so this asks for plenty.
const WALK_ROWS = 40
// The ring is put back on the highlight a moment after a redraw, once the
// rows it lands on are drawn.
const REFOCUS_MS = 50
// The small model's work

// One line for each item the change touched, put on the map when it comes.
async function explain($: EngineInterface, ask: Explaining): Promise<void> {
  const reply = await $.model.complete({
    model: MODEL,
    prompt: whyAsked(ask),
    maxTokens: 600,
    effort: 'low',
    timeoutMs: MODEL_MS,
  })

  if (!reply.isAnswered) return

  const data = parsed(reply.text, '{', '}')

  if (!data || typeof data !== 'object' || Array.isArray(data)) return

  const reasons = new Map<string, string>()

  for (const [name, why] of Object.entries(data)) {
    if (typeof why === 'string' && why.trim() !== '') reasons.set(name, lowered(oneLine(why)))
  }

  const isLatest = (name: string) => ask.latest.get(`${ask.path}\n${name}`) === ask.seq
  const whole = reasons.get('*')

  await update($, files, list =>
    list.map(file => {
      if (file.path !== ask.path) return file

      // The file's own line, from its whole diff: kept with the diff it was
      // read from, so it is asked for again only once that differs.
      const isWhole = ask.noted !== undefined && whole !== undefined && isLatest('*')

      return {
        ...file,
        ...(isWhole ? { why: whole, noted: ask.noted } : {}),
        items: file.items.map(item => {
          const why = reasons.get(item.name)

          return why !== undefined && ask.names.includes(item.name) && isLatest(item.name)
            ? { ...item, why }
            : item
        }),
      }
    }),
  )
}

// Reads an approved plan into the map: from its Structure section, or else
// by the small model. Says whether it found anything.
async function readPlan($: EngineInterface, reading: Reading): Promise<boolean> {
  let found = structured(reading.text)

  if (found.length === 0) {
    if (!reading.mayAsk) return false

    const reply = await $.model.complete({
      model: MODEL,
      prompt: planAsked(reading.text),
      maxTokens: 2000,
      effort: 'low',
      timeoutMs: MODEL_MS,
    })

    if (!reply.isAnswered) return false

    found = planned(reply.text)
  }

  if (found.length === 0 || !reading.isLatest()) return false

  await update($, plan, () => found)

  return true
}

// The popup
//
// Under tmux, the map is also kept in files a popup reads, in a folder for
// the tmux pane Claude Code runs in: `list`, a line for each row; `start`,
// the row of the file changed last; and each file's changes this session,
// as a diff. `bin/code-map-view` shows them with fzf.

// Writes the popup's list from the map as it is now.
async function savedList($: EngineInterface, where: Where): Promise<void> {
  const dir = where.dir

  if (dir === undefined) return

  await queued($, where, 'writing the popup list', async () => {
    const list = await read($, files)
    const plans = await read($, plan)
    const { text, start } = popupList(list, plans, where.cwd, where.home, where.colours)
    // The popup's own colours, for its preview: each name, =, its escape.
    const colours = (['added', 'removed', 'changed', 'quiet'] as const)
      .map(key => `${key}=${sgrOf(where.colours[key])}\n`)
      .join('')

    // The map itself, read back when the session starts again, as by
    // --continue: plugin state ends with the process, and what it keeps
    // with the transcript is capped at 100,000 characters a value, which a
    // long session's map can pass.
    const map: SavedMap = { files: list, plan: plans, closed: await read($, closed), walk: await read($, walk) }

    // A plain write: $.fs.rename, to write it whole, is newer than the
    // Claude Code the mod is tested on. One cut short, restored reads as
    // not whole, and the map starts empty.
    await $.fs.write(`${dir}/${MAP_FILE}`, `${JSON.stringify(map)}\n`)
    // Then the popup's files: one failing leaves the map saved.
    await $.fs.write(`${dir}/list`, text)
    await $.fs.write(`${dir}/start`, `${start}\n`)
    await $.fs.write(`${dir}/colours`, colours)
  })
}

// A session started again, by --continue or --resume, with no map held:
// the map as it last saved it, if it did. Says whether it found files.
// What is not whole is left out, and said in the debug log: a map.json cut
// short, or a file or plan in it not as savedList wrote it.
async function restored($: EngineInterface, where: Where): Promise<boolean> {
  const dir = where.dir

  if (dir === undefined || (await read($, files)).length > 0) return false

  let text: string

  try {
    text = String(await $.fs.read(`${dir}/${MAP_FILE}`))
  } catch (error) {
    // None saved: a new session. One there but unreadable is logged.
    if (await $.fs.exists(`${dir}/${MAP_FILE}`).catch(() => false)) logged($, 'restoring the saved map', error)

    return false
  }

  const found = mapRead(text)

  if ('problem' in found) {
    logged($, 'restoring the saved map', found.problem)
    // Kept aside, as the map saved next writes over it.
    await $.fs
      .write(`${dir}/${MAP_FILE}.damaged`, text)
      .catch(error => logged($, 'keeping the damaged map aside', error))

    return false
  }

  if (found.left !== undefined) logged($, 'restoring the saved map', found.left)

  const { files: list, plan: plans, closed: isClosed, walk: walked } = found.map

  if (plans.length > 0 && (await read($, plan)).length === 0) await update($, plan, () => plans)
  if (isClosed) await update($, closed, () => true)
  if (list.length > 0) await update($, files, () => list)
  // A walkthrough under way: on the step it was on.
  if (list.length > 0 && isWalkOn(walked)) await update($, walk, () => walked)

  return list.length > 0
}

// Hides the pane, or lets it show again, kept with the map.
async function hidden($: EngineInterface, where: Where, isHidden: boolean): Promise<void> {
  await update($, closed, () => isHidden)
  void savedList($, where)
}

// A file's lines added and removed, from its diff as shown, where that is
// all of this session's change to it: so the two agree.
async function recounted($: EngineInterface, where: Where, path: string): Promise<void> {
  where.built.views.delete(path)
  where.built.wholes.delete(path)

  const view = await diffOf($, where, path)

  if (view.source !== 'session' && view.source !== 'uncommitted') return

  const counts = countsOf(view.lines)

  await update($, files, list => list.map(file => (file.path === path ? { ...file, ...counts } : file)))
}

// Diffs a session the map followed before kept in its pane's folder,
// under either name the map gave them, copied to this session's own
// folder. Only from a folder no session has pointed at yet: that one was
// this pane's session's alone.
async function recovered($: EngineInterface, where: Where): Promise<void> {
  const { dir, paneDir } = where

  if (dir === undefined || paneDir === undefined) return
  if (await $.fs.exists(`${paneDir}/owner`).catch(() => true)) return

  for (const file of await read($, files)) {
    const now = `${dir}/${diffName(file.path)}`

    if (await $.fs.exists(now).catch(() => true)) continue

    for (const name of [diffName(file.path), oldDiffName(file.path)]) {
      const old = await $.fs.read(`${paneDir}/${name}`).catch(() => undefined)

      if (typeof old === 'string' && old !== '') {
        await $.fs.write(now, old)
        break
      }
    }
  }
}

// The pane's rows for the file changed last, from its name to the last
// row, then the rule and the keys' row.
const rowsWanted = (rows: readonly Row[]): number => {
  const newest = rows.map(row => row.type === 'file' && row.file !== undefined).lastIndexOf(true)
  const needed = (newest === -1 ? rows.length : rows.length - newest) + 2

  return Math.min(Math.max(needed, ROWS), MAX_ROWS)
}

// A file's lines asked for as a turn ends: its whole diff, and its
// fingerprint, kept with the line.
type NoteWanted = { path: string; names: string[]; change: string; noted: string }

// After a turn, the map as the files now stand, Bash's changes too: each
// file's diff built again and its counts from it; each thing in it where
// it now is; and what changed in it read again from where its diff starts,
// so the list and the diff agree: this session's copy of the file, or,
// for git's diff, its last commit. Each thing keeps its line.
async function refreshed($: EngineInterface, where: Where): Promise<NoteWanted[]> {
  where.built.views.clear()
  where.built.wholes.clear()

  const list = await read($, files)
  // By path: the file as read, and as read again; and its whole diff.
  const fresh = new Map<string, { was: string; now: MapFile; diff: string }>()

  for (const file of list) {
    const now = await $.fs.read(file.path).then(String, () => undefined)
    const language = now === undefined ? undefined : languageOf(file.path, now)
    const view = await diffOf($, where, file.path)
    let items = file.items

    if (now !== undefined && language) {
      const outlined = outline(now, language)
      const before =
        view.source === 'session' && where.dir !== undefined
          ? await $.fs.read(`${where.dir}/${beforeName(file.path)}`).then(String, () => undefined)
          : view.source === 'uncommitted'
            ? await headOf($, file.path)
            : undefined

      if (before === undefined) {
        items = laid(file.items, [], placesOf(outlined))
      } else {
        const whys = new Map(file.items.map(item => [item.name, item.why]))

        items = laid([], compared(outline(before, language), outlined), placesOf(outlined)).map(item => {
          const why = whys.get(item.name)

          return why === undefined ? item : { ...item, why }
        })
      }
    }

    const counts =
      view.source === 'session' || view.source === 'uncommitted'
        ? countsOf(view.lines)
        : { added: file.added, removed: file.removed }

    const diff = view.source === 'session' || view.source === 'uncommitted' ? view.lines.join('\n') : ''

    fresh.set(file.path, { was: JSON.stringify(file), now: { ...file, ...counts, items }, diff })
  }

  // A file changed again meanwhile is newer than this reading: it stays.
  await update($, files, current =>
    current.map(file => {
      const seen = fresh.get(file.path)

      return seen !== undefined && seen.was === JSON.stringify(file) ? seen.now : file
    }),
  )
  // Each file whose diff differs from the one its line was read from, by
  // Edit, Write or Bash: its line asked for again, from the whole diff,
  // with a line on each method that has none.
  return [...fresh.values()].flatMap(({ now, diff }) => {
    const noted = fingerprint(diff)

    if (diff === '' || noted === now.noted) return []

    const names = now.items.filter(item => item.why === undefined && item.kind !== 'removed').map(item => item.name)

    return [{ path: now.path, names, change: diff.length > MAX_CHANGE ? `${diff.slice(0, MAX_CHANGE)}\n…` : diff, noted }]
  })
}

// The pane's rows: room for the code while it shows, else for the file
// browsed or changed last.
async function paneRows($: EngineInterface, where: Where): Promise<number> {
  if (where.browse.isCodeShown) return isWalkOn(await read($, walk)) ? WALK_ROWS : MAX_ROWS

  return rowsWanted((await paneView($, where, false)).rows)
}

// Opens the pane, or sizes it again, unless you hid it. The file changed
// last is then the one shown, unless you are in the pane, browsing, or a
// walkthrough is on a step.
async function reveal($: EngineInterface, where: Where): Promise<void> {
  const pane = (await $.ui.panes()).find(one => one.id === PANE)
  const isWalking = isWalkOn(await read($, walk))

  if (pane?.isFocused) return
  if (!pane && !isWalking && (await read($, closed))) return

  if (!isWalking) {
    where.browse.cursor = undefined
    where.browse.codeTop = 0
  }

  await paneOpened($, where)
}

// Opens the pane, or sizes it again: as many rows as paneRows asks for,
// unless given; and given the keys, when asked.
// Open but not drawn, as Claude Code places a pane unasked only on a wide
// terminal: a toast says so, once, and how to show it.
async function paneOpened($: EngineInterface, where: Where, rows?: number, isFocused = false): Promise<void> {
  const opened = await $.ui.open({
    id: PANE,
    title: TITLE,
    backgroundColor: where.colours.background,
    rows: rows ?? (await paneRows($, where)),
    ...(isFocused ? { focus: true } : {}),
  })

  if (!opened.isPlaced && !where.isNarrowTold && /columns/.test(opened.reason)) {
    where.isNarrowTold = true
    $.ui.toast(`Code map: the terminal is too narrow for the pane to show by itself. /code-map shows it.`)
    logged($, 'opening the pane', opened.reason)
  }
}

async function paneView($: EngineInterface, where: Where, isBrowsing: boolean): Promise<PaneView> {
  const list = await read($, files)
  const plans = await read($, plan)
  const w = await read($, walk)
  // The file changed last, or with none, the last a plan names.
  const heads = rowsOf(list, plans, where.cwd, where.home, false, new Set()).filter(row => row.type === 'file')
  const newest = (heads.filter(row => row.type === 'file' && row.file !== undefined).pop() ?? heads.pop())?.key

  // Its file gone, as when a plan is replaced: back to the file changed
  // last. Said in the view, for the pane's handler to keep.
  const kept = where.browse.cursor
  const cursor = kept !== undefined && heads.some(row => row.key === kept.path) ? kept : undefined

  // Browsing, as a file tree: the file changed last and the files l
  // opened, less those h closed, and the file of a method the highlight is
  // on. The highlight passes over a closed file. At rest, the file of a
  // method the highlight was left on, else the file changed last. (A walk
  // lists its route instead.)
  const inFile = cursor !== undefined && cursor.key !== cursor.path ? cursor.path : undefined
  const opened = new Set<string>()

  if (isBrowsing) {
    opened.add(newest ?? '')
    for (const path of where.browse.opened) opened.add(path)
    if (inFile !== undefined) opened.add(inFile)
    for (const path of where.browse.shut) opened.delete(path)
  } else {
    opened.add(inFile ?? newest ?? '')
  }

  // Walking, the list is the route. Else, a change's one line is not in
  // the list: it heads the row's code.
  const isWalking = isWalkOn(w)
  const rows = isWalking
    ? stepRows(w.steps, list, where.cwd, where.home, TRY_KEY)
    : rowsOf(list, plans, where.cwd, where.home, false, opened).filter(row => row.type !== 'why')
  const stops = rows.map((_, at) => at)
  const placeOf = (key: string | undefined) => stops.findIndex(at => rows[at]?.key === key)

  if (isWalking) {
    const here = w.steps[w.at]!
    const on = kept !== undefined && placeOf(kept.key) !== -1 ? kept : undefined

    return { rows, stops, at: Math.max(placeOf(on?.key ?? stepKey(here) ?? TRY_KEY), 0), cursor: on }
  }

  // The row highlighted; gone, as a method renamed, its file's; else the
  // file changed last.
  const at = [cursor?.key, cursor?.path, newest].map(placeOf).find(found => found !== -1) ?? 0

  return { rows, stops, at, cursor }
}

// The highlight moved to another row, as `to` names it among the rows the
// highlight stops on, given where the list starts: its code starts at its
// top, and the list keeps a row either side of it in view. Says the slot it
// is then drawn in.
async function moved(
  $: EngineInterface,
  where: Where,
  to: (view: PaneView, first: number) => number,
): Promise<number> {
  const before = await paneView($, where, true)
  const from = framed(before, where.browse.listRoom, where.browse.first ?? before.at - 1)
  const at = Math.min(Math.max(to(before, from), 0), Math.max(before.stops.length - 1, 0))
  const row = before.rows[before.stops[at] ?? -1]

  if (row !== undefined && row.key !== where.browse.cursor?.key) {
    where.browse.cursor = { path: row.path, key: row.key }
    where.browse.codeTop = 0
  }

  const after = await paneView($, where, true)

  where.browse.first = framed(after, where.browse.listRoom, from)
  $.ui.invalidate('ui.render')

  return after.at - where.browse.first
}

// The pane's focus ring onto the highlight, where it is not: as a key
// moves it, or the list changes under it.
async function refocused($: EngineInterface, where: Where, slot: number, after = 0): Promise<void> {
  if (where.browse.ring === slot && after === 0) return

  where.browse.ring = slot

  try {
    if (after > 0) await $.clock.sleep(after)

    await $.ui.focus({ requestId: PANE, key: slotKey(slot) })
  } catch (error) {
    logged($, 'moving the highlight', error)
  }
}

// j and k: one row down or up, stopping at either end. ↑ and ↓ move it
// the same way, through the ring: see the ui.focus hook.
async function stepped($: EngineInterface, where: Where, by: number): Promise<void> {
  await refocused($, where, await moved($, where, view => view.at + by))
}

// The highlighted row's code beside the list, shown or hidden; the pane
// takes more rows for it.
async function codeShown($: EngineInterface, where: Where, isShown: boolean): Promise<void> {
  where.browse.isCodeShown = isShown
  where.browse.codeTop = 0
  $.ui.invalidate('ui.render')
  await paneOpened($, where)
  // Drawn again once the pane has its new rows: the first drawing came
  // before them, and the code waited for the next key.
  $.ui.invalidate('ui.render')
}

// h and l, as in a file tree. l goes in: it opens the highlighted file,
// then goes to its first row, then shows that row's code. h comes back
// out: it hides the code, then closes the file, the highlight going up to
// it. A file h closed stays closed while you browse.
async function folded($: EngineInterface, where: Where, isOpening: boolean): Promise<void> {
  const view = await paneView($, where, true)
  const row = view.rows[view.stops[view.at] ?? -1]

  // The route has no files to open or close.
  if (row === undefined || row.type === 'step') return

  if (isOpening) {
    const next = view.rows[view.stops[view.at + 1] ?? -1]
    const hasRows = next !== undefined && next.type !== 'file' && next.path === row.path

    // A closed file with nothing to list has nothing to open: straight to
    // its code.
    if (row.type === 'file' && !row.isOpen && row.count > 0) {
      where.browse.shut.delete(row.path)
      where.browse.opened.add(row.path)
      await refocused($, where, await moved($, where, now => now.at))
    } else if (row.type === 'file' && hasRows) {
      await stepped($, where, 1)
    } else if (!where.browse.isCodeShown) {
      await codeShown($, where, true)
    }

    return
  }

  if (where.browse.isCodeShown) return codeShown($, where, false)

  where.browse.shut.add(row.path)
  where.browse.opened.delete(row.path)

  const slot = await moved($, where, ({ rows, stops }) =>
    stops.findIndex(at => rows[at]?.type === 'file' && rows[at]?.path === row.path),
  )

  await refocused($, where, slot)
}

// Enter, or a click, on a row: on the highlighted one, its code beside the
// list shows or goes; on another, the highlight moves there and its code
// shows. The pane takes more rows for the code.
async function rowPressed($: EngineInterface, where: Where, key: string): Promise<void> {
  const view = await paneView($, where, true)
  const row = view.rows.find(one => one.key === key)

  // Walking: the walk goes to that step.
  if (row?.type === 'step') return stepTo($, where, row.at)

  if (view.rows[view.stops[view.at] ?? -1]?.key === key) {
    where.browse.isCodeShown = !where.browse.isCodeShown
    where.browse.codeTop = 0
    $.ui.invalidate('ui.render')
  } else {
    where.browse.isCodeShown = true
    await refocused($, where, await moved($, where, next => next.stops.findIndex(at => next.rows[at]?.key === key)))
  }

  await paneOpened($, where)
  // As for l: drawn again with the pane's new rows.
  $.ui.invalidate('ui.render')
}

// d and u, PageDown and PageUp, the wheel: the code down or up.
function codeScrolled($: EngineInterface, where: Where, by: number) {
  where.browse.codeTop = Math.max(where.browse.codeTop + by, 0)
  $.ui.invalidate('ui.render')
}

// The walkthrough
//
// /walkthrough has Claude go through the session's changes one step at a
// time, in the order the code runs. It gives the walkthrough tool the
// route, then calls it for each step: the pane moves there and shows the
// step's code, the lines that matter tinted, and the tool answers with
// that code, numbered. Claude says four lines and waits; n in the pane
// asks for the next step.

// The pane onto the step a walk is on: its row highlighted, the list drawn
// again around it, and its code showing, from the lines it points at.
function followed($: EngineInterface, where: Where, w: Walk): void {
  const step = w.steps[w.at]
  const key = step === undefined ? undefined : stepKey(step)

  where.browse.cursor = step === undefined ? undefined : { path: step.path ?? '', key: key ?? TRY_KEY }
  // A file h closed opens again for a step in it.
  if (step?.path !== undefined) where.browse.shut.delete(step.path)
  where.browse.isCodeShown = true
  where.browse.codeTop = 0
  where.browse.first = undefined
  where.browse.isSeeking = true
  where.browse.isNextAsked = false
  $.ui.invalidate('ui.render')
}

// A step's code as the pane shows it: its method's lines, else its file's
// diff; none for Try it. Its file or method no longer on the map, as when
// changed since the route was given: gone, and why.
async function stepCodeOf(
  $: EngineInterface,
  where: Where,
  step: WalkStep,
): Promise<{ code?: CodeView; gone?: string }> {
  if (step.path === undefined) return {}

  const file = (await read($, files)).find(one => one.path === step.path)
  const item = file?.items.find(one => one.name === step.name)

  if (file === undefined) return { gone: 'its file is not on the code map now' }
  if (step.name !== undefined && item === undefined) {
    return { gone: `${step.name} is not in it now, as renamed or removed since the route was given` }
  }

  const row: Row =
    item !== undefined
      ? { type: 'item', key: stepKey(step)!, path: file.path, item }
      : { type: 'file', key: file.path, path: file.path, label: '', file, isOpen: true, count: file.items.length }

  return { code: await codeFor($, where, row) }
}

// The small model's asks for lines: what it is told, how many run at once,
// and whether the option has it on.
type Notes = { told: Told; asking: ReturnType<typeof limiter>; isOn: boolean }

// Asks the small model for the lines on a file's methods, and with
// `noted`, the fingerprint of its whole diff given as the change, the
// file's own line. Each line kept is the latest asked for: a reply that
// comes after a newer one's is dropped. Off with the option.
function noteAsked(
  $: EngineInterface,
  where: Where,
  { told, asking, isOn }: Notes,
  { path, names, change, noted }: { path: string; names: string[]; change: string; noted?: string },
): void {
  if (!isOn) return

  const keys = [...names, ...(noted === undefined ? [] : ['*'])].map(name => `${path}\n${name}`)

  told.calls += 1

  const seq = told.calls

  for (const key of keys) told.latest.set(key, seq)

  void asking(() =>
    explain($, {
      path,
      label: shown(path, where.cwd, where.home),
      names,
      asked: told.asked.join('\n\n').slice(-MAX_ASKED),
      change,
      seq,
      latest: told.latest,
      ...(noted === undefined ? {} : { noted }),
    }),
  )
    // The lines take rows too.
    .then(async () => {
      await savedList($, where)
      await reveal($, where)
    })
    // This call is done: its own places in `latest` go.
    .finally(() => {
      for (const key of keys) if (told.latest.get(key) === seq) told.latest.delete(key)
    })
    .catch(error => logged($, 'writing the line for a change', error))
}

// A call of the walkthrough tool: the route, a step, or the end.
async function walked($: EngineInterface, where: Where, input: WalkInput): Promise<WalkAnswer> {
  if (input.end === true) {
    await walkEnded($, where)

    return { result: 'The walkthrough is over: the pane shows the map again.' }
  }

  const isNew = !isNone(input.steps)
  let w = await read($, walk)

  if (isNew) {
    const steps = routeOf(input.steps, await read($, files), where)

    if (typeof steps === 'string') return { deny: steps }

    const goal = goalOf(input.goal)

    if (typeof goal === 'object') return { deny: goal.problem }

    w = { ...(goal === undefined ? {} : { goal }), steps, at: -1, lines: [], walked: [] }
  }

  if (w.steps.length === 0) return { deny: 'No walkthrough is under way: give `steps`, the route, with `step: 1`.' }

  const step = isNone(input.step) && isNew ? 1 : input.step

  if (typeof step !== 'number' || !Number.isInteger(step) || step < 1 || step > w.steps.length) {
    return { deny: `\`step\` is a number from 1 to ${w.steps.length}.` }
  }

  const lines = rangesOf(input.lines)

  if (typeof lines === 'string') return { deny: lines }

  const notes = notesOf(input.notes)

  if (notes !== undefined && !Array.isArray(notes)) return { deny: notes.problem }

  const next = walkTo(w, step - 1, isNew, isNone(input.lines) ? undefined : lines, notes)
  const shown = next.steps[next.at]!
  const { code, gone } = await stepCodeOf($, where, shown)

  // Each refusal leaves the walk as it was, the pane on its step.
  if (gone !== undefined) {
    return {
      deny: `Step ${step}, ${stepLabel(shown, where)}, is no longer on the code map: ${gone}. Give the route again as \`steps\`, as the code map now lists it.`,
    }
  }

  if (isMissed(next, code)) {
    return {
      deny: `None of the lines you pointed at are in step ${step}'s code. Its code, numbered as in the file now:\n\n${codeText(code, next)}\n\nCall again with this \`step\` and the right \`lines\`${isNew ? ', with the route' : ''}${notes === undefined ? '' : ', and the notes'}.`,
    }
  }

  // A route given with lines for its other steps: each checked now, as
  // the pane goes to them with no call.
  if (isNew) {
    for (const [place, one] of next.steps.entries()) {
      if (place === next.at || (one.lines?.length ?? 0) === 0) continue

      const there = walkTo(next, place, false, undefined, undefined)
      const found = await stepCodeOf($, where, one)

      if (isMissed(there, found.code)) {
        return {
          deny: `None of the lines given for step ${place + 1}, ${stepLabel(one, where)}, are in its code. Its code, numbered as in the file now:\n\n${codeText(found.code, there)}\n\nGive the route again, with the right \`lines\` for step ${place + 1}.`,
        }
      }
    }
  }

  await update($, walk, () => next)
  followed($, where, next)
  void savedList($, where)
  // A new walk asks for the keys for the pane, so n goes on from step 1.
  // Claude Code gives them only over an idle, empty prompt, which a turn
  // is not: a toast says how to give them.
  await paneOpened($, where, WALK_ROWS, isNew)

  // Asked mid-turn, the keys go nowhere: asked again as the turn ends.
  if (isNew) where.browse.wantsKeys = true

  // The whole route with its notes: the pane goes on alone.
  if (isNew && next.steps.every((_, place) => isShowable(next, place))) {
    return {
      result: `Step ${next.at + 1} of ${next.steps.length} shows in the pane: ${stepLabel(next.steps[next.at]!, where)}, "${next.steps[next.at]!.title}". The pane lists the route, and shows each step's code with your notes above it.\n\n${WALK_GIVEN}`,
    }
  }

  return { result: walkAnswer(where, next, code) }
}

// The walk over: the map as it was before it. Says whether one was on.
async function walkCleared($: EngineInterface, where: Where): Promise<boolean> {
  if ((await read($, walk)).steps.length === 0) return false

  await update($, walk, () => NO_WALK)
  where.browse.cursor = undefined
  where.browse.isCodeShown = false
  where.browse.codeTop = 0
  where.browse.isNextAsked = false
  void savedList($, where)
  $.ui.invalidate('ui.render')

  return true
}

// The walkthrough tool's name, registering it if this load has not: after
// a reload, session.start registers it again unawaited, so a call can come
// first.
async function walkToolOf($: EngineInterface, where: Where): Promise<string | undefined> {
  if (where.walkTool !== undefined) return where.walkTool

  try {
    where.walkTool = (await $.tool.register(WALK_SPEC)).tool
  } catch (error) {
    logged($, 'registering the walkthrough tool', error)
  }

  return where.walkTool
}

// Ended: the pane back to its size, or hidden again if you had hidden it.
async function walkEnded($: EngineInterface, where: Where): Promise<void> {
  if (!(await walkCleared($, where))) return

  const pane = (await $.ui.panes()).find(one => one.id === PANE)

  if (pane === undefined) return

  if (await read($, closed)) {
    await $.ui.close({ id: PANE })

    return
  }

  await paneOpened($, where)
}

// The pane to step `to` of the walk: by itself, when the step has its
// notes, from the route or an earlier call; else asked of Claude, once
// until it comes. Past the last step, the walk ends.
async function stepTo($: EngineInterface, where: Where, to: number): Promise<void> {
  const w = await read($, walk)

  if (!isWalkOn(w) || to < 0 || to === w.at) return
  if (to >= w.steps.length) return walkEnded($, where)

  if (isShowable(w, to)) {
    const next = walkTo(w, to, false, undefined, undefined)

    // Its method gone since, as renamed: Claude shows it as it is now.
    if ((await stepCodeOf($, where, next.steps[to]!)).gone === undefined) {
      await update($, walk, () => next)
      followed($, where, next)
      void savedList($, where)

      return
    }
  }

  if (where.browse.isNextAsked) return

  where.browse.isNextAsked = true
  where.browse.wantsKeys = true
  $.ui.invalidate('ui.render')
  // Not taken, as by a hook's refusal: n may ask again.
  void $.prompt
    .submit({ text: stepAsked(to, w.at) })
    .then(result => {
      if (result.drop !== undefined) where.browse.isNextAsked = false
    })
    .catch(error => {
      where.browse.isNextAsked = false
      logged($, 'asking for the next step', error)
    })
}

// At a turn's end, the pane takes the keys for a walk under way, a moment
// after, as the prompt is free again; if it is not given them, as when
// something is typed by then, a toast says how.
async function walkKeys($: EngineInterface, where: Where): Promise<void> {
  await $.clock.sleep(FOCUS_DELAY_MS)

  if (!isWalkOn(await read($, walk))) return

  const before = (await $.ui.panes()).find(one => one.id === PANE)

  if (before?.isFocused) return

  await paneOpened($, where, WALK_ROWS, true)

  const pane = (await $.ui.panes()).find(one => one.id === PANE)

  if (!pane?.isFocused) $.ui.toast(`Code map: ${where.focusKey} gives the walkthrough the keys, then n and p; q ends it.`)
}

// n and p, j and k: a step on, or back.
async function stepBy($: EngineInterface, where: Where, by: number): Promise<void> {
  await stepTo($, where, (await read($, walk)).at + by)
}

// The map at a session's start: as it was, if started again; its files'
// repositories learnt; the pane on a walkthrough's step; then the popup's
// files written, and the cache tidied, in the queue.
async function mapStarted($: EngineInterface, where: Where): Promise<void> {
  // Started again, as by --continue: the map as it was.
  const isRestored = await restored($, where)

  where.restoredNow?.()

  // Claude's own files, mapped before the map left them out, go; files
  // mapped before the map knew their repository learn it.
  const unrooted = (await read($, files)).filter(
    file => file.root === undefined && !isClaudesOwn(file.path, where.cwd, where.home),
  )
  const roots = new Map(
    await Promise.all(unrooted.map(async file => [file.path, await rootOf($, where, file.path)] as const)),
  )

  // Against the map as it is now, not as read before the waits above: a
  // change mapped meanwhile, as after a reload, is kept.
  await update($, files, current =>
    current
      .filter(file => !isClaudesOwn(file.path, where.cwd, where.home))
      .map(file => {
        const root = file.root === undefined ? roots.get(file.path) : undefined

        return root === undefined ? file : { ...file, root }
      }),
  )

  // Reloaded or restarted in a walkthrough: the pane on its step.
  const w = await read($, walk)

  if (isWalkOn(w)) followed($, where, w)

  // Reloaded, or resumed: the list as the map holds it.
  await savedList($, where)
  // Restored, the pane shows it again, unless you had hidden it.
  if (isRestored) void queued($, where, 'showing the map again', () => reveal($, where))
  void queued($, where, 'recovering older diffs', () => recovered($, where))
  void queued($, where, 'pointing the pane at this session', () => pointed($, where, false))
  void queued($, where, 'tidying the popup files', () => tidied($, where))
}

export const register: Register = (on, options) => {
  // The session's folder and your home, for showing paths, and the popup's
  // folder.
  const where: Where = {
    cwd: '',
    home: '',
    session: '',
    isBackground: false,
    queue: Promise.resolve(),
    focusKey: FOCUS_KEY,
    colours: coloursOf(options, false),
    isNarrowTold: false,
    browse: {
      opened: new Set(),
      shut: new Set(),
      isCodeShown: false,
      codeTop: 0,
      listRoom: ROWS - 2,
      isFocused: false,
      isSeeking: false,
      isNextAsked: false,
      wantsKeys: false,
    },
    built: { diffs: new Map(), views: new Map(), wholes: new Map(), roots: new Map() },
  }

  const explains = options.explain !== false
  // What the small model is told, and its calls so far.
  const told: Told = { asked: [], latest: new Map(), calls: 0, plans: 0 }
  // The small model's calls for the lines, a few at once: a burst of edits
  // waits its turn rather than asking all at once.
  const asking = limiter(MAX_MODEL_CALLS)

  const noting: Notes = { told, asking, isOn: explains }

  on('session.start', async ($, e, next) => {
    where.restoring = new Promise(resolve => (where.restoredNow = resolve))

    const pane = (await $.env.get('TMUX_PANE').catch(() => undefined)) ?? ''
    const kind = (await $.env.get('CLAUDE_CODE_SESSION_KIND').catch(() => undefined)) ?? ''

    where.cwd = e.cwd
    where.home = (await $.env.get('HOME').catch(() => undefined)) ?? ''
    where.focusKey = await focusKeyOf($, where.home)
    where.session = (await $.session.id().catch(() => '')).replace(/[^A-Za-z0-9_-]/g, '')
    where.isBackground = kind === 'bg'
    const tmux = await $.env.get('TMUX').catch(() => undefined)
    const exact = await $.env.get('CLAUDE_CODE_TMUX_TRUECOLOR').catch(() => undefined)
    where.colours = coloursOf(options, Boolean(tmux) && !exact)

    const bad = badColours(options)

    if (bad.length > 0) {
      $.ui.toast(`Code map: ${bad.join(', ')} ${bad.length === 1 ? 'is not a colour' : 'are not colours'}, so ${bad.length === 1 ? 'its default is' : 'their defaults are'} used.`)
    }
    where.dir =
      where.home === '' || where.session === '' ? undefined : `${cacheOf(where.home)}/sessions/${where.session}`
    seated(where, pane === '' ? undefined : pane)

    // /code-map, and the tool /walkthrough moves the pane with: first, so a
    // map that fails to come back still leaves them.
    try {
      await $.command.register({
        name: COMMAND,
        description:
          'Browse the changes Claude made this session in the pane; /code-map popup, hide, show, pane or help',
        argumentHint: '[popup | hide | show | pane | help]',
      })
    } catch (error) {
      logged($, 'registering /code-map', error)
    }

    await walkToolOf($, where)

    try {
      await mapStarted($, where)
    } catch (error) {
      // The session starts with the map as far as it got.
      logged($, 'starting the map', error)
      where.restoredNow?.()
    }

    return next(e)
  }).catch(($, e, next) => {
    // Failed or too slow: changes wait no longer.
    where.restoredNow?.()

    return failed($, 'starting the session', e, next)
  })

  on('prompt.submit', async ($, e, next) => {
    // Not n's "Next step.", which says nothing a change was for.
    const isAsked = e.text === WALK_NEXT || /^Step \d+\.$/.test(e.text)

    if (!e.text.startsWith('/') && e.text.trim() !== '' && !isAsked) {
      told.asked = [...told.asked, e.text.trim()].slice(-ASKED_KEPT)
    }

    // Typed while walking: Claude is told the step the pane is on, and the
    // pane takes the keys back once it has answered.
    const w = await read($, walk)

    if (isWalkOn(w) && e.origin.kind === 'composer' && !e.text.startsWith('/')) {
      where.browse.wantsKeys = true

      return next({ ...e, context: [...(e.context ?? []), walkContext(w, where)] })
    }

    // You typed to this session: the popup in your pane shows its map. Not
    // a notice, a schedule or another session's message, which come while
    // you may be in another pane.
    if (e.origin.kind === 'composer') {
      void queued($, where, 'pointing the pane at this session', async () => {
        if (where.isBackground) seated(where, (await paneTypedIn($)) ?? where.pane)

        await pointed($, where, true)
      })
    }

    return next(e)
  }).catch(($, e, next) => failed($, 'reading your message', e, next))

  on('command.run', { command: COMMAND }, async ($, e) => {
    // As typed, in any case: /code-map Popup is /code-map popup.
    const args = e.args.trim().toLowerCase()

    if (!ARGS.includes(args)) {
      const near = ARGS.find(
        known => known !== '' && (args.toLowerCase().startsWith(known) || known.startsWith(args.toLowerCase())),
      )

      return {
        text: `/code-map doesn't know "${oneLine(args)}".${near === undefined ? '' : ` Did you mean /code-map ${near}?`} Try /code-map help.`,
        isTextDisplayOnly: true,
      }
    }

    // `/code-map help`: what each command does, and the pane's keys.
    if (args === 'help') return { text: helpText(where.focusKey), isTextDisplayOnly: true }

    // `/code-map`: the pane, with the keys in it, on the file changed last.
    // The keys go to a pane only over an empty prompt, which holds the
    // command until it has run: asked for a moment after.
    if (args === '') {
      await hidden($, where, false)
      where.browse.cursor = undefined
      where.browse.opened.clear()
      where.browse.shut.clear()
      where.browse.first = undefined
      where.browse.codeTop = 0

      const rows = await paneRows($, where)

      await paneOpened($, where, rows)
      // Not given the keys, as when something is typed at the prompt by
      // then: a toast says how to give them.
      void (async () => {
        await $.clock.sleep(FOCUS_DELAY_MS)
        await paneOpened($, where, rows, true)

        const pane = (await $.ui.panes()).find(one => one.id === PANE)

        if (!pane?.isFocused) $.ui.toast(`Code map: press ${where.focusKey} to browse it.`)
      })().catch(error => logged($, 'moving the keys into the pane', error))

      return {}
    }

    // `/code-map hide` and `/code-map show` say which; `/code-map pane`
    // swaps. Hidden this way, or with its ✕, the pane stays hidden until
    // shown here. With fullscreen off under tmux, Claude Code gets no
    // clicks, so this is the way to hide it there.
    if (PANE_ARGS.includes(args)) {
      const isOpen = (await $.ui.panes()).some(pane => pane.id === PANE)

      if (args === 'hide' || (args === 'pane' && isOpen)) {
        // Hidden, a walkthrough ends.
        await walkCleared($, where)
        await hidden($, where, true)

        if (isOpen) await $.ui.close({ id: PANE })

        return { text: 'Code map pane hidden. /code-map show brings it back.' }
      }

      await hidden($, where, false)
      await reveal($, where)

      return { text: 'Code map pane shown. /code-map hide hides it.' }
    }

    // `/code-map popup`; outside tmux, the map as text, for you alone.
    if (where.isBackground && where.pane === undefined) seated(where, await paneTypedIn($))

    if (where.pane === undefined || where.dir === undefined) {
      return {
        text: listing(
          await read($, files),
          await read($, plan),
          where.cwd,
          where.home,
          'No code changed yet this session.',
        ),
        isTextDisplayOnly: true,
      }
    }

    await savedList($, where)
    await queued($, where, 'pointing the pane at this session', () => pointed($, where, true))

    // The popup holds the call until it closes, so it isn't waited on.
    void $.process
      .run(
        [
          'tmux',
          'display-popup',
          '-E',
          '-w',
          '90%',
          '-h',
          '90%',
          '-T',
          POPUP_TITLE,
          '-t',
          where.pane,
          `${$.plugin.root}/${VIEWER}`,
          where.pane,
        ],
        { timeoutMs: POPUP_MS },
      )
      .then(ran => {
        if (ran.exitCode !== 0) {
          $.ui.toast(
            `Code map popup: ${ran.stderr.trim() === '' ? `tmux stopped with ${ran.exitCode}` : oneLine(ran.stderr)}`,
          )
        }
      })
      .catch(error => {
        $.ui.toast(`Code map popup: ${error instanceof Error ? oneLine(error.message) : 'it could not open'}`)
      })

    return {}
  }).catch(($, e, next) => {
    logged($, `running ${`/code-map ${e.args.trim()}`.trim()}`, next.error.message ?? 'it took too long')

    return { text: 'The code map could not do that: the debug log says why.', isTextDisplayOnly: true }
  })

  // The turn is over: the map read again from the files, for what Bash
  // changed and where things now are. A subagent's turn is part of yours.
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)

    if (e.agentId === undefined) {
      // A next step n asked for and Claude did not show: n asks again.
      where.browse.isNextAsked = false
      // A walk begun, or a step or a question asked, this turn: the pane
      // takes the keys, now the prompt is free, so n and p go on.
      if (where.browse.wantsKeys) {
        where.browse.wantsKeys = false
        void walkKeys($, where).catch(error => logged($, 'giving the walkthrough the keys', error))
      }
      // Your key, read again: one bound since the session started is named.
      void focusKeyOf($, where.home)
        .then(key => {
          where.focusKey = key
        })
        .catch(error => logged($, 'reading your keybindings', error))
      void queued($, where, 'reading the files again after a turn', async () => {
        for (const one of await refreshed($, where)) noteAsked($, where, noting, one)
      })
      void savedList($, where)
        .then(() => $.ui.invalidate('ui.render'))
        .catch(error => logged($, 'drawing the pane again after a turn', error))
    }

    return done
  }).catch(($, e, next) => failed($, 'reading the map again after a turn', e, next))

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person') {
      try {
        await walkCleared($, where)
        await hidden($, where, true)
      } catch (error) {
        logged($, 'hiding the pane', error)
      }
    }

    return next(e)
  }).catch(($, e, next) => failed($, 'hiding the pane', e, next))

  // A plan you approve: what it will write joins the map, dim, until
  // written.
  on('tool.call', { tool: 'ExitPlanMode' }, async ($, e, next) => {
    const ran = await next(e)

    try {
      const text = (ran.result as { plan?: unknown } | undefined)?.plan

      if (ran.deny === undefined && !ran.isError && typeof text === 'string' && text.trim() !== '') {
        await where.restoring
        // Only the last plan you approved is shown, even if it can't be read.
        await update($, plan, () => [])
        await savedList($, where)
        told.plans += 1

        const seq = told.plans

        void (async () => {
          if (await readPlan($, { text, mayAsk: explains, isLatest: () => told.plans === seq })) {
            await savedList($, where)
            await reveal($, where)
          }
        })().catch(error => logged($, 'reading the plan', error))
      }
    } catch (error) {
      // The map goes without the plan.
      logged($, 'reading the plan', error)
    }

    return ran
  }).catch(($, e, next) => failed($, 'reading the plan', e, next))

  // Each change Claude makes to a file, once it is written. The map is only
  // a view: whatever goes wrong here, the call's own result goes back as it
  // came.
  on('tool.call', { tool: ['Edit', 'Write'] }, async ($, e, next) => {
    const ran = await next(e)

    try {
      const result = ran.result as Written | undefined

      if (
        ran.deny === undefined &&
        !ran.isError &&
        result &&
        typeof result.filePath === 'string' &&
        result.staged !== true &&
        // Claude's own files, its plans, memory and scratchpad, are not
        // the code it is writing.
        !isClaudesOwn(result.filePath, where.cwd, where.home)
      ) {
        await where.restoring

        const { path, counts, change } = changeOf(result, result.filePath)
        const root = await rootOf($, where, path)

        // Told inside the update, so two changes to a new file at once
        // don't both take it for new and start its diff over.
        let isNew = false

        await update($, files, list => {
          isNew = !list.some(file => file.path === path)

          return merged(list, path, counts, change, root)
        })

        if (isNew) await keptBefore($, where, path, result)

        await savedDiff($, where, path, isNew, hunks(result))
        await queued($, where, 'counting a change from its diff', () => recounted($, where, path))
        await savedList($, where)
        await reveal($, where)

        // A line on each method this change touched, now; the file's own
        // line as the turn ends, from its whole diff.
        const names = (change?.items ?? []).map(item => item.name)

        if (names.length > 0) noteAsked($, where, noting, { path, names, change: changeText(result) })
      }
    } catch (error) {
      // Left out of the map.
      logged($, 'mapping a change', error)
    }

    return ran
  }).catch(($, e, next) => failed($, 'mapping a change', e, next))

  // /walkthrough: the skill's words, then the map.
  on('skill.prompt', { skill: WALKTHROUGH }, async ($, e, next) => {
    const base = await next(e)
    // One piece of work: the repository named after /walkthrough, else the
    // one changed last. The others are named, for another walk.
    const work = workOf(await read($, files), await read($, plan), argsOf(base.text), where.cwd, where.home)
    const map = listing(
      work.files,
      work.plans,
      where.cwd,
      where.home,
      'The code map is empty: no code was changed this session. Say so in one line.',
    )
    const diffs = await diffsFor($, where, work.files)
    const unmatched =
      work.unmatched === undefined ? '' : `: nothing on the map matched "${oneLine(work.unmatched)}", so it is the work changed last`
    const others =
      work.others.length === 0 && work.unmatched === undefined
        ? ''
        : `\n\nThis walk is of ${work.label}${unmatched}.${
            work.others.length === 0
              ? ''
              : ` Also changed this session, and left out of it: ${work.others
                  .map(other => `${other.label} (${other.count} file${other.count === 1 ? '' : 's'})`)
                  .join('; ')}. Before step 1, say so in one line: /walkthrough with one of those names walks it.`
          }`
    const w = await read($, walk)
    const walkTool = await walkToolOf($, where)
    const tool =
      walkTool === undefined
        ? '\n\nThere is no walkthrough tool this session: walk through in the chat alone.'
        : `\n\nThe walkthrough tool is ${walkTool}.`
    // A walkthrough under way, as after --continue: carried on, if it is
    // of this work and short enough.
    const under = !isWalkOn(w)
      ? ''
      : !isWalkOf(w, work.files)
        ? ` A walkthrough of other work, or longer than a route may be now, is under way, on step ${w.at + 1} of ${w.steps.length}: give this one a new route.`
        : ` A walkthrough is under way, on step ${w.at + 1} of ${w.steps.length}: ${stepLabel(w.steps[w.at]!, where)}, "${w.steps[w.at]!.title}". Carry on from there, calling the tool with step ${w.at + 1}, its lines and its notes, unless I ask to start again.`

    return { ...base, text: `${base.text}\n\n${map}${diffs}${others}${tool}${under}` }
  }).catch(($, e, next) => failed($, 'adding the map to /walkthrough', e, next))

  // The walkthrough tool, served here, ahead of the permission check: it
  // only moves the pane.
  on('tool.call', { tool: WALK_TOOL_NAMES }, async ($, e, next) => {
    // Another plugin's tool of the name, or none of ours registered.
    if (e.tool !== (await walkToolOf($, where))) return next(e)

    try {
      return await walked($, where, e as unknown as WalkInput)
    } catch (error) {
      logged($, 'showing a walkthrough step', error)

      return { deny: 'The code map could not show that step.' }
    }
  }).catch(($, e, next) => {
    logged($, 'showing a walkthrough step', next.error.message ?? 'it took too long')

    return { deny: 'The code map could not show that step.' }
  })

  // ↑ and ↓ in the pane: its focus ring walks the rows' Buttons, each keyed
  // by its slot. The highlight follows. At the edge of what shows, the ring
  // stays in its slot and the list scrolls under it, so the next row comes
  // to it. The ring keeps off the keys' Buttons, which have their letters.
  on('ui.focus', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    const slot = slotOf(e.element)

    // One of Claude Code's own stops, as the pane's ✕.
    if (e.element === undefined) {
      where.browse.ring = undefined

      return next(e)
    }

    if (slot === undefined) return {}

    // Put there by the map, or the pane given the keys.
    if (e.origin.kind !== 'person') {
      where.browse.ring = slot

      return next(e)
    }

    // Walking, ↑ and ↓ go through the steps: the ring follows the walk.
    if (isWalkOn(await read($, walk))) {
      const view = await paneView($, where, true)
      const row = view.rows[(where.browse.first ?? 0) + slot]

      if (row?.type === 'step') void stepTo($, where, row.at).catch(error => logged($, 'going to a step', error))

      return {}
    }

    const wanted = await moved($, where, (_, first) => first + slot)

    if (wanted === slot) {
      where.browse.ring = slot

      return next(e)
    }

    // The list scrolled: the ring stays, and the row it wanted comes to it.
    // Rarely, it goes elsewhere.
    if (wanted !== where.browse.ring) void refocused($, where, wanted)

    return {}
  }).catch(($, e, next) => failed($, 'moving the highlight', e, next))

  // PageDown and PageUp, and the wheel, over the pane: the code beside the
  // list, while it shows.
  on('ui.scroll', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (!where.browse.isCodeShown || !where.browse.isFocused) return next(e)

    codeScrolled($, where, e.by)

    return {}
  }).catch(($, e, next) => failed($, 'scrolling the code', e, next))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)

    try {
      const c = where.colours
      const isFocused = e.props.isFocused
      const isRegained = isFocused && !where.browse.isFocused

      // Back at the prompt: the files opened or closed while browsing go back
      // to how they were, and the list is drawn again from just above the
      // highlight.
      if (!isFocused) {
        where.browse.opened.clear()
        where.browse.shut.clear()
        where.browse.first = undefined
        where.browse.ring = undefined
      }

      where.browse.isFocused = isFocused

      const view = await paneView($, where, isFocused)
      const { rows, stops } = view

      // Kept: the highlight's row, forgotten once its file is gone.
      where.browse.cursor = view.cursor
      const w = await read($, walk)
      const steps = stepView(w, where.browse.cursor)
      const { isWalking, isTrying, isOnStep } = steps

      if (rows.length === 0) {
        return (
          <Text color={c.quiet} wrap="truncate-end">
            {EMPTY}
          </Text>
        )
      }

      const room: Room = { rows: e.props.scroll.bodyRows, columns: e.props.bodyColumns, isFocused }
      const list = listLayout(view, room, {
        isWalking,
        isCodeShown: where.browse.isCodeShown,
        hasCursor: where.browse.cursor !== undefined,
        first: where.browse.first,
      })

      // Kept for the keys: how many rows the list had, and with the keys,
      // where it started.
      where.browse.listRoom = list.listRoom

      if (isFocused) {
        where.browse.first = list.first

        // The pane given the keys again, or the list changed under the ring,
        // as a turn's end reads the files again: the ring goes back to the
        // highlight once this is drawn.
        if (isRegained || (where.browse.ring !== undefined && where.browse.ring !== list.slot)) {
          void refocused($, where, list.slot, REFOCUS_MS)
        }
      }

      const picked = rows[stops[view.at] ?? -1]
      const isTryShown = list.showsCode && isTrying && isOnStep
      // A step's row shows the code of the method or file it stands for.
      const codeRow = picked?.type === 'step' ? picked.target : picked
      // Try it: Claude's notes say how, else the chat does.
      const code: CodeView | undefined = isTryShown
        ? (w.notes?.length ?? 0) > 0
          ? { lines: [] }
          : { lines: [], empty: 'How to try it is in the chat.' }
        : list.showsCode && codeRow !== undefined
          ? await codeFor($, where, codeRow)
          : list.showsCode && picked?.type === 'step'
            ? { lines: [], empty: 'This step is no longer on the code map.' }
            : undefined
      const { why, goal, stepLine, notes } = codeHeadOf(w, steps, picked, code, isTryShown)
      const shown = codeLayout(code, list, room, {
        w,
        isOnStep,
        why,
        goal,
        stepLine,
        notes,
        top: where.browse.codeTop,
        isSeeking: where.browse.isSeeking,
      })

      // Kept for the keys and the next draw: the code's first line, and
      // whether it is still to start at a step's lines.
      where.browse.codeTop = shown.top
      where.browse.isSeeking = shown.isSeeking

      const ui = { Box, Button, Text }
      const actions: PaneActions = {
        press: key => rowPressed($, where, key).catch(error => logged($, 'showing the code', error)),
        next: () => stepBy($, where, 1).catch(error => logged($, 'going to the next step', error)),
        back: () => stepBy($, where, -1).catch(error => logged($, 'going back a step', error)),
        end: () => walkEnded($, where).catch(error => logged($, 'ending the walk', error)),
        move: by =>
          (isWalking ? stepBy($, where, by) : stepped($, where, by)).catch(error => logged($, 'moving the highlight', error)),
        fold: isOpening => folded($, where, isOpening).catch(error => logged($, 'opening or closing a file', error)),
        scroll: by => codeScrolled($, where, by),
      }

      return (
        <Box flexDirection="column">
          <Box flexDirection={list.isStacked ? 'column' : 'row'}>
            {listColumn(ui, c, view, list, room, w, actions)}
            {code === undefined
              ? null
              : codeColumn(ui, c, code, list, shown, room, { w, isOnStep, why, goal, stepLine, notes })}
          </Box>
          <Text color={c.quiet} wrap="truncate-end">
            {'─'.repeat(Math.max(e.props.bodyColumns, 1))}
          </Text>
          {keyRow(
            ui,
            c,
            list,
            shown,
            room,
            { w, isNextAsked: where.browse.isNextAsked, focusKey: where.focusKey, place: filePlace(view) },
            actions,
          )}
        </Box>
      )
    } catch (error) {
      // The map is only a view: drawn as far as it can say why not.
      logged($, 'drawing the pane', error)

      return <Text color={where.colours.quiet}>The code map could not be drawn: the debug log says why.</Text>
    }
  }).catch(($, e, next) => failed($, 'drawing the pane', e, next))
}
