import { expect, test } from 'claude-code/testing'

import type { Walk } from '../types'
import { isClaudesOwn, labelOf, sameName, samePath, shown } from '../hooks/paths'
import { lowered, oneLine, parsed, planned, structured } from '../hooks/plan'
import { isSavedFile, isSavedPlan, walkOf } from '../hooks/saved'
import { codeLayout, filePlace, framed, listLayout, scrollBar, wrappedRows } from '../hooks/pane'
import type { PaneView, Room } from '../hooks/pane'
import { limiter } from '../hooks/state'
import { NO_WALK } from '../hooks/walkthrough'
import type { CodeView } from '../hooks/state'

// Run with `claude plugin test .` from the repo's root.
//
// The mod's pure parts on their own, each module as register.tsx uses it:
// no engine, no state. register.test.tsx tests them working together.

// Paths and names

test('a method named in full, by its class, or alone is one method', async () => {
  expect(sameName('Order#tax', 'tax')).toBe(true)
  expect(sameName('Order.tax', 'Order#tax')).toBe(true)
  expect(sameName('Billing::Order#tax', 'Order#tax')).toBe(true)
  expect(sameName('Order#tax', 'Cart#tax')).toBe(false)
  expect(sameName('Order#tax', 'Order')).toBe(false)
  expect(sameName('', 'tax')).toBe(false)
})

test("a plan's path matches the file written: from the session's folder, below it, from home, or whole", async () => {
  const cwd = '/w'
  const home = '/home/me'

  expect(samePath('/w/lib/order.rb', 'lib/order.rb', cwd, home)).toBe(true)
  expect(samePath('/w/lib/order.rb', './lib/order.rb', cwd, home)).toBe(true)
  // A folder in it: from a folder below the session's too.
  expect(samePath('/w/app/lib/order.rb', 'lib/order.rb', cwd, home)).toBe(true)
  // A bare name: the session folder's own file alone.
  expect(samePath('/w/lib/order.rb', 'order.rb', cwd, home)).toBe(false)
  expect(samePath('/home/me/notes.md', '~/notes.md', cwd, home)).toBe(true)
  expect(samePath('/etc/hosts', '/etc/hosts', cwd, home)).toBe(true)
})

test("Claude's own files are its plans, its folder and its temporary work, unless the session is there", async () => {
  expect(isClaudesOwn('/home/me/.claude/plans/a.md', '/w', '/home/me')).toBe(true)
  expect(isClaudesOwn('/home/me/.claude/settings.json', '/w', '/home/me')).toBe(true)
  expect(isClaudesOwn('/tmp/scratch/a.rb', '/w', '/home/me')).toBe(true)
  expect(isClaudesOwn('/private/var/folders/x/a.rb', '/w', '/home/me')).toBe(true)
  expect(isClaudesOwn('/tmp/work/a.rb', '/tmp/work', '/home/me')).toBe(false)
  expect(isClaudesOwn('/w/a.rb', '/w', '/home/me')).toBe(false)
})

test('a path is shown from the session, its repository, or home', async () => {
  expect(shown('/w/lib/a.rb', '/w', '/home/me')).toBe('lib/a.rb')
  expect(shown('/home/me/a.rb', '/w', '/home/me')).toBe('~/a.rb')
  expect(shown('/etc/hosts', '/w', '/home/me')).toBe('/etc/hosts')
  expect(labelOf('/repo/lib/a.rb', '/repo', '/repo/app', '/home/me')).toBe('lib/a.rb')
  expect(labelOf('/other/lib/a.rb', '/other', '/w', '/home/me')).toBe('other/lib/a.rb')
})

// Plans

test("a reply's JSON is found among its words, and junk reads as none", async () => {
  expect(parsed('Sure: {"a": 1} done', '{', '}')).toEqual({ a: 1 })
  expect(parsed('no JSON here', '{', '}')).toBeUndefined()
  expect(parsed('{"a": ', '{', '}')).toBeUndefined()
  expect(planned('not a list')).toEqual([])
})

test('a plan read by the model is checked: no path, no name, an unknown kind', async () => {
  const reply = JSON.stringify([
    { path: 'lib/order.rb', items: [{ name: 'Order#tax', kind: 'added' }, { name: '' }, { kind: 'added' }] },
    { path: '', items: [] },
    { path: 'lib/cart.rb', items: [{ name: 'Cart#add', kind: 'moved', why: '  adds\n an item ' }] },
    // Again: one entry per path, each name once.
    { path: 'lib/order.rb', items: [{ name: 'Order#tax', kind: 'changed' }] },
  ])

  expect(planned(reply)).toEqual([
    { path: 'lib/cart.rb', items: [{ name: 'Cart#add', kind: 'changed', why: 'adds an item' }] },
    { path: 'lib/order.rb', items: [{ name: 'Order#tax', kind: 'added' }] },
  ])
})

