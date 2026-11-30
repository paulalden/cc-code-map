import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

// Run with `claude plugin test .` from the repo's root.
//
// Nothing sits beneath the mod in a test: the hooks registered here stand
// for Claude Code. `engine` keeps a file system of its own and answers Edit
// and Write as Claude Code does, with the file before the change and a
// patch.

const PLUGIN = 'cc-code-map'
const CWD = '/work'

type Answer = { deny?: string; isError?: boolean; staged?: boolean }

type Setup = {
  answer?: () => Answer
  // What the small model replies to each ask, by what it was asked, and
  // how long it takes.
  model?: (prompt: string) => string
  modelMs?: number
  // The small model gives no reply at all.
  modelRefuses?: boolean
  // Writing the popup's files fails.
  writesFail?: boolean
  // The plan ExitPlanMode answers with.
  plan?: string
  // The tmux pane Claude Code runs in; outside tmux when not given.
  pane?: string
  // How the command opening the popup ends.
  popup?: { exitCode: number; stderr: string }
}

const USAGE = {
  input_tokens: 0,
  output_tokens: 0,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
}

const engine = (on: On, setup: Setup = {}) => {
  const answer: () => Answer = setup.answer ?? (() => ({}))
  const disk = new Map<string, string>()
  const opened: string[] = []
  // The rows each open asked for.
  const sizes: number[] = []
  const open = new Set<string>()
  const asked: string[] = []
  // What the mod writes for the popup, and the commands it runs.
  const saved = new Map<string, string>()
  const ran: (readonly string[])[] = []
  const toasts: string[] = []
  // What the mod sent to the debug log.
  const logs: string[] = []

  mock.env(on, setup.pane ? { HOME: '/home/me', TMUX_PANE: setup.pane } : { HOME: '/home/me' })
  on('fs.write', (_, e) => {
    if (setup.writesFail) return { deny: 'disk full' }

    saved.set(e.path, e.text)

    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(`${e.to}: ${e.text}`)

    return { value: undefined }
  })
  on('fs.read', (_, e) => {
    const text = saved.get(e.path)

    if (text === undefined) throw new Error(`no such file: ${e.path}`)

    return { value: text }
  })
  on('process.run', (_, e) => {
    ran.push(e.argv)

    const { exitCode, stderr } = setup.popup ?? { exitCode: 0, stderr: '' }

    return {
      value: { exitCode, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false },
    }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'code-map' } }))
  on('ui.open', (_, e) => {
    opened.push(e.id)
    sizes.push(e.rows ?? 0)
    open.add(e.id)

    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    open.delete(e.id)

    return { value: undefined }
  })
  on('ui.panes', () => ({
    value: [...open].map(id => ({ id, title: id, isShown: true, isFocused: false, isPlaced: true })),
  }))
  on('model.complete', async (_, e) => {
    asked.push(e.prompt)

    if (setup.modelMs) {
      const ms = setup.modelMs

      await new Promise<void>(resolve => setTimeout(resolve, ms))
    }

    if (setup.modelRefuses) {
      return { value: { isAnswered: false, reason: 'empty-reply', usage: USAGE } }
    }

    return { value: { isAnswered: true, text: setup.model?.(e.prompt) ?? '{}', usage: USAGE } }
  })
  on('skill.prompt', (_, e) => ({ text: e.text }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', (_, e) => {
    if (e.tool === 'ExitPlanMode') {
      return { result: { plan: setup.plan ?? null, isAgent: false } }
    }

    const { deny, isError, staged } = answer()

    if (deny) return { deny }

    const input = e as unknown as Record<string, string | boolean | undefined>
    const path = String(input.file_path)
    const originalFile = disk.get(path) ?? null
    const before = originalFile ?? ''
    let after: string
    let result: Record<string, unknown>

    if (e.tool === 'Write') {
      after = String(input.content)
      result = {
        type: originalFile === null ? 'create' : 'update',
        filePath: path,
        content: after,
        originalFile,
      }
    } else {
      const oldString = String(input.old_string)
      const newString = String(input.new_string)
      const parts = before.split(oldString)
      after =
        input.replace_all === true
          ? parts.join(newString)
          : `${parts[0]}${newString}${parts.slice(1).join(oldString)}`
      result = {
        filePath: path,
        oldString,
        newString,
        originalFile,
        replaceAll: input.replace_all === true,
        userModified: false,
        staged,
      }
    }

    const removed = before === '' ? [] : before.split('\n')
    const added = after.split('\n')
    const kept = removed.filter(line => added.includes(line))
    result.structuredPatch = [
      {
        oldStart: 1,
        oldLines: removed.length,
        newStart: 1,
        newLines: added.length,
        lines: [
          ...removed.filter(line => !kept.includes(line)).map(line => `-${line}`),
          ...added.filter(line => !kept.includes(line)).map(line => `+${line}`),
        ],
      },
    ]

    if (!isError && !staged) disk.set(path, after)

    return isError ? { result: 'failed', isError: true } : { result }
  })

  return { disk, opened, sizes, asked, saved, ran, toasts, logs }
}

