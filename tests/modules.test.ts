import { expect, test } from 'claude-code/testing'

import type { MapFile, Walk } from '../types'
import { planAsked, whyAsked } from '../hooks/asks'
import { changeOf, compared, laid, placesOf } from '../hooks/changes'
import { badColours, coloursOf, sgrOf } from '../hooks/colours'
import { codeHeadOf, stepView } from '../hooks/pane'
import { popupList } from '../hooks/popup'
import { rowsOf } from '../hooks/rows'
import { mapRead } from '../hooks/saved'
import type { Where } from '../hooks/state'
import { TRY_KEY, argsOf, goalOf, notesOf, rangesOf, routeOf, workOf } from '../hooks/walkthrough'

// Run with `claude plugin test .` from the repo's root.
//
// More of the mod's pure modules on their own: the walkthrough's checks,
// changes laid over each other, rows, the popup's list, colours, the saved
// map read back, and the small model's asks.

const CWD = '/w'
const HOME = '/home/me'
const WHERE = { cwd: CWD, home: HOME } as Where

const ORDER: MapFile = {
  path: `${CWD}/lib/order.rb`,
  added: 4,
  removed: 1,
  items: [
    { name: 'Order#total', kind: 'changed', line: 3, end: 6 },
    { name: 'Order#tax', kind: 'added', line: 8, end: 10, why: 'adds VAT' },
  ],
}
const CART: MapFile = { path: `${CWD}/lib/cart.rb`, added: 1, removed: 0, items: [] }
const TWIN: MapFile = { path: `${CWD}/app/lib/cart.rb`, added: 1, removed: 0, items: [] }

// The walkthrough's checks

test('a route the map has is taken, names matched as the map lists them', async () => {
  expect(
    routeOf(
      [
        { path: 'lib/order.rb', name: 'tax', title: '  The   tax  ' },
        { path: 'lib/order.rb', title: 'The file' },
        { title: 'Try it' },
      ],
      [ORDER, CART],
      WHERE,
    ),
  ).toEqual([
    { path: ORDER.path, name: 'Order#tax', title: 'The tax' },
    { path: ORDER.path, title: 'The file' },
    { title: 'Try it' },
  ])
})

test('each route the tool refuses says why, so Claude can put it right', async () => {
  const list = [ORDER, CART, TWIN]
  const refused: [unknown, string][] = [
    [undefined, '`steps` is a list of steps'],
    [[], '`steps` is a list of steps'],
    [Array.from({ length: 10 }, () => ({ title: 'A' })), 'At most 9 steps, Try it among them: walk the main path of one piece of work'],
    [[{ path: 'lib/order.rb' }], 'Step 1 has no title.'],
    [[{ title: 'A' }, { title: ' ' }], 'Step 2 has no title.'],
    [[{ name: 'Order#tax', title: 'A' }], 'Step 1 names Order#tax but no path.'],
    [[{ path: 7, title: 'A' }], "Step 1's path is not text."],
    [[{ path: 'lib/nope.rb', title: 'A' }], 'Step 1: no file lib/nope.rb on the code map. Its files: lib/order.rb, lib/cart.rb, app/lib/cart.rb.'],
    [[{ path: 'cart.rb', title: 'A' }], 'Step 1: no file cart.rb'],
    [[{ path: 'lib/order.rb', name: 7, title: 'A' }], "Step 1's name is not text."],
    [[{ path: 'lib/order.rb', name: 'Order#nope', title: 'A' }], 'Step 1: no Order#nope in lib/order.rb on the code map. Its classes and methods: Order#total, Order#tax.'],
  ]

  for (const [input, said] of refused) {
    const route = routeOf(input, list, WHERE)

    expect(typeof route).toBe('string')
    expect(route).toContain(said)
  }

  // A folder in the path matches below the session's folder too: two such
  // files are more than one.
  expect(routeOf([{ path: 'lib/cart.rb', title: 'A' }], list, WHERE)).toContain('more than one file lib/cart.rb')
  // A file with no classes or methods says so.
  expect(routeOf([{ path: 'lib/cart.rb', name: 'Cart#add', title: 'A' }], [ORDER, CART], WHERE)).toContain(
    'Its classes and methods: none. Or leave the name out, for the whole file.',
  )
})

