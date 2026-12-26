import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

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
  // The test mocks the clock itself: its waits are not answered at once.
  clock?: boolean
  answer?: () => Answer
  // What the small model replies to each ask, by what it was asked, and
  // how long it takes, in all or by what it was asked.
  model?: (prompt: string) => string
  modelMs?: number | ((prompt: string) => number)
  // The pane is not given the keys when asked; or only the first time, as
  // mid-turn.
  refusesFocus?: boolean
  refusesFocusOnce?: boolean
  // The small model gives no reply at all.
  modelRefuses?: boolean
  // Writing the popup's files fails.
  writesFail?: boolean
  // diff's output is longer than a run keeps.
  diffTruncated?: boolean
  // git is not there to run.
  gitMissing?: boolean
  // The pane opened but not drawn, as on a narrow terminal.
  narrow?: boolean
  // Each prompt the mod sends is refused.
  promptsDropped?: boolean
  // Held until it resolves: looking for a repository's .git.
  gitLooked?: Promise<void>
  // Held until it resolves: reading the map saved before.
  mapRead?: Promise<void>
  // Git's output cut short, as one over the most a run keeps.
  gitTruncated?: boolean
  // Claude Code will not open the pane.
  openFails?: boolean
  // The first registration of a tool fails, as when a call comes before a
  // reloaded mod registers it again.
  registerFailsOnce?: boolean
  // The plan ExitPlanMode answers with.
  plan?: string
  // The folders that are repositories, each holding a .git.
  repos?: string[]
  // The tmux pane Claude Code runs in; outside tmux when not given.
  pane?: string
  // Whether Claude Code draws exact colours under tmux.
  exactColours?: boolean
  // How the command opening the popup ends.
  popup?: { exitCode: number; stderr: string }
  // What git prints, by what it was asked.
  git?: (argv: readonly string[]) => string
  // A background session: no TMUX_PANE, and the pane tmux says you type in.
  background?: { typedIn?: string }
}

// A patch as Claude Code returns one: hunks of changed lines, each with up
// to 3 lines of context either side, numbered as in the file, from a
// line-by-line longest common subsequence.
const CONTEXT = 3

const patchOf = (beforeText: string, afterText: string, context = CONTEXT) => {
  const before = beforeText === '' ? [] : beforeText.split('\n')
  const after = afterText === '' ? [] : afterText.split('\n')
  const common = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0))

  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      common[i]![j] =
        before[i] === after[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!)
    }
  }

  const ops: { mark: ' ' | '-' | '+'; text: string; old: number; now: number }[] = []
  let i = 0
  let j = 0

  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      ops.push({ mark: ' ', text: before[i]!, old: i, now: j })
      i += 1
      j += 1
    } else if (i < before.length && (j >= after.length || common[i + 1]![j]! >= common[i]![j + 1]!)) {
      ops.push({ mark: '-', text: before[i]!, old: i, now: j })
      i += 1
    } else {
      ops.push({ mark: '+', text: after[j]!, old: i, now: j })
      j += 1
    }
  }

  // Changed ops, each with its context, gathered into hunks where they meet.
  const near = ops.map((_, at) =>
    ops.slice(Math.max(at - context, 0), at + context + 1).some(op => op.mark !== ' '),
  )
  const hunks: { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }[] = []
  let current: (typeof ops)[number][] = []

  ops.forEach((op, at) => {
    if (near[at]) {
      current.push(op)
    } else if (current.length > 0) {
      hunks.push(hunkOf(current))
      current = []
    }
  })

  if (current.length > 0) hunks.push(hunkOf(current))

  return hunks
}

const hunkOf = (ops: { mark: ' ' | '-' | '+'; text: string; old: number; now: number }[]) => {
  const oldLines = ops.filter(op => op.mark !== '+').length
  const newLines = ops.filter(op => op.mark !== '-').length

  return {
    oldStart: oldLines === 0 ? ops[0]!.old : ops[0]!.old + 1,
    oldLines,
    newStart: newLines === 0 ? ops[0]!.now : ops[0]!.now + 1,
    newLines,
    lines: ops.map(op => `${op.mark}${op.text}`),
  }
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
  const backgrounds: unknown[] = []
  // The panes an open gave the keys to.
  const focused: string[] = []
  const open = new Set<string>()
  const asked: string[] = []
  // What the mod writes for the popup, and the commands it runs.
  const saved = new Map<string, string>()
  const ran: (readonly string[])[] = []
  // How long each command was let run.
  const timeouts: (number | undefined)[] = []
  const toasts: string[] = []
  // What the mod sent to the debug log, and the prompts sent.
  const logs: string[] = []
  const submitted: string[] = []
  // What each prompt carried for Claude beside it.
  const contexts: (readonly string[])[] = []

  mock.env(
    on,
    setup.pane
      ? {
          HOME: '/home/me',
          TMUX: '/tmp/tmux-501/default,1,0',
          TMUX_PANE: setup.pane,
          ...(setup.exactColours ? { CLAUDE_CODE_TMUX_TRUECOLOR: '1' } : {}),
        }
      : setup.background
        ? { HOME: '/home/me', CLAUDE_CODE_SESSION_KIND: 'bg' }
        : { HOME: '/home/me' },
  )
  on('session.id', () => ({ value: SESSION }))
  on('fs.write', (_, e) => {
    if (setup.writesFail) return { deny: 'disk full' }

    saved.set(e.path, e.text)

    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(`${e.to}: ${e.text}`)

    return { value: undefined }
  })
  // The mod's short waits, at once, as nothing else waits on them. A test
  // that times its waits mocks the clock in their place. (The focus ring is
  // the engine's own, an event and not an operation: a test can't answer it,
  // so the ring's moves log "no implementation" here, and only here.)
  if (!setup.clock) on('clock.sleep', () => ({ value: undefined }))
  // The mod's own files, else the code it maps.
  on('fs.read', async (_, e) => {
    if (e.path.endsWith('/map.json')) await setup.mapRead

    const text = saved.get(e.path) ?? disk.get(e.path)

    if (text === undefined) throw new Error(`no such file: ${e.path}`)

    return { value: text }
  })
  on('fs.exists', async (_, e) => {
    if (e.path.endsWith('/.git')) await setup.gitLooked

    return {
      value: saved.has(e.path) || disk.has(e.path) || (setup.repos ?? []).some(repo => e.path === `${repo}/.git`),
    }
  })
  on('process.run', (_, e) => {
    ran.push(e.argv)
    timeouts.push(e.init?.timeoutMs)

    const answered = (exitCode: number, stdout: string) => ({
      value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
    })

    if (e.argv[0] === 'git') {
      if (setup.gitMissing) throw new Error('spawn git ENOENT')

      const out = answered(0, setup.git?.(e.argv) ?? '')

      return setup.gitTruncated ? { value: { ...out.value, isStdoutTruncated: true } } : out
    }

    // diff -u, from the hunks patchOf makes; -U with its lines of context.
    if (e.argv[0] === 'diff') {
      const [, flag = '', from = '', to = ''] = e.argv
      const before = saved.get(from) ?? disk.get(from) ?? ''
      const after = to === '/dev/null' ? '' : (saved.get(to) ?? disk.get(to) ?? '')
      const context = flag.startsWith('-U') ? Number(flag.slice(2)) : CONTEXT

      if (before === after) return answered(0, '')
      // As diff says of a file holding a nul byte.
      if (`${before}${after}`.includes('\0')) return answered(1, `Binary files ${from} and ${to} differ\n`)

      // As diff reads lines: a last new line ends a line, not starts one.
      const hunks = patchOf(before.replace(/\n$/, ''), after.replace(/\n$/, ''), context).map(
        hunk => `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@\n${hunk.lines.join('\n')}`,
      )

      const out = answered(1, `--- ${from}\n+++ ${to}\n${hunks.join('\n')}\n`)

      return setup.diffTruncated ? { value: { ...out.value, isStdoutTruncated: true } } : out
    }

    if (e.argv[0] === 'tmux' && e.argv[1] === 'display-message') {
      const pane = setup.background?.typedIn

      return pane === undefined ? answered(1, '') : answered(0, `${pane}\n`)
    }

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
  let isRegisterFailed = false
  let isFocusRefused = false
  on('tool.register', (_, e) => {
    if (setup.registerFailsOnce && !isRegisterFailed) {
      isRegisterFailed = true
      throw new Error('not yet')
    }

    return { value: { tool: `mcp__cc-code-map__${e.name}` } }
  })
  on('ui.open', (_, e) => {
    if (setup.openFails) throw new Error('no room for the pane')

    opened.push(e.id)
    sizes.push(e.rows ?? 0)
    backgrounds.push(e.backgroundColor)
    open.add(e.id)

    if (e.focus && setup.refusesFocusOnce && !isFocusRefused) {
      isFocusRefused = true
    } else if (e.focus && !setup.refusesFocus) {
      focused.push(e.id)
    }

    return setup.narrow
      ? { value: { isPlaced: false, reason: 'under 144 columns unasked: 120 now' } }
      : { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    open.delete(e.id)

    return { value: undefined }
  })
  on('ui.panes', () => ({
    value: [...open].map(id => ({
      id,
      title: id,
      isShown: true,
      isFocused: focused.includes(id),
      isPlaced: true,
    })),
  }))
  on('model.complete', async (_, e) => {
    asked.push(e.prompt)

    const ms = typeof setup.modelMs === 'function' ? setup.modelMs(e.prompt) : (setup.modelMs ?? 0)

    if (ms > 0) await new Promise<void>(resolve => setTimeout(resolve, ms))

    if (setup.modelRefuses) {
      return { value: { isAnswered: false, reason: 'empty-reply', usage: USAGE } }
    }

    return { value: { isAnswered: true, text: setup.model?.(e.prompt) ?? '{}', usage: USAGE } }
  })
  on('skill.prompt', (_, e) => ({ text: e.text }))
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)
    contexts.push(e.context ?? [])

    return setup.promptsDropped ? { drop: 'a hook blocked it' } : { text: e.text }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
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
        // Claude Code's Write of a new file carries no patch.
        structuredPatch: originalFile === null ? [] : patchOf(before, after),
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
        structuredPatch: patchOf(before, after),
      }
    }

    if (!isError && !staged) disk.set(path, after)

    return isError ? { result: 'failed', isError: true } : { result }
  })

  return { disk, opened, sizes, backgrounds, focused, asked, saved, ran, timeouts, toasts, logs, submitted, contexts }
}

// The session's id, its own folder, and the folder of pane %7.
const SESSION = 'session-1'
const CACHE = `/home/me/.cache/cc-code-map/sessions/${SESSION}`
const PANE_DIR = '/home/me/.cache/cc-code-map/7'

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

// The pane before any change.
const EMPTY_PANE =
  'No code changed yet. /code-map help says more. Each file Claude changes shows here, with its classes and methods.'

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
  findAll: (query: { type?: string }) => Promise<
    {
      key: string | undefined
      text: string
      props: {
        bold?: boolean
        color?: string
        backgroundColor?: string
        hotkey?: string
        autoFocus?: boolean
        dimColor?: boolean
      }
    }[]
  >
  press: (target: { key: string }) => Promise<unknown>
  unmount: () => Promise<void>
}

// The file the pane's keys are on: its name, bold on the picked tint.
const highlighted = async (ui: Drawing): Promise<string[]> =>
  (await ui.findAll({ type: 'Text' }))
    .filter(found => found.props.bold && found.props.backgroundColor !== undefined)
    .map(found => found.text)

// The letters the pane's Buttons are pressed by, in order.
const hotkeys = async (ui: Drawing): Promise<string[]> =>
  (await ui.findAll({ type: 'Button' })).flatMap(found => (found.props.hotkey === undefined ? [] : [found.props.hotkey]))

// Enter on the highlighted row: its Button, the one the pane's focus ring
// starts on.
const enter = async (ui: Drawing): Promise<void> => {
  const row = (await ui.findAll({ type: 'Button' })).find(found => found.props.autoFocus)

  await ui.press({ key: row?.key ?? 'no row highlighted' })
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

    expect(await drawn(ui)).toBe(EMPTY_PANE)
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

test('the pane grows for the file changed last to fit, to 16 rows', async ($, on) => {
  const { sizes } = engine(on, {
    model: prompt => {
      const names = /The names: (.*)/.exec(prompt)?.[1]?.split(', ') ?? []

      return JSON.stringify(Object.fromEntries(names.map(name => [name, `why ${name}`])))
    },
  })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  // Its name, Cart and two methods, the rule and the last row: the least, 8.
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: methods(2) })

  expect(sizes).toEqual([8])

  // Each change's line heads its code, so takes no row in the list.
  await settle()
  expect(sizes[sizes.length - 1]).toBe(8)

  // Cart and five methods: 1 + 6 + 2.
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/b.rb`, content: methods(5) })
  await settle()
  expect(sizes[sizes.length - 1]).toBe(9)

  // Only the file changed last counts, and no more than 16.
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/c.rb`, content: methods(12) })
  await settle()
  expect(sizes[sizes.length - 1]).toBe(16)
})

