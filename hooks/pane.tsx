// The pane, drawn: its layout from the room it has, then the list, the code
// beside or below it, and the key row. Pure: what it draws comes from its
// arguments; what it learns laying out, the handler keeps for the keys.

import type { Elements, RenderSurface } from 'claude-code'

import type { Walk, WalkStep } from '../types'
import { MARK, NOTE_COLOURS } from './colours'
import { numbered } from './diffs'
import type { Colours } from './colours'
import type { Row } from './rows'
import { TRY_KEY, WALK_LEAD, isPointedAt, isWalkOn, stepKey } from './walkthrough'
import type { CodeView } from './state'

// Above a walk's every step, what the work is for.
const GOAL_LABEL = 'The work: '

// A walk's keys take this many columns more.
const WALK_KEYS_COLUMNS = 10

// The list's share of the width beside the code: less while walking, as a
// step's row is short and its code and notes want the room.
export const listShare = (isWalking: boolean): number => (isWalking ? 0.3 : 0.45)

// A pane at least this wide has the code beside the list; narrower, as
// docked beside the transcript, below it, the width of the pane.
const SIDE_BY_SIDE_COLUMNS = 120

// As the highlight moves, the list keeps this many rows either side of it
// in view, where there are any.
const MARGIN = 1

// Each row's mark is a Button on the pane's focus ring, keyed by the slot
// it is drawn in, counted from the top: the ring keeps its slot as the
// list scrolls under it.
const SLOT = 'slot '

// A pane at least this wide names its keys in full: about 66 columns, with
// the code showing. Narrower, the short words, about 35.
const KEYS_COLUMNS = 72

// Below the list, the list keeps this share of the rows, and at least the
// fewest.
const LIST_SHARE = 0.35
const LIST_ROWS = 3

// The pane's list as browsed: its rows; the rows the highlight stops on,
// every row, as a change's line heads its code instead, by their place
// among the rows; the highlighted one, by its place among those; and the
// row the highlight was put on, none once its file is gone. Which files
// are open: see paneView.
export type PaneView = { rows: Row[]; stops: number[]; at: number; cursor?: { path: string; key: string } }

// Where the list starts, by its first row the highlight stops on: as near
// `from` as keeps the highlight in view with a row either side of it,
// where there is one, and leaves no room empty below the last row.
export const framed = (view: PaneView, room: number, from: number): number => {
  const { rows, stops, at } = view
  const last = stops.length - 1

  if (last < 0) return 0

  // The last line that must show: the first of the row after the
  // highlight's, or at the end, the highlight's own last line.
  const below = at + MARGIN <= last ? stops[at + MARGIN]! : (stops[at + 1] ?? rows.length) - 1
  let first = Math.min(Math.max(from, 0), Math.max(at - MARGIN, 0))

  while (first < at && below - stops[first]! + 1 > room) first += 1
  while (first > 0 && rows.length - stops[first - 1]! <= room) first -= 1

  return first
}

// The key of the Button in a slot, and the slot a key names; undefined
// for another of the pane's Buttons.
export const slotKey = (slot: number): string => `${SLOT}${slot}`
export const slotOf = (key: string | undefined): number | undefined =>
  key?.startsWith(SLOT) ? Number(key.slice(SLOT.length)) : undefined

// A walkthrough as the pane draws it: the step it is on, whether it is
// the last, Try it, and whether the highlight is on its row.
export type StepView = {
  isWalking: boolean
  step?: WalkStep
  isTrying: boolean
  isOnStep: boolean
}

export const stepView = (w: Walk, cursor: { key: string } | undefined): StepView => {
  const isWalking = isWalkOn(w)
  const step = isWalking ? w.steps[w.at] : undefined
  const isTrying = step !== undefined && step.path === undefined
  const isOnStep = step !== undefined && cursor?.key === (stepKey(step) ?? TRY_KEY)

  return { isWalking, ...(step === undefined ? {} : { step }), isTrying, isOnStep }
}

