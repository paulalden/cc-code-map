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

const engine = (on: On, answer: () => Answer = () => ({})) => {
  const disk = new Map<string, string>()
  const opened: string[] = []
  const open = new Set<string>()

  mock.env(on, { HOME: '/home/me' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'code-map' } }))
  on('ui.open', (_, e) => {
    opened.push(e.id)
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
  on('tool.call', (_, e) => {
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

  return { disk, opened }
}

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

  const ui = await $.ui.mount(PANE)
  const text = await drawn(ui)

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
    expect(text).toContain(`|${name}|`)
  }

  // Control flow inside a method is not a method.
  expect(text).not.toContain('Cart.if')
  expect(text).not.toContain('Cart.for')
  await ui.unmount()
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
    engine(on, () => answer)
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

test('the pane opens on the first change; /code-map closes it for good, and opens it again', async ($, on) => {
  const { opened } = engine(on)
  const run = () =>
    $.command.run({
      command: 'code-map',
      args: '',
      origin: { kind: 'composer' },
      presentation: { isFullscreen: false, columns: 160 },
    })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  expect(opened).toEqual([])

  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })

  expect(opened).toEqual(['code-map'])
  expect((await run()).text).toBe('Code map closed. /code-map opens it again.')

  // Closed: a change leaves it shut.
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/b.rb`, content: 'def b\nend\n' })

  expect(opened).toEqual(['code-map'])
  expect((await run()).text).toBe('Code map opened. /code-map closes it.')
  expect(opened).toEqual(['code-map', 'code-map'])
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

  const ui = await $.ui.mount(PANE)
  const text = await drawn(ui)

  expect(text).toContain('+ |Order#tax| 14')
  expect(text).not.toContain('Order.build')
  expect(text).not.toContain('Order|')
  expect(text).not.toContain('|a|')
  await ui.unmount()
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
  expect(text).toContain('Order#initialize')
  expect(text).toContain('Cart#c')
  await ui.unmount()
})