const codeMap = ($: Commands, args = '') =>
  $.command.run({
    command: 'code-map',
    args,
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

test('under tmux, /code-map popup opens the popup over this pane', async ($, on) => {
  const { ran } = engine(on, { pane: '%7' })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })

  expect(await codeMap($, 'popup')).toEqual({})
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
  await codeMap($, 'popup')
  await settle()

  expect(toasts).toEqual(['Code map popup: no current client'])
})

test('a popup that fails with nothing said still says so', async ($, on) => {
  const { toasts } = engine(on, { pane: '%7', popup: { exitCode: 1, stderr: '' } })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await codeMap($, 'popup')
  await settle()

  expect(toasts).toEqual(['Code map popup: tmux stopped with 1'])
})

test('a hook of the map that fails is logged, and says so when you asked for something', async ($, on) => {
  const { logs, saved } = engine(on, { openFails: true })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  expect(await codeMap($)).toEqual({
    text: 'The code map could not do that: the debug log says why.',
    isTextDisplayOnly: true,
  })
  expect(logs).toContain('debug: running /code-map: no implementation for ui.open')

  // A change is still mapped and saved; the pane not opening is logged.
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })
  await settle()

  expect(logs).toContain('debug: mapping a change: no implementation for ui.open')
  expect(saved.get(`${CACHE}/map.json`)).toContain(`${CWD}/a.rb`)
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
    text: '/code-map doesn\'t know "panes". Did you mean /code-map pane? Try /code-map help.',
    isTextDisplayOnly: true,
  })
  // Neither the popup nor the pane.
  await settle()
  expect(ran.filter(argv => argv[1] === 'display-popup')).toEqual([])
  expect(opened).toEqual([])
})

test('/code-map takes its words in any case', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  const reply = (await codeMap($, 'HELP')) as { text?: string }

  expect(reply.text).toContain('/code-map popup')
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

test('outside tmux, /code-map popup shows the map as text, to you alone', async ($, on) => {
  const { ran } = engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  expect(await codeMap($, 'popup')).toEqual({ text: 'No code changed yet this session.', isTextDisplayOnly: true })

  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })

  const shown = await codeMap($, 'popup')

  expect(shown.text).toContain('order.rb (+13 −0)')
  expect(shown.text).toContain('  + Order#total (line 6)')
  // No popup to open.
  expect(ran.filter(argv => argv[0] === 'tmux')).toEqual([])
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

  // Shown, kind, path, line, diff, name, why. The counts are the file's
  // whole change this session: new, so all its lines, added.
  expect(rows[0]?.slice(0, 4)).toEqual(['order.rb  +13 −0', 'file', `${CWD}/order.rb`, '1'])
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

// Texts by colour: what each colour paints.
const painted = async (ui: Drawing): Promise<Record<string, string[]>> => {
  const out: Record<string, string[]> = {}

  for (const found of await ui.findAll({ type: 'Text' })) {
    const colour = found.props.color ?? 'plain'

    out[colour] = [...(out[colour] ?? []), found.text]
  }

  return out
}

test('the map is drawn in Nord: green added, red removed, yellow changed, grey the rest', async ($, on) => {
  const { disk, backgrounds } = engine(on)
  disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/order.rb`, old_string: '@price * 2', new_string: '@price * 3' })

  const ui = await $.ui.mount(PANE)
  const colours = await painted(ui)

  expect(colours['#a3be8c']).toEqual([' +1'])
  expect(colours['#bf616a']).toEqual([' −1'])
  expect(colours['#ebcb8b']).toEqual(['~ '])
  expect(colours['#616d85']).toContain(' 6')
  // No terminal dim anywhere: it is not Nord's grey.
  expect((await ui.findAll({ type: 'Text' })).some(found => 'dimColor' in found.props)).toBe(false)
  // Behind the pane, nothing: your terminal's own background, not Claude
  // Code's grey.
  expect(backgrounds.length).toBeGreaterThan(0)
  expect([...new Set(backgrounds)]).toEqual(['transparent'])
  await ui.unmount()
})

test('the pane background is an option too', { options: { background: 'ansi256(17)' } }, async ($, on) => {
  const { backgrounds } = engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })
  await $.command.run({
    command: 'code-map',
    args: 'pane',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 160 },
  })
  await $.command.run({
    command: 'code-map',
    args: 'show',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 160 },
  })

  expect(backgrounds.length).toBeGreaterThan(1)
  expect([...new Set(backgrounds)]).toEqual(['ansi256(17)'])
})

test('under tmux in exact colours, the picked row keeps its default tint', async ($, on) => {
  const { disk } = engine(on, { pane: '%7', exactColours: true })
  disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/order.rb`, old_string: '@price * 2', new_string: '@price * 3' })
  await settle()

  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, isFocused: true } })

  expect((await ui.findAll({ type: 'Text' })).find(found => found.text === 'order.rb')?.props.backgroundColor).toBe(
    '#343942',
  )
  await ui.unmount()
})

test(
  "each colour is an option, which your terminal's own palette entries can fill",
  { options: { added: 'ansi256(28)', removed: 'ansi256(29)', changed: 'ansi256(27)', quiet: 'ansi256(21)', picked: 'not a colour' } },
  async ($, on) => {
    const { disk, saved, toasts } = engine(on, { pane: '%7' })
    disk.set(`${CWD}/order.rb`, ORDER)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    // The one that is not a colour is named.
    expect(toasts).toEqual(['Code map: picked is not a colour, so its default is used.'])
    await $.tool.call({ tool: 'Edit', file_path: `${CWD}/order.rb`, old_string: '@price * 2', new_string: '@price * 3' })
    await settle()

    const focusedPane = { ...PANE, props: { ...PANE.props, isFocused: true } }
    const ui = await $.ui.mount(focusedPane)
    const colours = await painted(ui)

    expect(colours['ansi256(28)']).toEqual([' +1'])
    expect(colours['ansi256(27)']).toContain('▌')
    // The Button beside the ▌, which the focus ring inverts: the tint on
    // the tint, so inverting it shows no block.
    const button = (await ui.findAll({ type: 'Button' })).find(found => found.props.autoFocus)
    expect(button?.text).toBe(' ')
    // Every row's Button is one blank cell coloured the tint, so the ring
    // landing on a row before it is drawn picked shows no white block; the
    // picked row's alone is on the tint.
    const rowButtons = (await ui.findAll({ type: 'Button' })).filter(found => found.key?.startsWith('slot '))
    const cells = (await ui.findAll({ type: 'Text' })).filter(
      found => found.text === ' ' && found.props.color === 'ansi256(237)',
    )
    expect(rowButtons.length).toBeGreaterThan(1)
    expect(rowButtons.every(found => found.text === ' ')).toBe(true)
    expect(cells.map(found => found.props.backgroundColor ?? 'none').sort()).toEqual(
      ['ansi256(237)', ...rowButtons.slice(1).map(() => 'none')].sort(),
    )
    // A value that is not a colour: the default, which under tmux is the
    // grey Claude Code puts behind your messages, the nearest 256 colour
    // to the default being a light grey.
    expect((await ui.findAll({ type: 'Text' })).find(found => found.text === 'order.rb')?.props.backgroundColor).toBe(
      'ansi256(237)',
    )
    await ui.unmount()

    // The popup's list and its own colours, as the terminal's escapes.
    expect(saved.get(`${CACHE}/list`)).toContain('\x1b[38;5;28m+1\x1b[39m')
    expect(saved.get(`${CACHE}/colours`)).toBe('added=38;5;28\nremoved=38;5;29\nchanged=38;5;27\nquiet=38;5;21\n')
  },
)

const TURN_ENDED = { reason: 'answer', answer: '', durationMs: 1, isAborted: false, turnId: 'turn-1' } as const

test('a background session shows its map in the pane you type to it from', async ($, on) => {
  const { saved, ran } = engine(on, { background: { typedIn: '%233' } })
  const folder = '/home/me/.cache/cc-code-map/233'
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })
  await settle()

  // Its map is in its own folder from the start; no pane is pointed at it
  // until you type to it: not by a prompt that comes from elsewhere, while
  // you may be in another pane.
  expect(listed(saved).map(row => row[0])).toContain('a.rb  +2 −0')
  await $.prompt.submit({ text: 'The hour is up', wait: false, origin: { kind: 'scheduled-trigger' } })
  await settle()
  expect(saved.has(`${folder}/owner`)).toBe(false)
  expect(ran.filter(argv => argv[0] === 'tmux')).toEqual([])

  await $.prompt.submit({ text: 'Go on', wait: false, origin: { kind: 'composer' } })
  await settle()

  expect(ran).toContainEqual(['tmux', 'display-message', '-p', '#{pane_id}'])
  expect(saved.get(`${folder}/owner`)).toBe(`${SESSION}\n`)

  // And /code-map popup opens there.
  await codeMap($, 'popup')
  await settle()

  const popup = ran.find(argv => argv[0] === 'tmux' && argv[1] === 'display-popup')

  expect(popup?.slice(popup.indexOf('-t'), popup.indexOf('-t') + 2)).toEqual(['-t', '%233'])
})

test("a session's start leaves a pane another session was pointed at; typing to it takes the pane", async ($, on) => {
  const { saved } = engine(on, { pane: '%7' })
  saved.set(`${PANE_DIR}/owner`, 'another-session\n')
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await settle()

  expect(saved.get(`${PANE_DIR}/owner`)).toBe('another-session\n')

  await $.prompt.submit({ text: 'Go on', wait: false, origin: { kind: 'composer' } })
  await settle()

  expect(saved.get(`${PANE_DIR}/owner`)).toBe(`${SESSION}\n`)
})

test("a file's diff is all this session did to it, Bash's changes too, read again when a turn ends", async ($, on) => {
  const { disk, saved } = engine(on, { pane: '%7' })
  disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/order.rb`, old_string: '@price * 2', new_string: '@price * 3' })
  await settle()

  // The file as it was, kept once.
  expect(saved.get(`${CACHE}/${diffName(`${CWD}/order.rb`).replace(/\.diff$/, '.before')}`)).toBe(ORDER)

  // Bash adds a method above the others, and puts the price back.
  disk.set(
    `${CWD}/order.rb`,
    ORDER.replace('class Order\n', 'class Order\n  def tax\n    0\n  end\n\n'),
  )
  // A subagent's turn ending is not yours: the map is not read again.
  await $.turn.complete({ ...TURN_ENDED, agentId: 'agent-1' })
  await settle()
  expect(listed(saved)[0]?.slice(0, 2)).toEqual(['order.rb  +1 −1', 'file'])

  await $.turn.complete(TURN_ENDED)
  await settle()

  const rows = listed(saved)

  // Counts from the whole change: four lines added, the price as it was.
  expect(rows[0]?.slice(0, 2)).toEqual(['order.rb  +4 −0', 'file'])
  // What it did, read again: tax added; total, put back, no longer
  // changed; each where it now stands.
  expect(rows.filter(row => row[1] === 'item').map(row => [row[5], row[3]])).toEqual([['Order#tax', '2']])

  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, isFocused: true } })

  await enter(ui)
  expect(await drawn(ui)).toContain('+  def tax|+    0|+  end|')
  expect(await drawn(ui)).not.toContain('@price * 3')
  await ui.unmount()
})

test("with no copy of a file, its list is read from git's last commit, where git's diff starts", async ($, on) => {
  const { disk, saved } = engine(on, {
    pane: '%7',
    git: argv =>
      argv.includes('show')
        ? ORDER
        : argv.includes('diff')
          ? '--- a/order.rb\n+++ b/order.rb\n@@ -1,3 +1,7 @@\n class Order\n+  def tax\n'
          : '',
  })
  disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/order.rb`, old_string: '@price * 2', new_string: '@price * 3' })
  await settle()
  saved.delete(`${CACHE}/${diffName(`${CWD}/order.rb`).replace(/\.diff$/, '.before')}`)

  // Bash adds a method, and builds is gone; the commit is the file as it
  // first was.
  disk.set(
    `${CWD}/order.rb`,
    disk
      .get(`${CWD}/order.rb`)!
      .replace('class Order\n', 'class Order\n  def tax\n    0\n  end\n\n')
      .replace('\n  def self.build\n    new(1)\n  end\n', ''),
  )
  await $.turn.complete(TURN_ENDED)
  await settle()

  expect(
    listed(saved)
      .filter(row => row[1] === 'item' || row[1] === 'removed')
      .map(row => [(row[0] ?? '').trim().slice(0, 1), row[5]]),
  ).toEqual([
    ['+', 'Order#tax'],
    ['~', 'Order#total'],
    ['-', 'Order.build'],
  ])
})