// Above a row's code: on a step, how far along the walk is and what the
// step is; and the row's one line, on what its last change did and why.
// Neither without code, nor at "Try it".
export const codeHeadOf = (
  w: Walk,
  steps: StepView,
  picked: Row | undefined,
  code: CodeView | undefined,
  isTryShown: boolean,
): { goal?: string; stepLine?: string; why?: string; notes?: string[] } => {
  const stepLine =
    code !== undefined && steps.isOnStep && steps.step !== undefined
      ? `${w.at + 1} of ${w.steps.length} · ${steps.step.title}`
      : undefined
  // Claude's notes on the step, in place of the change's one line.
  const notes = stepLine !== undefined && (w.notes?.length ?? 0) > 0 ? w.notes : undefined
  // A step's row: the method's or file's it stands for.
  const row = picked?.type === 'step' ? picked.target : picked
  const why =
    notes !== undefined || code === undefined || isTryShown || row === undefined
      ? undefined
      : row.type === 'item'
        ? row.item.why
        : row.type === 'file'
          ? row.file?.why
          : undefined

  // What the work is for, above every step's line.
  const goal = stepLine !== undefined ? w.goal : undefined

  return {
    ...(goal === undefined ? {} : { goal }),
    ...(stepLine === undefined ? {} : { stepLine }),
    ...(why === undefined ? {} : { why }),
    ...(notes === undefined ? {} : { notes }),
  }
}

// The elements the pane draws with, as $.ui.resolve hands them out.
type Drawing = Pick<Elements[RenderSurface], 'Box' | 'Button' | 'Text'>

// What the pane has room for, and whether it has the keys.
export type Room = {
  // Its rows and columns, less its frame.
  rows: number
  columns: number
  isFocused: boolean
}

// How the list is laid out: the rows it has, whether the code shows and
// where, and its first row the highlight stops on.
export type ListLayout = {
  // The rows for the list and the code, less the rule and the keys'.
  room: number
  showsCode: boolean
  hasPick: boolean
  isStacked: boolean
  listRoom: number
  first: number
  // The highlight's slot, counted from the list's first row.
  slot: number
}

// The list's layout. The highlighted row's code shows while the pane has
// the keys, or a walkthrough is on: else, back at the prompt, the pane
// stays quiet. Beside the list in a wide pane; below it, the pane's width,
// in a narrow one.
export const listLayout = (
  view: PaneView,
  room: Room,
  at: {
    isWalking: boolean
    isCodeShown: boolean
    hasCursor: boolean
    // Where the list started when last drawn with the keys.
    first?: number
  },
): ListLayout => {
  // The rows the pane has room for, less the last two: the rule and the
  // keys'.
  const rows = Math.max(room.rows - 2, 1)
  const showsCode = at.isCodeShown && (room.isFocused || at.isWalking)
  // The highlight shows while the pane has the keys, or a walkthrough
  // has it on a row.
  const hasPick = room.isFocused || (at.isWalking && at.hasCursor)
  const isStacked = showsCode && room.columns < SIDE_BY_SIDE_COLUMNS
  // Below, the list takes its share, and a rule parts the two.
  // A short list leaves its rows to the code.
  const listRoom = isStacked
    ? Math.min(Math.max(Math.floor(rows * LIST_SHARE), LIST_ROWS), Math.max(rows - LIST_ROWS - 1, 1), view.rows.length)
    : rows
  const first = framed(view, listRoom, (room.isFocused ? at.first : undefined) ?? view.at - 1)

  return { room: rows, showsCode, hasPick, isStacked, listRoom, first, slot: view.at - first }
}

// How the code is laid out: its width, the rows it has, the first shown,
// and how far d and u scroll it.
export type CodeLayout = {
  columns: number
  room: number
  top: number
  step: number
  // Whether the code is still to start at a step's lines.
  isSeeking: boolean
  // How many of a step's notes show, and whether each wraps or is cut to
  // a row: a short pane keeps rows for the code.
  notesShown: number
  isNotesWrapped: boolean
}

// The fewest rows of code a step's notes leave.
const MIN_CODE_ROWS = 4

// The rows a line of text takes wrapped by words in `width` columns, as
// the terminal draws it: a word longer than a row is broken across rows.
export const wrappedRows = (text: string, width: number): number => {
  const room = Math.max(width, 1)
  let rows = 1
  let used = 0

  for (const word of text.split(' ')) {
    if (used > 0 && used + 1 + word.length <= room) {
      used += 1 + word.length
      continue
    }

    if (used > 0) rows += 1

    let length = word.length

    while (length > room) {
      rows += 1
      length -= room
    }

    used = length
  }

  return rows
}