// The popup's folder for pane %7.
const CACHE = '/home/me/.cache/cc-code-map/7'

// The popup's list, each line's fields by tab, colours left out.
const listed = (saved: ReadonlyMap<string, string>): string[][] =>
  (saved.get(`${CACHE}/list`) ?? '')
    .split('\n')
    .filter(line => line !== '')
    .map(line => line.replace(/\x1b\[[0-9;]*m/g, '').split('\t'))

// The test runner's timer, which the engine's types leave out.
declare const setTimeout: (run: () => void, ms: number) => unknown

// Work the mod leaves running after a hook returns, such as the small
// model's replies, given time to land.
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 20))

// The map as /walkthrough hands it to Claude.
type Skills = {
  skill: {
    prompt: (args: { skill: string; text: string; source: 'plugin' }) => Promise<{ text: string }>
  }
}

const walkthrough = async ($: Skills) =>
  (
    await $.skill.prompt({
      skill: 'cc-code-map:walkthrough',
      text: 'Walk me through it.',
      source: 'plugin',
    })
  ).text

const PANE = {
  plugin: PLUGIN,
  surface: 'terminal',
  component: 'Pane',
  requestId: 'code-map',
  props: {
    title: 'Code map',
    isFocused: false,
    bodyColumns: 60,
    placement: 'inline',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

type Drawing = {
  findAll: (query: { type?: string }) => Promise<{ text: string }[]>
  unmount: () => Promise<void>
}

// The pane's rows as text, each Text's words in order.
const drawn = async (ui: Drawing): Promise<string> =>
  (await ui.findAll({ type: 'Text' })).map(found => found.text).join('|')

const ORDER = `class Order
  def initialize(price)
    @price = price
  end

  def total
    @price * 2
  end

  def self.build
    new(1)
  end
end
`

test('a file new this session lists all it holds as added, from the session folder', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })
  await $.tool.call({
    tool: 'Edit',
    file_path: `${CWD}/order.rb`,
    old_string: '@price * 2',
    new_string: '@price * 3',
  })

  const ui = await $.ui.mount(PANE)
  const text = await drawn(ui)

  // Shown from the session's folder.
  expect(text).toContain('order.rb')
  expect(text).not.toContain('/work/')
  // The file is new this session, so all of it is added, the edit too.
  expect(text).toContain('+ |Order| 1')
  expect(text).toContain('+ |Order#total| 6')
  expect(text).toContain('+ |Order.build| 10')
  await ui.unmount()
})

test('a change to a file there before is changed, added or removed by method', async ($, on) => {
  const { disk } = engine(on)
  disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  await $.tool.call({
    tool: 'Edit',
    file_path: `${CWD}/order.rb`,
    old_string: '@price * 2',
    new_string: '@price * 3',
  })
  await $.tool.call({
    tool: 'Edit',
    file_path: `${CWD}/order.rb`,
    old_string: '  def self.build\n    new(1)\n  end\n',
    new_string: '  def tax\n    total / 5\n  end\n',
  })

  const ui = await $.ui.mount(PANE)
  const text = await drawn(ui)

  expect(text).toContain('~ |Order#total| 6')
  expect(text).toContain('+ |Order#tax| 10')
  expect(text).toContain('- |Order.build')
  // Untouched.
  expect(text).not.toContain('Order#initialize')
  await ui.unmount()
})

test('what is added and then removed in a session is left out', async ($, on) => {
  const { disk } = engine(on)
  disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  await $.tool.call({
    tool: 'Edit',
    file_path: `${CWD}/order.rb`,
    old_string: '  def self.build',
    new_string: '  def tmp\n    1\n  end\n\n  def self.build',
  })
  await $.tool.call({
    tool: 'Edit',
    file_path: `${CWD}/order.rb`,
    old_string: '  def tmp\n    1\n  end\n\n',
    new_string: '',
  })

  const ui = await $.ui.mount(PANE)

  expect(await drawn(ui)).not.toContain('tmp')
  await ui.unmount()
})