test('a session with no copy of a file still finds where each thing now stands when a turn ends', async ($, on) => {
  const { disk, saved } = engine(on, { pane: '%7' })
  disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/order.rb`, old_string: '@price * 2', new_string: '@price * 3' })
  await settle()
  saved.delete(`${CACHE}/${diffName(`${CWD}/order.rb`).replace(/\.diff$/, '.before')}`)

  // Two lines above everything, by Bash.
  disk.set(`${CWD}/order.rb`, `# frozen_string_literal: true\n\n${disk.get(`${CWD}/order.rb`)}`)
  await $.turn.complete(TURN_ENDED)
  await settle()

  expect(listed(saved).find(row => row[5] === 'Order#total')?.[3]).toBe('8')
})

test("diffs kept under the older name are found again when a session starts", async ($, on) => {
  const { saved } = engine(on, { pane: '%7' })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })
  await settle()

  // As a session the map followed before the name changed left it.
  let hash = 5381

  for (const code of [...`${CWD}/a.rb`].map(letter => letter.charCodeAt(0))) {
    hash = ((hash * 33) ^ code) >>> 0
  }

  // In the pane's folder, before sessions had their own and a pane's an
  // owner.
  saved.delete(`${CACHE}/${diffName(`${CWD}/a.rb`)}`)
  saved.delete(`${PANE_DIR}/owner`)
  saved.set(`${PANE_DIR}/${hash.toString(16)}.diff`, '--- a/a.rb\n+++ b/a.rb\n@@ -0,0 +1,2 @@\n+def a\n+end\n')
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await settle()

  expect(saved.get(`${CACHE}/${diffName(`${CWD}/a.rb`)}`)).toContain('+def a')
  // The pane now points at this session.
  expect(saved.get(`${PANE_DIR}/owner`)).toBe(`${SESSION}\n`)
})

test('a file with nothing to diff from says why, not that it has no changes', async ($, on) => {
  const { disk, saved } = engine(on)
  disk.set(`${CWD}/notes.md`, 'x\n')
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  // A change with no patch: nothing kept for its diff.
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/notes.md`, old_string: 'x', new_string: 'x' })
  await settle()
  // No copy, as for a file changed before the map kept them; git has none.
  saved.delete(`${CACHE}/${diffName(`${CWD}/notes.md`).replace(/\.diff$/, '.before')}`)
  await $.turn.complete(TURN_ENDED)
  await settle()

  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, isFocused: true } })

  await enter(ui)
  expect(await drawn(ui)).toContain(
    "No diff to show: this session changed the file before the map kept a copy of it, and git doesn't track it.",
  )
  await enter(ui)
  await ui.unmount()
})

test("where the map kept no diff, the pane shows git's, and says so", async ($, on) => {
  const { disk, saved } = engine(on, {
    git: argv => (argv.includes('diff') ? 'diff --git a/a.rb b/a.rb\nindex 1..2\n--- a/a.rb\n+++ b/a.rb\n@@ -1 +1 @@\n-old\n+new\n' : ''),
  })
  disk.set(`${CWD}/a.rb`, 'x\n')
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  // A change with no patch: nothing kept for its diff.
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/a.rb`, old_string: 'x', new_string: 'x' })
  await settle()
  // No copy of the file as it was, as for a session the map followed
  // before it kept one; the map read again at the turn's end.
  saved.delete(`${CACHE}/${diffName(`${CWD}/a.rb`).replace(/\.diff$/, '.before')}`)
  await $.turn.complete({ reason: 'answer', answer: '', durationMs: 1, isAborted: false, turnId: 'turn-1' })
  await settle()

  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, isFocused: true } })

  await enter(ui)
  expect(await drawn(ui)).toContain("Git's changes not yet committed:|@@ -1 +1 @@|-old|+new|")
  await enter(ui)
  await ui.unmount()
})

test('the pane opened but not drawn, on a narrow terminal, says once how to show it', async ($, on) => {
  const { disk, toasts, logs } = engine(on, { narrow: true })
  disk.set(`${CWD}/a.rb`, 'x\n')
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/a.rb`, old_string: 'x', new_string: 'y' })
  await settle()
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/a.rb`, old_string: 'y', new_string: 'z' })
  await settle()

  expect(toasts).toEqual(['Code map: the terminal is too narrow for the pane to show by itself. /code-map shows it.'])
  expect(logs).toContain('debug: opening the pane: under 144 columns unasked: 120 now')
})

test('each diff and find the map runs, and git by the same limit, stops after 10 seconds', async ($, on) => {
  const { disk, ran, timeouts } = engine(on)
  disk.set(`${CWD}/a.rb`, 'x\n')
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/a.rb`, old_string: 'x', new_string: 'y' })
  await settle()
  await $.turn.complete(TURN_ENDED)
  await settle()

  const mapped = ran.map((argv, i) => [argv[0], timeouts[i]]).filter(([what]) => ['diff', 'git', 'find'].includes(String(what)))

  expect(new Set(mapped.map(([what]) => what))).toEqual(new Set(['diff', 'find']))
  expect(mapped.every(([, ms]) => ms === 10_000)).toBe(true)
})

test("git's diff cut short loses its last, partial line, and the pane says it is cut", async ($, on) => {
  const { disk, saved } = engine(on, {
    gitTruncated: true,
    git: argv => (argv.includes('diff') ? '--- a/a.rb\n+++ b/a.rb\n@@ -1,2 +1,2 @@\n-old\n+new\n-o2\n+ne' : ''),
  })
  disk.set(`${CWD}/a.rb`, 'x\n')
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/a.rb`, old_string: 'x', new_string: 'x' })
  await settle()
  saved.delete(`${CACHE}/${diffName(`${CWD}/a.rb`).replace(/\.diff$/, '.before')}`)
  await $.turn.complete(TURN_ENDED)
  await settle()

  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, isFocused: true } })

  await enter(ui)

  const text = await drawn(ui)

  expect(text).toContain('The diff is longer than the map reads')
  expect(text).toContain('|-old|+new|-o2|')
  expect(text).not.toContain('+ne|')
  await ui.unmount()
})

test('a change mapped while the session starts again, its repositories not yet learnt, is kept', async ($, on) => {
  let looked = () => {}
  const { disk } = engine(on, { gitLooked: new Promise<void>(resolve => (looked = resolve)) })
  // Restored with a file whose repository the map has yet to learn.
  disk.set(`${CACHE}/map.json`, SAVED_MAP(false))
  disk.set(`${CWD}/a.rb`, 'def a\nend\n')
  disk.set(`${CWD}/b.rb`, 'x\n')

  const started = $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  await settle()
  // Mapped while the start waits on the repository.
  const written = $.tool.call({ tool: 'Write', file_path: `${CWD}/b.rb`, content: 'def b\nend\n' })

  await settle()
  looked()
  await Promise.all([started, written])
  await settle()

  const ui = await $.ui.mount(PANE)
  const text = await drawn(ui)

  expect(text).toContain('a.rb')
  expect(text).toContain('b.rb')
  await ui.unmount()
})

test('a change made while the saved map is still being read keeps the map, and is added to it', async ($, on) => {
  let read = () => {}
  const { disk, saved } = engine(on, { mapRead: new Promise<void>(resolve => (read = resolve)) })
  disk.set(`${CACHE}/map.json`, SAVED_MAP(false))
  disk.set(`${CWD}/a.rb`, 'def a\nend\n')
  disk.set(`${CWD}/b.rb`, 'x\n')

  const started = $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const written = $.tool.call({ tool: 'Write', file_path: `${CWD}/b.rb`, content: 'def b\nend\n' })

  await settle()
  read()
  await Promise.all([started, written])
  await settle()

  const ui = await $.ui.mount(PANE)
  const text = await drawn(ui)

  expect(text).toContain('a.rb')
  expect(text).toContain('b.rb')
  await ui.unmount()

  // And in the map saved for the next start.
  const kept = JSON.parse(saved.get(`${CACHE}/map.json`) ?? '{}') as { files: { path: string }[] }

  expect(kept.files.map(file => file.path).sort()).toEqual([`${CWD}/a.rb`, `${CWD}/b.rb`])
})

test("with no copy and git's diff empty, the pane shows the changes the map kept, and says so", async ($, on) => {
  const { disk, saved } = engine(on)
  disk.set(`${CWD}/a.rb`, 'x\n')
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/a.rb`, old_string: 'x', new_string: 'y' })
  await settle()
  saved.delete(`${CACHE}/${diffName(`${CWD}/a.rb`).replace(/\.diff$/, '.before')}`)
  await $.turn.complete(TURN_ENDED)
  await settle()

  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, isFocused: true } })

  await enter(ui)
  expect(await drawn(ui)).toContain('The changes the map kept, one by one:|')
  await ui.unmount()
})

test('rows past the room are left out, from just above the open file', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  for (const name of ['a', 'b', 'c', 'd']) {
    await $.tool.call({ tool: 'Write', file_path: `${CWD}/${name}.rb`, content: `def ${name}\nend\n` })
  }

  // Room for 3 rows, the rule and the keys': the file before, the open file, its
  // method.
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 5 } } })
  const text = await drawn(ui)

  expect(text).toMatch(/^▸\| \|c\.rb\| 1 change\| \+2\| −0\|▾\| \|d\.rb\| \+2\| −0\| \| \|\+ \|d\| 1\|/)
  expect(text).not.toContain('a.rb')
  await ui.unmount()
})

test('in a narrow pane, as docked beside the transcript, the diff is below the list, the full width', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  for (const name of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) {
    await $.tool.call({ tool: 'Write', file_path: `${CWD}/${name}.txt`, content: `${name}\n` })
  }

  await $.tool.call({
    tool: 'Write',
    file_path: `${CWD}/h.txt`,
    content: `${Array.from({ length: 30 }, (_, at) => `line ${at}`).join('\n')}\n`,
  })

  const ui = await $.ui.mount({
    ...PANE,
    props: { ...PANE.props, isFocused: true, bodyColumns: 60, scroll: { offset: 0, bodyRows: 22 } },
  })

  await enter(ui)

  const text = await drawn(ui)

  // Of 20 rows, the list keeps 7, from just above the picked file; a rule;
  // then the diff, every row left.
  expect(text).toMatch(/^▸\| \|b\.txt\|[^─]*▸\| \|g\.txt\|[^─]*▌\| \|h\.txt\|[^─]*\|─{60}\|@@ -0,0 \+1,30 @@\|\+line 0\|/)
  expect(text).not.toContain('|a.txt|')
  expect(text).toContain('|+line 10|')
  expect(text).not.toContain('|+line 11|')
  // Stacked, not side by side: the list is the pane's width.
  const boxes = (await ui.findAll({ type: 'Box' })) as unknown as { props: { width?: unknown } }[]
  const widths = boxes.map(box => box.props.width)

  expect(widths).toContain('100%')
  expect(widths).not.toContain('45%')
  await ui.unmount()
})

// The pane with the keys, wide: the code beside the list.
const browsing = (bodyRows: number, bodyColumns = 160) => ({
  ...PANE,
  props: { ...PANE.props, isFocused: true, bodyColumns, scroll: { offset: 0, bodyRows } },
})

test('with no git to run, the map still maps each change, and the pane shows its diff', async ($, on) => {
  const { saved } = engine(on, { gitMissing: true })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/order.rb`, old_string: 'price * 2', new_string: 'price * 3' })
  await settle()

  expect(saved.get(`${CACHE}/map.json`)).toContain('Order#total')

  const ui = await $.ui.mount(browsing(16))

  await enter(ui)

  const text = await drawn(ui)

  expect(text).toContain('|order.rb|')
  expect(text).toContain('|+    @price * 3|')
  await ui.unmount()
})