test("a walk's goal is one line of text, or none; too long or not text says so", async () => {
  expect(goalOf(undefined)).toBeUndefined()
  expect(goalOf('  ')).toBeUndefined()
  expect(goalOf('You asked for VAT.\n  Totals now add it.')).toBe('You asked for VAT. Totals now add it.')
  expect(goalOf(7)).toEqual({ problem: '`goal` is text: what was asked for, and what the work does now.' })
  expect(goalOf('a'.repeat(241))).toEqual({ problem: '`goal` is 241 characters: keep it under 240, one or two sentences.' })
})

test('lines pointed at are ranges, single lines, or none; anything else says how to write them', async () => {
  expect(rangesOf(undefined)).toEqual([])
  expect(rangesOf([[12, 15], [20, 20]])).toEqual([[12, 15], [20, 20]])
  // A number alone, a range of one, or one written backwards.
  expect(rangesOf([7, [9], [15, 12]])).toEqual([[7, 7], [9, 9], [12, 15]])

  const wrong = '`lines` is a list of ranges of line numbers'

  for (const input of ['12-15', [[0, 3]], [[1, 2, 3]], [[1.5, 2]], [['1', '2']], [[-1, 2]], [null]]) {
    expect(rangesOf(input)).toContain(wrong)
  }

  expect(rangesOf(Array.from({ length: 11 }, () => [1, 1]))).toContain('At most 10 ranges')
})

test("a step's notes are 1 to 5 lines of plain text, each under 120 characters; anything else says why", async () => {
  expect(notesOf(undefined)).toBeUndefined()
  // Plain lines: spaces run together, control characters gone.
  expect(notesOf(['Does:  sums  it', 'Why: \x1b[31mred\x1b[0m'])).toEqual(['Does: sums it', 'Why: [31mred [0m'])

  const wrong = '`notes` is a list of 1 to 5 lines of text'

  for (const input of ['Does: a', [], [7], Array.from({ length: 6 }, () => 'a')]) {
    expect(notesOf(input)).toEqual({ problem: expect.stringContaining(wrong) })
  }

  expect(notesOf(['Does: a', ' '])).toEqual({ problem: 'Note 2 is empty.' })
  expect(notesOf(['x'.repeat(121)])).toEqual({
    problem: 'Note 1 is 121 characters: keep each under 120, so the pane keeps room for the code.',
  })
})