test('TypeScript, Lua, shell, Perl and Python are outlined', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  await $.tool.call({
    tool: 'Write',
    file_path: `${CWD}/cart.tsx`,
    content: `export class Cart {
  private items: string[] = []

  add(item: string): this {
    if (item) {
      this.items.push(item)
    }
    return this
  }

  async count(): Promise<number> {
    for (const item of this.items) {
      log(item)
    }
    return this.items.length
  }
}

export const total = (cart: Cart) => cart.count()

function helper() {
  return 1
}
`,
  })
  await $.tool.call({
    tool: 'Write',
    file_path: `${CWD}/init.lua`,
    content: 'local M = {}\n\nfunction M.setup(opts)\n  return opts\nend\n\nlocal function private()\nend\n\nreturn M\n',
  })
  await $.tool.call({
    tool: 'Write',
    file_path: `${CWD}/run.sh`,
    content: '#!/usr/bin/env bash\nusage() {\n  echo hi\n}\nfunction main {\n  usage\n}\nmain "$@"\n',
  })
  await $.tool.call({
    tool: 'Write',
    file_path: `${CWD}/clean.pl`,
    content: 'use strict;\n\nsub dedent {\n  return 1;\n}\n',
  })
  await $.tool.call({
    tool: 'Write',
    file_path: `${CWD}/main.go`,
    content: 'package main\n\ntype Server struct {\n  port int\n}\n\nfunc (s *Server) Start() error {\n  return nil\n}\n\nfunc main() {\n}\n',
  })
  await $.tool.call({
    tool: 'Write',
    file_path: `${CWD}/lib.rs`,
    content: 'pub struct Parser {\n    depth: u8,\n}\n\nimpl Parser {\n    pub fn parse(&self) -> u8 {\n        self.depth\n    }\n}\n',
  })
  await $.tool.call({
    tool: 'Write',
    file_path: `${CWD}/tool.py`,
    content: 'class Tool:\n    def run(self):\n        pass\n\ndef main():\n    Tool().run()\n',
  })

  const text = await walkthrough($)

  for (const name of [
    'Cart',
    'Cart.add',
    'Cart.count',
    'total',
    'helper',
    'M.setup',
    'private',
    'usage',
    'main',
    'dedent',
    'Tool',
    'Tool.run',
    'Server',
    'Start',
    'Parser',
    'Parser::parse',
  ]) {
    expect(text).toMatch(new RegExp(`^  \\+ ${name.replace(/[.$]/g, '\\$&')}( |$)`, 'm'))
  }

  // Control flow inside a method is not a method.
  expect(text).not.toContain('Cart.if')
  expect(text).not.toContain('Cart.for')
})

test('a file in a language the map does not read shows its counts alone', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/notes.md`, content: '# Notes\n\nOne\nTwo\n' })

  const ui = await $.ui.mount(PANE)
  const text = await drawn(ui)

  expect(text).toContain('notes.md| +4| −0')
  await ui.unmount()
})

test("code holding $& is rebuilt as written, not read as a pattern", async ($, on) => {
  const { disk } = engine(on)
  disk.set(`${CWD}/re.rb`, 'def swap(s)\n  s\nend\n')
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'Edit',
    file_path: `${CWD}/re.rb`,
    old_string: '  s\n',
    new_string: "  s.gsub(/a/, '$&$&')\nend\n\ndef other\n  2\n",
  })

  const ui = await $.ui.mount(PANE)
  const text = await drawn(ui)

  expect(text).toContain('~ |swap| 1')
  expect(text).toContain('+ |other| 5')
  await ui.unmount()
})

for (const [label, answer] of [
  ['refused', { deny: 'no' }],
  ['failed', { isError: true }],
  ['held for review', { staged: true }],
] as const) {
  test(`a change that was ${label} is left out`, async ($, on) => {
    engine(on, { answer: () => answer })
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    await $.tool.call({
      tool: 'Edit',
      file_path: `${CWD}/order.rb`,
      old_string: '',
      new_string: 'def a\nend\n',
    })

    const ui = await $.ui.mount(PANE)

    expect(await drawn(ui)).toBe('No code changed yet.')
    await ui.unmount()
  })
}

// Each line under a change, once written, sizes the pane again: left out
// here, so each open is a change's.
test('the pane opens on the first change; /code-map pane hides it for good, and shows it again', { options: { explain: false } }, async ($, on) => {
  const { opened } = engine(on)
  const run = () =>
    $.command.run({
      command: 'code-map',
      args: 'pane',
      origin: { kind: 'composer' },
      presentation: { isFullscreen: false, columns: 160 },
    })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  expect(opened).toEqual([])

  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })

  expect(opened).toEqual(['code-map'])
  expect((await run()).text).toBe('Code map pane hidden. /code-map show brings it back.')

  // Hidden: a change leaves it shut.
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/b.rb`, content: 'def b\nend\n' })

  expect(opened).toEqual(['code-map'])
  expect((await run()).text).toBe('Code map pane shown. /code-map hide hides it.')
  expect(opened).toEqual(['code-map', 'code-map'])
})

type Commands = {
  command: {
    run: (input: {
      command: string
      args: string
      origin: { kind: 'composer' }
      presentation: { isFullscreen: boolean; columns: number }
    }) => Promise<{ text?: string; isTextDisplayOnly?: true }>
  }
}

const methods = (count: number) =>
  `class Cart\n${Array.from({ length: count }, (_, at) => `  def m${at}\n  end\n`).join('\n')}end\n`