test('a diff longer than a run of diff keeps shows its start, and says so', async ($, on) => {
  engine(on, { diffTruncated: true })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/h.txt`, content: 'line 0\nline 1\nline 2\n' })
  await settle()

  const ui = await $.ui.mount(browsing(16))

  await enter(ui)

  const text = await drawn(ui)

  expect(text).toContain('|The diff is longer than the map reads: its start.|')
  expect(text).toContain('|+line 1|')
  // Its last line, which may be cut short, left out.
  expect(text).not.toContain('|+line 2|')
  await ui.unmount()
})

test('a file Bash made binary says so, not that nothing changed', async ($, on) => {
  const { disk } = engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/h.txt`, content: 'line 0\n' })
  disk.set(`${CWD}/h.txt`, 'PNG\0\x01')
  await $.turn.complete(TURN_ENDED)
  await settle()

  const ui = await $.ui.mount(browsing(16))

  await enter(ui)

  const text = await drawn(ui)

  expect(text).toContain('|A binary file now: diff has no lines to show.|')
  expect(text).not.toContain('No changes to this file.')
  await ui.unmount()
})

test('in the pane, j and k move the highlight over the rows, passing over a closed file', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })

  const ui = await $.ui.mount(browsing(12))

  // The keys, as Buttons pressed by their letters, then Esc; the file
  // changed last highlighted, and the ring starts on it.
  expect(await hotkeys(ui)).toEqual(['j', 'k', 'h', 'l'])
  expect(await drawn(ui)).toMatch(/\|Esc: back\|  file 2 of 2$/)
  expect(await highlighted(ui)).toEqual(['order.rb'])

  // Down through its methods, a row at a time.
  await ui.press({ key: 'down' })
  expect(await highlighted(ui)).toEqual(['Order'])
  await ui.press({ key: 'down' })
  expect(await highlighted(ui)).toEqual(['Order#initialize'])
  await ui.press({ key: 'up' })
  await ui.press({ key: 'up' })
  expect(await highlighted(ui)).toEqual(['order.rb'])

  // Up to a.rb, which stays closed; up again at the top stays there.
  await ui.press({ key: 'up' })
  expect(await highlighted(ui)).toEqual(['a.rb'])
  // Closed: its count of changes, not its methods.
  expect(await drawn(ui)).toContain('|a.rb| 1 change|')
  await ui.press({ key: 'up' })
  expect(await highlighted(ui)).toEqual(['a.rb'])

  // Down again: straight to order.rb, over a.rb's closed methods.
  await ui.press({ key: 'down' })
  expect(await highlighted(ui)).toEqual(['order.rb'])
  await ui.unmount()

  // Not focused: no highlight, and how to give the pane the keys.
  const resting = await $.ui.mount(PANE)

  expect(await highlighted(resting)).toEqual([])
  expect(await drawn(resting)).toMatch(/ctrl\+x tab or \/code-map: browse/)
  await resting.unmount()
})

// A map as an earlier run of this session saved it.
const SAVED_MAP = (closed: boolean, walk?: unknown) =>
  JSON.stringify({
    files: [
      {
        path: `${CWD}/a.rb`,
        added: 2,
        removed: 0,
        items: [{ name: 'a', kind: 'added', line: 1, end: 2, why: 'adds a' }],
      },
    ],
    plan: [],
    closed,
    walk,
  })

test('started again, as by --continue, the map is as it was, and the pane shows it', async ($, on) => {
  const { disk, saved, opened } = engine(on)
  disk.set(`${CACHE}/map.json`, SAVED_MAP(false))
  disk.set(`${CWD}/a.rb`, 'def a\nend\n')
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await settle()

  expect(opened).toContain('code-map')

  const ui = await $.ui.mount(PANE)

  expect(await drawn(ui)).toContain('|a.rb|')
  await ui.unmount()
  expect(await walkthrough($)).toContain('  + a (line 1): adds a')

  // A change after: saved with what came back.
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/b.rb`, content: 'def b\nend\n' })
  await settle()
  expect(saved.get(`${CACHE}/map.json`)).toContain(`${CWD}/a.rb`)
  expect(saved.get(`${CACHE}/map.json`)).toContain(`${CWD}/b.rb`)
})

test('started again with the pane hidden, it stays hidden', async ($, on) => {
  const { disk, opened } = engine(on)
  disk.set(`${CACHE}/map.json`, SAVED_MAP(true))
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await settle()

  expect(opened).not.toContain('code-map')
})

// A saved map that is not whole: cut short, emptied, or written by hand.
const DAMAGED: [string, string][] = [
  ['null', 'null\n'],
  ['cut short', '{"files":[{"path":"/w'],
  ['a list', '[]\n'],
  ['its files not a list', '{"files":"a.rb","plan":7,"closed":"yes"}\n'],
]

for (const [what, text] of DAMAGED) {
  test(`started again with a saved map that is ${what}, the map starts empty and the session starts`, async ($, on) => {
    const { disk, opened, logs, saved } = engine(on)
    disk.set(`${CACHE}/map.json`, text)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    await settle()

    expect(opened).not.toContain('code-map')
    expect(logs.some(line => line.startsWith('debug: restoring the saved map: '))).toBe(true)
    // Saved again, whole; the damaged one kept aside.
    expect(JSON.parse(saved.get(`${CACHE}/map.json`) ?? '').files).toEqual([])
    expect(saved.get(`${CACHE}/map.json.damaged`)).toBe(text)
  })
}

test('a new session, with no map saved, starts quietly', async ($, on) => {
  const { logs } = engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await settle()

  expect(logs.filter(line => line.includes('restoring the saved map'))).toEqual([])
})

test('started again, the files and plans of a saved map not whole are left out, the rest come back', async ($, on) => {
  const { disk, logs } = engine(on)
  const good = JSON.parse(SAVED_MAP(false)).files[0]
  disk.set(
    `${CACHE}/map.json`,
    JSON.stringify({
      files: [
        good,
        // An item's name not a name: drawn, it would throw.
        { path: `${CWD}/b.rb`, added: 1, removed: 0, items: [{ name: 5, kind: 'added', line: 1 }] },
        { path: `${CWD}/c.rb`, added: '1', removed: 0, items: [] },
        { path: `${CWD}/d.rb`, added: 1, removed: 0, items: [{ name: 'd', kind: 'moved' }] },
        null,
      ],
      plan: [
        { path: 'lib/e.rb', items: [{ name: 'E', kind: 'added', why: 'adds E' }] },
        { path: 'lib/f.rb', items: [{ name: 'F' }] },
      ],
      closed: false,
      walk: { steps: 'all of them', at: 0, lines: [], walked: [] },
    }),
  )
  disk.set(`${CWD}/a.rb`, 'def a\nend\n')
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await settle()

  const ui = await $.ui.mount(PANE)
  const text = await drawn(ui)

  expect(text).toContain('|a.rb|')
  expect(text).not.toMatch(/\|[bcd]\.rb\|/)
  await ui.unmount()

  const prompt = await walkthrough($)

  expect(prompt).toContain('+ E in lib/e.rb: adds E')
  expect(prompt).not.toContain('lib/f.rb')
  // The walk, not whole, is not carried on.
  expect(prompt).not.toContain('A walkthrough is under way')
  expect(logs).toContain('debug: restoring the saved map: 4 files and 1 plan not whole, left out')
})

// /walkthrough

const WALK = 'mcp__cc-code-map__walkthrough'

// What the walkthrough tool told Claude: its answer, or why it refused.
const said = (answer: unknown): string => {
  const { result, deny } = answer as { result?: unknown; deny?: string }

  return deny ?? String(result)
}

// Two files changed, a.rb first, then order.rb's total; a walk of three
// steps begun, on Order#total, its changed line pointed at.
const walking = async ($: Engine, on: On, setup: Setup = {}) => {
  const made = engine(on, setup)
  made.disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/order.rb`, old_string: '@price * 2', new_string: '@price * 3' })
  await settle()

  const answer = await $.tool.call({
    tool: WALK,
    steps: [
      { path: 'order.rb', name: 'Order#total', title: 'Where the total is worked out' },
      { path: 'a.rb', title: 'A new file' },
      { title: 'Try it' },
    ],
    step: 1,
    lines: [[7, 7]],
  })

  await settle()

  return { ...made, answer: said(answer) }
}

test('/walkthrough is told the tool that moves the pane', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })

  expect(await walkthrough($)).toContain('The walkthrough tool is mcp__cc-code-map__walkthrough.')
})

test("the walkthrough tool moves the pane to the step, at rest too, and answers with its code", async ($, on) => {
  const { answer, focused } = await walking($, on)

  // Its code, numbered, the line pointed at marked; and what comes next.
  expect(answer).toContain('Step 1 of 3: Order#total in order.rb, "Where the total is worked out"')
  expect(answer).toContain('▌    7 +    @price * 3')
  expect(answer).toContain('Still to walk: 2. a.rb; 3. Try it.')
  // No notes yet: Claude is asked for them, for the pane.
  expect(answer).toContain('Now call this tool again with this `step` and its `notes`')
  // A new walk gives the pane the keys.
  expect(focused).toContain('code-map')

  // At the prompt: the step highlighted, its code below the list, the
  // line pointed at on the tint, and how far along it is.
  const ui = await $.ui.mount(PANE)
  const text = await drawn(ui)

  expect(await highlighted(ui)).toEqual(['Where the total is worked out'])
  // The list is the route: a row a step, Try it last.
  expect(text).toMatch(/^▌\| \|1 \|Where the total is worked out · Order#total\|.*\|2 \|A new file · a\.rb\|.*\|3 \|Try it\|/)
  expect(text).not.toContain('order.rb')
  expect(text).toContain('1 of 3 · Where the total is worked out')
  expect(text).toContain('+    @price * 3')
  // The highlight's tint.
  const texts = await ui.findAll({ type: 'Text' })
  const tint = texts.find(found => found.text === 'Where the total is worked out')?.props.backgroundColor

  expect(tint).toBeDefined()
  expect(texts.find(found => found.text === '+    @price * 3')?.props.backgroundColor).toBe(tint)
  expect(texts.find(found => found.text === ' def total')?.props.backgroundColor).toBeUndefined()
  expect(text).toMatch(/\|Walkthrough 1 of 3 · ctrl\+x tab, then n: next step, p: back, q: end$/)
  await ui.unmount()
})

test("a step's notes show in the pane above its code, in place of the change's line, its lines kept", async ($, on) => {
  await walking($, on)

  const notes = [
    'Does: works out the total, at three times the price.',
    'Why: the price was doubled, and is now tripled.',
    'Look at: line 7, the sum.',
    'Connects: called by the checkout.',
  ]
  // Given after the code, as the answer asked: the lines pointed at kept.
  const answer = said(await $.tool.call({ tool: WALK, step: 1, notes }))

  expect(answer).toContain('The pane shows your notes above its code, the lines you pointed at marked ▌:')
  expect(answer).toContain('Say nothing in the chat: the pane shows it.')
  expect(answer).not.toContain('Now call this tool again')

  const ui = await $.ui.mount(PANE)
  const text = await drawn(ui)

  // Each note's line, then its label, drawn inside it.
  expect(text).toContain(
    '1 of 3 · Where the total is worked out|Does: works out the total, at three times the price|Does: |works out the total, at three times the price|Why: the price was doubled, and is now tripled|Why: |the price was doubled, and is now tripled|Look at: line 7, the sum|Look at: |line 7, the sum|Connects: called by the checkout|Connects: |called by the checkout|─',
  )
  expect(text).not.toContain('✎')

  // The labels quiet, the line pointed at still on the tint.
  const texts = await ui.findAll({ type: 'Text' })
  const tint = texts.find(found => found.text === 'Where the total is worked out')?.props.backgroundColor

  expect(texts.find(found => found.text === 'Does: ')?.props.color).toBe('#616d85')
  expect(texts.find(found => found.text === 'Does: ')?.props.bold).toBe(true)
  expect(texts.find(found => found.text === '+    @price * 3')?.props.backgroundColor).toBe(tint)
  await ui.unmount()

  // The next step has none until given.
  await $.tool.call({ tool: WALK, step: 2 })

  const next = await $.ui.mount(PANE)

  expect(await drawn(next)).not.toContain('Does: ')
  await next.unmount()
})

test('notes are refused with lines that miss the code, or too long, so the pane never shows them wrong', async ($, on) => {
  await walking($, on)

  const missed = said(await $.tool.call({ tool: WALK, step: 1, lines: [[90, 92]], notes: ['Look at: line 90.'] }))

  expect(missed).toContain("None of the lines you pointed at are in step 1's code. Its code, numbered as in the file now:")
  expect(missed).toContain('     7 +    @price * 3')
  expect(missed).toContain('Call again with this `step` and the right `lines`, and the notes.')

  const long = said(await $.tool.call({ tool: WALK, step: 1, notes: [`Does: ${'a'.repeat(120)}`] }))

  expect(long).toBe('Note 1 is 126 characters: keep each under 120, so the pane keeps room for the code.')

  // Neither showed: the step as it was, its line still pointed at.
  const ui = await $.ui.mount(PANE)
  const text = await drawn(ui)

  expect(text).not.toContain('Look at:')
  expect(text).not.toContain('Does:')
  await ui.unmount()
})

test('Try it shows its notes in the pane, not the chat', async ($, on) => {
  await walking($, on)

  const asked = said(await $.tool.call({ tool: WALK, step: 3 }))

  expect(asked).toContain('"Run: " the command to run or the key to press, and "See: " what I should see')

  const answer = said(await $.tool.call({ tool: WALK, step: 3, notes: ['Run: rake', 'See: the total, tripled.'] }))

  expect(answer).toContain('Step 3 of 3: Try it. The pane shows your notes.')
  expect(answer).toContain('Say nothing in the chat: the pane shows how to try it.')

  const ui = await $.ui.mount(PANE)
  const text = await drawn(ui)

  expect(text).toContain('3 of 3 · Try it|Run: rake|Run: |rake|See: the total, tripled|See: |the total, tripled|')
  expect(text).not.toContain('How to try it is in the chat.')
  await ui.unmount()
})

test('/walkthrough is given one piece of work: the repository changed last, or the one named', async ($, on) => {
  engine(on, { repos: [`${CWD}/one`, `${CWD}/two`] })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/one/a.rb`, content: 'def a\nend\n' })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/two/b.rb`, content: 'def b\nend\n' })
  await settle()

  const latest = await walkthrough($)

  expect(latest).toContain('two/b.rb')
  expect(latest).not.toContain('one/a.rb')
  expect(latest).toContain(
    'This walk is of two. Also changed this session, and left out of it: one (1 file). Before step 1, say so in one line: /walkthrough with one of those names walks it.',
  )

  const asked = async (args: string) =>
    (
      await $.skill.prompt({
        skill: 'cc-code-map:walkthrough',
        text: `Walk me through it.\n\nARGUMENTS: ${args}`,
        source: 'plugin',
      })
    ).text
  const named = await asked('one')

  expect(named).toContain('one/a.rb')
  expect(named).not.toContain('two/b.rb')
  expect(named).toContain('This walk is of one. Also changed this session, and left out of it: two (1 file).')
  expect(await asked('three')).toContain('This walk is of two: nothing on the map matched "three", so it is the work changed last.')

  // A walk of one under way: not carried on in a walk of two.
  await $.tool.call({ tool: WALK, steps: [{ path: 'one/a.rb', title: 'A' }, { title: 'Try it' }], step: 1 })

  expect(await walkthrough($)).toContain(
    'A walkthrough of other work, or longer than a route may be now, is under way, on step 1 of 2: give this one a new route.',
  )
  expect(await asked('one')).toContain('A walkthrough is under way, on step 1 of 2')
})