test("a plan's Structure section is read to the next heading", async () => {
  const plan = [
    '# Plan',
    '',
    '## Structure',
    '',
    '- `lib/order.rb`: totals for an order',
    '  - `+ Order#tax`: adds VAT at 20%',
    '  - `~ Order#total`: includes the tax',
    '',
    '## Steps',
    '- `lib/not.rb`: not in the structure',
  ].join('\n')

  expect(structured(plan)).toEqual([
    {
      path: 'lib/order.rb',
      why: 'totals for an order',
      items: [
        { name: 'Order#tax', kind: 'added', why: 'adds VAT at 20%' },
        { name: 'Order#total', kind: 'changed', why: 'includes the tax' },
      ],
    },
  ])
  expect(structured('# Plan\n\nNo structure here.\n')).toEqual([])
})

test('a line is one line, cut to fit', async () => {
  expect(oneLine('  two\n  lines ')).toBe('two lines')
  // Notes begin lowercase, but for a word in capitals or a name.
  expect(lowered('Adds tax')).toBe('adds tax')
  expect(lowered('adds tax')).toBe('adds tax')
  expect(lowered('README rewritten')).toBe('README rewritten')
  expect(lowered('Order#tax added')).toBe('Order#tax added')
  expect(lowered('A new file')).toBe('a new file')
  // An escape the popup would draw goes.
  expect(oneLine('adds \u001b[31mred\u0007 tax')).toBe('adds [31mred tax')
  expect(oneLine('x'.repeat(500)).length).toBe(120)
  expect(oneLine('x'.repeat(500)).endsWith('…')).toBe(true)
})

// The saved map

test('a saved file is whole only as savedList writes it', async () => {
  const file = { path: '/w/a.rb', added: 1, removed: 0, items: [{ name: 'a', kind: 'added', line: 1, end: 2 }] }

  expect(isSavedFile(file)).toBe(true)
  expect(isSavedFile({ ...file, root: '/w', why: 'adds a' })).toBe(true)
  expect(isSavedFile({ ...file, path: 5 })).toBe(false)
  expect(isSavedFile({ ...file, added: '1' })).toBe(false)
  expect(isSavedFile({ ...file, added: 1.5 })).toBe(false)
  expect(isSavedFile({ ...file, items: [{ name: 'a', kind: 'moved' }] })).toBe(false)
  expect(isSavedFile({ ...file, items: [{ name: 'a', kind: 'added', line: '1' }] })).toBe(false)
  expect(isSavedFile({ ...file, items: [null] })).toBe(false)
  expect(isSavedFile(null)).toBe(false)
  expect(isSavedPlan({ path: 'lib/a.rb', items: [{ name: 'A', kind: 'added' }] })).toBe(true)
  expect(isSavedPlan({ path: 'lib/a.rb', items: [{ name: 'A' }] })).toBe(false)
})

test('a saved walk is whole or none', async () => {
  const w: Walk = { steps: [{ path: '/w/a.rb', name: 'a', title: 'A' }, { title: 'Try it' }], at: 1, lines: [[1, 2]], walked: [0] }

  expect(walkOf(w)).toEqual(w)
  expect(walkOf(undefined)).toEqual(NO_WALK)
  expect(walkOf({ ...w, steps: [{ path: '/w/a.rb' }] })).toEqual(NO_WALK)
  expect(walkOf({ ...w, at: '1' })).toEqual(NO_WALK)
  expect(walkOf({ ...w, lines: [[1]] })).toEqual(NO_WALK)
  expect(walkOf({ ...w, walked: ['0'] })).toEqual(NO_WALK)
  // Its goal is kept; a goal that is not text spoils it.
  expect(walkOf({ ...w, goal: 'Totals add VAT.' })).toEqual({ ...w, goal: 'Totals add VAT.' })
  expect(walkOf({ ...w, goal: 7 })).toEqual(NO_WALK)
})

// The pane's layout

// A list of n rows, each one the highlight stops on, the highlight on `at`.
const listOf = (n: number, at: number): PaneView => ({
  rows: Array.from({ length: n }, (_, i) => ({
    type: 'file',
    key: `f${i}`,
    label: `f${i}`,
    isOpen: false,
    count: 0,
  })) as unknown as PaneView['rows'],
  stops: Array.from({ length: n }, (_, i) => i),
  at,
})