test('the pane grows for the file changed last to fit, with its lines, to 16 rows', async ($, on) => {
  const { sizes } = engine(on, {
    model: prompt => {
      const names = /The names: (.*)/.exec(prompt)?.[1]?.split(', ') ?? []

      return JSON.stringify(Object.fromEntries(names.map(name => [name, `why ${name}`])))
    },
  })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  // Its name, Cart and two methods, and the last row: the least, 8.
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: methods(2) })

  expect(sizes).toEqual([8])

  // With a line under each of the three: 1 + 6 + 1.
  await settle()
  expect(sizes[sizes.length - 1]).toBe(8)

  // Cart and five methods, each with its line: 1 + 12 + 1.
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/b.rb`, content: methods(5) })
  await settle()
  expect(sizes[sizes.length - 1]).toBe(14)

  // Only the file changed last counts, and no more than 16.
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/c.rb`, content: methods(12) })
  await settle()
  expect(sizes[sizes.length - 1]).toBe(16)
})

const codeMap = ($: Commands) =>
  $.command.run({
    command: 'code-map',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 160 },
  })

// The mod's name for a file's diff, needed before the mod has written one.
const diffName = (path: string): string => {
  let djb = 5381
  let fnv = 0x811c9dc5

  for (let at = 0; at < path.length; at += 1) {
    const code = path.charCodeAt(at)

    djb = ((djb * 33) ^ code) >>> 0
    fnv = Math.imul(fnv ^ code, 0x01000193) >>> 0
  }

  return `${djb.toString(16).padStart(8, '0')}${fnv.toString(16).padStart(8, '0')}.diff`
}

test('under tmux, /code-map opens the popup over this pane', async ($, on) => {
  const { ran } = engine(on, { pane: '%7' })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })

  expect(await codeMap($)).toEqual({})
  await settle()

  const popup = ran.find(argv => argv[1] === 'display-popup') ?? []

  expect(popup.slice(0, 2)).toEqual(['tmux', 'display-popup'])
  expect(popup).toContain('-E')
  expect(popup[popup.indexOf('-t') + 1]).toBe('%7')
  // The script, then the pane it reads the map of.
  expect(popup[popup.length - 2]).toMatch(/\/bin\/code-map-view$/)
  expect(popup[popup.length - 1]).toBe('%7')
})

test('a popup that fails to open says why, in a toast', async ($, on) => {
  const { toasts } = engine(on, {
    pane: '%7',
    popup: { exitCode: 1, stderr: 'no current client\n' },
  })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await codeMap($)
  await settle()

  expect(toasts).toEqual(['Code map popup: no current client'])
})

test('/code-map says so for an argument it does not know', async ($, on) => {
  const { opened, ran } = engine(on, { pane: '%7' })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  const reply = await $.command.run({
    command: 'code-map',
    args: 'panes',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 160 },
  })

  expect(reply).toEqual({
    text: '/code-map doesn\'t know "panes". /code-map shows each change; /code-map hide and /code-map show hide or show the pane, and /code-map pane swaps.',
    isTextDisplayOnly: true,
  })
  // Neither the popup nor the pane.
  await settle()
  expect(ran.filter(argv => argv[1] === 'display-popup')).toEqual([])
  expect(opened).toEqual([])
})

test('/code-map hide and /code-map show each go one way, however often', async ($, on) => {
  const { opened } = engine(on, { pane: '%7' })
  const say = async (args: string) =>
    (
      await $.command.run({
        command: 'code-map',
        args,
        origin: { kind: 'composer' },
        presentation: { isFullscreen: false, columns: 160 },
      })
    ).text
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  expect(await say('show')).toBe('Code map pane shown. /code-map hide hides it.')
  expect(await say('show')).toBe('Code map pane shown. /code-map hide hides it.')
  expect(opened.length).toBe(2)
  expect(await say('hide')).toBe('Code map pane hidden. /code-map show brings it back.')
  expect(await say('hide')).toBe('Code map pane hidden. /code-map show brings it back.')

  // Hidden: a change leaves it shut.
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })
  await settle()
  expect(opened.length).toBe(2)
})

test("/walkthrough is given the session's diffs, in the map's order", async ($, on) => {
  engine(on, { pane: '%7' })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/b.rb`, content: 'def b\nend\n' })
  await settle()

  const text = await walkthrough($)
  const diffs = text.slice(text.indexOf('The changes, as diffs, in the same order:'))

  expect(diffs).toMatch(/^The changes, as diffs, in the same order:\n\na\.rb:\n```diff\n@@ /)
  expect(diffs).toContain('+def b')
  expect(diffs.indexOf('a.rb:')).toBeLessThan(diffs.indexOf('b.rb:'))
})