test('a saved walk over more than one repository, or longer than a route may be now, starts again', async ($, on) => {
  const { disk } = engine(on, { repos: [`${CWD}/one`, `${CWD}/two`] })
  const step = (path: string, i: number) => ({ path: `${CWD}/${path}`, title: `Step ${i}` })
  const saved = (steps: { path?: string; title: string }[]) => {
    const files = ['one/a.rb', 'two/b.rb'].map(path => ({
      path: `${CWD}/${path}`,
      root: `${CWD}/${path.slice(0, 3)}`,
      added: 2,
      removed: 0,
      items: [],
    }))

    return JSON.stringify({ files, plan: [], closed: false, walk: { steps, at: 1, lines: [], walked: [0, 1] } })
  }

  // Over both repositories, as a walk saved before 0.6.0.
  disk.set(`${CACHE}/map.json`, saved([step('one/a.rb', 1), step('two/b.rb', 2), { title: 'Try it' }]))
  disk.set(`${CWD}/one/a.rb`, 'def a\nend\n')
  disk.set(`${CWD}/two/b.rb`, 'def b\nend\n')
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await settle()

  const text = await walkthrough($)

  expect(text).toContain('A walkthrough of other work, or longer than a route may be now, is under way, on step 2 of 3')
  expect(text).not.toContain('Carry on from there')
})

test('a saved walk of one repository, but longer than a route may be now, starts again', async ($, on) => {
  const { disk } = engine(on)
  const steps = [
    ...Array.from({ length: 10 }, (_, i) => ({ path: `${CWD}/a.rb`, title: `Step ${i + 1}` })),
    { title: 'Try it' },
  ]

  disk.set(`${CACHE}/map.json`, SAVED_MAP(false, { steps, at: 1, lines: [], walked: [0, 1] }))
  disk.set(`${CWD}/a.rb`, 'def a\nend\n')
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await settle()

  expect(await walkthrough($)).toContain('longer than a route may be now, is under way, on step 2 of 11: give this one a new route.')
})

test('a step asked of Claude whose prompt is refused can be asked again with n', async ($, on) => {
  const { submitted } = await walking($, on, { promptsDropped: true })
  await $.tool.call({ tool: WALK, step: 2 })

  const ui = await $.ui.mount(browsing(20))

  await ui.press({ key: 'next step' })
  await settle()
  await ui.press({ key: 'next step' })
  await settle()
  expect(submitted.filter(text => text === 'Next step.')).toHaveLength(2)
  await ui.unmount()
})

test('a walked step is ticked, those to come show their number, and n asks Claude for a step with no notes once', async ($, on) => {
  const { submitted } = await walking($, on)
  await $.tool.call({ tool: WALK, step: 2 })

  const ui = await $.ui.mount(browsing(20))
  const text = await drawn(ui)

  // Order#total walked; a.rb, the step it is on, by its number.
  expect(text).toContain('|✓ |Where the total is worked out · Order#total|')
  expect(text).toContain('|2 |A new file · a.rb|')
  expect(text).toContain('2 of 3 · A new file')
  // A file's diff, numbered, so its notes' line numbers can be found.
  expect(text).toContain('|1 |+def a|2 |+end|')
  expect(await hotkeys(ui)).toEqual(['n', 'p', 'q', 'd', 'u'])

  await ui.press({ key: 'next step' })
  await ui.press({ key: 'next step' })
  expect(submitted.filter(text => text === 'Next step.')).toHaveLength(1)
  await ui.unmount()
})

test('the last step, Try it, has a row with no file; n there ends the walk and the pane goes back to the map', async ($, on) => {
  const { saved, submitted, sizes } = await walking($, on)
  const answer = said(await $.tool.call({ tool: WALK, step: 3 }))

  expect(answer).toContain('Step 3 of 3: Try it.')
  expect(answer).toContain('This is the last step.')

  const resting = await $.ui.mount(PANE)

  expect(await highlighted(resting)).toEqual(['Try it'])
  expect(await drawn(resting)).toContain('3 of 3 · Try it|How to try it is in the chat.')
  await resting.unmount()

  const ui = await $.ui.mount(browsing(20))

  await ui.press({ key: 'next step' })
  await settle()
  expect(submitted).not.toContain('Next step.')
  expect(JSON.parse(saved.get(`${CACHE}/map.json`) ?? '{}').walk.steps).toEqual([])
  expect(sizes.at(-1)).toBeLessThan(16)
  await ui.unmount()

  const after = await $.ui.mount(PANE)

  expect(await drawn(after)).not.toContain('Walkthrough')
  await after.unmount()
})

test('Claude ends the walk with end: true; a step asked for after is refused, as none is under way', async ($, on) => {
  const { saved } = await walking($, on)

  expect(said(await $.tool.call({ tool: WALK, end: true }))).toBe('The walkthrough is over: the pane shows the map again.')
  expect(JSON.parse(saved.get(`${CACHE}/map.json`) ?? '{}').walk.steps).toEqual([])
  expect(said(await $.tool.call({ tool: WALK, step: 2 }))).toContain('No walkthrough is under way')

  const after = await $.ui.mount(PANE)

  expect(await drawn(after)).not.toContain('Walkthrough')
  await after.unmount()
})

test('q ends the walk on any step, and the pane shows the map again', async ($, on) => {
  const { saved, submitted } = await walking($, on)
  const ui = await $.ui.mount(browsing(20))

  await ui.press({ key: 'end walk' })
  await settle()
  expect(submitted).toEqual([])
  expect(JSON.parse(saved.get(`${CACHE}/map.json`) ?? '{}').walk.steps).toEqual([])
  await ui.unmount()

  const after = await $.ui.mount(PANE)

  expect(await drawn(after)).not.toContain('Walkthrough')
  await after.unmount()
})

test("a step's code starts a line above the first line it points at", async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  const body = Array.from({ length: 40 }, (_, i) => `  x${i + 1} = ${i + 1}`).join('\n')

  await $.tool.call({ tool: 'Write', file_path: `${CWD}/long.rb`, content: `def long\n${body}\nend\n` })
  await settle()
  await $.tool.call({
    tool: WALK,
    steps: [{ path: 'long.rb', name: 'long', title: 'Long' }, { title: 'Try it' }],
    step: 1,
    lines: [[35, 36]],
  })

  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 14 } } })
  const text = await drawn(ui)

  // Line 35 holds x34: the code starts at line 34, x33.
  expect(text).toContain('|+  x33 = 33|')
  expect(text).not.toContain('|+  x32 = 32|')
  expect(text).toContain('|+  x34 = 34|')
  await ui.unmount()
})

test('lines pointed at outside the step are refused, with its code, the step as it was', async ($, on) => {
  await walking($, on)

  const answer = said(await $.tool.call({ tool: WALK, step: 1, lines: [[90, 92]] }))

  expect(answer).toContain("None of the lines you pointed at are in step 1's code. Its code, numbered as in the file now:")
  expect(answer).toContain('Call again with this `step` and the right `lines`.')
  expect(answer).not.toContain('▌')
  // Still on line 7.
  expect(said(await $.tool.call({ tool: WALK, step: 1 }))).toContain('▌    7 +    @price * 3')
})

test("lines alone on the step shown keep its notes; another step's call starts without them", async ($, on) => {
  await walking($, on)
  await $.tool.call({ tool: WALK, step: 1, notes: ['Does: the total.'] })

  const again = said(await $.tool.call({ tool: WALK, step: 1, lines: [[6, 8]] }))

  expect(again).toContain('The pane shows your notes above its code, the lines you pointed at marked ▌:')
  expect(again).toContain('Say nothing in the chat')

  const ui = await $.ui.mount(PANE)

  expect(await drawn(ui)).toContain('|Does: the total|')
  await ui.unmount()
})

test('a step whose method is gone since the route is refused, saying so, the walk as it was', async ($, on) => {
  await walking($, on)
  await $.tool.call({ tool: WALK, steps: [{ path: 'a.rb', name: 'a', title: 'The a' }, { title: 'Try it' }], step: 1 })
  // a, added this session, renamed: gone from the map.
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/a.rb`, old_string: 'def a', new_string: 'def b' })
  await settle()

  const answer = said(await $.tool.call({ tool: WALK, step: 1, notes: ['Does: defines a.'] }))

  expect(answer).toBe(
    'Step 1, a in a.rb, is no longer on the code map: a is not in it now, as renamed or removed since the route was given. Give the route again as `steps`, as the code map now lists it.',
  )

  // A route refused leaves the walk under way as it was.
  expect(said(await $.tool.call({ tool: WALK, steps: [{ path: 'c.rb', title: 'C' }], step: 1 }))).toContain('no file c.rb')

  const ui = await $.ui.mount(PANE)
  const text = await drawn(ui)

  expect(text).toContain('Walkthrough 1 of 2')
  expect(text).not.toContain('Does: defines a.')
  await ui.unmount()
})

test("a step's code past 80 lines is left out of the answer, saying how much", async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  const body = Array.from({ length: 100 }, (_, i) => `  x${i + 1} = ${i + 1}`).join('\n')

  await $.tool.call({ tool: 'Write', file_path: `${CWD}/long.rb`, content: `def long\n${body}\nend\n` })
  await settle()

  const answer = said(
    await $.tool.call({ tool: WALK, steps: [{ path: 'long.rb', name: 'long', title: 'Long' }, { title: 'Try it' }], step: 1 }),
  )

  // def, 100 lines and end: 102, 80 of them shown.
  expect(answer).toContain('+  x79 = 79\n… and 22 more lines, left out here: read the file for them.\n```')
  expect(answer).not.toContain('x80 = 80')
})