test('/walkthrough walks one piece of work: the repository named, else the one changed last', async () => {
  const at = (root: string, path: string): MapFile => ({ path: `${root}/${path}`, root, added: 1, removed: 0, items: [] })
  const a = at('/home/me/Dev/app/fix-a', 'bin/run')
  const b = at('/home/me/Dev/app/fix-b', 'bin/run')
  const b2 = at('/home/me/Dev/app/fix-b', 'README.md')
  const loose: MapFile = { path: '/tmp/notes.txt', added: 1, removed: 0, items: [] }
  const plans = [
    { path: `${b.root}/bin/run`, items: [] },
    { path: `${a.root}/bin/run`, items: [] },
    { path: `${b.root}/lib/new.rb`, items: [] },
  ]
  const latest = workOf([a, b, loose, b2], plans, '', CWD, HOME)

  // b changed last: its files, its plans and the plan's file not written
  // yet; a and the file outside a repository named.
  expect(latest.label).toBe('~/Dev/app/fix-b')
  expect(latest.files).toEqual([b, b2])
  expect(latest.plans.map(plan => plan.path)).toEqual([`${b.root}/bin/run`, `${b.root}/lib/new.rb`])
  expect(latest.others).toEqual([
    { label: '~/Dev/app/fix-a', count: 1 },
    { label: 'files outside a repository', count: 1 },
  ])
  expect(latest.unmatched).toBeUndefined()

  // Named, in any case: a, its plan alone.
  const named = workOf([a, b, loose, b2], plans, 'FIX-A', CWD, HOME)

  expect(named.files).toEqual([a])
  expect(named.plans.map(plan => plan.path)).toEqual([`${a.root}/bin/run`])
  // Named and not there: the latest, and said so.
  expect(workOf([a, b2], plans, 'fix-z', CWD, HOME)).toMatchObject({ files: [b2], unmatched: 'fix-z' })
  // A name held by more than one: the repository of that name, else the
  // newest whose path holds it.
  const fix = at('/home/me/Dev/app/fix', 'bin/run')

  expect(workOf([fix, a, b], [], 'fix', CWD, HOME).label).toBe('~/Dev/app/fix')
  expect(workOf([a, b, fix], [], 'fix-', CWD, HOME).label).toBe('~/Dev/app/fix-b')
  // A plan's file not written yet goes with its repository.
  expect(workOf([a, b], [{ path: `${a.root}/lib/new.rb`, items: [] }], 'fix-a', CWD, HOME).plans).toHaveLength(1)
  expect(workOf([a, b], [{ path: `${a.root}/lib/new.rb`, items: [] }], '', CWD, HOME).plans).toHaveLength(0)
  // One repository: all of it, no others.
  expect(workOf([a], [], '', CWD, HOME)).toMatchObject({ files: [a], others: [] })
  expect(workOf([], [], '', CWD, HOME)).toMatchObject({ files: [], others: [] })
  expect(argsOf('Walk me.\n\nARGUMENTS: fix-a \n')).toBe('fix-a')
  expect(argsOf('Walk me.')).toBe('')
})

// Changes laid over each other

test("a change's items: added, changed and removed, by outline before and after", async () => {
  const one = (name: string, body: string, line: number) => ({
    key: name,
    name,
    kind: 'member' as const,
    line,
    end: line + 1,
    body,
  })
  const before = [one('a', 'x', 1), one('b', 'y', 3), one('c', 'z', 5)]
  const after = [one('a', 'x', 1), one('b', 'y2', 3), one('d', 'w', 5)]

  expect(compared(before, after)).toEqual([
    { name: 'b', kind: 'changed', line: 3 },
    { name: 'd', kind: 'added', line: 5 },
    { name: 'c', kind: 'removed' },
  ])
  expect(placesOf(after).get('d')).toEqual({ line: 5, end: 6 })
})

test('laid over the session: added then changed stays added, added then removed goes, removed then back is changed', async () => {
  const places = new Map([
    ['a', { line: 1, end: 2 }],
    ['c', { line: 9, end: 12 }],
  ])
  const session = laid(
    [
      { name: 'a', kind: 'added', line: 1 },
      { name: 'b', kind: 'added', line: 4 },
      { name: 'c', kind: 'removed' },
    ],
    [
      { name: 'a', kind: 'changed', line: 1 },
      { name: 'b', kind: 'removed' },
      { name: 'c', kind: 'added', line: 9 },
    ],
    places,
  )

  expect(session.map(item => [item.name, item.kind, item.line])).toEqual([
    ['a', 'added', 1],
    ['c', 'changed', 9],
  ])
})

// Rows and the popup's list