// The code's layout. A step's code starts a little above the first line it
// points at; the change's one line wraps in the code's width, the list
// taking 45% beside it.
export const codeLayout = (
  code: CodeView | undefined,
  list: ListLayout,
  room: Room,
  at: {
    w: Walk
    isOnStep: boolean
    why?: string
    goal?: string
    stepLine?: string
    notes?: readonly string[]
    // The code's first line when last drawn, and whether it is to start at
    // a step's lines.
    top: number
    isSeeking: boolean
  },
): CodeLayout => {
  const columns = Math.max(
    list.isStacked ? room.columns : room.columns - Math.ceil(room.columns * listShare(isWalkOn(at.w))) - 1,
    1,
  )
  // The one line's rows, as it wraps by words, and its rule's.
  const whyRows = at.why === undefined ? 0 : Math.ceil(at.why.length / Math.max(columns - 8, 1)) + 1
  let top = at.top
  let isSeeking = at.isSeeking

  if (code !== undefined && isSeeking && (at.isOnStep || !isWalkOn(at.w))) {
    const pointed = at.isOnStep ? code.lines.findIndex(line => isPointedAt(at.w, line.line)) : -1

    top = Math.max(pointed - WALK_LEAD, 0)
    isSeeking = false
  }

  const belowRoom = list.isStacked ? Math.max(list.room - list.listRoom - 1, 1) : list.room
  // A line saying where the diff came from takes a row, as do the step's,
  // and the change's one line and its rule.
  // The goal, and a blank row under it to set it apart from the step.
  const goalRows = at.goal === undefined ? 0 : wrappedRows(`${GOAL_LABEL}${at.goal}`, columns - 2) + 1
  const fixed = (code?.note === undefined ? 0 : 1) + (at.stepLine === undefined ? 0 : 1) + whyRows + goalRows
  // A step's notes, each wrapped by words, and their rule over the code.
  // Short of room, each is cut to a row; shorter still, the last go.
  const notes = at.notes ?? []
  const hasCode = (code?.lines.length ?? 0) > 0
  const spare = belowRoom - fixed - (hasCode ? MIN_CODE_ROWS + 1 : 0)
  // The column's width, less its left padding and a cell to spare.
  const wrapped = notes.reduce((rows, note) => rows + wrappedRows(note, columns - 2), 0)
  const isNotesWrapped = wrapped <= spare
  const notesShown = isNotesWrapped ? notes.length : Math.max(Math.min(notes.length, spare), 0)
  const noteRows = isNotesWrapped ? wrapped : notesShown
  const ruleRows = notesShown > 0 && hasCode ? 1 : 0
  const codeRoom = Math.max(belowRoom - fixed - noteRows - ruleRows, 1)

  return {
    columns,
    room: codeRoom,
    top: Math.min(top, Math.max((code?.lines.length ?? 0) - codeRoom, 0)),
    step: Math.max(Math.floor(codeRoom / 2), 1),
    isSeeking,
    notesShown,
    isNotesWrapped,
  }
}

// What the pane's keys and rows do, as the handler wires them.
export type PaneActions = {
  press: (key: string) => unknown
  next: () => unknown
  move: (by: number) => unknown
  back: () => unknown
  end: () => unknown
  fold: (isOpening: boolean) => unknown
  scroll: (by: number) => unknown
}

// The list's scroll bar, a cell a row, true where its thumb is: the thumb
// as long as the share of the list in view, and as far down as the list is
// scrolled. None while the whole list is in view.
export const scrollBar = (total: number, room: number, top: number): boolean[] | undefined => {
  if (total <= room || room < 2) return undefined

  const size = Math.max(1, Math.round((room * room) / total))
  const start = Math.min(room - size, Math.round((top * (room - size)) / (total - room)))

  return Array.from({ length: room }, (_, i) => i >= start && i < start + size)
}