test('a walkthrough call before the tool is registered again, as after a reload, registers it and is answered', async ($, on) => {
  const { disk, logs } = engine(on, { registerFailsOnce: true })
  disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/order.rb`, old_string: '@price * 2', new_string: '@price * 3' })
  await settle()

  expect(logs.join('\n')).toContain('registering the walkthrough tool')

  const answer = said(
    await $.tool.call({ tool: WALK, steps: [{ path: 'order.rb', name: 'Order#total', title: 'Total' }, { title: 'Try it' }], step: 1 }),
  )

  expect(answer).toContain('Step 1 of 2: Order#total in order.rb, "Total".')
  expect(await walkthrough($)).toContain(`The walkthrough tool is ${WALK}.`)
})

test('a walk begun with the pane not given the keys says, in a toast, how to give them', async ($, on) => {
  const { disk, toasts } = engine(on, { clock: true, refusesFocus: true })
  const clock = mock.clock(on)
  disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/order.rb`, old_string: '@price * 2', new_string: '@price * 3' })
  await settle()
  await $.tool.call({ tool: WALK, steps: [{ path: 'order.rb', name: 'Order#total', title: 'Total' }, { title: 'Try it' }], step: 1 })
  await clock.advance(300)
  // Mid-turn, nothing: the pane asks again as the turn ends.
  expect(toasts).toEqual([])
  await $.turn.complete(TURN_ENDED)
  await clock.advance(300)
  await settle()

  expect(toasts).toEqual(['Code map: ctrl+x tab gives the walkthrough the keys, then n and p; q ends it.'])
  // The next turn's end says nothing more.
  await $.turn.complete(TURN_ENDED)
  await clock.advance(300)
  expect(toasts).toHaveLength(1)
})

// A walk given whole: each step with its lines and notes.
const WHOLE_ROUTE = [
  {
    path: 'order.rb',
    name: 'Order#total',
    title: 'The total',
    lines: [[7, 7]],
    notes: ['Does: works out the total.', 'Why: tripled now.'],
  },
  { path: 'a.rb', title: 'A new file', lines: [[1, 2]], notes: ['Does: defines a.'] },
  { title: 'Try it', notes: ['Run: rake', 'See: the total, tripled.'] },
]

test('a route given whole, notes and all, is walked by n and p in the pane with no call to Claude', async ($, on) => {
  const { disk, submitted } = engine(on)
  disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/order.rb`, old_string: '@price * 2', new_string: '@price * 3' })
  await settle()

  const answer = said(await $.tool.call({ tool: WALK, steps: WHOLE_ROUTE, step: 1 }))

  expect(answer).toBe(
    'Step 1 of 3 shows in the pane: Order#total in order.rb, "The total". The pane lists the route, and shows each step\'s code with your notes above it.\n\nSay nothing in the chat: the pane shows the walk, and goes from step to step as I press n and p, with no call to you. If I ask a question, my message says the step the pane is on: answer it briefly in the chat, then wait. When I move on to other work, call this tool with end: true.',
  )

  const ui = await $.ui.mount(browsing(20))

  expect(await drawn(ui)).toContain('1 of 3 · The total|Does: works out the total|')
  // n: step 2, by the pane alone, its notes and lines from the route.
  await ui.press({ key: 'next step' })
  await settle()
  expect(await drawn(ui)).toContain('2 of 3 · A new file|Does: defines a|')
  expect(await highlighted(ui)).toEqual(['A new file'])
  // p: back to step 1, ticked steps kept.
  await ui.press({ key: 'back a step' })
  await settle()
  expect(await drawn(ui)).toContain('1 of 3 · The total|')
  // Enter on a step's row goes to it.
  await ui.press({ key: 'slot 2' })
  await settle()
  expect(await drawn(ui)).toContain('3 of 3 · Try it|Run: rake|')
  // n on the last ends the walk.
  await ui.press({ key: 'next step' })
  await settle()
  expect(await drawn(ui)).not.toContain('Walkthrough')
  expect(submitted.filter(text => text === 'Next step.' || /^Step \d+\.$/.test(text))).toEqual([])
  await ui.unmount()
})

test("a walk's goal shows above every step, and is kept as the pane moves and in the saved map", async ($, on) => {
  const { saved } = await walking($, on)
  const goal = 'You asked for VAT on orders. Each total now adds it.'

  expect(said(await $.tool.call({ tool: WALK, goal: 7, steps: WHOLE_ROUTE, step: 1 }))).toContain('`goal` is text')
  said(await $.tool.call({ tool: WALK, goal, steps: WHOLE_ROUTE, step: 1 }))

  const ui = await $.ui.mount(browsing(20))

  expect(await drawn(ui)).toContain(`|The work: ${goal}|The work: | |1 of 3 · The total|Does: works out the total|`)
  await ui.press({ key: 'next step' })
  await settle()
  expect(await drawn(ui)).toContain(`|The work: ${goal}|The work: | |2 of 3 · A new file|`)
  await ui.unmount()
  await settle()
  expect(JSON.parse(String(saved.get(`${CACHE}/map.json`))).walk.goal).toBe(goal)
})

test("a route given whole is refused when a later step's lines miss its code, or a note is too long", async ($, on) => {
  await walking($, on)

  const missed = said(
    await $.tool.call({ tool: WALK, steps: WHOLE_ROUTE.map((one, i) => (i === 1 ? { ...one, lines: [[40, 41]] } : one)), step: 1 }),
  )

  expect(missed).toContain('None of the lines given for step 2, a.rb, are in its code.')
  expect(missed).toContain('Give the route again, with the right `lines` for step 2.')

  const long = said(
    await $.tool.call({ tool: WALK, steps: WHOLE_ROUTE.map((one, i) => (i === 2 ? { ...one, notes: ['x'.repeat(130)] } : one)), step: 1 }),
  )

  expect(long).toContain('Step 3: Note 1 is 130 characters')
  expect(said(await $.tool.call({ tool: WALK, steps: [{ title: 'Try it', lines: [[1, 1]] }], step: 1 }))).toContain(
    'Step 1, Try it, has no file: give it notes, not lines.',
  )
})

test('a step with no notes in the route is asked of Claude when reached; a step back to one walked is not', async ($, on) => {
  const { submitted } = await walking($, on)
  await $.tool.call({ tool: WALK, step: 1, notes: ['Does: works out the total.'] })

  const ui = await $.ui.mount(browsing(20))

  await ui.press({ key: 'slot 2' })
  expect(submitted).toEqual(['Step 3.'])
  await $.tool.call({ tool: WALK, step: 3, notes: ['Run: rake'] })
  // Back to step 1, which kept its notes: no call.
  await ui.press({ key: 'slot 0' })
  await settle()
  expect(await drawn(ui)).toContain('1 of 3 · Where the total is worked out|Does: works out the total|')
  expect(submitted).toEqual(['Step 3.'])
  await ui.unmount()
})

test("a question typed while walking carries the step the pane is on, and each note has a colour of its own", async ($, on) => {
  const { contexts } = await walking($, on)
  await $.tool.call({ tool: WALK, step: 1, notes: ['Does: works out the total.', 'Why: tripled now.'] })
  await $.prompt.submit({ text: 'why three?', wait: false, origin: { kind: 'composer' } })

  expect(contexts.at(-1)).toEqual([
    'The code map pane is on step 1 of 3 of the walkthrough: Order#total in order.rb, "Where the total is worked out". Its lines: 7.',
  ])

  const ui = await $.ui.mount(PANE)
  const texts = await ui.findAll({ type: 'Text' })
  const colourOf = (text: string) => texts.find(found => found.text === text)?.props.color

  expect(colourOf('works out the total')).toBe('#88c0d0')
  expect(colourOf('tripled now')).toBe('#b48ead')
  await ui.unmount()
})

test('a walk begun in a turn takes the keys as the turn ends, so n and p work at once', async ($, on) => {
  const { disk, focused, toasts } = engine(on, { clock: true, refusesFocusOnce: true })
  const clock = mock.clock(on)
  disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/order.rb`, old_string: '@price * 2', new_string: '@price * 3' })
  await settle()
  await $.tool.call({ tool: WALK, steps: [{ path: 'order.rb', name: 'Order#total', title: 'Total' }, { title: 'Try it' }], step: 1 })

  const before = focused.length

  await $.turn.complete(TURN_ENDED)
  await clock.advance(300)
  await settle()

  expect(focused.length).toBeGreaterThan(before)
  expect(toasts).toEqual([])
})

test('a step not on the map is refused, saying what the map has', async ($, on) => {
  await walking($, on)

  const wrongName = said(
    await $.tool.call({ tool: WALK, steps: [{ path: 'order.rb', name: 'Order#nope', title: 'Nope' }], step: 1 }),
  )
  const wrongFile = said(await $.tool.call({ tool: WALK, steps: [{ path: 'b.rb', title: 'B' }], step: 1 }))
  const wrongStep = said(await $.tool.call({ tool: WALK, step: 9 }))

  expect(wrongName).toContain('no Order#nope in order.rb on the code map. Its classes and methods: Order#total.')
  expect(wrongFile).toContain('no file b.rb on the code map. Its files: a.rb, order.rb.')
  expect(wrongStep).toContain('`step` is a number from 1 to 3.')
})

test('started again in a walkthrough, the pane is back on its step, and /walkthrough carries on', async ($, on) => {
  const { disk, sizes } = engine(on)
  disk.set(
    `${CACHE}/map.json`,
    SAVED_MAP(false, {
      steps: [{ path: `${CWD}/a.rb`, name: 'a', title: 'The a' }, { title: 'Try it' }],
      at: 0,
      lines: [[1, 1]],
      walked: [0],
      notes: ['Does: defines a.'],
    }),
  )
  disk.set(`${CWD}/a.rb`, 'def a\nend\n')
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await settle()

  // Its code showing: a walkthrough's pane, with room for notes above it.
  expect(sizes.at(-1)).toBe(40)

  const ui = await $.ui.mount(PANE)

  expect(await highlighted(ui)).toEqual(['The a'])
  // Its notes too.
  expect(await drawn(ui)).toContain('1 of 2 · The a|Does: defines a|')
  await ui.unmount()
  expect(await walkthrough($)).toContain(
    'A walkthrough is under way, on step 1 of 2: a in a.rb, "The a". Carry on from there, calling the tool with step 1',
  )
})

test('/code-map hide ends a walkthrough', async ($, on) => {
  const { saved } = await walking($, on)

  await $.command.run({
    command: 'code-map',
    args: 'hide',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 160 },
  })
  await settle()

  expect(JSON.parse(saved.get(`${CACHE}/map.json`) ?? '{}').walk.steps).toEqual([])
  expect(await walkthrough($)).not.toContain('A walkthrough is under way')
})

test('the pane names the key you bound to give it the keys', async ($, on) => {
  const { disk } = engine(on)
  disk.set(
    '/home/me/.claude/keybindings.json',
    JSON.stringify({ bindings: [{ context: 'Chat', bindings: { 'ctrl+g': 'abovePrompt:focus' } }] }),
  )
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })

  const ui = await $.ui.mount(PANE)

  expect(await drawn(ui)).toMatch(/\|1 file · ctrl\+g or \/code-map: browse/)
  await ui.unmount()
})

test('a key bound after the session started is named once a turn ends', async ($, on) => {
  const { disk } = engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })
  disk.set(
    '/home/me/.claude/keybindings.json',
    JSON.stringify({ bindings: [{ context: 'Chat', bindings: { 'ctrl+g': 'abovePrompt:focus' } }] }),
  )
  await $.turn.complete(TURN_ENDED)
  await settle()

  const ui = await $.ui.mount(PANE)

  expect(await drawn(ui)).toMatch(/\|1 file · ctrl\+g or \/code-map: browse/)
  await ui.unmount()
  expect(String((await codeMap($, 'help')).text)).toContain('/code-map, or ctrl+g: browse the pane')
})

test('/code-map help says what each command does, and the keys in the pane', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  const reply = await codeMap($, 'help')
  const text = String(reply.text)

  expect(reply.isTextDisplayOnly).toBe(true)
  expect(text).toContain('/code-map, or ctrl+x tab: browse the pane')

  for (const command of ['/code-map popup', '/code-map hide, show or pane', '/walkthrough']) {
    expect(text).toContain(command)
  }

  expect(text).toContain('In the pane: j and k, or the arrows, move')
  expect(text).toContain('In a walkthrough: n is the next step, p the one before, and q ends it')
})