test("the pane's rows: a plan's files not written yet first, the file changed last open, its planned rows in it", async () => {
  const plans = [
    { path: 'lib/order.rb', items: [{ name: 'Order#tax', kind: 'added' as const }, { name: 'Order#round', kind: 'added' as const }] },
    { path: 'lib/new.rb', items: [{ name: 'New', kind: 'added' as const }] },
  ]
  // Less each change's line, which heads its code in the pane.
  const rows = rowsOf([CART, ORDER], plans, CWD, HOME, false).filter(row => row.type !== 'why')
  const shape = rows.map(row =>
    row.type === 'file' ? `file ${row.label}` : row.type === 'step' ? `step ${row.title}` : `${row.type} ${row.item.name}`,
  )

  // The plan's file not written yet, at the top; cart.rb closed; order.rb,
  // changed last, open: what is written, then what the plan has still to
  // write, not what it has.
  expect(shape[0]).toBe('file lib/new.rb')
  expect(shape).toContain('file lib/cart.rb')
  expect(shape).not.toContain('item Cart')
  expect(shape.slice(-3)).toEqual(['item Order#total', 'item Order#tax', 'planned Order#round'])
  expect(shape).not.toContain('planned Order#tax')
  // All open, as the popup lists them.
  expect(rowsOf([CART, ORDER], [], CWD, HOME, true).filter(row => row.type === 'item').length).toBe(2)
})