// Which file the highlight is in, counted from 1 down the list, and how
// many files the list has; 0 of 0 while walking, as the list is the route.
export const filePlace = (view: PaneView): { at: number; of: number } => {
  const files = view.rows.filter(row => row.type === 'file')
  const row = view.rows[view.stops[view.at] ?? -1]

  return { at: row === undefined ? 0 : files.findIndex(file => file.path === row.path) + 1, of: files.length }
}

// The list: from its first row shown, each row the highlight stops on in a
// slot.
export const listColumn = (
  { Box, Button, Text }: Drawing,
  c: Colours,
  view: PaneView,
  list: ListLayout,
  room: Room,
  w: Walk,
  actions: PaneActions,
) => {
  const { rows, stops } = view
  const top = stops[list.first] ?? 0
  const slots = new Map(stops.map((at, place) => [at, place - list.first]))
  const bar = scrollBar(rows.length, list.listRoom, top)

  return (
    <Box
      flexDirection="row"
      width={list.showsCode && !list.isStacked ? `${Math.round(listShare(isWalkOn(w)) * 100)}%` : '100%'}
      flexShrink={0}
    >
      <Box flexDirection="column" flexGrow={1} flexShrink={1}>
      {rows.slice(top, top + list.listRoom).map((row, i) => {
        // A change's one line heads the row's code instead.
        if (row.type === 'why') return null

        const isPicked = list.hasPick && top + i === stops[view.at]
        // The highlighted row: a yellow ▌ on a faint tint, the pointer and
        // tint fzf gives its current row. Each Text carries the tint too:
        // a Box's tint fills only the cells nothing is drawn in.
        const tint = isPicked ? c.picked : undefined
        // Its first two cells: a mark, then a Button on the pane's focus
        // ring, keyed by its slot, which Enter presses. Claude Code inverts
        // the Button where the ring is; as the highlight moves, the ring
        // lands on a row a moment before it is drawn picked. So the Button
        // is one blank cell coloured the tint, which inverts to at most a
        // faint cell, never a white block; and the mark, beside it, is
        // never inverted. Picked, the cell is the tint on the tint.
        const pointer = (mark: string, colour: string | undefined) => (
          <Box flexDirection="row" flexShrink={0}>
            <Text color={isPicked ? c.changed : colour} backgroundColor={tint}>
              {isPicked ? '▌' : mark}
            </Text>
            <Button
              key={slotKey(slots.get(top + i) ?? 0)}
              plain
              autoFocus={isPicked && room.isFocused ? true : undefined}
              onPress={() => actions.press(row.key)}
            >
              <Text color={c.picked} backgroundColor={tint}>
                {' '}
              </Text>
            </Button>
          </Box>
        )

        // A step of the route: ✓ once walked, else its number, the one on
        // show in yellow; its title, then what it is, quiet.
        if (row.type === 'step') {
          const isHere = row.at === w.at
          const isDone = w.walked.includes(row.at) && !isHere

          return (
            <Box key={row.key} flexDirection="row" backgroundColor={tint}>
              <Box flexShrink={0}>
                {pointer(' ', undefined)}
                <Text color={isDone ? c.added : isHere ? c.changed : c.quiet} backgroundColor={tint}>
                  {isDone ? '✓' : String(row.at + 1)}{' '}
                </Text>
              </Box>
              <Box flexGrow={1} flexShrink={1}>
                <Text wrap="truncate-end" backgroundColor={tint}>
                  <Text bold={isHere} color={isDone && !isPicked ? c.quiet : undefined} backgroundColor={tint}>
                    {row.title}
                  </Text>
                  {row.label === '' ? null : (
                    <Text color={c.quiet} backgroundColor={tint}>
                      {` · ${row.label}`}
                    </Text>
                  )}
                </Text>
              </Box>
            </Box>
          )
        }

        if (row.type === 'file') {
          const isPlanned = row.file === undefined
          const changes =
            row.isOpen || row.count === 0
              ? ''
              : ` ${row.count} ${row.count === 1 ? 'change' : 'changes'}`
          const right = isPlanned
            ? ` ${row.count} planned`
            : `${changes} +${row.file?.added ?? 0} −${row.file?.removed ?? 0}`

          return (
            <Box key={row.key} flexDirection="row" backgroundColor={tint}>
              <Box flexShrink={0}>{pointer(row.isOpen ? '▾' : '▸', c.quiet)}</Box>
              <Box flexGrow={1} flexShrink={1}>
                <Text
                  bold={!isPlanned}
                  color={isPlanned && !isPicked ? c.quiet : undefined}
                  backgroundColor={tint}
                  wrap="truncate-start"
                >
                  {row.label}
                </Text>
              </Box>
              <Box flexShrink={0}>
                {isPlanned ? (
                  <Text color={c.quiet} backgroundColor={tint}>
                    {right}
                  </Text>
                ) : changes === '' ? null : (
                  <Text color={c.quiet} backgroundColor={tint}>
                    {changes}
                  </Text>
                )}
                {row.file === undefined ? null : (
                  <Text color={c.added} backgroundColor={tint}>
                    {' '}+{row.file.added}
                  </Text>
                )}
                {row.file === undefined ? null : (
                  <Text color={c.removed} backgroundColor={tint}>
                    {' '}−{row.file.removed}
                  </Text>
                )}
              </Box>
            </Box>
          )
        }

        if (row.type === 'planned') {
          return (
            <Box key={row.key} flexDirection="row" backgroundColor={tint}>
              <Box flexShrink={0}>
                {pointer(' ', c.quiet)}
                <Text color={c.quiet} backgroundColor={tint}>
                  {'· '}
                </Text>
              </Box>
              <Box flexGrow={1} flexShrink={1}>
                <Text color={c.quiet} bold={isPicked} backgroundColor={tint} wrap="truncate-end">
                  {row.item.name}
                </Text>
              </Box>
              <Box flexShrink={0}>
                <Text color={c.quiet} backgroundColor={tint}>
                  {' '}planned
                </Text>
              </Box>
            </Box>
          )
        }

        const { item } = row

        return (
          <Box key={row.key} flexDirection="row" backgroundColor={tint}>
            <Box flexShrink={0}>
              {pointer(' ', undefined)}
              <Text color={c[item.kind]} backgroundColor={tint}>
                {MARK[item.kind]}{' '}
              </Text>
            </Box>
            <Box flexGrow={1} flexShrink={1}>
              <Text
                wrap="truncate-end"
                bold={isPicked}
                color={item.kind === 'removed' ? c.quiet : undefined}
                backgroundColor={tint}
              >
                {item.name}
              </Text>
            </Box>
            {item.line === undefined ? null : (
              <Box flexShrink={0}>
                <Text color={c.quiet} backgroundColor={tint}>
                  {' '}
                  {item.line}
                </Text>
              </Box>
            )}
          </Box>
        )
      })}
      </Box>
      {bar === undefined ? null : (
        <Box flexDirection="column" flexShrink={0} paddingLeft={1}>
          {bar.map((isThumb, i) =>
            isThumb ? (
              <Text key={`bar ${i}`} color={c.quiet}>
                ┃
              </Text>
            ) : (
              <Text key={`bar ${i}`} color={c.quiet} dimColor>
                │
              </Text>
            ),
          )}
        </Box>
      )}
    </Box>
  )
}