for (const [name, setup] of [
  ['a model that gives no reply', { modelRefuses: true }],
  ['a model that replies with no JSON', { model: () => 'Sorry, I cannot help with that.' }],
] as const) {
  test(`${name} leaves no line and breaks nothing`, async ($, on) => {
    const { disk } = engine(on, setup)
    disk.set(`${CWD}/order.rb`, ORDER)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

    const ran = await $.tool.call({
      tool: 'Edit',
      file_path: `${CWD}/order.rb`,
      old_string: '@price * 2',
      new_string: '@price * 3',
    })
    await settle()

    expect(ran.deny).toBeUndefined()
    // The change is mapped, with no line after it.
    expect(await walkthrough($)).toMatch(/^ {2}~ Order#total \(line 6\)$/m)
  })
}

test("a popup file that can't be written goes to the debug log, and the map goes on", async ($, on) => {
  const { logs } = engine(on, { pane: '%7', writesFail: true })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })
  await settle()

  expect(logs.filter(line => /^debug: writing the popup list: .*disk full/.test(line)).length).toBeGreaterThan(0)
  expect(logs.filter(line => /^debug: writing a diff: .*disk full/.test(line)).length).toBe(1)
  expect(await walkthrough($)).toContain('  + Order#total (line 6)')
})

test('outside tmux, /code-map shows the map as text, to you alone', async ($, on) => {
  const { ran } = engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  expect(await codeMap($)).toEqual({ text: 'No code changed yet this session.', isTextDisplayOnly: true })

  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })

  const shown = await codeMap($)

  expect(shown.text).toContain('order.rb (+13 −0)')
  expect(shown.text).toContain('  + Order#total (line 6)')
  expect(ran).toEqual([])
})

test("the popup's list holds every file open, with its diff and the newest marked", async ($, on) => {
  const { saved } = engine(on, {
    pane: '%7',
    model: () => '{"Cart#add": "adds items to the cart"}',
  })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })
  await $.tool.call({
    tool: 'Edit',
    file_path: `${CWD}/order.rb`,
    old_string: '@price * 2',
    new_string: '@price * 3',
  })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/cart.rb`, content: 'class Cart\n  def add\n  end\nend\n' })
  await settle()

  const rows = listed(saved)

  // Shown, kind, path, line, diff, name, why.
  expect(rows[0]?.slice(0, 4)).toEqual(['order.rb  +14 −1', 'file', `${CWD}/order.rb`, '1'])
  // order.rb is not the newest, yet its things are listed too.
  // Eight fields on every line, as bin/code-map-view reads them by number.
  expect(rows.map(row => row.length)).toEqual(rows.map(() => 8))
  // Each thing's last line, so the popup shows it and no more: a method's
  // own `end`, a class's closing line.
  expect(rows.find(row => row[5] === 'Order#total')?.[7]).toBe('8')
  expect(rows.find(row => row[5] === 'Order')?.[7]).toBe('13')
  expect(rows.find(row => row[5] === 'Order.build')?.[7]).toBe('12')
  expect(rows.find(row => row[5] === 'Order#total')?.slice(0, 4)).toEqual([
    '  + Order#total 6',
    'item',
    `${CWD}/order.rb`,
    '6',
  ])

  const cart = rows.findIndex(row => row[0] === 'cart.rb  +4 −0')

  expect(saved.get(`${CACHE}/start`)).toBe(`${cart + 1}\n`)
  // The one line follows what it is about.
  expect(rows.find(row => row[5] === 'Cart#add')?.[0]).toBe('  + Cart#add 2  adds items to the cart')
  expect(rows.find(row => row[5] === 'Cart#add')?.[6]).toBe('adds items to the cart')

  // Each change's hunks, in turn, under one header.
  const diff = saved.get(`${CACHE}/${rows[0]?.[4]}`) ?? ''

  expect(diff).toMatch(/^--- a\/order\.rb\n\+\+\+ b\/order\.rb\n@@ /)
  expect(diff).toContain('+    @price * 2')
  expect(diff).toContain('-    @price * 2\n+    @price * 3')
  expect(diff.split('--- a/').length).toBe(2)
})

test("a session before's list and diffs are not this one's", async ($, on) => {
  const { saved } = engine(on, { pane: '%7' })
  const diff = `${CACHE}/${diffName(`${CWD}/a.rb`)}`

  saved.set(`${CACHE}/list`, 'left by a session before\n')
  saved.set(diff, '--- a/a.rb\n+++ b/a.rb\n@@ left by a session before @@\n')
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  expect(saved.get(`${CACHE}/list`)).toBe('')

  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/a.rb`, old_string: 'end', new_string: '  1\nend' })
  await settle()

  expect(listed(saved)[0]?.[4]).toBe(diffName(`${CWD}/a.rb`))
  expect(saved.get(diff)).not.toContain('left by a session before')
  expect(saved.get(diff)).toContain('+def a')
  expect(saved.get(diff)).toContain('+  1')
})