const WIDE: Room = { rows: 16, columns: 160, isFocused: true }
const NARROW: Room = { rows: 16, columns: 80, isFocused: true }
const BROWSING = { isWalking: false, isCodeShown: true, hasCursor: true }

test('the list keeps a row either side of the highlight in view, and no room empty below its last', async () => {
  const view = listOf(30, 20)

  // From the top: moved down until a row below the highlight shows.
  expect(framed(view, 10, 0)).toBe(12)
  // From far below: back up to a row above it.
  expect(framed(view, 10, 25)).toBe(19)
  // At the end: no room left empty below the last row.
  expect(framed(listOf(30, 29), 10, 29)).toBe(20)
  expect(framed(listOf(0, 0), 10, 0)).toBe(0)
})

test('a wide pane has the code beside the list; a narrow one, below it, the list its share', async () => {
  const view = listOf(30, 5)
  const wide = listLayout(view, WIDE, BROWSING)
  const narrow = listLayout(view, NARROW, BROWSING)

  expect(wide).toMatchObject({ room: 14, showsCode: true, isStacked: false, listRoom: 14 })
  // A third of the rows, at least three, and room left for the code.
  expect(narrow).toMatchObject({ room: 14, showsCode: true, isStacked: true, listRoom: 4 })
  expect(narrow.slot).toBe(view.at - narrow.first)
  // Back at the prompt, no walk: no code, no highlight.
  expect(listLayout(view, { ...WIDE, isFocused: false }, BROWSING)).toMatchObject({
    showsCode: false,
    hasPick: false,
  })
  // A walk on a row shows both at rest.
  expect(
    listLayout(view, { ...WIDE, isFocused: false }, { ...BROWSING, isWalking: true }),
  ).toMatchObject({ showsCode: true, hasPick: true })
})

test("a step's code starts a line above the first line it points at, and never past its end", async () => {
  const code: CodeView = {
    lines: Array.from({ length: 40 }, (_, i) => ({ text: `line ${i + 1}`, line: i + 1, number: String(i + 1) })),
  }
  const w: Walk = { steps: [{ path: '/w/a.rb', name: 'a', title: 'A' }], at: 0, lines: [[20, 22]], walked: [0] }
  const list = listLayout(listOf(3, 0), WIDE, { ...BROWSING, isWalking: true })
  const seeking = codeLayout(code, list, WIDE, { w, isOnStep: true, top: 0, isSeeking: true })

  expect(seeking).toMatchObject({ top: 18, isSeeking: false, room: 14, step: 7 })
  // Scrolled past the end: back to the last room's worth.
  expect(codeLayout(code, list, WIDE, { w, isOnStep: true, top: 99, isSeeking: false }).top).toBe(26)
  // A goal takes its rows, wrapped, from the code's.
  expect(codeLayout(code, list, WIDE, { w, isOnStep: true, goal: 'Totals add VAT.', top: 0, isSeeking: false }).room).toBe(12)
  expect(codeLayout(code, list, WIDE, { w, isOnStep: true, goal: 'word '.repeat(60), top: 0, isSeeking: false }).room).toBeLessThan(12)
  // A note, the step's line, and a one-line why with its rule take rows.
  expect(
    codeLayout({ ...code, note: 'from git' }, list, WIDE, {
      w,
      isOnStep: true,
      why: 'adds a',
      stepLine: '1 of 1 · A',
      top: 0,
      isSeeking: false,
    }).room,
  ).toBe(10)
})

test('text wraps by words, as the terminal draws it, a word longer than a row broken', async () => {
  expect(wrappedRows('', 10)).toBe(1)
  expect(wrappedRows('aaa bbb', 7)).toBe(1)
  expect(wrappedRows('aaa bbb ccc', 7)).toBe(2)
  // 14 characters in 7 columns, yet 3 rows: no two words fit on one.
  expect(wrappedRows('aaaa bbbb cccc', 7)).toBe(3)
  expect(wrappedRows('abcdefghij', 4)).toBe(3)
  expect(wrappedRows('ab abcdefghij', 4)).toBe(4)
})