// The code, beside the list or below it: a rule above it when below; the
// step's line; the change's one line, after a ✎, a rule below it; where a
// diff came from; then its lines, those a step points at on the tint.
export const codeColumn = (
  { Box, Text }: Drawing,
  c: Colours,
  code: CodeView,
  list: ListLayout,
  shown: CodeLayout,
  room: Room,
  at: { w: Walk; isOnStep: boolean; why?: string; goal?: string; stepLine?: string; notes?: readonly string[] },
) => (
  <Box flexDirection="column" flexGrow={1} flexShrink={1} paddingLeft={list.isStacked ? 0 : 1}>
    {list.isStacked ? (
      <Text color={c.quiet} wrap="truncate-end">
        {'─'.repeat(Math.max(room.columns, 1))}
      </Text>
    ) : null}
    {at.goal === undefined ? null : (
      <Text wrap="wrap">
        <Text color={c.quiet} bold>
          {GOAL_LABEL}
        </Text>
        {at.goal}
      </Text>
    )}
    {at.goal === undefined ? null : <Text> </Text>}
    {at.stepLine === undefined ? null : (
      <Text bold wrap="truncate-end">
        {at.stepLine}
      </Text>
    )}
    {at.why === undefined ? null : (
      <Box flexDirection="row">
        <Box flexShrink={0}>
          <Text color={c.quiet}>{'✎ '}</Text>
        </Box>
        <Box flexGrow={1} flexShrink={1}>
          <Text color={c.quiet} italic wrap="wrap">
            {at.why}
          </Text>
        </Box>
      </Box>
    )}
    {at.why === undefined ? null : (
      <Text color={c.quiet} wrap="truncate-end">
        {'─'.repeat(shown.columns)}
      </Text>
    )}
    {(at.notes ?? []).slice(0, shown.notesShown).map((note, i) => {
      // "What it does: …": its label quiet, as the code's line numbers are,
      // and bold, to stand at the head of its line; each note a colour of
      // its own, so the lines read apart. A list, so no full stop at its end.
      const label = /^[A-Z][A-Za-z ]{0,15}: /.exec(note)?.[0] ?? ''

      return (
        <Text key={`note ${i}`} wrap={shown.isNotesWrapped ? 'wrap' : 'truncate-end'}>
          <Text color={c.quiet} bold>
            {label}
          </Text>
          <Text color={NOTE_COLOURS[i % NOTE_COLOURS.length]}>{note.slice(label.length).replace(/\.$/, '')}</Text>
        </Text>
      )
    })}
    {shown.notesShown > 0 && code.lines.length > 0 ? (
      <Text color={c.quiet} wrap="truncate-end">
        {'─'.repeat(shown.columns)}
      </Text>
    ) : null}
    {code.note === undefined ? null : (
      <Text color={c.quiet} wrap="truncate-end">
        {code.note}
      </Text>
    )}
    {code.lines.length === 0 ? (
      code.empty === undefined ? null : (
        <Text color={c.quiet} wrap="wrap">
          {code.empty}
        </Text>
      )
    ) : (
      (() => {
        // A method's lines: its line numbers, quiet, beside them; on a
        // step, a file's diff's too, so its notes' numbers can be found.
        // Each as wide as the widest in the code, and no wider, so the
        // numbers keep a column as it scrolls with no space to their left.
        const numberOf = (line: (typeof code.lines)[number]): string | undefined =>
          line.number ??
          (at.isOnStep && line.line !== undefined ? (line.text.startsWith('-') ? '' : numbered(line.line)) : undefined)
        const width = Math.max(0, ...code.lines.map(line => numberOf(line)?.trim().length ?? 0))

        return code.lines.slice(shown.top, shown.top + shown.room).map((line, i) => {
        // The lines a walkthrough's step points at: on the tint.
        const pointed = at.isOnStep && isPointedAt(at.w, line.line) ? c.picked : undefined
        const text = (
          <Text
            color={line.colour === undefined ? undefined : c[line.colour]}
            backgroundColor={pointed}
            wrap="truncate-end"
          >
            {line.text === '' ? ' ' : line.text}
          </Text>
        )

        const number = numberOf(line)?.trim().padStart(width)

        return number === undefined ? (
          <Box key={`code ${shown.top + i}`} backgroundColor={pointed}>
            {text}
          </Box>
        ) : (
          <Box key={`code ${shown.top + i}`} flexDirection="row" backgroundColor={pointed}>
            <Box flexShrink={0}>
              <Text color={c.quiet} backgroundColor={pointed}>
                {number}{' '}
              </Text>
            </Box>
            <Box flexGrow={1} flexShrink={1}>
              {text}
            </Box>
          </Box>
        )
        })
      })()
    )}
  </Box>
)