test('a method added at the end of a class leaves the one before it alone', async ($, on) => {
  const { disk } = engine(on)
  disk.set(`${CWD}/order.rb`, ORDER)
  disk.set(`${CWD}/util.js`, 'function a() {\n  return 1\n}\n\nmain()\n')
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  await $.tool.call({
    tool: 'Edit',
    file_path: `${CWD}/order.rb`,
    old_string: '    new(1)\n  end\n',
    new_string: '    new(1)\n  end\n\n  def tax\n    1\n  end\n',
  })
  // Code after a function at the top of a file is not part of it.
  await $.tool.call({
    tool: 'Edit',
    file_path: `${CWD}/util.js`,
    old_string: 'main()',
    new_string: 'main(2)',
  })

  const text = await walkthrough($)

  expect(text).toContain('  + Order#tax (line 14)')
  expect(text).not.toContain('Order.build')
  expect(text).not.toContain(' Order (line')
  expect(text).not.toContain(' a (line')
})

// Scrolling to the newest is the engine's, checked in a live session.
test('every row is drawn when they outnumber the rows shown', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })
  await $.tool.call({
    tool: 'Write',
    file_path: `${CWD}/cart.rb`,
    content: 'class Cart\n  def a\n  end\n\n  def b\n  end\n\n  def c\n  end\nend\n',
  })

  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 4 } } })
  const text = await drawn(ui)

  expect(text).toContain('order.rb')
  expect(text).toContain('Cart|')
  expect(text).toContain('Cart#c')
  await ui.unmount()
})

test('the file changed last is open; the others are a row each', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/cart.rb`, content: 'class Cart\n  def add\n  end\nend\n' })

  const ui = await $.ui.mount(PANE)

  // order.rb closed, with how many of its things changed; cart.rb open.
  expect(await drawn(ui)).toContain('▸ |order.rb| 4 changes| +13| −0')
  expect(await drawn(ui)).toContain('▾ |cart.rb')
  expect(await drawn(ui)).toContain('Cart#add')
  expect(await drawn(ui)).not.toContain('Order#total')
  // The last row says where the changes themselves are.
  expect(await drawn(ui)).toMatch(
    /\|\/code-map: see each change · \/walkthrough: go through them · \/code-map hide$/,
  )
  await ui.unmount()

  // A change to order.rb opens it, now the last changed, and closes cart.rb.
  await $.tool.call({
    tool: 'Edit',
    file_path: `${CWD}/order.rb`,
    old_string: '@price * 2',
    new_string: '@price * 3',
  })

  const again = await $.ui.mount(PANE)

  expect(await drawn(again)).toContain('Order#total')
  expect(await drawn(again)).toContain('▸ |cart.rb| 2 changes')
  expect(await drawn(again)).not.toContain('Cart#add')
  await again.unmount()
})

const PLAN_REPLY = JSON.stringify([
  { path: 'order.rb', items: [{ name: 'Order#tax', kind: 'added' }, { name: 'total', kind: 'changed' }] },
  { path: 'lib/cart.rb', items: [{ name: 'Cart#add', kind: 'added' }] },
  // Said twice: kept once.
  { path: 'lib/cart.rb', items: [{ name: 'Cart#add', kind: 'added' }] },
  { path: 'README.md', items: 'nonsense' },
  { name: 'no path' },
])

test('an approved plan shows what it will write, dim, until it is written', async ($, on) => {
  const { disk, saved } = engine(on, {
    pane: '%7',
    plan: '1. Add Order#tax.\n2. Add Cart#add.',
    model: prompt => (prompt.includes('The plan:') ? `Here you go:\n${PLAN_REPLY}` : '{}'),
  })
  disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  // Saving the plan is a Write, and not code.
  await $.tool.call({ tool: 'Write', file_path: '/home/me/.claude/plans/plan.md', content: '# Plan\n' })
  await $.tool.call({ tool: 'ExitPlanMode' })
  await settle()

  const ui = await $.ui.mount(PANE)

  expect(await drawn(ui)).not.toContain('plan.md')
  expect(await drawn(ui)).toContain('▸ |lib/cart.rb| 1 planned')
  expect(await drawn(ui)).toContain('▸ |order.rb| 2 planned')
  // What the model sent that isn't a file with a path is dropped.
  expect(await drawn(ui)).not.toContain('no path')

  await ui.unmount()

  // The popup lists what each planned file will hold, each name once.
  const rows = listed(saved).map(row => row.slice(0, 3))

  expect(rows).toContainEqual(['lib/cart.rb  1 planned', 'plan', 'lib/cart.rb'])
  expect(rows).toContainEqual(['  · Cart#add  planned', 'planned', 'lib/cart.rb'])
  expect(rows.filter(row => row[0]?.includes('Cart#add')).length).toBe(1)

  // order.rb's total changes: tax is still to come.
  await $.tool.call({
    tool: 'Edit',
    file_path: `${CWD}/order.rb`,
    old_string: '@price * 2',
    new_string: '@price * 3',
  })

  const after = await $.ui.mount(PANE)

  expect(await drawn(after)).toContain('~ |Order#total| 6')
  expect(await drawn(after)).toContain('  · |Order#tax| planned')
  expect(await drawn(after)).not.toContain('|total| planned')
  await after.unmount()

  await $.tool.call({
    tool: 'Edit',
    file_path: `${CWD}/order.rb`,
    old_string: '  def self.build',
    new_string: '  def tax\n    1\n  end\n\n  def self.build',
  })

  const done = await $.ui.mount(PANE)

  expect(await drawn(done)).toContain('+ |Order#tax|')
  expect(await drawn(done)).not.toContain('Order#tax| planned')
  await done.unmount()
})

test('each change gets a line on what it did and why, under what it touched', async ($, on) => {
  const { disk, asked } = engine(on, {
    model: () => '```json\n{"Order#total": "triples the price, as   asked", "Order#other": "not touched"}\n```',
  })
  disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.prompt.submit({
    text: 'Make totals three times the price',
    wait: false,
    origin: { kind: 'composer' },
  })
  await $.tool.call({
    tool: 'Edit',
    file_path: `${CWD}/order.rb`,
    old_string: '@price * 2',
    new_string: '@price * 3',
  })
  await settle()

  // It is shown what you asked, the file, what changed and the change.
  expect(asked[0]).toContain('Make totals three times the price')
  expect(asked[0]).toContain('The file: order.rb')
  expect(asked[0]).toContain('The names: Order#total')
  expect(asked[0]).toContain('+    @price * 3')

  const ui = await $.ui.mount(PANE)

  expect(await drawn(ui)).toContain('~ |Order#total| 6|    triples the price, as asked')
  expect(await drawn(ui)).not.toContain('not touched')
  await ui.unmount()
  expect(await walkthrough($)).toContain('  ~ Order#total (line 6): triples the price, as asked')
})

test('a short reply does not hide what was asked before it', async ($, on) => {
  const { asked } = engine(on, { model: () => '{}' })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  for (const text of ['Make totals three times the price', '/code-map', 'yes, go on']) {
    await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
  }

  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })
  await settle()

  // Both, the newest last; a command is not something asked.
  expect(asked[0]).toContain('Make totals three times the price\n\nyes, go on\n')
  expect(asked[0]).not.toContain('/code-map')
})

test("a change too long for the popup's diff keeps its newest lines", async ($, on) => {
  const { saved } = engine(on, { pane: '%7' })
  const lines = Array.from({ length: 30_000 }, (_, at) => `line ${at}`)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/big.txt`, content: `${lines.join('\n')}\n` })
  await settle()

  const diff = saved.get(`${CACHE}/${diffName(`${CWD}/big.txt`)}`) ?? ''

  // One hunk, longer than the cap: its oldest lines go, and it says so.
  expect(diff.length).toBeLessThan(200_100)
  expect(diff).toMatch(/^--- a\/big\.txt\n\+\+\+ b\/big\.txt\n@@ earlier lines left out @@\n\+line \d+\n/)
  expect(diff).toContain('+line 29999\n')
  expect(diff).not.toContain('+line 0\n')
})