test('in the pane, l on a closed file with nothing to list shows its code at once', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/notes.txt`, content: 'line 0\n' })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })

  const ui = await $.ui.mount(browsing(12))

  await ui.press({ key: 'up' })
  expect(await highlighted(ui)).toEqual(['notes.txt'])
  await ui.press({ key: 'open' })
  expect(await drawn(ui)).toContain('+line 0|')
  expect(await hotkeys(ui)).toEqual(['j', 'k', 'h', 'l', 'd', 'u'])
  await ui.unmount()
})

test('in the pane, l goes into a file and then its code; h comes back out', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })

  const ui = await $.ui.mount(browsing(12))

  // l on a closed file opens it; l again goes to its first row.
  await ui.press({ key: 'up' })
  expect(await highlighted(ui)).toEqual(['a.rb'])
  await ui.press({ key: 'open' })
  expect(await highlighted(ui)).toEqual(['a.rb'])
  expect(await drawn(ui)).toContain('|+ |a| 1|')
  await ui.press({ key: 'open' })
  expect(await highlighted(ui)).toEqual(['a'])

  // l on a method: its code, with d and u to scroll it.
  await ui.press({ key: 'open' })
  expect(await drawn(ui)).toContain('+def a|')
  expect(await hotkeys(ui)).toEqual(['j', 'k', 'h', 'l', 'd', 'u'])

  // h hides the code, then closes the file, the highlight going up to it.
  await ui.press({ key: 'close' })
  expect(await drawn(ui)).not.toContain('+def a|')
  expect(await highlighted(ui)).toEqual(['a'])
  await ui.press({ key: 'close' })
  expect(await highlighted(ui)).toEqual(['a.rb'])
  expect(await drawn(ui)).not.toContain('|+ |a| 1|')

  // The file changed last closes too, and stays closed: j at the last row
  // stays there.
  await ui.press({ key: 'down' })
  await ui.press({ key: 'close' })
  expect(await highlighted(ui)).toEqual(['order.rb'])
  expect(await drawn(ui)).not.toContain('Order#total')
  await ui.press({ key: 'down' })
  expect(await highlighted(ui)).toEqual(['order.rb'])
  await ui.unmount()

  // Back at the prompt, it opens again, as the file changed last.
  const resting = await $.ui.mount(PANE)

  expect(await drawn(resting)).toContain('Order#total')
  await resting.unmount()
})

test('the keys are quiet, under a quiet rule, so the files stand out', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })

  const ui = await $.ui.mount(browsing(12, 60))
  const keys = (await ui.findAll({ type: 'Button' })).filter(found => found.props.hotkey !== undefined)

  expect(keys.map(found => found.props.hotkey)).toEqual(['j', 'k', 'h', 'l'])
  // Quiet, not dim: a theme can make dim text as faint as a frame.
  expect(keys.some(found => found.props.dimColor)).toBe(false)
  const labels = (await ui.findAll({ type: 'Text' })).filter(found =>
    ['↓', '↑', '▸', '▾'].includes(found.text ?? ''),
  )

  expect(labels.map(found => found.props.color)).toEqual(['#616d85', '#616d85', '#616d85', '#616d85'])
  expect(await drawn(ui)).toMatch(/\|─{60}\|↓\| \|↑\| \|▸\| \|▾\|  \|Esc\|  1\/1$/)
  await ui.unmount()

  // At the prompt too, above how to give the pane the keys.
  const resting = await $.ui.mount(PANE)

  expect(await drawn(resting)).toMatch(/\|─{60}\|1 file · ctrl\+x tab or \/code-map: browse/)
  await resting.unmount()
})

test("Enter shows the highlighted row's code beside the list: a method's lines, with what changed marked", async ($, on) => {
  const { disk } = engine(on)
  disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/order.rb`, old_string: '@price * 2', new_string: '@price * 3' })
  await settle()

  const ui = await $.ui.mount(browsing(12))

  // Enter on the file: its diff this session.
  await enter(ui)
  expect(await drawn(ui)).toContain('@@ -4,7 +4,7 @@')
  expect(await drawn(ui)).toContain('|-    @price * 2|+    @price * 3|')
  // j k h l, with d and u while the code shows, then Esc.
  expect(await hotkeys(ui)).toEqual(['j', 'k', 'h', 'l', 'd', 'u'])
  expect(await drawn(ui)).toMatch(/\|code up\|  \|Esc: back\|  file 1 of 1$/)

  // On to its method: the code follows the highlight. Its lines, numbered
  // as the file is now; the line removed where it was, with no number.
  await ui.press({ key: 'down' })
  expect(await highlighted(ui)).toEqual(['Order#total'])

  const code = await drawn(ui)

  expect(code).toContain('|6 |   def total|')
  expect(code).toContain('|  |-    @price * 2|7 |+    @price * 3|8 |   end|')
  expect(code).not.toContain('def self.build')

  // Enter again: the code goes, the highlight stays.
  await enter(ui)
  expect(await drawn(ui)).not.toContain('@price * 3')
  expect(await highlighted(ui)).toEqual(['Order#total'])
  await ui.unmount()

  // Back at the prompt the code goes, though it is on.
  const shown = await $.ui.mount(browsing(12))

  await enter(shown)
  expect(await drawn(shown)).toContain('@price * 3')
  await shown.unmount()

  const resting = await $.ui.mount(PANE)

  expect(await drawn(resting)).not.toContain('@price * 3')
  await resting.unmount()
})

test('d and u scroll the code half its height; a method with nothing changed shows as it is', async ($, on) => {
  const { disk } = engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'Write',
    file_path: `${CWD}/b.rb`,
    content: `${Array.from({ length: 30 }, (_, at) => `# line ${at}`).join('\n')}\n`,
  })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\n  1\nend\n' })

  const ui = await $.ui.mount(browsing(10))

  // b.rb's diff, its first 8 lines, then d and u.
  await ui.press({ key: 'up' })
  expect(await highlighted(ui)).toEqual(['b.rb'])
  await enter(ui)
  expect(await drawn(ui)).toContain('@@ -0,0 +1,30 @@|+# line 0|')
  await ui.press({ key: 'scroll down' })
  expect(await drawn(ui)).toContain('+# line 3|')
  expect(await drawn(ui)).not.toContain('+# line 2|')
  await ui.press({ key: 'scroll up' })
  expect(await drawn(ui)).toContain('+# line 0|')
  await ui.unmount()

  // a.rb's method, the file put back as it was before the session: no
  // diff to mark, so its code as it stands.
  disk.set(`${CWD}/a.rb`, 'def a\n  1\nend\n')

  const again = await $.ui.mount(browsing(10))

  // Down over b.rb, closed, to a.rb, then its method.
  await again.press({ key: 'down' })
  await again.press({ key: 'down' })
  expect(await highlighted(again)).toEqual(['a'])
  expect(await drawn(again)).toContain('|1 |+def a|2 |+  1|3 |+end|')
  await again.unmount()
})

test('a file opens only with l, and stays open as the highlight leaves it', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })

  const ui = await $.ui.mount(browsing(12))

  // From order.rb, open as the file changed last, up to a.rb: it stays
  // closed until l, then both are open.
  await ui.press({ key: 'up' })
  expect(await highlighted(ui)).toEqual(['a.rb'])
  expect(await drawn(ui)).not.toContain('|+ |a| 1|')
  await ui.press({ key: 'open' })
  expect(await drawn(ui)).toContain('|+ |a| 1|')
  expect(await drawn(ui)).toContain('Order#total')
  await ui.unmount()

  // Back at the prompt, left on a file's row: the file changed last open.
  const resting = await $.ui.mount(PANE)

  expect(await drawn(resting)).not.toContain('|+ |a| 1|')
  expect(await drawn(resting)).toContain('Order#total')
  await resting.unmount()

  // Left on a method: its file open, as it was while browsing.
  const again = await $.ui.mount(browsing(12))

  await again.press({ key: 'open' })
  await again.press({ key: 'open' })
  expect(await highlighted(again)).toEqual(['a'])
  await again.unmount()

  const after = await $.ui.mount(PANE)

  expect(await drawn(after)).toContain('|+ |a| 1|')
  expect(await drawn(after)).not.toContain('Order#total')
  await after.unmount()
})

test('a long list scrolls under the highlight, a row either side of it in view', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  for (const name of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
    await $.tool.call({ tool: 'Write', file_path: `${CWD}/${name}.txt`, content: `${name}\n` })
  }

  // Room for 5 rows, the rule and the keys'.
  const ui = await $.ui.mount(browsing(7))

  expect(await drawn(ui)).toMatch(/^▸\| \|d\.txt\|.*▌\| \|h\.txt\|/)
  expect(await drawn(ui)).not.toContain('c.txt')
  // At the end of the list: the scroll bar's thumb at its foot, and the
  // keys' row says where the highlight is.
  expect(await drawn(ui)).toMatch(/│\|│\|┃\|┃\|┃\|/)
  expect(await drawn(ui)).toMatch(/file 8 of 8$/)

  // Up to f: the list stays.
  await ui.press({ key: 'up' })
  await ui.press({ key: 'up' })
  expect(await highlighted(ui)).toEqual(['f.txt'])
  expect(await drawn(ui)).toMatch(/^▸\| \|d\.txt\|.*▌\| \|f\.txt\|/)

  // Up to e, then d: kept a row from the top, the list comes down.
  await ui.press({ key: 'up' })
  await ui.press({ key: 'up' })
  expect(await highlighted(ui)).toEqual(['d.txt'])
  expect(await drawn(ui)).toMatch(/^▸\| \|c\.txt\|[^▌]*▌\| \|d\.txt\|/)
  expect(await drawn(ui)).not.toContain('h.txt')
  expect(await drawn(ui)).toMatch(/file 4 of 8$/)
  await ui.unmount()
})

test('/code-map moves the keys into the pane', async ($, on) => {
  const { opened, focused } = engine(on, { clock: true, pane: '%7' })
  const clock = mock.clock(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })

  expect(await codeMap($)).toEqual({})
  expect(focused).toEqual([])
  // A moment after: the prompt that ran it is empty again.
  await clock.advance(300)

  expect(opened.length).toBeGreaterThan(0)
  expect(focused).toEqual(['code-map'])
})

test('/code-map says how to browse when the pane is not given the keys', async ($, on) => {
  const { toasts } = engine(on, { clock: true, pane: '%7', refusesFocus: true })
  const clock = mock.clock(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await codeMap($)
  await clock.advance(300)

  expect(toasts).toEqual(['Code map: press ctrl+x tab to browse it.'])
})

test("a later change's line is not replaced by a slower reply about an earlier one", async ($, on) => {
  const { disk } = engine(on, {
    // The first change's reply comes last.
    model: prompt => (prompt.includes('+    @price * 4') ? '{"Order#total": "second"}' : '{"Order#total": "first"}'),
    modelMs: prompt => (prompt.includes('+    @price * 4') ? 0 : 30),
  })
  disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/order.rb`, old_string: '@price * 2', new_string: '@price * 3' })
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/order.rb`, old_string: '@price * 3', new_string: '@price * 4' })
  await new Promise<void>(resolve => setTimeout(resolve, 60))

  expect(await walkthrough($)).toContain('  ~ Order#total (line 6): second')
})

test('the map keeps its newest 200 files, and a file its first 100 things', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  for (let at = 0; at < 201; at += 1) {
    await $.tool.call({ tool: 'Write', file_path: `${CWD}/f${at}.txt`, content: 'x\n' })
  }

  await $.tool.call({ tool: 'Write', file_path: `${CWD}/many.rb`, content: methods(105) })

  const text = await walkthrough($)

  expect(text).not.toContain('f0.txt')
  expect(text).not.toContain('f1.txt')
  expect(text).toContain('f2.txt')
  expect(text.split('\n').filter(line => /^ {2}\+ Cart/.test(line)).length).toBe(100)
})

test("a plan's Structure heading may be bold, or name more than Structure", async ($, on) => {
  const setup: { plan: string; pane: string } = { plan: '', pane: '%7' }
  const { asked, saved } = engine(on, setup)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  for (const heading of ['**Structure:**', '### Plan structure', '## Structure:']) {
    setup.plan = `# Plan\n\n${heading}\n\n- \`lib/a.rb\`: a\n  - \`+ A#go\`: goes\n`
    await $.tool.call({ tool: 'ExitPlanMode' })
    await settle()

    expect(listed(saved).map(row => row[5])).toEqual(['lib/a.rb', 'A#go'])
  }

  expect(asked).toEqual([])
})