test("the popup's list: a line a row, its fields by tab, and the row of the file changed last", async () => {
  const { text, start } = popupList([CART, ORDER], [], CWD, HOME, coloursOf({}, false))
  // eslint-disable-next-line no-control-regex
  const lines = text.trimEnd().split('\n').map(line => line.replace(/\x1b\[[0-9;]*m/g, '').split('\t'))

  expect(lines.length).toBeGreaterThan(2)
  // The same fields on every line.
  expect(new Set(lines.map(line => line.length)).size).toBe(1)
  expect(lines.some(line => line.includes('Order#tax') && line.includes('adds VAT'))).toBe(true)
  expect(lines[start - 1]?.join(' ')).toContain('order.rb')
})

// Colours

test('a colour option is a hex code, a name or ansi256(N); a typo is the default', async () => {
  const colours = coloursOf({ added: 'green', removed: ' #f00 ', changed: 'ansi256(3)', quiet: 'not a colour!' }, false)

  // Named, so the map can say which; one left empty is not.
  expect(badColours({ added: 'green', quiet: 'not a colour!', picked: '', changed: 'grene!' })).toEqual(['changed', 'quiet'])

  expect(colours).toMatchObject({ added: 'green', removed: '#f00', changed: 'ansi256(3)', quiet: '#616d85' })
  // Under tmux, the default tint is a grey of the 256; a tint you chose stays.
  expect(coloursOf({}, true).picked).toBe('ansi256(237)')
  expect(coloursOf({ picked: '#222222' }, true).picked).toBe('#222222')
  expect(sgrOf('#ff8000')).toBe('38;2;255;128;0')
  expect(sgrOf('#f80')).toBe('38;2;255;136;0')
  expect(sgrOf('ansi256(42)')).toBe('38;5;42')
  expect(sgrOf('Grey')).toBe('90')
  expect(sgrOf('chartreuse')).toBe('39')
})

// The saved map read back

test('a saved map is read back whole, its parts not whole left out, or not at all', async () => {
  const walk: Walk = { steps: [{ title: 'Try it' }], at: 0, lines: [], walked: [] }
  const read = mapRead(JSON.stringify({ files: [ORDER, { path: 3 }], plan: [{ path: 'a', items: [] }, 'x'], closed: true, walk }))

  expect(read).toEqual({
    map: { files: [ORDER], plan: [{ path: 'a', items: [] }], closed: true, walk },
    left: '1 file and 1 plan not whole, left out',
  })
  // A walk's notes come back; notes not text, the walk does not.
  const noted = { ...walk, notes: ['Run: rake', 'See: green'] }

  expect(mapRead(JSON.stringify({ files: [], walk: noted }))).toMatchObject({ map: { walk: noted } })
  expect(mapRead(JSON.stringify({ files: [], walk: { ...walk, notes: [3] } }))).toMatchObject({
    map: { walk: { steps: [], at: -1 } },
  })
  expect(mapRead('{"files": [], "closed": "yes"}')).toEqual({
    map: { files: [], plan: [], closed: false, walk: { steps: [], at: -1, lines: [], walked: [] } },
  })
  expect(mapRead('{"files": [')).toEqual({ problem: 'map.json is not whole' })
  expect(mapRead('null')).toEqual({ problem: 'map.json holds no map' })
  expect(mapRead('[]')).toEqual({ problem: 'map.json holds no map' })
  expect(mapRead('{"files": {}}')).toEqual({ problem: 'map.json holds no list of files' })
})

// A walkthrough as the pane draws it

test("the pane knows a walk's step, whether the highlight is on it, and the head of its code", async () => {
  const w: Walk = {
    steps: [
      { path: ORDER.path, name: 'Order#tax', title: 'The tax' },
      { path: ORDER.path, name: 'Order#tax', title: 'Again' },
      { title: 'Try it' },
    ],
    at: 0,
    lines: [],
    walked: [],
  }
  const on = stepView(w, { key: `${ORDER.path} Order#tax` })

  expect(on).toMatchObject({ isWalking: true, isTrying: false, isOnStep: true })
  expect(stepView(w, undefined).isOnStep).toBe(false)
  // Try it has a row of its own, with no file.
  expect(stepView({ ...w, at: 2 }, { key: TRY_KEY })).toMatchObject({ isTrying: true, isOnStep: true })
  expect(stepView({ ...w, at: 2 }, undefined)).toMatchObject({ isTrying: true, isOnStep: false })
  expect(stepView({ ...w, at: -1 }, undefined)).toMatchObject({ isWalking: false, isOnStep: false })

  const item = ORDER.items[1]!
  const picked = { type: 'item' as const, key: `${ORDER.path} Order#tax`, path: ORDER.path, item }
  const code = { lines: [] }

  expect(codeHeadOf(w, on, picked, code, false)).toEqual({ stepLine: '1 of 3 · The tax', why: 'adds VAT' })
  // Claude's notes on the step take the place of the change's one line.
  expect(codeHeadOf({ ...w, notes: ['Does: adds VAT'] }, on, picked, code, false)).toEqual({
    stepLine: '1 of 3 · The tax',
    notes: ['Does: adds VAT'],
  })
  // No code, nothing above it; at Try it, no line for a row.
  expect(codeHeadOf(w, on, picked, undefined, false)).toEqual({})
  expect(codeHeadOf(w, stepView(w, undefined), picked, code, true)).toEqual({})
  // A step's row: the change's line of the method it stands for.
  const step = { type: 'step' as const, key: picked.key, path: ORDER.path, at: 0, title: 'The tax', label: 'Order#tax', target: picked }

  expect(codeHeadOf(w, on, step, code, false)).toEqual({ stepLine: '1 of 3 · The tax', why: 'adds VAT' })
})

// The small model's asks

test('the asks say what is not known, and cut a plan to the most read', async () => {
  const why = whyAsked({
    path: ORDER.path,
    label: 'lib/order.rb',
    names: [],
    asked: '',
    change: '+ def tax',
    seq: 1,
    latest: new Map(),
  })

  expect(why).toContain('What the person asked, their latest message last:\n(not known)')
  expect(why).toContain('The names: (none)')
  expect(why.endsWith('The change:\n+ def tax')).toBe(true)
  expect(planAsked(`START${'x'.repeat(30_000)}`).endsWith('x'.repeat(20)) && planAsked('x'.repeat(30_000)).length < 30_000).toBe(true)
})

test('an Edit that replaces all changes each method it is in; one that does not, the first alone', async () => {
  const before = 'def a\n  1\nend\n\ndef b\n  1\nend\n'
  const changed = (replaceAll: boolean) =>
    changeOf({ originalFile: before, oldString: '  1', newString: '  2', replaceAll }, '/w/x.rb').change?.items.map(
      item => `${item.kind} ${item.name}`,
    )

  expect(changed(true)).toEqual(['changed a', 'changed b'])
  expect(changed(false)).toEqual(['changed a'])
})