test('a definition is still found after a line too long to read', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'Write',
    file_path: `${CWD}/util.js`,
    content: `const blob = "${' '.repeat(20_000)}"\n\nfunction after() {\n  return 1\n}\n`,
  })

  expect(await walkthrough($)).toContain('  + after (line 3)')
})

// A plan as the CLAUDE.md rule asks for, its Structure section first.
const STRUCTURED_PLAN = `# Tax on orders

**TL;DR:** add VAT.

## Structure

- \`lib/order.rb\`: order price and total
  - \`+ Order#tax\`: returns \`@price / 5\`
  - \`~ Order#total\`: returns \`@price + tax\`
- \`lib/cart.rb\`: holds orders
  - \`+ Cart#count\`: returns \`@orders.size\`

============================================================
------------------------------------------------------------

## Steps

- \`lib/other.rb\`: not in the Structure section
`

test("a plan's Structure section is read as written, with no model call", async ($, on) => {
  const { asked, saved } = engine(on, { pane: '%7', plan: STRUCTURED_PLAN })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'ExitPlanMode' })
  await settle()

  expect(asked).toEqual([])

  const rows = listed(saved).map(row => [row[0], row[1], row[6]])

  expect(rows).toEqual([
    ['lib/order.rb  2 planned', 'plan', 'order price and total'],
    ['  · Order#tax  planned', 'planned', 'returns `@price / 5`'],
    ['  · Order#total  planned', 'planned', 'returns `@price + tax`'],
    ['lib/cart.rb  1 planned', 'plan', 'holds orders'],
    ['  · Cart#count  planned', 'planned', 'returns `@orders.size`'],
  ])
})

test("/walkthrough is told what the plan has still to write, with each purpose", async ($, on) => {
  engine(on, { plan: STRUCTURED_PLAN })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'ExitPlanMode' })
  await settle()

  const text = await walkthrough($)

  expect(text).toContain(
    [
      'Planned, not written yet:',
      '  + Order#tax in lib/order.rb: returns `@price / 5`',
      '  ~ Order#total in lib/order.rb: returns `@price + tax`',
      '  + Cart#count in lib/cart.rb: returns `@orders.size`',
    ].join('\n'),
  )
})