test("two changes far apart in a file are two hunks in the popup's diff, at their lines", async ($, on) => {
  const { disk, saved } = engine(on, { pane: '%7' })
  const lines = Array.from({ length: 40 }, (_, at) => `line ${at + 1}`)
  disk.set(`${CWD}/notes.txt`, `${lines.join('\n')}\n`)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'Write',
    file_path: `${CWD}/notes.txt`,
    content: `${lines.map(line => (line === 'line 5' || line === 'line 30' ? `${line}!` : line)).join('\n')}\n`,
  })
  await settle()

  const diff = saved.get(`${CACHE}/${diffName(`${CWD}/notes.txt`)}`) ?? ''

  expect(diff.match(/^@@ .* @@$/gm)).toEqual(['@@ -2,7 +2,7 @@', '@@ -27,7 +27,7 @@'])
  expect(diff).toContain('-line 30\n+line 30!')
})

test('one line longer than the diff keeps is cut to fit', async ($, on) => {
  const { saved } = engine(on, { pane: '%7' })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/blob.txt`, content: `${'x'.repeat(250_000)}\n` })
  await settle()

  const diff = saved.get(`${CACHE}/${diffName(`${CWD}/blob.txt`)}`) ?? ''

  expect(diff.length).toBeLessThan(200_100)
  expect(diff).toContain('@@ earlier lines left out @@')
})

test('a file over 20,000 lines shows its counts alone', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  const methodsOf = (count: number) =>
    `${Array.from({ length: count }, (_, at) => `def m${at}\nend\n`).join('')}`

  await $.tool.call({ tool: 'Write', file_path: `${CWD}/big.rb`, content: methodsOf(10_001) })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/small.rb`, content: methodsOf(2) })

  const text = await walkthrough($)

  // Counts, and not one method under it.
  expect(text).toMatch(/^big\.rb \(\+20002 −0\)\nsmall\.rb/m)
  expect(text).toContain('small.rb (+4 −0)\n  + m0 (line 1)')
})

test("/walkthrough is given at most about 16,000 characters of diffs, the newest file's first", async ($, on) => {
  engine(on, { pane: '%7' })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  const filler = (name: string) => `${Array.from({ length: 300 }, (_, at) => `# ${name} line ${at}`).join('\n')}\n`

  for (const name of ['old', 'mid', 'new']) {
    await $.tool.call({ tool: 'Write', file_path: `${CWD}/${name}.txt`, content: filler(name).repeat(4) })
  }

  await settle()

  const text = await walkthrough($)
  const diffs = text.slice(text.indexOf('The changes, as diffs, in the same order:'))

  // Each file's diff is cut to 4,000 characters; all of them to 16,000.
  expect(diffs.length).toBeLessThan(16_000 + 500)
  expect(diffs).toContain('new.txt:')
  expect(diffs).toContain('… cut here: read the file for the rest\n```')
})

test('/walkthrough is given the code\'s diffs before tests\' and docs\', and told what was left out for room', async ($, on) => {
  engine(on, { pane: '%7' })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  const filler = (name: string) => `${Array.from({ length: 300 }, (_, at) => `# ${name} line ${at}`).join('\n')}\n`

  // Code first, then a test and docs, each long: the newest are not code.
  for (const path of ['lib/a.rb', 'lib/b.rb', 'lib/c.rb', 'lib/d.rb', 'test/a_test.rb', 'README.md']) {
    await $.tool.call({ tool: 'Write', file_path: `${CWD}/${path}`, content: filler(path).repeat(2) })
  }

  await settle()

  const text = await walkthrough($)
  const diffs = text.slice(text.indexOf('The changes, as diffs, in the same order:'))

  // All four code files fit; the test and README, newest, are left out.
  for (const path of ['lib/a.rb:', 'lib/b.rb:', 'lib/c.rb:', 'lib/d.rb:']) expect(diffs).toContain(path)
  expect(diffs).not.toContain('test/a_test.rb:')
  expect(diffs).toContain('Left out for room: test/a_test.rb, README.md. Read them if a step needs them.')
  // Still in map order.
  expect(diffs.indexOf('lib/a.rb:')).toBeLessThan(diffs.indexOf('lib/d.rb:'))
})

test("Claude's own files, its plans, memory and scratchpad, are left out", async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  for (const path of [
    '/home/me/.claude/plans/plan.md',
    '/home/me/.claude/projects/-work/memory/MEMORY.md',
    '/private/tmp/claude-502/-work/abc/scratchpad/notes.txt',
    '/tmp/claude-502/-work/abc/scratchpad/run.sh',
    // Work of Claude's own in macOS's temporary folder.
    '/var/folders/gy/abc/T/copy.123/lib/a.rb',
    '/private/var/folders/gy/abc/T/copy.123/lib/b.rb',
  ]) {
    await $.tool.call({ tool: 'Write', file_path: path, content: 'x\n' })
  }

  await $.tool.call({ tool: 'Write', file_path: `${CWD}/a.rb`, content: 'def a\nend\n' })

  const text = await walkthrough($)

  expect(text).toContain('a.rb (+2 −0)')
  expect(text).not.toContain('.claude')
  expect(text).not.toContain('scratchpad')
  expect(text).not.toContain('copy.123')
})

test('a session in a temporary folder still maps the files in it', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/tmp/try', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: '/tmp/try/a.rb', content: 'def a\nend\n' })
  await $.tool.call({ tool: 'Write', file_path: '/tmp/other/b.rb', content: 'def b\nend\n' })

  const text = await walkthrough($)

  expect(text).toContain('a.rb (+2 −0)')
  expect(text).not.toContain('b.rb')
})

test("each file is shown from the top of its repository, another repository's by name", async ($, on) => {
  engine(on, { repos: [CWD, '/home/me/code/shop'] })
  await $.session.start({ cwd: `${CWD}/app`, surface: 'terminal', isInteractive: true })

  for (const path of [
    `${CWD}/app/models/cart.rb`,
    `${CWD}/lib/tax.rb`,
    '/home/me/code/shop/lib/order.rb',
    '/home/me/notes/today.md',
  ]) {
    await $.tool.call({ tool: 'Write', file_path: path, content: 'x\n' })
  }

  const ui = await $.ui.mount(PANE)
  const labels = (await ui.findAll({ type: 'Text' }))
    .map(found => found.text)
    .filter(text => /\.(rb|md)$/.test(text))

  // From the session's folder; from its repository's top; another
  // repository by name; outside any, from your home.
  expect(labels).toEqual(['models/cart.rb', 'lib/tax.rb', 'shop/lib/order.rb', '~/notes/today.md'])
  await ui.unmount()
})

test('the file changed last is open; the others are a row each', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/order.rb`, content: ORDER })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/cart.rb`, content: 'class Cart\n  def add\n  end\nend\n' })

  const ui = await $.ui.mount(PANE)

  // order.rb closed, with how many of its things changed; cart.rb open.
  expect(await drawn(ui)).toContain('▸| |order.rb| 4 changes| +13| −0')
  expect(await drawn(ui)).toContain('▾| |cart.rb')
  expect(await drawn(ui)).toContain('Cart#add')
  expect(await drawn(ui)).not.toContain('Order#total')
  // The last row says how to browse them.
  expect(await drawn(ui)).toMatch(
    /\|2 files · ctrl\+x tab or \/code-map: browse · \/code-map popup · \/walkthrough · \/code-map hide$/,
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
  expect(await drawn(again)).toContain('▸| |cart.rb| 2 changes')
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
  expect(await drawn(ui)).toContain('▸| |lib/cart.rb| 1 planned')
  expect(await drawn(ui)).toContain('▸| |order.rb| 2 planned')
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
  expect(await drawn(after)).toContain(' | |· |Order#tax| planned')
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

test('each change gets a line on what it did and why, at the top of its code', async ($, on) => {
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

  // Not in the list.
  const resting = await $.ui.mount(PANE)

  expect(await drawn(resting)).not.toContain('triples the price')
  await resting.unmount()

  // At the top of the method's code, in italic, a rule below it.
  const ui = await $.ui.mount(browsing(20))

  await ui.press({ key: 'down' })
  await ui.press({ key: 'open' })
  expect(await drawn(ui)).toMatch(/\|✎ \|triples the price, as asked\|─{87}\|6 \| {3}def total\|/)
  expect((await ui.findAll({ type: 'Text' })).find(found => found.text === 'triples the price, as asked')?.props).toEqual(
    expect.objectContaining({ italic: true, color: '#616d85' }),
  )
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

test('a script with no extension is outlined by the program its first line names', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'Write',
    file_path: `${CWD}/bin/view`,
    content: '#!/usr/bin/env bash\n\nhello() {\n  echo hi\n}\n',
  })
  await $.tool.call({
    tool: 'Write',
    file_path: `${CWD}/bin/tidy`,
    content: '#!/usr/bin/env -S python3 -u\n\ndef tidy():\n    pass\n',
  })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/bin/run`, content: '#!/bin/sh\nrun() {\n  :\n}\n' })
  // No line naming a program: counts alone.
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/NOTES`, content: 'hello() {\n}\n' })

  const text = await walkthrough($)

  expect(text).toContain('bin/view (+5 −0)\n  + hello (line 3)')
  expect(text).toContain('bin/tidy (+4 −0)\n  + tidy (line 3)')
  expect(text).toContain('bin/run (+4 −0)\n  + run (line 2)')
  expect(text).toMatch(/NOTES \(\+2 −0\)$/m)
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
    // Any pane's diffs untouched for 30 days, from before sessions had
    // their own folders; never a list, as its session may only be idle.
    ['find', base, '-mindepth', '2', '-maxdepth', '2', '-type', 'f', '-name', '*.diff', '-mtime', '+30', '-delete'],
    // A session's files untouched for 30 days, then its folder if empty;
    // never this session's own, which may be one started again after.
    [
      'find',
      `${base}/sessions`,
      '-mindepth',
      '2',
      '-maxdepth',
      '2',
      '-type',
      'f',
      '-mtime',
      '+30',
      '-not',
      '-path',
      `${base}/sessions/${SESSION}/*`,
      '-delete',
    ],
    ['find', `${base}/sessions`, '-mindepth', '1', '-maxdepth', '1', '-type', 'd', '-empty', '-delete'],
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

test('a file the map does not outline gets its line at the top of its diff', async ($, on) => {
  engine(on, { model: () => '{"*": "adds notes on setup"}' })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${CWD}/notes.md`, content: '# Notes\n' })
  await settle()
  // Its line comes as the turn ends, from all the session did to it.
  await $.turn.complete(TURN_ENDED)
  await settle()

  const ui = await $.ui.mount(browsing(20))

  await ui.press({ key: 'open' })
  expect(await drawn(ui)).toMatch(/\|✎ \|adds notes on setup\|─{87}\|@@ -0,0 \+1,1 @@\|\+# Notes\|/)
  await ui.unmount()
})

test("a file's line is on all the session did to it, asked for as a turn ends and again only once its diff differs, Bash's changes too", async ($, on) => {
  const wholes: string[] = []
  const { disk, saved } = engine(on, {
    model: prompt => {
      if (!prompt.includes('everything this session has changed')) return '{"Order#total": "Doubles it"}'

      wholes.push(prompt)

      return wholes.length === 1 ? '{"*": "Doubles the price"}' : '{"*": "triples the price"}'
    },
  })
  disk.set(`${CWD}/order.rb`, ORDER)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  const fileOf = () => JSON.parse(saved.get(`${CACHE}/map.json`) ?? '{}').files[0]

  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/order.rb`, old_string: '@price * 2', new_string: '@price * 4' })
  await settle()
  // The method's line now, begun lowercase; the file's not yet.
  expect(fileOf().items.find((item: { name: string }) => item.name === 'Order#total').why).toBe('doubles it')
  expect(fileOf().why).toBeUndefined()

  await $.turn.complete(TURN_ENDED)
  await settle()
  expect(fileOf().why).toBe('doubles the price')
  expect(wholes[0]).toContain('+    @price * 4')

  // Nothing changed: not asked again.
  await $.turn.complete(TURN_ENDED)
  await settle()
  expect(wholes).toHaveLength(1)

  // Changed by Bash: asked again, from the whole diff.
  disk.set(`${CWD}/order.rb`, ORDER.replace('@price * 2', '@price * 3'))
  await $.turn.complete(TURN_ENDED)
  await settle()
  expect(wholes).toHaveLength(2)
  expect(wholes[1]).toContain('+    @price * 3')
  expect(fileOf().why).toBe('triples the price')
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

  expect(await drawn(ui)).toBe(EMPTY_PANE)
  await ui.unmount()
})