test("a step's notes take rows above its code: wrapped while there is room, else a row each, 4 rows kept for the code", async () => {
  const code: CodeView = {
    lines: Array.from({ length: 40 }, (_, i) => ({ text: `line ${i + 1}`, line: i + 1, number: String(i + 1) })),
  }
  const w: Walk = { steps: [{ path: '/w/a.rb', name: 'a', title: 'A' }], at: 0, lines: [], walked: [0] }
  const at = { w, isOnStep: true, stepLine: '1 of 1 · A', top: 0, isSeeking: false }
  const list = listLayout(listOf(3, 0), WIDE, { ...BROWSING, isWalking: true })
  const short = ['Does: a', 'Why: b', 'Look at: c', 'Connects: d']
  // 120 characters of words.
  const long = short.map(note => `${note}${' word'.repeat(30)}`.slice(0, 120))

  // 14 rows: the step's line, 4 notes and their rule; 8 for the code.
  expect(codeLayout(code, list, WIDE, { ...at, notes: short })).toMatchObject({
    notesShown: 4,
    isNotesWrapped: true,
    room: 8,
  })
  // In 87 columns, 120 characters of words wrap to 2 rows: 8 rows, 4 for
  // the code.
  expect(codeLayout(code, list, WIDE, { ...at, notes: long })).toMatchObject({
    notesShown: 4,
    isNotesWrapped: true,
    room: 4,
  })
  // A fifth would leave 2: each is cut to a row instead.
  expect(codeLayout(code, list, WIDE, { ...at, notes: [...long, long[0]!] })).toMatchObject({
    notesShown: 5,
    isNotesWrapped: false,
    room: 7,
  })

  // A short pane: 4 rows of code, and as many notes as fit.
  const low: Room = { ...WIDE, rows: 10 }

  expect(
    codeLayout(code, listLayout(listOf(3, 0), low, { ...BROWSING, isWalking: true }), low, { ...at, notes: short }),
  ).toMatchObject({ notesShown: 2, isNotesWrapped: false, room: 4 })
  // Stacked below the list, the same floor.
  expect(
    codeLayout(code, listLayout(listOf(30, 5), NARROW, { ...BROWSING, isWalking: true }), NARROW, { ...at, notes: short }),
  ).toMatchObject({ notesShown: 3, room: 4 })
  // Try it has no code: every note, wrapped.
  expect(codeLayout({ lines: [] }, list, WIDE, { ...at, notes: long })).toMatchObject({
    notesShown: 4,
    isNotesWrapped: true,
  })
})

// Calls a few at once

// The test host's timer: its environment has no DOM or Node types.
declare const setTimeout: (run: () => void, ms: number) => unknown

test('a limiter runs at most so many at once, the rest in turn, and a failure frees its place', async () => {
  const run = limiter(2)
  let running = 0
  let most = 0
  const job = (n: number) =>
    run(async () => {
      running += 1
      most = Math.max(most, running)
      await new Promise<void>(resolve => setTimeout(resolve, 5))
      running -= 1

      return n
    })

  expect(await Promise.all([1, 2, 3, 4, 5].map(job))).toEqual([1, 2, 3, 4, 5])
  expect(most).toBe(2)

  let failed = ''

  try {
    await run(async () => {
      throw new Error('no')
    })
  } catch (error) {
    failed = (error as Error).message
  }

  expect(failed).toBe('no')
  expect(await Promise.all([job(6), job(7), job(8)])).toEqual([6, 7, 8])
})

test("the scroll bar's thumb is the share of the list in view, as far down as the list is scrolled", async () => {
  // All in view: no bar.
  expect(scrollBar(5, 5, 0)).toBeUndefined()
  expect(scrollBar(20, 1, 0)).toBeUndefined()
  // 20 rows, 5 in view: a one-row thumb, at the top, the foot, or between.
  expect(scrollBar(20, 5, 0)).toEqual([true, false, false, false, false])
  expect(scrollBar(20, 5, 15)).toEqual([false, false, false, false, true])
  expect(scrollBar(20, 5, 8)?.indexOf(true)).toBe(2)
  // 8 rows, 5 in view: a three-row thumb.
  expect(scrollBar(8, 5, 3)).toEqual([false, false, true, true, true])
})

test('the place the highlight is at is its file among the files, from 1', async () => {
  const file = (path: string) => ({ type: 'file' as const, key: path, path, label: path, isOpen: false, count: 0 })
  const rows = [file('/a'), { type: 'item' as const, key: '/a x', path: '/a', item: { name: 'x', kind: 'added' as const } }, file('/b')]

  expect(filePlace({ rows, stops: [0, 1, 2], at: 1 })).toEqual({ at: 1, of: 2 })
  expect(filePlace({ rows, stops: [0, 1, 2], at: 2 })).toEqual({ at: 2, of: 2 })
  expect(filePlace({ rows: [], stops: [], at: 0 })).toEqual({ at: 0, of: 0 })
})