test("a plan's bare file name is the session folder's file, not any file of that name", async ($, on) => {
  const { saved } = engine(on, {
    pane: '%7',
    plan: '## Structure\n\n- `order.rb`: at the top\n  - `+ Order#tax`: tax\n- `lib/cart.rb`: below\n  - `+ Cart#add`: add\n',
  })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'ExitPlanMode' })
  await settle()
  // Another folder's order.rb, and the plan's lib/cart.rb, from a folder
  // below the session's.
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/lib/old/order.rb`, content: ORDER })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/app/lib/cart.rb`, content: 'class Cart\nend\n' })
  await settle()

  const rows = listed(saved).map(row => [row[1], row[2], row[5]])

  // order.rb is still to come; cart.rb's file is written, its method not.
  expect(rows).toContainEqual(['plan', 'order.rb', 'order.rb'])
  expect(rows).toContainEqual(['planned', `${CWD}/app/lib/cart.rb`, 'Cart#add'])
})

test('a new session under tmux tidies the popup folders', async ($, on) => {
  const { ran } = engine(on, { pane: '%7' })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await settle()

  const base = '/home/me/.cache/cc-code-map'

  expect(ran.filter(argv => argv[0] === 'find')).toEqual([
    // Its own folder's diffs, from a session before in this pane.
    ['find', CACHE, '-maxdepth', '1', '-type', 'f', '-name', '*.diff', '-delete'],
    // Any pane's diffs untouched for 30 days; never a list, as its
    // session may only be idle.
    ['find', base, '-mindepth', '2', '-maxdepth', '2', '-type', 'f', '-name', '*.diff', '-mtime', '+30', '-delete'],
  ])
})

test("a why holding a tab or a new line can't break the popup's fields", async ($, on) => {
  const { saved } = engine(on, { pane: '%7', model: () => '{"Order#total": "first\\tsecond\\nthird"}' })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })
  await settle()

  const rows = listed(saved)

  expect(rows.map(row => row.length)).toEqual(rows.map(() => 8))
  expect(rows.find(row => row[5] === 'Order#total')?.[6]).toBe('first second third')
})

test('with the line turned off, a plan with no Structure section asks no model', { options: { explain: false } }, async ($, on) => {
  const { asked } = engine(on, { plan: '1. Add Order#tax.' })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'ExitPlanMode' })
  await settle()

  expect(asked).toEqual([])
})

test("a slow reading of an older plan does not replace a newer plan's", async ($, on) => {
  const setup = {
    plan: 'Add Cart#add.',
    model: (prompt: string) => (prompt.includes('The plan:') ? PLAN_REPLY : '{}'),
    modelMs: 10,
    pane: '%7',
  }
  const { saved } = engine(on, setup)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  // The first is read by the model; the second, approved before that
  // reply lands, from its Structure section.
  await $.tool.call({ tool: 'ExitPlanMode' })
  setup.plan = STRUCTURED_PLAN
  await $.tool.call({ tool: 'ExitPlanMode' })
  await settle()

  const files = listed(saved)
    .filter(row => row[1] === 'plan')
    .map(row => row[2])

  expect(files).toEqual(['lib/order.rb', 'lib/cart.rb'])
})

test('a file the map does not outline gets its line under the file', async ($, on) => {
  engine(on, { model: () => '{"*": "adds notes on setup"}' })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/notes.md`, content: '# Notes\n' })
  await settle()

  const ui = await $.ui.mount(PANE)

  expect(await drawn(ui)).toContain('notes.md| +1| −0|    adds notes on setup')
  await ui.unmount()
})

test('with the line turned off, no model is asked', { options: { explain: false } }, async ($, on) => {
  const { asked } = engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })
  await settle()

  expect(asked).toEqual([])
})

test('/walkthrough hands Claude the map after its own words', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  expect(await walkthrough($)).toContain('The code map is empty')

  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })

  const text = await walkthrough($)

  expect(text).toMatch(/^Walk me through it\.\n\nThe code map, the file changed first at the top:/)
  expect(text).toContain('order.rb (+13 −0)')
  expect(text).toContain('  + Order#total (line 6)')
})

test('a later plan replaces the last, even one that reads as nothing', async ($, on) => {
  let reply = PLAN_REPLY
  engine(on, { plan: 'A plan.', model: prompt => (prompt.includes('The plan:') ? reply : '{}') })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'ExitPlanMode' })
  await settle()
  reply = 'Nothing here to list.'
  await $.tool.call({ tool: 'ExitPlanMode' })
  await settle()

  const ui = await $.ui.mount(PANE)

  expect(await drawn(ui)).toBe('No code changed yet.')
  await ui.unmount()
})