// The last row: the keys while the pane has them, each a Button pressed
// by its letter; else how to give them to it. Claude Code draws no pane
// title above the prompt. A Button's label wraps rather than cuts, so a
// narrow pane has the short words, to keep to one row. The labels are
// quiet, under a quiet rule, so the files stand out; Claude Code draws
// each letter in its accent colour. Quiet, not dim: a theme can make
// dim text as faint as a frame.
export const keyRow = (
  { Box, Button, Text }: Drawing,
  c: Colours,
  list: ListLayout,
  shown: CodeLayout,
  room: Room,
  at: { w: Walk; isNextAsked: boolean; focusKey: string; place: { at: number; of: number } },
  actions: PaneActions,
) => {
  const { w, place } = at
  const files = `${place.of} file${place.of === 1 ? '' : 's'}`
  const isWalking = isWalkOn(w)
  const isShort = room.columns < KEYS_COLUMNS + (isWalking ? WALK_KEYS_COLUMNS : 0)
  const isLastStep = isWalking && w.at >= w.steps.length - 1

  // In a walkthrough: n and p, through the steps; d and u, the code.
  if (room.isFocused && isWalking) {
    return (
      <Box flexDirection="row">
        <Button key="next step" hotkey="n" plain onPress={() => actions.next()}>
          <Text color={c.quiet}>{isLastStep ? 'done' : at.isNextAsked ? 'next…' : 'next'}</Text>
        </Button>
        <Text> </Text>
        <Button key="back a step" hotkey="p" plain onPress={() => actions.back()}>
          <Text color={c.quiet}>back</Text>
        </Button>
        <Text> </Text>
        <Button key="end walk" hotkey="q" plain onPress={() => actions.end()}>
          <Text color={c.quiet}>{isShort ? 'end' : 'end walk'}</Text>
        </Button>
        <Text>  </Text>
        <Button key="scroll down" hotkey="d" plain onPress={() => actions.scroll(shown.step)}>
          <Text color={c.quiet}>{isShort ? '⇣' : 'code down'}</Text>
        </Button>
        <Text> </Text>
        <Button key="scroll up" hotkey="u" plain onPress={() => actions.scroll(-shown.step)}>
          <Text color={c.quiet}>{isShort ? '⇡' : 'code up'}</Text>
        </Button>
        <Text>  </Text>
        <Text color={c.quiet}>{isShort ? 'Esc' : 'Esc: back to the prompt'}</Text>
      </Box>
    )
  }

  // Few keys, as a file tree's: ↑ ↓ and ⏎ work too, unlisted.
  return room.isFocused ? (
    <Box flexDirection="row">
      <Button key="down" hotkey="j" plain onPress={() => actions.move(1)}>
        <Text color={c.quiet}>{isShort ? '↓' : 'down'}</Text>
      </Button>
      <Text> </Text>
      <Button key="up" hotkey="k" plain onPress={() => actions.move(-1)}>
        <Text color={c.quiet}>{isShort ? '↑' : 'up'}</Text>
      </Button>
      <Text> </Text>
      <Button key="close" hotkey="h" plain onPress={() => actions.fold(false)}>
        <Text color={c.quiet}>{isShort ? '▸' : 'close'}</Text>
      </Button>
      <Text> </Text>
      <Button key="open" hotkey="l" plain onPress={() => actions.fold(true)}>
        <Text color={c.quiet}>{isShort ? '▾' : 'open'}</Text>
      </Button>
      <Text>  </Text>
      {list.showsCode ? (
        <Button key="scroll down" hotkey="d" plain onPress={() => actions.scroll(shown.step)}>
          <Text color={c.quiet}>{isShort ? '⇣' : 'code down'}</Text>
        </Button>
      ) : null}
      {list.showsCode ? <Text> </Text> : null}
      {list.showsCode ? (
        <Button key="scroll up" hotkey="u" plain onPress={() => actions.scroll(-shown.step)}>
          <Text color={c.quiet}>{isShort ? '⇡' : 'code up'}</Text>
        </Button>
      ) : null}
      {list.showsCode ? <Text>  </Text> : null}
      <Text color={c.quiet}>{isShort ? 'Esc' : 'Esc: back'}</Text>
      {place.at > 0 ? (
        <Text color={c.quiet}>
          {'  '}
          {isShort ? `${place.at}/${place.of}` : `file ${place.at} of ${place.of}`}
        </Text>
      ) : null}
    </Box>
  ) : isWalking ? (
    <Text color={c.quiet} wrap="truncate-end">
      Walkthrough {w.at + 1} of {w.steps.length} · {at.focusKey}, then n: {isLastStep ? 'done' : 'next step'}, p: back, q: end
    </Text>
  ) : (
    <Text color={c.quiet} wrap="truncate-end">
      {place.of > 0 ? `${files} · ` : ''}
      {at.focusKey} or /code-map: browse · /code-map popup · /walkthrough · /code-map hide
    </Text>
  )
}
