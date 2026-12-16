import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, ToolSpec } from 'claude-code'

import type { MapFile, MapItem, PlanFile, PlanItem, Walk, WalkStep } from '../types'

const PANE = 'code-map'
const TITLE = 'Code map'
const COMMAND = 'code-map'
// What /code-map takes after it: for the pane, and for the popup.
const PANE_ARGS = ['hide', 'show', 'pane']
const ARGS = ['', 'popup', ...PANE_ARGS]
// How long after /code-map the keys move into the pane: once the prompt
// that ran it is empty again.
const FOCUS_DELAY_MS = 300
const WALKTHROUGH = 'cc-code-map:walkthrough'
// The tool /walkthrough has Claude move the pane with, as Claude calls it:
// by a prefix, or by the name alone. The hook answers only the name the
// registration gave back.
const WALK_TOOL = 'walkthrough'
const WALK_TOOL_NAMES = /(?:^|__)walkthrough$/
// What n in the pane sends for the next step.
const WALK_NEXT = 'Next step.'
// The most steps a route takes, and lines pointed at in one; the longest
// title; and the most of a step's code a call answers with.
const MAX_WALK_STEPS = 40
const MAX_WALK_RANGES = 10
const MAX_WALK_TITLE = 60
const MAX_WALK_CODE = 80
// The code starts this many lines above the first line pointed at.
const WALK_LEAD = 2
// A walk's keys take this many columns more.
const WALK_KEYS_COLUMNS = 10

// Above the prompt, the pane asks for this many rows, not a third of the
// screen, and more, up to the most, for the file changed last to fit.
// Docked beside a fullscreen transcript, it takes the dock's height.
const ROWS = 8
const MAX_ROWS = 16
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
// The ring is put back on the highlight a moment after a redraw, once the
// rows it lands on are drawn.
const REFOCUS_MS = 50
// A pane at least this wide names its keys in full: about 66 columns, with
// the code showing. Narrower, the short words, about 35.
const KEYS_COLUMNS = 72
// The key that gives a pane the keys from the prompt: Claude Code's own,
// unless ~/.claude/keybindings.json binds another.
const FOCUS_KEY = 'ctrl+x tab'
// Below the list, the list keeps this share of the rows, and at least the
// fewest.
const LIST_SHARE = 0.35
const LIST_ROWS = 3

// The session's files, oldest first, and each file's items. Capped, as
// state is kept whole.
const MAX_FILES = 200
const MAX_ITEMS = 100

// The small model that writes each change's one line and reads a plan.
const MODEL = 'haiku'
// What it is shown of a change, of what you asked, and of a plan; and how
// many of your messages: a short one, such as "yes, go on", says little
// alone.
const MAX_CHANGE = 8000
const MAX_ASKED = 2000
const MAX_PLAN = 20_000
const ASKED_KEPT = 3
const MAX_WHY = 120

// A definition is found by its first line, which is never this long: a
// longer line is skipped, as the patterns slow on one. A file longer than
// the most lines is not outlined: the outline takes time with its length.
const MAX_DEFINITION = 400
const MAX_OUTLINE_LINES = 20_000

// The popup: the script tmux runs in it, and the most of one file's
// changes it keeps.
const VIEWER = 'bin/code-map-view'
const POPUP_TITLE = '#[align=centre] Code map '
const MAX_DIFF = 200_000
// What /walkthrough is shown of each file's diff, and of all of them.
const MAX_WALKTHROUGH_DIFF = 4000
const MAX_WALKTHROUGH_DIFFS = 16_000
// How long a popup may stay open: the call that opens it lasts as long.
const POPUP_MS = 600_000
// How long tmux may take to say which pane you are typing in.
const TMUX_MS = 3_000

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
const NO_WALK: Walk = { steps: [], at: -1, lines: [], walked: [] }
const walk = atom({ plugin: 'cc-code-map', key: 'walk' } as const, NO_WALK, {
  shape: 'walk-1',
})
const isWalkOn = (w: Walk): boolean => w.at >= 0 && w.at < w.steps.length

// The outline
//
// Classes, modules and the like hold methods and functions. Each is found
// by its first line, so the outline is a fair guess, not a parse: a
// definition spread over several lines, or one made by a call, is missed.

type Rule = {
  // Group 1 is the indent and the last group the name. Ruby's rule has a
  // group between them, set for a class method (`def self.`).
  re: RegExp
  kind: 'holder' | 'member'
}

type Language = {
  rules: Rule[]
  // Joins a holder to what it holds: `Order#total`, `Cart.add`.
  member: string
  classMember?: string
  holder: string
  // A member on a line like this counts only inside a holder: a JS class
  // method, which outside one would be a call.
  heldOnly?: Rule
}

const ID = '[A-Za-z_$][\\w$]*'

const RUBY: Language = {
  rules: [
    { re: /^(\s*)(?:class|module)\s+()([A-Z][\w:]*)/, kind: 'holder' },
    {
      re: /^(\s*)def\s+(?:(self)\.)?(\w+[?!=]?|\[\]=?|[-+*/%<>=!~^&|]+)/,
      kind: 'member',
    },
  ],
  member: '#',
  classMember: '.',
  holder: '::',
}

const JS_METHOD: Rule = {
  re: new RegExp(
    `^(\\s+)()(?:(?:public|private|protected|static|async|override|readonly|get|set)\\s+)*(?!(?:if|for|while|switch|catch|with|return|function|await|new|typeof)\\b)(${ID})\\s*(?:<[^>]*>)?\\s*\\([^)]*\\)?\\s*(?::\\s*[^{=]+)?\\{\\s*$`,
  ),
  kind: 'member',
}

const JS: Language = {
  rules: [
    {
      re: new RegExp(
        `^(\\s*)()(?:export\\s+)?(?:default\\s+)?(?:abstract\\s+)?(?:class|interface|enum)\\s+(${ID})`,
      ),
      kind: 'holder',
    },
    {
      re: new RegExp(
        `^(\\s*)()(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?function\\s*\\*?\\s*(${ID})`,
      ),
      kind: 'member',
    },
    {
      re: new RegExp(
        `^(\\s*)()(?:export\\s+)?(?:const|let|var)\\s+(${ID})\\s*(?::[^=]*)?=\\s*(?:async\\s*)?(?:function\\b|\\([^)]*\\)\\s*(?::[^=]*)?=>|${ID}\\s*=>|\\(\\s*$)`,
      ),
      kind: 'member',
    },
  ],
  member: '.',
  holder: '.',
  heldOnly: JS_METHOD,
}

const PYTHON: Language = {
  rules: [
    { re: /^(\s*)class\s+()(\w+)/, kind: 'holder' },
    { re: /^(\s*)(?:async\s+)?def\s+()(\w+)/, kind: 'member' },
  ],
  member: '.',
  holder: '.',
}

const LUA: Language = {
  rules: [
    { re: /^(\s*)(?:local\s+)?function\s+()([\w.:]+)\s*\(/, kind: 'member' },
    { re: /^(\s*)(?:local\s+)?()([\w.:]+)\s*=\s*function\s*\(/, kind: 'member' },
  ],
  member: '.',
  holder: '.',
}

const SHELL: Language = {
  rules: [
    { re: /^(\s*)function\s+()([\w:.-]+)/, kind: 'member' },
    { re: /^(\s*)()([A-Za-z_][\w:.-]*)\s*\(\)/, kind: 'member' },
  ],
  member: '.',
  holder: '.',
}

const PERL: Language = {
  rules: [
    { re: /^(\s*)package\s+()([\w:]+)/, kind: 'holder' },
    { re: /^(\s*)sub\s+()(\w+)/, kind: 'member' },
  ],
  member: '::',
  holder: '::',
}

const GO: Language = {
  rules: [
    { re: /^()type\s+()(\w+)\s+(?:struct|interface)\b/, kind: 'holder' },
    { re: /^()func\s+(?:\(\s*\w*\s*\*?\w+\s*\)\s*)?()(\w+)/, kind: 'member' },
  ],
  member: '.',
  holder: '.',
}

const RUST: Language = {
  rules: [
    {
      re: /^(\s*)(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|mod)\s+()(\w+)/,
      kind: 'holder',
    },
    {
      re: /^(\s*)impl(?:<[^>]*>)?\s+(?:[\w:<>]+\s+for\s+)?()(\w+)/,
      kind: 'holder',
    },
    {
      re: /^(\s*)(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+()(\w+)/,
      kind: 'member',
    },
  ],
  member: '::',
  holder: '::',
}

const BY_EXTENSION: Record<string, Language> = {
  rb: RUBY,
  rake: RUBY,
  gemspec: RUBY,
  ru: RUBY,
  js: JS,
  jsx: JS,
  mjs: JS,
  cjs: JS,
  ts: JS,
  tsx: JS,
  mts: JS,
  cts: JS,
  py: PYTHON,
  lua: LUA,
  sh: SHELL,
  bash: SHELL,
  zsh: SHELL,
  pl: PERL,
  pm: PERL,
  go: GO,
  rs: RUST,
}

const BY_NAME: Record<string, Language> = {
  Gemfile: RUBY,
  Rakefile: RUBY,
  Guardfile: RUBY,
  '.zshrc': SHELL,
  '.bashrc': SHELL,
}

// A script with no extension, by the program its first line names.
const BY_PROGRAM: Record<string, Language> = {
  bash: SHELL,
  sh: SHELL,
  zsh: SHELL,
  dash: SHELL,
  ksh: SHELL,
  ruby: RUBY,
  python: PYTHON,
  python3: PYTHON,
  node: JS,
  deno: JS,
  bun: JS,
  perl: PERL,
  lua: LUA,
}

// `#!/usr/bin/env bash` names the program after env and any flags;
// `#!/bin/sh`, first.
const SHEBANG = /^#!\s*(\S+)((?:\s+-\S+)*)\s*(\S*)/

const languageOf = (path: string, text = ''): Language | undefined => {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  const byPath =
    BY_NAME[name] ?? (dot > 0 ? BY_EXTENSION[name.slice(dot + 1).toLowerCase()] : undefined)

  if (byPath) return byPath

  const shebang = SHEBANG.exec(text)

  if (!shebang) return undefined

  const first = shebang[1] ?? ''
  const program = first.endsWith('/env') ? (shebang[3] ?? '') : first

  return BY_PROGRAM[program.slice(program.lastIndexOf('/') + 1)]
}

type Definition = {
  // Qualified, with a count after any second one of the same name, so
  // two of one name in a file stay apart.
  key: string
  name: string
  kind: 'holder' | 'member'
  // From 1: where it starts, and its last line.
  line: number
  end: number
  // Its own text, compared to tell a change: a member's lines up to the
  // next definition at its indent or less, a holder's up to the next
  // definition of any kind. Blank and comment lines at the end are left
  // out, as they belong to what follows.
  body: string
}

const COMMENT = /^\s*(?:#|\/\/|--|\/\*|\*)/
const CLOSER = /^\s*(?:\}|end)[\s;),]*$/

const outline = (text: string, language: Language): Definition[] => {
  const lines = text.split('\n')

  // Too long to outline quickly: counts alone, as for a language the map
  // doesn't read.
  if (lines.length > MAX_OUTLINE_LINES) return []
  const found: { at: number; indent: number; name: string; kind: Rule['kind'] }[] = []
  const holders: { indent: number; name: string }[] = []

  lines.forEach((line, at) => {
    const indentOf = (/^\s*/.exec(line)?.[0] ?? '').length

    while (holders.length > 0 && holders[holders.length - 1]!.indent >= indentOf && line.trim() !== '') {
      holders.pop()
    }

    if (line.length > MAX_DEFINITION) return

    const rules =
      language.heldOnly && holders.length > 0
        ? [...language.rules, language.heldOnly]
        : language.rules

    for (const rule of rules) {
      const match = rule.re.exec(line)

      if (!match) continue

      const indent = (match[1] ?? '').length
      const isClassMember = Boolean(match[2])
      const own = match[3] ?? ''
      const outer = holders.map(holder => holder.name)
      const join =
        rule.kind === 'holder'
          ? language.holder
          : isClassMember
            ? (language.classMember ?? language.member)
            : language.member
      const name =
        outer.length > 0 ? `${outer[outer.length - 1]}${join}${own}` : own

      found.push({ at, indent, name, kind: rule.kind })

      if (rule.kind === 'holder') {
        holders.push({ indent, name })
      }

      break
    }
  })

  const seen = new Map<string, number>()
  // Each line's indent, worked out once; and the first line after a
  // definition's own that passes a test, looking no further back.
  const indents = lines.map(line => (/^\s*/.exec(line)?.[0] ?? '').length)
  const firstAfter = (from: number, test: (line: string, at: number) => boolean): number => {
    for (let at = from + 1; at < lines.length; at += 1) {
      if (test(lines[at]!, at)) return at
    }

    return -1
  }
  const nextDefinition = (i: number, test: (later: (typeof found)[number]) => boolean): number => {
    for (let later = i + 1; later < found.length; later += 1) {
      if (test(found[later]!)) return found[later]!.at
    }

    return lines.length
  }

  return found.map((one, i) => {
    const next =
      one.kind === 'holder'
        ? nextDefinition(i, () => true)
        : nextDefinition(i, later => later.indent <= one.indent)
    // Or where what holds it ends: a line indented less, such as a class's
    // closing `end`, or for a holder its own closing line. Else adding a
    // method at the end of a class would change the one before it.
    const out = firstAfter(
      one.at,
      (line, at) =>
        line.trim() !== '' &&
        (indents[at]! < one.indent || (one.kind === 'holder' && indents[at] === one.indent)),
    )
    // Or, for a member, at its own closing line, kept: `}` or `end` at its
    // indent. Else code after a function at the top of a file would count
    // as part of it.
    const closer =
      one.kind === 'member'
        ? firstAfter(one.at, (line, at) => indents[at] === one.indent && CLOSER.test(line))
        : -1
    const end = Math.min(
      next,
      out === -1 ? next : out,
      closer === -1 ? next : closer + 1,
    )
    let last = end

    while (
      last > one.at + 1 &&
      (lines[last - 1]!.trim() === '' || COMMENT.test(lines[last - 1]!))
    ) {
      last -= 1
    }

    const count = (seen.get(one.name) ?? 0) + 1
    seen.set(one.name, count)

    // A holder's last line is its own closing line, or the line before what
    // follows it: all it holds, not only its first line.
    const whole =
      one.kind === 'member' ? last : out === -1 ? lines.length : CLOSER.test(lines[out]!) ? out + 1 : out

    return {
      key: count > 1 ? `${one.name} ${count}` : one.name,
      name: one.name,
      kind: one.kind,
      line: one.at + 1,
      end: whole,
      body: lines.slice(one.at, last).join('\n'),
    }
  })
}

// Where each definition now starts and ends, by name.
type Places = ReadonlyMap<string, { line: number; end: number }>

const placesOf = (definitions: readonly Definition[]): Places =>
  new Map(definitions.map(one => [one.name, { line: one.line, end: one.end }]))

// What one change did to the file's definitions, outlined before and after.
const compared = (
  before: readonly Definition[],
  after: readonly Definition[],
): MapItem[] => {
  const old = new Map(before.map(one => [one.key, one]))
  const items: MapItem[] = []

  for (const now of after) {
    const was = old.get(now.key)
    old.delete(now.key)

    if (!was) {
      items.push({ name: now.name, kind: 'added', line: now.line })
    } else if (was.body !== now.body) {
      items.push({ name: now.name, kind: 'changed', line: now.line })
    }
  }

  for (const gone of old.values()) {
    items.push({ name: gone.name, kind: 'removed' })
  }

  return items
}

// The file's items with this change's laid over them. What was added and is
// now changed stays added; what was added and is now removed goes; what
// was removed and is back is changed. Lines are where things now stand.
const laid = (
  before: readonly MapItem[],
  change: readonly MapItem[],
  places: Places,
): MapItem[] => {
  const items = new Map(before.map(item => [item.name, { ...item }]))

  for (const item of change) {
    const was = items.get(item.name)

    if (!was) {
      items.set(item.name, { ...item })
    } else if (item.kind === 'removed') {
      if (was.kind === 'added') {
        items.delete(item.name)
      } else {
        items.set(item.name, { name: item.name, kind: 'removed' })
      }
    } else if (was.kind === 'removed') {
      items.set(item.name, { name: item.name, kind: 'changed', line: item.line })
    }
  }

  const placed = [...items.values()].map((item): MapItem => {
    const { line: _line, end: _end, ...rest } = item

    if (item.kind === 'removed') return rest

    const place = places.get(item.name)
    const line = place?.line ?? item.line
    const end = place?.end ?? item.end

    return {
      ...rest,
      ...(line === undefined ? {} : { line }),
      ...(end === undefined ? {} : { end }),
    }
  })

  // In file order; what was removed, last.
  return placed
    .sort((a, b) => (a.line ?? Infinity) - (b.line ?? Infinity))
    .slice(0, MAX_ITEMS)
}

// Recording a change

// The parts of an Edit's or a Write's result the map reads.
type Written = {
  filePath?: unknown
  structuredPatch?: unknown
  staged?: unknown
  originalFile?: unknown
  // An Edit's.
  oldString?: unknown
  newString?: unknown
  replaceAll?: unknown
  // A Write's: whether it made the file, and what it wrote.
  type?: unknown
  content?: unknown
}

// Lines added and removed, from the result's patch.
const counted = (patch: unknown): { added: number; removed: number } => {
  let added = 0
  let removed = 0

  for (const hunk of Array.isArray(patch) ? patch : []) {
    const lines = (hunk as { lines?: unknown }).lines

    for (const line of Array.isArray(lines) ? lines : []) {
      if (typeof line !== 'string') continue
      if (line.startsWith('+')) added += 1
      else if (line.startsWith('-')) removed += 1
    }
  }

  return { added, removed }
}

// A new file's lines, all added: its Write carries no patch.
const lineCount = (text: string): number =>
  text === '' ? 0 : text.replace(/\n$/, '').split('\n').length

// The file before and after the change, from the result. An Edit's is
// rebuilt from the file before it with split and join, never
// String.replace, which reads `$&` in code as a pattern.
const texts = (
  result: Written,
): { before: string; after: string } | undefined => {
  const before =
    typeof result.originalFile === 'string' ? result.originalFile : ''

  if (typeof result.content === 'string') {
    return { before, after: result.content }
  }

  if (
    typeof result.oldString !== 'string' ||
    typeof result.newString !== 'string'
  ) {
    return undefined
  }

  if (result.oldString === '') {
    return { before, after: result.newString }
  }

  const parts = before.split(result.oldString)

  if (parts.length < 2) {
    return undefined
  }

  const after =
    result.replaceAll === true
      ? parts.join(result.newString)
      : `${parts[0]}${result.newString}${parts.slice(1).join(result.oldString)}`

  return { before, after }
}

// What one Edit or Write did: the file, its lines added and removed, and,
// in a language the map reads, what it did to each definition and where
// each now stands. A file's first line can name its language.
const changeOf = (
  result: Written,
  path: string,
): {
  path: string
  counts: { added: number; removed: number }
  change: { items: MapItem[]; places: Places } | undefined
} => {
  const counts =
    result.type === 'create' && typeof result.content === 'string'
      ? { added: lineCount(result.content), removed: 0 }
      : counted(result.structuredPatch)
  const sides = texts(result)
  const language = languageOf(path, sides?.after)

  if (!language || !sides) return { path, counts, change: undefined }

  const now = outline(sides.after, language)

  return {
    path,
    counts,
    change: { items: compared(outline(sides.before, language), now), places: placesOf(now) },
  }
}

// The file's entry with this change laid over it, moved to the end, as the
// file changed last.
const merged = (
  list: readonly MapFile[],
  path: string,
  counts: { added: number; removed: number },
  change: { items: MapItem[]; places: Places } | undefined,
  root: string | undefined,
): MapFile[] => {
  const before = list.find(file => file.path === path)
  const file: MapFile = {
    path,
    ...(root === undefined ? {} : { root }),
    added: (before?.added ?? 0) + counts.added,
    removed: (before?.removed ?? 0) + counts.removed,
    items: change
      ? laid(before?.items ?? [], change.items, change.places)
      : (before?.items ?? []),
  }

  return [...list.filter(one => one.path !== path), file].slice(-MAX_FILES)
}

// The change as the small model is shown it: the patch's lines, or a new
// file's text, cut to a length it reads quickly.
const changeText = (result: Written): string => {
  const lines: string[] = []

  for (const hunk of Array.isArray(result.structuredPatch) ? result.structuredPatch : []) {
    const hunkLines = (hunk as { lines?: unknown }).lines

    for (const line of Array.isArray(hunkLines) ? hunkLines : []) {
      if (typeof line === 'string') lines.push(line)
    }
  }

  const text =
    lines.length > 0
      ? lines.join('\n')
      : typeof result.content === 'string'
        ? result.content
        : ''

  return text.length > MAX_CHANGE ? `${text.slice(0, MAX_CHANGE)}\n…` : text
}

// The change as a unified diff's hunks, for the popup: the patch's, or a
// new file's lines, all added.
const hunks = (result: Written): string => {
  const out: string[] = []

  for (const hunk of Array.isArray(result.structuredPatch) ? result.structuredPatch : []) {
    const { oldStart, oldLines, newStart, newLines, lines } = hunk as Record<string, unknown>

    if (!Array.isArray(lines)) continue

    out.push(
      `@@ -${Number(oldStart)},${Number(oldLines)} +${Number(newStart)},${Number(newLines)} @@`,
      ...lines.filter((line): line is string => typeof line === 'string'),
    )
  }

  if (out.length === 0 && result.type === 'create' && typeof result.content === 'string') {
    const lines = result.content === '' ? [] : result.content.replace(/\n$/, '').split('\n')

    out.push(`@@ -0,0 +1,${lines.length} @@`, ...lines.map(line => `+${line}`))
  }

  return out.join('\n')
}

// The small model's work

// The JSON in a reply, which may come wrapped in a code fence or a line of
// prose.
const parsed = (text: string, open: string, close: string): unknown => {
  const start = text.indexOf(open)
  const end = text.lastIndexOf(close)

  if (start === -1 || end <= start) return undefined

  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return undefined
  }
}

const oneLine = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim()

  return line.length > MAX_WHY ? `${line.slice(0, MAX_WHY - 1)}…` : line
}

const WHY_ASK = `Claude has just changed a file in a code project. For each name listed below, write one plain line, at most 12 words, on what this change does to it and why, as far as the person's request shows. With no names listed, write one line for the change as a whole, under the key "*".

Reply with JSON alone, no prose, shaped like:
{"Order#tax": "adds 20% VAT so order totals include tax"}`

type Explaining = {
  path: string
  label: string
  // The items this change touched; none for a file the map doesn't outline.
  names: string[]
  // Your last few messages, the newest last.
  asked: string
  change: string
  // This call's place, and each item's latest call: a reply that arrives
  // after a newer change's is dropped.
  seq: number
  latest: ReadonlyMap<string, number>
}

// One line for each item the change touched, put on the map when it comes.
async function explain($: EngineInterface, ask: Explaining): Promise<void> {
  const reply = await $.model.complete({
    model: MODEL,
    prompt: `${WHY_ASK}

What the person asked, their latest message last:
${ask.asked === '' ? '(not known)' : ask.asked}

The file: ${ask.label}
The names: ${ask.names.length === 0 ? '(none)' : ask.names.join(', ')}

The change:
${ask.change}`,
    maxTokens: 600,
    effort: 'low',
  })

  if (!reply.isAnswered) return

  const data = parsed(reply.text, '{', '}')

  if (!data || typeof data !== 'object' || Array.isArray(data)) return

  const reasons = new Map<string, string>()

  for (const [name, why] of Object.entries(data)) {
    if (typeof why === 'string' && why.trim() !== '') reasons.set(name, oneLine(why))
  }

  const isLatest = (name: string) => ask.latest.get(`${ask.path}\n${name}`) === ask.seq
  const whole = reasons.get('*')

  await update($, files, list =>
    list.map(file => {
      if (file.path !== ask.path) return file

      return {
        ...file,
        ...(ask.names.length === 0 && whole !== undefined && isLatest('*')
          ? { why: whole }
          : {}),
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

const PLAN_ASK = `Below is a plan for changing code. List each source code file it will change, and in each file the classes, modules, methods and functions it will add, change or remove.

- Name a method with what holds it, as its language writes it: Ruby \`Order#total\` for an instance method and \`Order.build\` for a class method; JavaScript, TypeScript and Python \`Cart.add\`; Rust and Perl \`Parser::parse\`. A function outside any class is its name alone.
- Give each path as the plan writes it.
- Leave out files that are not code, and steps that only run commands.
- A file with nothing named in it gets an empty list.

Reply with JSON alone, no prose, shaped like:
[{"path": "lib/order.rb", "items": [{"name": "Order#tax", "kind": "added"}]}]

The plan:
`

const KINDS = ['added', 'changed', 'removed'] as const

// A plan read, by the model or from its Structure section, checked and
// capped before it is kept.
const checkedPlan = (data: unknown): PlanFile[] => {
  if (!Array.isArray(data)) return []

  return data
    .flatMap((entry: unknown): PlanFile[] => {
      const { path, items, why: purpose } = (entry ?? {}) as {
        path?: unknown
        items?: unknown
        why?: unknown
      }

      if (typeof path !== 'string' || path.trim() === '' || path.length > 500) return []

      const kept = (Array.isArray(items) ? items : []).flatMap((item: unknown): PlanItem[] => {
        const { name, kind, why } = (item ?? {}) as { name?: unknown; kind?: unknown; why?: unknown }

        if (typeof name !== 'string' || name.trim() === '' || name.length > 200) return []

        return [
          {
            name: name.trim(),
            kind: KINDS.find(one => one === kind) ?? 'changed',
            ...(typeof why === 'string' && why.trim() !== '' ? { why: oneLine(why) } : {}),
          },
        ]
      })

      return [
        {
          path: path.trim(),
          items: kept,
          ...(typeof purpose === 'string' && purpose.trim() !== '' ? { why: oneLine(purpose) } : {}),
        },
      ]
    })
    // One entry per path, and each name once in it.
    .reduce((files: PlanFile[], file) => {
      const same = files.find(one => one.path === file.path)
      const items = [...(same?.items ?? []), ...file.items].filter(
        (item, at, all) => all.findIndex(one => one.name === item.name) === at,
      )
      const why = same?.why ?? file.why

      return [
        ...files.filter(one => one !== same),
        { path: file.path, items: items.slice(0, MAX_ITEMS), ...(why === undefined ? {} : { why }) },
      ]
    }, [])
    .slice(0, MAX_FILES)
}

// What the model read in a plan.
const planned = (reply: string): PlanFile[] => checkedPlan(parsed(reply, '[', ']'))

// A plan's Structure section, which a CLAUDE.md can ask every plan to open
// with: a bullet for each file, its path in backticks, and under it a
// bullet for each thing, its mark and name in backticks, then its purpose.
//
//   - `lib/order.rb`: totals for an order
//     - `+ Order#tax`: adds VAT at 20%
//
// Its heading may be `## Structure`, `### Plan structure` or a bold
// `**Structure**` line, with a colon or not.
const STRUCTURE = /^(?:#{1,6}\s+(?:\w+\s+)?structure|\*\*(?:\w+\s+)?structure:?\*\*)\s*:?\s*$/i
const STRUCTURE_END = /^(#{1,6}\s|={3,}\s*$|-{3,}\s*$)/
const STRUCTURE_FILE = /^[-*]\s+`([^`]+)`\s*:?\s*(.*)$/
const STRUCTURE_ITEM = /^\s+[-*]\s+`([+~-])\s*([^`]+)`\s*:?\s*(.*)$/
const MARKED = { '+': 'added', '~': 'changed', '-': 'removed' } as const

const structured = (text: string): PlanFile[] => {
  const lines = text.split('\n')
  const start = lines.findIndex(line => STRUCTURE.test(line))

  if (start === -1) return []

  const found: { path: string; why: string; items: { name: string; kind: string; why: string }[] }[] =
    []

  for (const line of lines.slice(start + 1)) {
    if (STRUCTURE_END.test(line)) break

    const item = STRUCTURE_ITEM.exec(line)
    const last = found[found.length - 1]

    if (item && last) {
      last.items.push({
        name: item[2] ?? '',
        kind: MARKED[item[1] as keyof typeof MARKED],
        why: item[3] ?? '',
      })
      continue
    }

    const file = STRUCTURE_FILE.exec(line)

    if (file) found.push({ path: file[1] ?? '', why: file[2] ?? '', items: [] })
  }

  return checkedPlan(found)
}

type Reading = {
  text: string
  // Whether the small model may read a plan with no Structure section.
  mayAsk: boolean
  // False once a newer plan is approved: this one's reading is dropped.
  isLatest: () => boolean
}

// Reads an approved plan into the map: from its Structure section, or else
// by the small model. Says whether it found anything.
async function readPlan($: EngineInterface, reading: Reading): Promise<boolean> {
  let found = structured(reading.text)

  if (found.length === 0) {
    if (!reading.mayAsk) return false

    const reply = await $.model.complete({
      model: MODEL,
      prompt: `${PLAN_ASK}${reading.text.slice(0, MAX_PLAN)}`,
      maxTokens: 2000,
      effort: 'low',
    })

    if (!reply.isAnswered) return false

    found = planned(reply.text)
  }

  if (found.length === 0 || !reading.isLatest()) return false

  await update($, plan, () => found)

  return true
}

// Matching a plan to what was written

// `Order#tax`, `Order.tax` and `tax` name one method: the shorter name's
// parts end the longer's.
const partsOf = (name: string): string[] =>
  name.split(/::|[#.:]/).filter(part => part !== '')

const sameName = (a: string, b: string): boolean => {
  const [short, long] =
    partsOf(a).length <= partsOf(b).length
      ? [partsOf(a), partsOf(b)]
      : [partsOf(b), partsOf(a)]

  return (
    short.length > 0 &&
    short.every((part, i) => part === long[long.length - short.length + i])
  )
}

// A plan's path, often from the session's folder, against a written one,
// which is absolute. A path with a folder in it may also be from a folder
// below the session's; a bare name only from the session's own, or
// `order.rb` would match every `order.rb`.
const samePath = (written: string, wanted: string, cwd: string, home: string): boolean => {
  const path = wanted.replace(/^\.\//, '')

  if (path.startsWith('~/')) return written === `${home}${path.slice(1)}`
  if (path.startsWith('/')) return written === path

  return (
    written === `${cwd}/${path}` ||
    (path.includes('/') && written.startsWith(`${cwd}/`) && written.endsWith(`/${path}`))
  )
}

// Drawing

// Claude's own files, not the code it writes for you: anything under
// ~/.claude (plans, memory, settings), and its scratchpad and other work in
// the temporary folders (/tmp, and macOS's /var/folders), unless the
// session itself is there.
const TEMPORARY = /^(?:\/private)?\/(?:tmp|var\/folders)\//

const isClaudesOwn = (path: string, cwd: string, home: string): boolean =>
  path.includes('/.claude/plans/') ||
  (home !== '' && path.startsWith(`${home}/.claude/`)) ||
  (TEMPORARY.test(path) && !(cwd !== '' && path.startsWith(`${cwd}/`)))

// A path as you would type it from the session's folder.
const shown = (path: string, cwd: string, home: string): string => {
  if (cwd && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1)
  if (home && path.startsWith(`${home}/`)) return `~${path.slice(home.length)}`

  return path
}

// A file's path as the pane and popup show it: from the session's folder;
// else from the top of its repository, named first when it is another
// repository than the session's; else from your home.
const labelOf = (path: string, root: string | undefined, cwd: string, home: string): string => {
  if (cwd && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1)

  if (root && path.startsWith(`${root}/`)) {
    const inside = path.slice(root.length + 1)
    const isSessions = cwd === root || cwd.startsWith(`${root}/`)

    return isSessions ? inside : `${root.slice(root.lastIndexOf('/') + 1)}/${inside}`
  }

  return shown(path, cwd, home)
}

const MARK = { added: '+', changed: '~', removed: '-' } as const

// Colours
//
// Each set in the plugin's options; these are the defaults, from Nord. A
// colour is a hex code, a name such as "green", or ansi256(N). Under tmux,
// Claude Code draws with 256 colours, so a hex code becomes the nearest of
// them; for the exact colour, set your terminal's palette entry N to it and
// use ansi256(N).
const COLOURS = {
  // `+`, the lines added, a diff's added lines: Nord green.
  added: '#a3be8c',
  // `-`, the lines removed, a diff's removed lines: Nord red.
  removed: '#bf616a',
  // `~`, and the pointer on the file the pane's keys are on: Nord yellow.
  changed: '#ebcb8b',
  // What is there to read only if you want to: each change's line, planned
  // rows, counts, line numbers, hints. Nord grey10.
  quiet: '#616d85',
  // Behind the file the pane's keys are on: 3% of Nord yellow over Nord's
  // background, as the tint behind tool rows.
  picked: '#343942',
  // Behind the whole pane: nothing, so your terminal's own background shows
  // through, as behind the transcript. Left out, Claude Code paints the
  // docked pane its own grey.
  background: 'transparent',
}

type Colours = typeof COLOURS

const COLOUR = /^(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3}|[a-zA-Z]+|ansi256\(\d{1,3}\))$/

// Under tmux, the nearest of the 256 colours to the default tint is a light
// grey: there, left at its default, it is the grey Claude Code puts behind
// your messages instead.
const PICKED_UNDER_TMUX = 'ansi256(237)'

// A value that is not a colour falls back to the default, so a typo never
// leaves the map undrawn.
const coloursOf = (options: Readonly<Record<string, unknown>>, isTmux: boolean): Colours => {
  const pick = (key: keyof Colours): string => {
    const value = options[key]

    return typeof value === 'string' && COLOUR.test(value.trim()) ? value.trim() : COLOURS[key]
  }
  const chosen = Object.fromEntries(
    (Object.keys(COLOURS) as (keyof Colours)[]).map(key => [key, pick(key)]),
  ) as Colours

  return isTmux && chosen.picked === COLOURS.picked ? { ...chosen, picked: PICKED_UNDER_TMUX } : chosen
}

// The key you give a pane the keys with, at the prompt: the first your
// ~/.claude/keybindings.json binds to it, else Claude Code's own.
async function focusKeyOf($: EngineInterface, home: string): Promise<string> {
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

const NAMED: Record<string, number> = {
  black: 30,
  red: 31,
  green: 32,
  yellow: 33,
  blue: 34,
  magenta: 35,
  cyan: 36,
  white: 37,
  gray: 90,
  grey: 90,
}

// A colour as the terminal's escape for text in it, for the popup.
const sgrOf = (colour: string): string => {
  const ansi = /^ansi256\((\d{1,3})\)$/.exec(colour)

  if (ansi) return `38;5;${ansi[1]}`

  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(colour)?.[1]

  if (hex) {
    const full = hex.length === 3 ? [...hex].map(digit => `${digit}${digit}`).join('') : hex
    const [r, g, b] = [0, 2, 4].map(at => parseInt(full.slice(at, at + 2), 16))

    return `38;2;${r};${g};${b}`
  }

  return String(NAMED[colour.toLowerCase()] ?? 39)
}

// Each row's `path` is its file's key: the file's path, or for a planned
// file the plan's.
type Row =
  | {
      type: 'file'
      key: string
      path: string
      label: string
      // Absent for a file the plan names and nothing has written yet, which
      // has the plan's entry instead.
      file?: MapFile
      plan?: PlanFile
      isOpen: boolean
      count: number
    }
  | { type: 'item'; key: string; path: string; item: MapItem }
  | { type: 'why'; key: string; path: string; text: string }
  | { type: 'planned'; key: string; path: string; item: PlanItem }

// The pane opens the files it is given, or else the file changed last; the
// popup opens every file.
const rowsOf = (
  list: readonly MapFile[],
  plans: readonly PlanFile[],
  cwd: string,
  home: string,
  isAllOpen: boolean,
  opened?: ReadonlySet<string>,
): Row[] => {
  const newest = list[list.length - 1]?.path
  const isOpen = (path: string) => isAllOpen || (opened === undefined ? path === newest : opened.has(path))
  const rows: Row[] = []

  // Planned files nothing has written yet, at the top: still to come.
  for (const want of plans) {
    if (list.some(file => samePath(file.path, want.path, cwd, home))) continue

    const open = isOpen(want.path)

    rows.push({
      type: 'file',
      key: want.path,
      path: want.path,
      label: want.path,
      plan: want,
      isOpen: open,
      count: want.items.length,
    })

    if (open) {
      for (const item of want.items) {
        rows.push({ type: 'planned', key: `${want.path} ${item.name}`, path: want.path, item })
      }
    }
  }

  // Written files, the last changed at the bottom and open.
  for (const file of list) {
    const want = plans.find(one => samePath(file.path, one.path, cwd, home))
    const waiting = (want?.items ?? []).filter(
      item => !file.items.some(done => sameName(done.name, item.name)),
    )
    const open = isOpen(file.path)
    const path = file.path

    rows.push({
      type: 'file',
      key: path,
      path,
      label: labelOf(path, file.root, cwd, home),
      file,
      isOpen: open,
      count: file.items.length + waiting.length,
    })

    if (!open) continue

    if (file.why !== undefined && file.items.length === 0) {
      rows.push({ type: 'why', key: `${path} why`, path, text: file.why })
    }

    for (const item of file.items) {
      rows.push({ type: 'item', key: `${path} ${item.name}`, path, item })

      if (item.why !== undefined) {
        rows.push({ type: 'why', key: `${path} ${item.name} why`, path, text: item.why })
      }
    }

    for (const item of waiting) {
      rows.push({ type: 'planned', key: `${path} ${item.name} planned`, path, item })
    }
  }

  return rows
}

// The map as text: what /walkthrough hands Claude, and /code-map shows
// outside tmux.
const listing = (
  list: readonly MapFile[],
  plans: readonly PlanFile[],
  cwd: string,
  home: string,
  empty: string,
): string => {
  if (list.length === 0 && plans.length === 0) return empty

  const lines = ['The code map, the file changed first at the top:', '']

  for (const file of list) {
    const why = file.why === undefined ? '' : `: ${file.why}`

    lines.push(`${shown(file.path, cwd, home)} (+${file.added} −${file.removed})${why}`)

    for (const item of file.items) {
      const line = item.line === undefined ? '' : ` (line ${item.line})`
      const itemWhy = item.why === undefined ? '' : `: ${item.why}`

      lines.push(`  ${MARK[item.kind]} ${item.name}${line}${itemWhy}`)
    }
  }

  // What the last plan you approved has still to write.
  const waiting: string[] = []
  let label = ''

  for (const row of rowsOf(list, plans, cwd, home, true)) {
    if (row.type === 'file') {
      label = row.label
    } else if (row.type === 'planned') {
      const why = row.item.why === undefined ? '' : `: ${row.item.why}`

      waiting.push(`  ${MARK[row.item.kind]} ${row.item.name} in ${label}${why}`)
    }
  }

  if (waiting.length > 0) {
    lines.push('', 'Planned, not written yet:', ...waiting)
  }

  return lines.join('\n')
}

// The popup
//
// Under tmux, the map is also kept in files a popup reads, in a folder for
// the tmux pane Claude Code runs in: `list`, a line for each row; `start`,
// the row of the file changed last; and each file's changes this session,
// as a diff. `bin/code-map-view` shows them with fzf.

type Where = {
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
  // Each file's diff this session, kept here too, so the pane shows it
  // outside tmux.
  diffs: Map<string, string>
  // What the pane browses: the row highlighted, by its key and its file's,
  // absent for the file changed last; the files l opened while the pane has
  // the keys; the files h closed, the file changed last among them, which
  // stay closed until l; whether the highlighted row's code shows beside
  // the list, and from which line.
  cursor?: { path: string; key: string }
  opened: Set<string>
  shut: Set<string>
  // The key that gives the pane the keys from the prompt, as you bound it.
  focusKey: string
  isCodeShown: boolean
  codeTop: number
  // The list as last drawn while browsing: its first row the highlight
  // stops on, by its place among those rows, and the rows it had room for;
  // the slot the pane's focus ring is on, as far as the map knows, absent
  // off the rows; and whether the pane had the keys.
  first?: number
  listRoom: number
  ring?: number
  isFocused: boolean
  // Each file's diff as last built, until the file or the turn changes;
  // and its whole diff, every line of it in it, for a method's code.
  views: Map<string, DiffView>
  wholes: Map<string, Whole | null>
  // Each folder's repository, as found: null for none.
  roots: Map<string, string | null>
  // The map's colours, from the options.
  colours: Colours
  // The walkthrough tool's name, as registered; whether the code is to
  // start at the lines a step points at, when next drawn; and whether n
  // has asked for the next step, which comes with the tool's next call.
  walkTool?: string
  isSeeking: boolean
  isNextAsked: boolean
}

// A file's diff as the pane and the popup show it: its lines from the
// first hunk, and where they came from when not this session's own.
type DiffView = {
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
type Whole = { mark: ' ' | '+' | '-'; text: string; line: number }[]

// What shows beside the list for the highlighted row: lines of a diff or
// of code, a line saying where they came from, or why there are none.
// Each line's number in the file now, where it has one, for pointing at:
// shown beside a method's lines, not beside a file's diff.
type CodeLine = { number?: string; line?: number; text: string; colour?: 'added' | 'removed' | 'quiet' }
type CodeView = { lines: CodeLine[]; note?: string; empty?: string }

// A file with nothing to diff from: no copy, as for one changed before
// the map kept them, and no git record, as for an ignored file.
const NO_RECORD =
  "No diff to show: this session changed the file before the map kept a copy of it, and git doesn't track it."

// The lines of a diff from its first hunk on.
const hunksOf = (text: string): string[] => {
  const at = text.search(/^@@/m)

  return at === -1 ? [] : text.slice(at).replace(/\n$/, '').split('\n')
}

// A diff's lines added and removed.
const countsOf = (lines: readonly string[]): { added: number; removed: number } => ({
  added: lines.filter(line => line.startsWith('+')).length,
  removed: lines.filter(line => line.startsWith('-')).length,
})

// The copy of a file as it was before this session first changed it.
const beforeName = (path: string): string => diffName(path).replace(/\.diff$/, '.before')

// Where the map keeps its files.
const cacheOf = (home: string): string => `${home}/.cache/cc-code-map`

// A tmux pane's folder.
const seated = (where: Where, pane: string | undefined): void => {
  where.pane = pane
  where.paneDir =
    pane === undefined || where.home === '' ? undefined : `${cacheOf(where.home)}/${pane.replace(/^%/, '')}`
}

// Points the pane's folder at this session: you typed to it there, so its
// map is the one the popup shows. Not taken back from another unless asked
// so: a session parked behind another, or reloaded, leaves it be.
async function pointed($: EngineInterface, where: Where, isClaimed: boolean): Promise<void> {
  if (where.paneDir === undefined || where.session === '') return

  const at = `${where.paneDir}/owner`

  if (!isClaimed && String(await $.fs.read(at).catch(() => '')).trim() !== '') return

  await $.fs.write(at, `${where.session}\n`)
}

// The tmux pane you are typing in, for a background session: tmux answers
// for the client used last, which is yours as you type.
async function paneTypedIn($: EngineInterface): Promise<string | undefined> {
  const ran = await $.process
    .run(['tmux', 'display-message', '-p', '#{pane_id}'], { timeoutMs: TMUX_MS })
    .catch(() => undefined)
  const pane = ran?.exitCode === 0 ? ran.stdout.trim() : ''

  return /^%\d+$/.test(pane) ? pane : undefined
}

// The popup folder's writes, one at a time, in order. One that fails goes
// to the debug log, and the next still runs.
function queued(
  $: EngineInterface,
  where: Where,
  what: string,
  work: () => Promise<unknown>,
): Promise<unknown> {
  where.queue = where.queue.then(work).catch(error => logged($, what, error))

  return where.queue
}

// A file's diff, named for its path by two 32-bit hashes, so two paths
// sharing a name is not a worry.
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

// Tabs part a line's fields, so no field may hold one.
const field = (text: string): string => text.replace(/[\t\r\n]+/g, ' ')

// The popup list's text in the map's colours.
const sgr = (colours: Colours) => {
  const paint = (colour: string) => (text: string) => `\x1b[${sgrOf(colour)}m${text}\x1b[39m`

  return {
    bold: (text: string) => `\x1b[1m${text}\x1b[22m`,
    dim: paint(colours.quiet),
    added: paint(colours.added),
    changed: paint(colours.changed),
    removed: paint(colours.removed),
  }
}

type Line = {
  shown: string
  // A written file, a thing in it, one removed; a planned file, or a thing
  // planned in a file.
  kind: 'file' | 'item' | 'removed' | 'plan' | 'planned'
  path: string
  line: number
  // A method's last line, so the popup shows it and no more.
  end?: number
  name: string
  why: string
}

// The popup's lines, every file open. Each line's fields, by tab, which
// bin/code-map-view reads by number, so the two change together: 1 what is
// shown, 2 its kind, 3 the file's path, 4 a line in it, 5 the file's diff,
// 6 its name, 7 its one line, 8 a method's last line.
const popupList = (
  list: readonly MapFile[],
  plans: readonly PlanFile[],
  cwd: string,
  home: string,
  colours: Colours,
): { text: string; start: number } => {
  const SGR = sgr(colours)
  const lines: Line[] = []
  let start = 1
  let path = ''
  let first = 1

  for (const row of rowsOf(list, plans, cwd, home, true)) {
    const last = lines[lines.length - 1]

    if (row.type === 'why') {
      if (last) {
        last.why = field(row.text)
        last.shown = `${last.shown}  ${SGR.dim(last.why)}`
      }
    } else if (row.type === 'file') {
      path = row.file?.path ?? row.key
      first = row.file?.items.find(item => item.line !== undefined)?.line ?? 1

      const label = field(row.label)

      if (row.file === undefined) {
        lines.push({
          shown: SGR.dim(`${label}  ${row.count} planned`),
          kind: 'plan',
          path,
          line: 1,
          name: label,
          why: field(row.plan?.why ?? ''),
        })
      } else {
        start = lines.length + 1
        lines.push({
          shown: `${SGR.bold(label)}  ${SGR.added(`+${row.file.added}`)} ${SGR.removed(`−${row.file.removed}`)}`,
          kind: 'file',
          path,
          line: first,
          name: label,
          why: '',
        })
      }
    } else if (row.type === 'planned') {
      const name = field(row.item.name)

      lines.push({
        shown: SGR.dim(`  · ${name}  planned`),
        kind: 'planned',
        path,
        line: first,
        name,
        why: field(row.item.why ?? ''),
      })
    } else {
      const { item } = row
      const name = field(item.name)
      const at = item.line === undefined ? '' : SGR.dim(` ${item.line}`)

      lines.push({
        shown: `  ${SGR[item.kind](MARK[item.kind])} ${item.kind === 'removed' ? SGR.dim(name) : name}${at}`,
        kind: item.kind === 'removed' ? 'removed' : 'item',
        path,
        line: item.line ?? first,
        ...(item.end === undefined ? {} : { end: item.end }),
        name,
        why: '',
      })
    }
  }

  const text = lines
    .map(one =>
      [
        one.shown,
        one.kind,
        field(one.path),
        String(one.line),
        diffName(one.path),
        one.name,
        one.why,
        one.end === undefined ? '' : String(one.end),
      ].join('\t'),
    )
    .join('\n')

  return { text: text === '' ? '' : `${text}\n`, start }
}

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

    await $.fs.write(`${dir}/list`, text)
    await $.fs.write(`${dir}/start`, `${start}\n`)
    await $.fs.write(`${dir}/colours`, colours)
    // The map itself, read back when the session starts again, as by
    // --continue: plugin state ends with the process, and what it keeps
    // with the transcript is capped at 100,000 characters a value, which a
    // long session's map can pass.
    const map: SavedMap = { files: list, plan: plans, closed: await read($, closed), walk: await read($, walk) }

    await $.fs.write(`${dir}/${MAP_FILE}`, `${JSON.stringify(map)}\n`)
  })
}

// The map as savedList keeps it in the session's folder.
type SavedMap = { files: MapFile[]; plan: PlanFile[]; closed: boolean; walk?: Walk }

const MAP_FILE = 'map.json'

// A session started again, by --continue or --resume, with no map held:
// the map as it last saved it, if it did. Says whether it found files.
async function restored($: EngineInterface, where: Where): Promise<boolean> {
  const dir = where.dir

  if (dir === undefined || (await read($, files)).length > 0) return false

  let saved: Partial<SavedMap>

  try {
    saved = JSON.parse(String(await $.fs.read(`${dir}/${MAP_FILE}`)))
  } catch {
    // None saved, or not whole: the map starts empty.
    return false
  }

  const isShaped = (one: unknown): boolean =>
    typeof one === 'object' &&
    one !== null &&
    typeof (one as { path?: unknown }).path === 'string' &&
    Array.isArray((one as { items?: unknown }).items)
  const list = Array.isArray(saved.files) ? saved.files.filter(isShaped) : []
  const plans = Array.isArray(saved.plan) ? saved.plan.filter(isShaped) : []

  if (plans.length > 0 && (await read($, plan)).length === 0) await update($, plan, () => plans)
  if (saved.closed === true) await update($, closed, () => true)
  if (list.length > 0) await update($, files, () => list)

  // A walkthrough under way: on the step it was on.
  const walked = walkOf(saved.walk)

  if (list.length > 0 && isWalkOn(walked)) await update($, walk, () => walked)

  return list.length > 0
}

// A walk as map.json kept it, checked: none, if any of it is not whole.
const walkOf = (saved: unknown): Walk => {
  if (typeof saved !== 'object' || saved === null) return NO_WALK

  const { steps, at, lines, walked } = saved as Partial<Record<keyof Walk, unknown>>
  const isStep = (step: unknown): step is WalkStep =>
    typeof step === 'object' &&
    step !== null &&
    typeof (step as WalkStep).title === 'string' &&
    ['string', 'undefined'].includes(typeof (step as WalkStep).path) &&
    ['string', 'undefined'].includes(typeof (step as WalkStep).name)
  const isRange = (range: unknown): range is [number, number] =>
    Array.isArray(range) && range.length === 2 && range.every(Number.isInteger)

  if (
    !Array.isArray(steps) ||
    !steps.every(isStep) ||
    !Number.isInteger(at) ||
    !Array.isArray(lines) ||
    !lines.every(isRange) ||
    !Array.isArray(walked) ||
    !walked.every(Number.isInteger)
  ) {
    return NO_WALK
  }

  return { steps, at: at as number, lines, walked: walked as number[] }
}

// Hides the pane, or lets it show again, kept with the map.
async function hidden($: EngineInterface, where: Where, isHidden: boolean): Promise<void> {
  await update($, closed, () => isHidden)
  void savedList($, where)
}

// Adds a change to its file's diff, which starts again for a file new to
// the map: one a session before left there is not this one's.
async function savedDiff(
  $: EngineInterface,
  where: Where,
  path: string,
  isNew: boolean,
  change: string,
): Promise<void> {
  const dir = where.dir

  if (change === '') return

  await queued($, where, 'writing a diff', async () => {
    const at = `${dir}/${diffName(path)}`
    const label = shown(path, where.cwd, where.home)
    const top = `--- a/${label}\n+++ b/${label}\n`
    const held = where.diffs.get(path)
    const before = isNew
      ? top
      : (held ?? (dir === undefined ? top : String(await $.fs.read(at).catch(() => top))))
    let text = `${before}${change}\n`

    // Too long: the oldest hunks go, or, inside one hunk too long to keep
    // whole, its oldest lines, under a header that says so.
    if (text.length > MAX_DIFF) {
      const from = text.length - MAX_DIFF
      const hunk = text.indexOf('\n@@', from)
      const line = text.indexOf('\n', from)
      // A line longer than the most kept is cut, not kept whole.
      const kept =
        hunk !== -1
          ? text.slice(hunk + 1)
          : `@@ earlier lines left out @@\n${line === -1 || line === text.length - 1 ? text.slice(from) : text.slice(line + 1)}`

      text = `${top}${kept}`
    }

    where.diffs.set(path, text)
    where.views.delete(path)
    where.wholes.delete(path)

    if (dir !== undefined) await $.fs.write(at, text)
  })
}

// A file's diff as shown, built once until the file or the turn changes.
async function diffOf($: EngineInterface, where: Where, path: string): Promise<DiffView> {
  const known = where.views.get(path)

  if (known !== undefined) return known

  const view = await builtDiff($, where, path)

  where.views.set(path, view)

  return view
}

// All this session did to a file, in one diff: from the file as it was
// before this session first changed it to the file now, so a change made
// any way, Bash too, is in it. Without that copy, as for a session that
// began before the map kept one, git's changes not yet committed; then
// the changes the map kept one by one; then the file's last commit. Each
// of those with a line saying which.
async function builtDiff($: EngineInterface, where: Where, path: string): Promise<DiffView> {
  const before = where.dir === undefined ? undefined : `${where.dir}/${beforeName(path)}`

  if (before !== undefined && (await $.fs.exists(before).catch(() => false))) {
    const now = (await $.fs.exists(path).catch(() => false)) ? path : '/dev/null'
    const ran = await $.process.run(['diff', '-u', before, now]).catch(() => undefined)

    // 0: the same; 1: they differ; 2: trouble.
    if (ran !== undefined && ran.exitCode <= 1) return { lines: hunksOf(ran.stdout), source: 'session' }
  }

  const uncommitted = await gitDiffOf($, path, 'uncommitted')

  if (uncommitted.lines.length > 0) return uncommitted

  const text =
    where.diffs.get(path) ??
    (where.dir === undefined
      ? ''
      : String(await $.fs.read(`${where.dir}/${diffName(path)}`).catch(() => '')))

  if (text !== '') {
    return {
      lines: text.replace(/\n$/, '').split('\n').slice(2),
      note: 'The changes the map kept, one by one:',
      source: 'kept',
    }
  }

  return gitDiffOf($, path, 'commit')
}

// The file as it was before this session first changed it, kept once: a
// new file, empty. A copy there already, from earlier in the session, is
// the older and stays.
async function keptBefore($: EngineInterface, where: Where, path: string, result: Written): Promise<void> {
  const dir = where.dir
  const text =
    typeof result.originalFile === 'string' ? result.originalFile : result.type === 'create' ? '' : undefined

  if (dir === undefined || text === undefined) return

  await queued($, where, 'keeping a file as it was', async () => {
    const at = `${dir}/${beforeName(path)}`

    if (!(await $.fs.exists(at).catch(() => true))) await $.fs.write(at, text)
  })
}

// A file's lines added and removed, from its diff as shown, where that is
// all of this session's change to it: so the two agree.
async function recounted($: EngineInterface, where: Where, path: string): Promise<void> {
  where.views.delete(path)
  where.wholes.delete(path)

  const view = await diffOf($, where, path)

  if (view.source !== 'session' && view.source !== 'uncommitted') return

  const counts = countsOf(view.lines)

  await update($, files, list => list.map(file => (file.path === path ? { ...file, ...counts } : file)))
}

// The name a file's diff had before: one 32-bit hash of its path, a name
// two paths could share.
const oldDiffName = (path: string): string => {
  let hash = 5381

  for (let at = 0; at < path.length; at += 1) {
    hash = ((hash * 33) ^ path.charCodeAt(at)) >>> 0
  }

  return `${hash.toString(16)}.diff`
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

// Git's diff for a file: its changes not yet committed, or its last
// commit's. Hunks alone, and a line saying which.
async function gitDiffOf(
  $: EngineInterface,
  path: string,
  which: 'uncommitted' | 'commit',
): Promise<DiffView> {
  const folder = path.slice(0, path.lastIndexOf('/'))
  const git = (argv: string[]) =>
    $.process
      .run(['git', '-C', folder, ...argv])
      .then(ran => (ran.exitCode === 0 ? ran.stdout : ''), () => '')

  if (which === 'uncommitted') {
    const lines = hunksOf(await git(['diff', 'HEAD', '--', path]))

    return lines.length > 0
      ? { lines, note: "Git's changes not yet committed:", source: 'uncommitted' }
      : { lines: [], source: 'none' }
  }

  const last = await git(['log', '-1', '-p', '--format=%h %s', '--', path])
  const lines = hunksOf(last)

  return lines.length > 0
    ? { lines, note: `No changes now. Its last commit, ${last.split('\n')[0]}:`, source: 'commit' }
    : { lines: [], source: 'none' }
}

// A file's whole diff, built once until the file or the turn changes.
async function wholeOf($: EngineInterface, where: Where, path: string): Promise<Whole | null> {
  const known = where.wholes.get(path)

  if (known !== undefined) return known

  const whole = await builtWhole($, where, path)

  where.wholes.set(path, whole)

  return whole
}

// All this session did to a file, with every line of the file in it, as
// the popup reads it for a method: from the file as it was before this
// session first changed it, else git's changes not yet committed. Null
// where neither has a change, or it is too long to read whole.
async function builtWhole($: EngineInterface, where: Where, path: string): Promise<Whole | null> {
  const before = where.dir === undefined ? undefined : `${where.dir}/${beforeName(path)}`
  const isKept = before !== undefined && (await $.fs.exists(before).catch(() => false))
  const now = (await $.fs.exists(path).catch(() => false)) ? path : '/dev/null'
  const ran = await $.process
    .run(
      isKept
        ? ['diff', '-U1000000', before, now]
        : ['git', '-C', path.slice(0, path.lastIndexOf('/')), 'diff', '-U1000000', 'HEAD', '--', path],
    )
    .catch(() => undefined)

  // diff: 0, the same; 1, they differ; 2, trouble. git: 0.
  if (ran === undefined || ran.exitCode > (isKept ? 1 : 0) || ran.isStdoutTruncated) return null

  const whole: Whole = []
  let line = 0

  for (const text of hunksOf(ran.stdout)) {
    const at = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(text)

    if (at) {
      line = Number(at[1]) - 1
    } else if (text.startsWith('-')) {
      whole.push({ mark: '-', text: text.slice(1), line: line + 1 })
    } else if (text.startsWith('+') || text.startsWith(' ')) {
      line += 1
      whole.push({ mark: text[0] === '+' ? '+' : ' ', text: text.slice(1), line })
    }
  }

  return whole.length > 0 ? whole : null
}

// A line number as the popup prints it: five wide.
const numbered = (line: number): string => String(line).padStart(5)

// A diff's lines numbered as in the file now, from each hunk's header: a
// line removed takes the number of the line it was just above, as in a
// method's code; a header, none.
const diffNumbered = (lines: readonly string[]): (number | undefined)[] => {
  let next: number | undefined

  return lines.map(text => {
    const header = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(text)

    if (header !== null) {
      next = Number(header[1])

      return undefined
    }

    if (next === undefined || text.startsWith('\\')) return undefined
    if (text.startsWith('-')) return next

    next += 1

    return next - 1
  })
}

// What shows beside the list for the highlighted row. A file, or a thing
// removed from it: its diff this session. A method: its code, from its
// first line to its last, with what this session did to it marked, lines
// added green and lines removed red where they were. Planned: not yet.
async function codeFor($: EngineInterface, where: Where, row: Row): Promise<CodeView> {
  if (row.type === 'planned' || (row.type === 'file' && row.file === undefined)) {
    const why = row.type === 'planned' ? row.item.why : row.plan?.why

    return { lines: [], empty: why === undefined ? 'Planned: not written yet.' : `Planned: not written yet. ${why}` }
  }

  const item = row.type === 'item' ? row.item : undefined

  if (item === undefined || item.kind === 'removed' || item.line === undefined) {
    const diff = await diffOf($, where, row.path)
    const lines = diffNumbered(diff.lines)

    return {
      lines: diff.lines.map((text, at) => ({
        text,
        line: lines[at],
        colour: text.startsWith('+')
          ? 'added'
          : text.startsWith('-')
            ? 'removed'
            : text.startsWith('@@')
              ? 'quiet'
              : undefined,
      })),
      note: diff.note,
      empty: diff.source === 'none' ? NO_RECORD : 'No changes to this file.',
    }
  }

  const from = Math.max(item.line, 1)
  const inside = (line: number) => line >= from && (item.end === undefined || line <= item.end)
  const whole = await wholeOf($, where, row.path)
  const marked = (whole ?? []).filter(one => inside(one.line))

  if (marked.length > 0) {
    return {
      lines: marked.map(one => ({
        number: one.mark === '-' ? '     ' : numbered(one.line),
        line: one.line,
        text: `${one.mark}${one.text}`,
        colour: one.mark === '+' ? 'added' : one.mark === '-' ? 'removed' : undefined,
      })),
    }
  }

  // Nothing this session marked in it: its code as it stands.
  const text = await $.fs.read(row.path).then(String, () => undefined)

  if (text === undefined) return { lines: [], empty: 'The file is gone.' }

  return {
    lines: text
      .split('\n')
      .slice(from - 1, item.end)
      .map((code, at) => ({ number: numbered(from + at), line: from + at, text: ` ${code}` })),
  }
}

// The pane's rows for the file changed last, from its name to the last
// row, then the rule and the keys' row.
const rowsWanted = (rows: readonly Row[]): number => {
  const newest = rows.map(row => row.type === 'file' && row.file !== undefined).lastIndexOf(true)
  const needed = (newest === -1 ? rows.length : rows.length - newest) + 2

  return Math.min(Math.max(needed, ROWS), MAX_ROWS)
}

// The session's diffs, for /walkthrough, so Claude goes through what was
// written, not what it recalls: in map order, each and all cut to a
// length, the newest kept first when they don't all fit; under tmux, where
// the popup keeps them.
async function diffsFor($: EngineInterface, where: Where, list: readonly MapFile[]): Promise<string> {
  const parts: string[] = []
  let left = MAX_WALKTHROUGH_DIFFS

  for (const file of [...list].reverse()) {
    if (left <= 0) break

    const view = await diffOf($, where, file.path)
    const body = view.source === 'commit' || view.source === 'none' ? '' : view.lines.join('\n').trim()

    if (body === '') continue

    const cut = body.length > Math.min(MAX_WALKTHROUGH_DIFF, left)
    const kept = body.slice(0, Math.min(MAX_WALKTHROUGH_DIFF, left))

    parts.unshift(`${shown(file.path, where.cwd, where.home)}:\n\`\`\`diff\n${kept}${cut ? '\n…' : ''}\n\`\`\``)
    left -= kept.length
  }

  return parts.length === 0 ? '' : `\n\nThe changes, as diffs, in the same order:\n\n${parts.join('\n\n')}`
}

// The map's folders, kept tidy at the start of a session: diffs untouched
// for 30 days go from a pane's folder, as left by the map before sessions
// had their own; and a session's files untouched for 30 days, then any
// session folder left empty. A pane's list and owner stay: its session may
// only be idle.
async function tidied($: EngineInterface, where: Where): Promise<void> {
  if (where.home === '') return

  const cache = cacheOf(where.home)

  await $.process.run([
    'find',
    cache,
    '-mindepth',
    '2',
    '-maxdepth',
    '2',
    '-type',
    'f',
    '-name',
    '*.diff',
    '-mtime',
    '+30',
    '-delete',
  ])
  await $.process.run(['find', `${cache}/sessions`, '-mindepth', '2', '-maxdepth', '2', '-type', 'f', '-mtime', '+30', '-delete'])
  await $.process.run(['find', `${cache}/sessions`, '-mindepth', '1', '-maxdepth', '1', '-type', 'd', '-empty', '-delete'])
}

// A file as its repository's last commit holds it: where this session has
// no copy of its own, the start git's diff is from. None outside a
// repository, or for a file the commit lacks.
async function headOf($: EngineInterface, path: string): Promise<string | undefined> {
  const at = path.lastIndexOf('/')
  const ran = await $.process
    .run(['git', '-C', path.slice(0, at), 'show', `HEAD:./${path.slice(at + 1)}`])
    .catch(() => undefined)

  return ran !== undefined && ran.exitCode === 0 && !ran.isStdoutTruncated ? ran.stdout : undefined
}

// After a turn, the map as the files now stand, Bash's changes too: each
// file's diff built again and its counts from it; each thing in it where
// it now is; and what changed in it read again from where its diff starts,
// so the list and the diff agree: this session's copy of the file, or,
// for git's diff, its last commit. Each thing keeps its line.
async function refreshed($: EngineInterface, where: Where): Promise<void> {
  where.views.clear()
  where.wholes.clear()

  const list = await read($, files)
  // By path: the file as read, and as read again.
  const fresh = new Map<string, { was: string; now: MapFile }>()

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

    fresh.set(file.path, { was: JSON.stringify(file), now: { ...file, ...counts, items } })
  }

  // A file changed again meanwhile is newer than this reading: it stays.
  await update($, files, current =>
    current.map(file => {
      const seen = fresh.get(file.path)

      return seen !== undefined && seen.was === JSON.stringify(file) ? seen.now : file
    }),
  )
}

// The repository a file is in: the nearest folder above it holding .git,
// below your home. Remembered by folder, so each is looked at once.
async function rootOf($: EngineInterface, where: Where, path: string): Promise<string | undefined> {
  const walked: string[] = []
  let dir = path.slice(0, path.lastIndexOf('/'))
  let root: string | null = null

  while (dir !== '' && dir !== where.home) {
    const known = where.roots.get(dir)

    if (known !== undefined) {
      root = known
      break
    }

    walked.push(dir)

    if (await $.fs.exists(`${dir}/.git`).catch(() => false)) {
      root = dir
      break
    }

    dir = dir.slice(0, dir.lastIndexOf('/'))
  }

  for (const one of walked) where.roots.set(one, root)

  return root ?? undefined
}

// What went wrong in the map's own work, to the debug log alone: the map is
// only a view, so it never stops Claude or fills the transcript.
function logged($: EngineInterface, what: string, error: unknown): void {
  $.ui.log(`${what}: ${error instanceof Error ? error.message : String(error)}`, { to: 'debug' })
}

// The pane's rows: room for the code while it shows, else for the file
// browsed or changed last.
async function paneRows($: EngineInterface, where: Where): Promise<number> {
  if (where.isCodeShown) return MAX_ROWS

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
    where.cursor = undefined
    where.codeTop = 0
  }

  await $.ui.open({ id: PANE, title: TITLE, backgroundColor: where.colours.background, rows: await paneRows($, where) })
}

// The pane's list as browsed: its rows; the rows the highlight stops on,
// every row, as a change's line heads its code instead, by their place
// among the rows; and the
// highlighted one, by its place among those. Which files are open: see
// paneView.
type PaneView = { rows: Row[]; stops: number[]; at: number }

async function paneView($: EngineInterface, where: Where, isBrowsing: boolean): Promise<PaneView> {
  const list = await read($, files)
  const plans = await read($, plan)
  const w = await read($, walk)
  // The file of the step a walkthrough is on.
  const walkPath = isWalkOn(w) ? w.steps[w.at]?.path : undefined
  // The file changed last, or with none, the last a plan names.
  const heads = rowsOf(list, plans, where.cwd, where.home, false, new Set()).filter(row => row.type === 'file')
  const newest = (heads.filter(row => row.type === 'file' && row.file !== undefined).pop() ?? heads.pop())?.key

  // Its file gone, as when a plan is replaced: back to the file changed last.
  if (where.cursor !== undefined && !heads.some(row => row.key === where.cursor?.path)) where.cursor = undefined

  // Browsing, as a file tree: the file changed last, the walkthrough's and
  // the files l opened, less those h closed, and the file of a method the
  // highlight is on. The highlight passes over a closed file. At rest, the
  // file of a method the highlight was left on, else the walkthrough's,
  // else the file changed last.
  const inFile = where.cursor !== undefined && where.cursor.key !== where.cursor.path ? where.cursor.path : undefined
  const opened = new Set<string>()

  if (isBrowsing) {
    opened.add(newest ?? '')
    if (walkPath !== undefined) opened.add(walkPath)
    for (const path of where.opened) opened.add(path)
    if (inFile !== undefined) opened.add(inFile)
    for (const path of where.shut) opened.delete(path)
  } else {
    opened.add(inFile ?? walkPath ?? newest ?? '')
  }

  // A change's one line is not in the list: it heads the row's code.
  const rows = rowsOf(list, plans, where.cwd, where.home, false, opened).filter(row => row.type !== 'why')
  const stops = rows.map((_, at) => at)
  const placeOf = (key: string | undefined) => stops.findIndex(at => rows[at]?.key === key)
  // The row highlighted; gone, as a method renamed, its file's; else the
  // file changed last.
  const at = [where.cursor?.key, where.cursor?.path, newest].map(placeOf).find(found => found !== -1) ?? 0

  return { rows, stops, at }
}

// Where the list starts, by its first row the highlight stops on: as near
// `from` as keeps the highlight in view with a row either side of it,
// where there is one, and leaves no room empty below the last row.
const framed = (view: PaneView, room: number, from: number): number => {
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
const slotKey = (slot: number): string => `${SLOT}${slot}`
const slotOf = (key: string | undefined): number | undefined =>
  key?.startsWith(SLOT) ? Number(key.slice(SLOT.length)) : undefined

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
  const from = framed(before, where.listRoom, where.first ?? before.at - 1)
  const at = Math.min(Math.max(to(before, from), 0), Math.max(before.stops.length - 1, 0))
  const row = before.rows[before.stops[at] ?? -1]

  if (row !== undefined && row.key !== where.cursor?.key) {
    where.cursor = { path: row.path, key: row.key }
    where.codeTop = 0
  }

  const after = await paneView($, where, true)

  where.first = framed(after, where.listRoom, from)
  $.ui.invalidate('ui.render')

  return after.at - where.first
}

// The pane's focus ring onto the highlight, where it is not: as a key
// moves it, or the list changes under it.
async function refocused($: EngineInterface, where: Where, slot: number, after = 0): Promise<void> {
  if (where.ring === slot && after === 0) return

  where.ring = slot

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
  where.isCodeShown = isShown
  where.codeTop = 0
  $.ui.invalidate('ui.render')
  await $.ui.open({ id: PANE, title: TITLE, backgroundColor: where.colours.background, rows: await paneRows($, where) })
}

// h and l, as in a file tree. l goes in: it opens the highlighted file,
// then goes to its first row, then shows that row's code. h comes back
// out: it hides the code, then closes the file, the highlight going up to
// it. A file h closed stays closed while you browse.
async function folded($: EngineInterface, where: Where, isOpening: boolean): Promise<void> {
  const view = await paneView($, where, true)
  const row = view.rows[view.stops[view.at] ?? -1]

  if (row === undefined) return

  if (isOpening) {
    const next = view.rows[view.stops[view.at + 1] ?? -1]
    const hasRows = next !== undefined && next.type !== 'file' && next.path === row.path

    if (row.type === 'file' && !row.isOpen) {
      where.shut.delete(row.path)
      where.opened.add(row.path)
      await refocused($, where, await moved($, where, now => now.at))
    } else if (row.type === 'file' && hasRows) {
      await stepped($, where, 1)
    } else if (!where.isCodeShown) {
      await codeShown($, where, true)
    }

    return
  }

  if (where.isCodeShown) return codeShown($, where, false)

  where.shut.add(row.path)
  where.opened.delete(row.path)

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

  if (view.rows[view.stops[view.at] ?? -1]?.key === key) {
    where.isCodeShown = !where.isCodeShown
    where.codeTop = 0
    $.ui.invalidate('ui.render')
  } else {
    where.isCodeShown = true
    await refocused($, where, await moved($, where, next => next.stops.findIndex(at => next.rows[at]?.key === key)))
  }

  await $.ui.open({ id: PANE, title: TITLE, backgroundColor: where.colours.background, rows: await paneRows($, where) })
}

// d and u, PageDown and PageUp, the wheel: the code down or up.
function codeScrolled($: EngineInterface, where: Where, by: number) {
  where.codeTop = Math.max(where.codeTop + by, 0)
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

const WALK_SPEC: ToolSpec = {
  name: WALK_TOOL,
  title: 'Code map walkthrough',
  description:
    'For /walkthrough only. Moves the code map pane to a step of the walkthrough: its row highlighted, its code beside the list, the lines that matter tinted. Answers with that code, numbered as in the file now. Give the whole route first, as `steps` with `step: 1`; then call it with each `step`, and the `lines` that matter; and with `end: true` when the walkthrough is over.',
  inputSchema: {
    type: 'object',
    properties: {
      steps: {
        type: 'array',
        description:
          'The route, in the order the code runs, given once at the start. Each step is a file, or a class or method in one, as the code map lists them. The last step is { "title": "Try it" }, with no path.',
        items: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'The file, as the code map lists it.' },
            name: {
              type: 'string',
              description: 'A class or method in it, as the code map lists it; left out for the whole file.',
            },
            title: { type: 'string', description: 'A few words on what the step is.' },
          },
          required: ['title'],
        },
      },
      step: { type: 'integer', minimum: 1, description: 'The step to show, from 1.' },
      lines: {
        type: 'array',
        description: 'The lines that matter in the step, as numbered in the file now: ranges, as [[12, 15], [20, 20]].',
        items: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 2, maxItems: 2 },
      },
      end: { type: 'boolean', description: 'Ends the walkthrough: the pane shows the map again.' },
    },
  },
  isDeferred: false,
  isReadOnly: true,
}

const WALK_SAY =
  "Now say four short lines, and nothing else. Does: what it does now. Why: why it changed. Look at: the lines that matter, and what to see in them. Connects: what calls it, and what it calls. Don't quote the code: the pane shows it. If the lines you pointed at are wrong, call this tool again with the right ones first. Then stop and wait: I say next, or press n in the pane, for the next step."
const WALK_TRY =
  'Now say how I can try the change: the command to run or the key to press, and what I should see. Then stop. When I move on to other work, call this tool with end: true.'

type WalkInput = { steps?: unknown; step?: unknown; lines?: unknown; end?: unknown }
type WalkAnswer = { result: string } | { deny: string }

// A step's row in the list: its method's, else its file's; none for the
// last, how to try the change.
const stepKey = (step: WalkStep): string | undefined =>
  step.path === undefined ? undefined : step.name === undefined ? step.path : `${step.path} ${step.name}`

const stepLabel = (step: WalkStep, where: Where): string => {
  if (step.path === undefined) return step.title

  const path = shown(step.path, where.cwd, where.home)

  return step.name === undefined ? path : `${step.name} in ${path}`
}

const isNone = (value: unknown): boolean => value === undefined || value === null || value === ''

// The route the tool was given, each step found on the map; else why not,
// for Claude to put right.
function routeOf(input: unknown, list: readonly MapFile[], where: Where): WalkStep[] | string {
  if (!Array.isArray(input) || input.length === 0) {
    return '`steps` is a list of steps: each a `title`, with the `path` and `name` the code map lists, or neither for the last, Try it.'
  }

  if (input.length > MAX_WALK_STEPS) return `At most ${MAX_WALK_STEPS} steps: put small changes together.`

  const paths = list.map(file => shown(file.path, where.cwd, where.home))
  const steps: WalkStep[] = []

  for (const [at, one] of input.entries()) {
    const { path, name, title } = (typeof one === 'object' && one !== null ? one : {}) as Record<string, unknown>
    const label = `Step ${at + 1}`

    if (typeof title !== 'string' || title.trim() === '') return `${label} has no title.`

    const short = oneLine(title).slice(0, MAX_WALK_TITLE)

    if (isNone(path)) {
      if (!isNone(name)) return `${label} names ${String(name)} but no path.`

      steps.push({ title: short })
      continue
    }

    if (typeof path !== 'string') return `${label}'s path is not text.`

    const found = list.filter(
      file => samePath(file.path, path, where.cwd, where.home) || shown(file.path, where.cwd, where.home) === path,
    )

    if (found.length !== 1) {
      return `${label}: ${found.length === 0 ? 'no' : 'more than one'} file ${path} on the code map. Its files: ${paths.join(', ')}.`
    }

    const file = found[0]!

    if (isNone(name)) {
      steps.push({ path: file.path, title: short })
      continue
    }

    if (typeof name !== 'string') return `${label}'s name is not text.`

    const exact = file.items.filter(item => item.name === name)
    const near = exact.length > 0 ? exact : file.items.filter(item => sameName(item.name, name))

    if (near.length !== 1) {
      const names = file.items.map(item => item.name).join(', ')

      return `${label}: ${near.length === 0 ? 'no' : 'more than one'} ${name} in ${shown(file.path, where.cwd, where.home)} on the code map. Its classes and methods: ${names === '' ? 'none' : names}. Or leave the name out, for the whole file.`
    }

    steps.push({ path: file.path, name: near[0]!.name, title: short })
  }

  return steps
}

// The lines a call points at, as ranges; one line, as 12, is a range of
// one. Else why not.
function rangesOf(input: unknown): [number, number][] | string {
  if (isNone(input)) return []

  const wrong = '`lines` is a list of ranges of line numbers, as [[12, 15], [20, 20]].'

  if (!Array.isArray(input)) return wrong
  if (input.length > MAX_WALK_RANGES) return `At most ${MAX_WALK_RANGES} ranges of lines.`

  const ranges: [number, number][] = []

  for (const range of input) {
    const pair: unknown[] = typeof range === 'number' ? [range, range] : Array.isArray(range) ? range : []
    const [from, to] = pair.length === 1 ? [pair[0], pair[0]] : pair

    if (pair.length > 2 || !Number.isInteger(from) || !Number.isInteger(to) || (from as number) < 1 || (to as number) < 1) {
      return wrong
    }

    ranges.push([Math.min(from as number, to as number), Math.max(from as number, to as number)])
  }

  return ranges
}

const isPointedAt = (w: Walk, line: number | undefined): boolean =>
  line !== undefined && w.lines.some(([from, to]) => line >= from && line <= to)

// The pane onto the step a walk is on: its row highlighted, the list drawn
// again around it, and its code showing, from the lines it points at.
function followed($: EngineInterface, where: Where, w: Walk): void {
  const step = w.steps[w.at]
  const key = step === undefined ? undefined : stepKey(step)

  where.cursor = step?.path === undefined || key === undefined ? undefined : { path: step.path, key }
  // A file h closed opens again for a step in it.
  if (step?.path !== undefined) where.shut.delete(step.path)
  where.isCodeShown = true
  where.codeTop = 0
  where.first = undefined
  where.isSeeking = true
  where.isNextAsked = false
  $.ui.invalidate('ui.render')
}

// What the tool answers for the step a walk is on: where it is, its code
// as the pane shows it, numbered, the lines pointed at marked, the steps
// still to walk, and what to say.
async function walkAnswer($: EngineInterface, where: Where, w: Walk): Promise<string> {
  const step = w.steps[w.at]!
  const of = `Step ${w.at + 1} of ${w.steps.length}`
  const ahead = w.steps.slice(w.at + 1).map((one, i) => `${w.at + 2 + i}. ${stepLabel(one, where)}`)
  const still = ahead.length === 0 ? 'This is the last step.' : `Still to walk: ${ahead.join('; ')}.`

  if (step.path === undefined) return [`${of}: ${step.title}.`, still, WALK_TRY].join('\n\n')

  const file = (await read($, files)).find(one => one.path === step.path)
  const item = file?.items.find(one => one.name === step.name)
  const row: Row | undefined =
    file === undefined
      ? undefined
      : item !== undefined
        ? { type: 'item', key: stepKey(step)!, path: file.path, item }
        : { type: 'file', key: file.path, path: file.path, label: '', file, isOpen: true, count: file.items.length }
  const code = row === undefined ? undefined : await codeFor($, where, row)
  const lines = (code?.lines ?? []).slice(0, MAX_WALK_CODE).map(line => {
    const isRemoved = line.number === undefined && line.text.startsWith('-')
    const number = line.number ?? (line.line === undefined || isRemoved ? '     ' : numbered(line.line))

    return `${isPointedAt(w, line.line) ? '▌' : ' '}${number} ${line.text}`
  })
  const more = (code?.lines.length ?? 0) > MAX_WALK_CODE ? '\n…' : ''
  const shownCode = lines.length === 0 ? (code?.empty ?? 'It is not on the code map now.') : `\`\`\`\n${lines.join('\n')}${more}\n\`\`\``
  const isMarked = (code?.lines ?? []).some(line => isPointedAt(w, line.line))
  const marked =
    w.lines.length === 0
      ? ''
      : isMarked
        ? ', the lines you pointed at marked ▌'
        : '; none of the lines you pointed at are in it, so point again, as numbered here'

  return [`${of}: ${stepLabel(step, where)}, "${step.title}". The pane shows its code${marked}:`, shownCode, still, WALK_SAY].join('\n\n')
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

    w = { steps, at: -1, lines: [], walked: [] }
  }

  if (w.steps.length === 0) return { deny: 'No walkthrough is under way: give `steps`, the route, with `step: 1`.' }

  const step = isNone(input.step) && isNew ? 1 : input.step

  if (typeof step !== 'number' || !Number.isInteger(step) || step < 1 || step > w.steps.length) {
    return { deny: `\`step\` is a number from 1 to ${w.steps.length}.` }
  }

  const lines = rangesOf(input.lines)

  if (typeof lines === 'string') return { deny: lines }

  const at = step - 1
  const next: Walk = {
    ...w,
    at,
    lines: w.steps[at]?.path === undefined ? [] : lines,
    walked: [...new Set([...w.walked, at])].sort((a, b) => a - b),
  }

  await update($, walk, () => next)
  followed($, where, next)
  void savedList($, where)
  // A new walk gives the pane the keys, so n goes on from step 1; Claude
  // Code gives them only over an empty prompt.
  await $.ui.open({
    id: PANE,
    title: TITLE,
    backgroundColor: where.colours.background,
    rows: MAX_ROWS,
    ...(isNew ? { focus: true } : {}),
  })

  return { result: await walkAnswer($, where, next) }
}

// The walk over: the map as it was before it. Says whether one was on.
async function walkCleared($: EngineInterface, where: Where): Promise<boolean> {
  if ((await read($, walk)).steps.length === 0) return false

  await update($, walk, () => NO_WALK)
  where.cursor = undefined
  where.isCodeShown = false
  where.codeTop = 0
  where.isNextAsked = false
  void savedList($, where)
  $.ui.invalidate('ui.render')

  return true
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

  await $.ui.open({ id: PANE, title: TITLE, backgroundColor: where.colours.background, rows: await paneRows($, where) })
}

// n in the pane: asks Claude for the next step, once until it comes; on
// the last step, ends the walk.
async function nextStep($: EngineInterface, where: Where): Promise<void> {
  const w = await read($, walk)

  if (!isWalkOn(w)) return
  if (w.at >= w.steps.length - 1) return walkEnded($, where)
  if (where.isNextAsked) return

  where.isNextAsked = true
  $.ui.invalidate('ui.render')
  void $.prompt.submit({ text: WALK_NEXT }).catch(error => {
    where.isNextAsked = false
    logged($, 'asking for the next step', error)
  })
}

export const register: Register = (on, options) => {
  // The session's folder and your home, for showing paths, and the popup's
  // folder.
  const where: Where = {
    cwd: '',
    home: '',
    queue: Promise.resolve(),
    diffs: new Map(),
    opened: new Set(),
    shut: new Set(),
    focusKey: FOCUS_KEY,
    isCodeShown: false,
    codeTop: 0,
    listRoom: ROWS - 2,
    isFocused: false,
    session: '',
    isBackground: false,
    roots: new Map(),
    views: new Map(),
    wholes: new Map(),
    colours: coloursOf(options, false),
    isSeeking: false,
    isNextAsked: false,
  }
  // Your last few messages, so a change's one line can say what it was for.
  let asked: string[] = []
  const explains = options.explain !== false
  const latest = new Map<string, number>()
  let calls = 0
  // How many plans you approved: only the last one's reading is kept.
  let plans = 0

  on('session.start', async ($, e, next) => {
    const pane = (await $.env.get('TMUX_PANE').catch(() => undefined)) ?? ''
    const kind = (await $.env.get('CLAUDE_CODE_SESSION_KIND').catch(() => undefined)) ?? ''

    where.cwd = e.cwd
    where.home = (await $.env.get('HOME').catch(() => undefined)) ?? ''
    where.focusKey = await focusKeyOf($, where.home)
    where.session = (await $.session.id().catch(() => '')).replace(/[^A-Za-z0-9_-]/g, '')
    where.isBackground = kind === 'bg'
    where.colours = coloursOf(options, Boolean(await $.env.get('TMUX').catch(() => undefined)))
    where.dir =
      where.home === '' || where.session === '' ? undefined : `${cacheOf(where.home)}/sessions/${where.session}`
    seated(where, pane === '' ? undefined : pane)
    // Started again, as by --continue: the map as it was.
    const isRestored = await restored($, where)
    // Claude's own files, mapped before the map left them out, go; files
    // mapped before the map knew their repository learn it.
    const kept = (await read($, files)).filter(file => !isClaudesOwn(file.path, where.cwd, where.home))
    const rooted = await Promise.all(
      kept.map(async file => {
        if (file.root !== undefined) return file

        const root = await rootOf($, where, file.path)

        return root === undefined ? file : { ...file, root }
      }),
    )

    await update($, files, () => rooted)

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

    // The tool /walkthrough moves the pane with.
    try {
      where.walkTool = (await $.tool.register(WALK_SPEC)).tool
    } catch (error) {
      logged($, 'registering the walkthrough tool', error)
    }

    await $.command.register({
      name: COMMAND,
      description:
        'Browse the changes Claude made this session in the pane; /code-map popup, hide, show or pane',
    })

    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    // Not n's "Next step.", which says nothing a change was for.
    if (!e.text.startsWith('/') && e.text.trim() !== '' && e.text !== WALK_NEXT) {
      asked = [...asked, e.text.trim()].slice(-ASKED_KEPT)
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
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const args = e.args.trim()

    if (!ARGS.includes(args)) {
      const near = ARGS.find(
        known => known !== '' && (args.toLowerCase().startsWith(known) || known.startsWith(args.toLowerCase())),
      )

      return {
        text: `/code-map doesn't know "${oneLine(args)}".${near === undefined ? '' : ` Did you mean /code-map ${near}?`} Try /code-map, /code-map popup, /code-map hide, /code-map show or /code-map pane.`,
        isTextDisplayOnly: true,
      }
    }

    // `/code-map`: the pane, with the keys in it, on the file changed last.
    // The keys go to a pane only over an empty prompt, which holds the
    // command until it has run: asked for a moment after.
    if (args === '') {
      await hidden($, where, false)
      where.cursor = undefined
      where.opened.clear()
      where.shut.clear()
      where.first = undefined
      where.codeTop = 0

      const rows = await paneRows($, where)

      await $.ui.open({ id: PANE, title: TITLE, backgroundColor: where.colours.background, rows })
      // Not given the keys, as when something is typed at the prompt by
      // then: a toast says how to give them.
      void (async () => {
        await $.clock.sleep(FOCUS_DELAY_MS)
        await $.ui.open({ id: PANE, title: TITLE, backgroundColor: where.colours.background, rows, focus: true })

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
  })

  // The turn is over: the map read again from the files, for what Bash
  // changed and where things now are. A subagent's turn is part of yours.
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)

    if (e.agentId === undefined) {
      // A next step n asked for and Claude did not show: n asks again.
      where.isNextAsked = false
      void queued($, where, 'reading the files again after a turn', () => refreshed($, where))
      void savedList($, where).then(() => $.ui.invalidate('ui.render'))
    }

    return done
  })

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person') {
      await walkCleared($, where)
      await hidden($, where, true)
    }

    return next(e)
  })

  // A plan you approve: what it will write joins the map, dim, until
  // written.
  on('tool.call', { tool: 'ExitPlanMode' }, async ($, e, next) => {
    const ran = await next(e)

    try {
      const text = (ran.result as { plan?: unknown } | undefined)?.plan

      if (ran.deny === undefined && !ran.isError && typeof text === 'string' && text.trim() !== '') {
        // Only the last plan you approved is shown, even if it can't be read.
        await update($, plan, () => [])
        await savedList($, where)
        plans += 1

        const seq = plans

        void (async () => {
          if (await readPlan($, { text, mayAsk: explains, isLatest: () => plans === seq })) {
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
  })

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

        if (explains) {
          const names = (change?.items ?? []).map(item => item.name)
          const keys = (names.length > 0 ? names : ['*']).map(name => `${path}\n${name}`)

          calls += 1

          const seq = calls

          for (const key of keys) latest.set(key, seq)

          void explain($, {
            path,
            label: shown(path, where.cwd, where.home),
            names,
            asked: asked.join('\n\n').slice(-MAX_ASKED),
            change: changeText(result),
            seq,
            latest,
          })
            // The lines take rows too.
            .then(async () => {
              await savedList($, where)
              await reveal($, where)
            })
            // This call is done: its own places in `latest` go.
            .finally(() => {
              for (const key of keys) if (latest.get(key) === seq) latest.delete(key)
            })
            .catch(error => logged($, 'writing the line for a change', error))
        }
      }
    } catch (error) {
      // Left out of the map.
      logged($, 'mapping a change', error)
    }

    return ran
  })

  // /walkthrough: the skill's words, then the map.
  on('skill.prompt', { skill: WALKTHROUGH }, async ($, e, next) => {
    const base = await next(e)

    const map = listing(
      await read($, files),
      await read($, plan),
      where.cwd,
      where.home,
      'The code map is empty: no code was changed this session. Say so in one line.',
    )
    const diffs = await diffsFor($, where, await read($, files))
    const w = await read($, walk)
    const tool =
      where.walkTool === undefined
        ? '\n\nThere is no walkthrough tool this session: walk through in the chat alone.'
        : `\n\nThe walkthrough tool is ${where.walkTool}.`
    // A walkthrough under way, as after --continue: carried on.
    const under = isWalkOn(w)
      ? ` A walkthrough is under way, on step ${w.at + 1} of ${w.steps.length}: ${stepLabel(w.steps[w.at]!, where)}, "${w.steps[w.at]!.title}". Carry on from there, calling the tool with step ${w.at + 1}, unless I ask to start again.`
      : ''

    return { ...base, text: `${base.text}\n\n${map}${diffs}${tool}${under}` }
  })

  // The walkthrough tool, served here, ahead of the permission check: it
  // only moves the pane.
  on('tool.call', { tool: WALK_TOOL_NAMES }, async ($, e, next) => {
    // Another plugin's tool of the name, or none of ours registered.
    if (e.tool !== where.walkTool) return next(e)

    try {
      return await walked($, where, e as unknown as WalkInput)
    } catch (error) {
      logged($, 'showing a walkthrough step', error)

      return { deny: 'The code map could not show that step.' }
    }
  })

  // ↑ and ↓ in the pane: its focus ring walks the rows' Buttons, each keyed
  // by its slot. The highlight follows. At the edge of what shows, the ring
  // stays in its slot and the list scrolls under it, so the next row comes
  // to it. The ring keeps off the keys' Buttons, which have their letters.
  on('ui.focus', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    const slot = slotOf(e.element)

    // One of Claude Code's own stops, as the pane's ✕.
    if (e.element === undefined) {
      where.ring = undefined

      return next(e)
    }

    if (slot === undefined) return {}

    // Put there by the map, or the pane given the keys.
    if (e.origin.kind !== 'person') {
      where.ring = slot

      return next(e)
    }

    const wanted = await moved($, where, (_, first) => first + slot)

    if (wanted === slot) {
      where.ring = slot

      return next(e)
    }

    // The list scrolled: the ring stays, and the row it wanted comes to it.
    // Rarely, it goes elsewhere.
    if (wanted !== where.ring) void refocused($, where, wanted)

    return {}
  })

  // PageDown and PageUp, and the wheel, over the pane: the code beside the
  // list, while it shows.
  on('ui.scroll', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (!where.isCodeShown || !where.isFocused) return next(e)

    codeScrolled($, where, e.by)

    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const c = where.colours
    const isFocused = e.props.isFocused
    const isRegained = isFocused && !where.isFocused

    // Back at the prompt: the files opened or closed while browsing go back
    // to how they were, and the list is drawn again from just above the
    // highlight.
    if (!isFocused) {
      where.opened.clear()
      where.shut.clear()
      where.first = undefined
      where.ring = undefined
    }

    where.isFocused = isFocused

    const view = await paneView($, where, isFocused)
    const { rows, stops } = view
    // A walkthrough under way: its step, and whether the highlight is on
    // it; the last step, how to try the change, has no row.
    const w = await read($, walk)
    const isWalking = isWalkOn(w)
    const walkStep = isWalking ? w.steps[w.at] : undefined
    const isTrying = walkStep !== undefined && walkStep.path === undefined
    const isOnStep =
      walkStep !== undefined && (isTrying ? where.cursor === undefined : where.cursor?.key === stepKey(walkStep))
    // Each row a step is on, by its place in the route: the first, where
    // two are on one row.
    const stepOf = new Map<string, number>()

    for (const [at, one] of w.steps.entries()) {
      const key = stepKey(one)

      if (isWalking && key !== undefined && !stepOf.has(key)) stepOf.set(key, at)
    }

    if (rows.length === 0) {
      return <Text color={c.quiet}>No code changed yet.</Text>
    }

    // The rows the pane has room for, less the last two: the rule and the
    // keys'.
    const room = Math.max(e.props.scroll.bodyRows - 2, 1)

    // The highlighted row's code while the pane has the keys, or a
    // walkthrough is on: else, back at the prompt, the pane stays quiet.
    // Beside the list in a wide pane; below it, the pane's width, in a
    // narrow one.
    const showsCode = where.isCodeShown && (isFocused || isWalking)
    // The highlight shows while the pane has the keys, or a walkthrough
    // has it on a row.
    const hasPick = isFocused || (isWalking && where.cursor !== undefined)
    const isStacked = showsCode && e.props.bodyColumns < SIDE_BY_SIDE_COLUMNS
    // Below, the list takes its share, and a rule parts the two.
    // A short list leaves its rows to the code.
    const listRoom = isStacked
      ? Math.min(Math.max(Math.floor(room * LIST_SHARE), LIST_ROWS), Math.max(room - LIST_ROWS - 1, 1), rows.length)
      : room
    const first = framed(view, listRoom, (isFocused ? where.first : undefined) ?? view.at - 1)
    const slot = view.at - first

    where.listRoom = listRoom

    if (isFocused) {
      where.first = first

      // The pane given the keys again, or the list changed under the ring,
      // as a turn's end reads the files again: the ring goes back to the
      // highlight once this is drawn.
      if (isRegained || (where.ring !== undefined && where.ring !== slot)) {
        void refocused($, where, slot, REFOCUS_MS)
      }
    }

    const picked = rows[stops[view.at] ?? -1]
    const isTryShown = showsCode && isTrying && where.cursor === undefined
    const code = isTryShown
      ? { lines: [], empty: 'How to try it is in the chat.' }
      : showsCode && picked !== undefined
        ? await codeFor($, where, picked)
        : undefined
    // The row's one line, on what its last change did and why: at the top
    // of its code, after a ✎, a rule below it. It wraps, in the code's
    // width: the list takes 45% beside it.
    const why =
      code === undefined || isTryShown || picked === undefined
        ? undefined
        : picked.type === 'item'
          ? picked.item.why
          : picked.type === 'file'
            ? picked.file?.why
            : undefined
    const codeColumns = Math.max(
      isStacked ? e.props.bodyColumns : e.props.bodyColumns - Math.ceil(e.props.bodyColumns * 0.45) - 1,
      1,
    )
    // Its rows, as it wraps by words, and the rule's.
    const whyRows = why === undefined ? 0 : Math.ceil(why.length / Math.max(codeColumns - 8, 1)) + 1
    // A step's code starts a little above the first line it points at.
    if (code !== undefined && where.isSeeking && (isOnStep || !isWalking)) {
      const pointed = isOnStep ? code.lines.findIndex(line => isPointedAt(w, line.line)) : -1

      where.codeTop = Math.max(pointed - WALK_LEAD, 0)
      where.isSeeking = false
    }

    // Above a step's code: how far along the walk is, and what the step is.
    const stepLine =
      code !== undefined && isOnStep && walkStep !== undefined
        ? `${w.at + 1} of ${w.steps.length} · ${walkStep.title}`
        : undefined
    const belowRoom = isStacked ? Math.max(room - listRoom - 1, 1) : room
    // A line saying where the diff came from takes a row, as do the
    // step's, and the change's one line and its rule.
    const codeRoom = Math.max(
      belowRoom - (code?.note === undefined ? 0 : 1) - (stepLine === undefined ? 0 : 1) - whyRows,
      1,
    )
    const codeTop = Math.min(where.codeTop, Math.max((code?.lines.length ?? 0) - codeRoom, 0))
    const step = Math.max(Math.floor(codeRoom / 2), 1)

    where.codeTop = codeTop

    // The list from its first row shown; each row the highlight stops on
    // has a slot.
    const top = stops[first] ?? 0
    const slots = new Map(stops.map((at, place) => [at, place - first]))
    const listColumn = (
      <Box flexDirection="column" width={showsCode && !isStacked ? '45%' : '100%'} flexShrink={0}>
        {rows.slice(top, top + listRoom).map((row, i) => {
          // A change's one line heads the row's code instead.
          if (row.type === 'why') return null

          const isPicked = hasPick && top + i === stops[view.at]
          // A step of a walkthrough: ✓ once walked, else its number.
          const stepAt = stepOf.get(row.key)
          const stepMark =
            stepAt === undefined ? null : w.walked.includes(stepAt) && stepAt !== w.at ? (
              <Text color={c.added} backgroundColor={isPicked ? c.picked : undefined}>
                {' '}✓
              </Text>
            ) : (
              <Text color={c.quiet} backgroundColor={isPicked ? c.picked : undefined}>
                {' '}
                {stepAt + 1}
              </Text>
            )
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
                autoFocus={isPicked && isFocused ? true : undefined}
                onPress={() => rowPressed($, where, row.key).catch(error => logged($, 'showing the code', error))}
              >
                <Text color={c.picked} backgroundColor={tint}>
                  {' '}
                </Text>
              </Button>
            </Box>
          )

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
                  {stepMark}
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
              {stepMark !== null ? (
                <Box flexShrink={0}>{stepMark}</Box>
              ) : item.line === undefined ? null : (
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
    )

    const codeColumn =
      code === undefined ? null : (
        <Box flexDirection="column" flexGrow={1} flexShrink={1} paddingLeft={isStacked ? 0 : 1}>
          {isStacked ? (
            <Text color={c.quiet} wrap="truncate-end">
              {'─'.repeat(Math.max(e.props.bodyColumns, 1))}
            </Text>
          ) : null}
          {stepLine === undefined ? null : (
            <Text bold wrap="truncate-end">
              {stepLine}
            </Text>
          )}
          {why === undefined ? null : (
            <Box flexDirection="row">
              <Box flexShrink={0}>
                <Text color={c.quiet}>{'✎ '}</Text>
              </Box>
              <Box flexGrow={1} flexShrink={1}>
                <Text color={c.quiet} italic wrap="wrap">
                  {why}
                </Text>
              </Box>
            </Box>
          )}
          {why === undefined ? null : (
            <Text color={c.quiet} wrap="truncate-end">
              {'─'.repeat(codeColumns)}
            </Text>
          )}
          {code.note === undefined ? null : (
            <Text color={c.quiet} wrap="truncate-end">
              {code.note}
            </Text>
          )}
          {code.lines.length === 0 ? (
            <Text color={c.quiet} wrap="wrap">
              {code.empty}
            </Text>
          ) : (
            code.lines.slice(codeTop, codeTop + codeRoom).map((line, i) => {
              // The lines a walkthrough's step points at: on the tint.
              const pointed = isOnStep && isPointedAt(w, line.line) ? c.picked : undefined
              const shown = (
                <Text
                  color={line.colour === undefined ? undefined : c[line.colour]}
                  backgroundColor={pointed}
                  wrap="truncate-end"
                >
                  {line.text === '' ? ' ' : line.text}
                </Text>
              )

              // A method's lines: its line numbers, quiet, beside them.
              return line.number === undefined ? (
                <Box key={`code ${codeTop + i}`} backgroundColor={pointed}>
                  {shown}
                </Box>
              ) : (
                <Box key={`code ${codeTop + i}`} flexDirection="row" backgroundColor={pointed}>
                  <Box flexShrink={0}>
                    <Text color={c.quiet} backgroundColor={pointed}>
                      {line.number}{' '}
                    </Text>
                  </Box>
                  <Box flexGrow={1} flexShrink={1}>
                    {shown}
                  </Box>
                </Box>
              )
            })
          )}
        </Box>
      )

    // The last row: the keys while the pane has them, each a Button pressed
    // by its letter; else how to give them to it. Claude Code draws no pane
    // title above the prompt. A Button's label wraps rather than cuts, so a
    // narrow pane has the short words, to keep to one row. The labels are
    // dim, under a quiet rule, so the files stand out; Claude Code draws
    // each letter in its accent colour.
    const isShort = e.props.bodyColumns < KEYS_COLUMNS + (isWalking ? WALK_KEYS_COLUMNS : 0)
    const isLastStep = isWalking && w.at >= w.steps.length - 1
    // Few keys, as a file tree's: ↑ ↓ and ⏎ work too, unlisted. In a
    // walkthrough, n first: the next step, or done on the last.
    const keyRow = isFocused ? (
      <Box flexDirection="row">
        {isWalking ? (
          <Button key="next step" hotkey="n" plain dimColor onPress={() => nextStep($, where)}>
            {isLastStep ? 'done' : where.isNextAsked ? 'next…' : 'next'}
          </Button>
        ) : null}
        {isWalking ? <Text>  </Text> : null}
        <Button key="down" hotkey="j" plain dimColor onPress={() => stepped($, where, 1)}>
          {isShort ? '↓' : 'down'}
        </Button>
        <Text> </Text>
        <Button key="up" hotkey="k" plain dimColor onPress={() => stepped($, where, -1)}>
          {isShort ? '↑' : 'up'}
        </Button>
        <Text> </Text>
        <Button key="close" hotkey="h" plain dimColor onPress={() => folded($, where, false)}>
          {isShort ? '▸' : 'close'}
        </Button>
        <Text> </Text>
        <Button key="open" hotkey="l" plain dimColor onPress={() => folded($, where, true)}>
          {isShort ? '▾' : 'open'}
        </Button>
        <Text>  </Text>
        {showsCode ? (
          <Button key="scroll down" hotkey="d" plain dimColor onPress={() => codeScrolled($, where, step)}>
            {isShort ? '⇣' : 'code down'}
          </Button>
        ) : null}
        {showsCode ? <Text> </Text> : null}
        {showsCode ? (
          <Button key="scroll up" hotkey="u" plain dimColor onPress={() => codeScrolled($, where, -step)}>
            {isShort ? '⇡' : 'code up'}
          </Button>
        ) : null}
        {showsCode ? <Text>  </Text> : null}
        <Text color={c.quiet}>{isShort ? 'Esc' : 'Esc: back'}</Text>
      </Box>
    ) : isWalking ? (
      <Text color={c.quiet} wrap="truncate-end">
        Walkthrough {w.at + 1} of {w.steps.length} · {where.focusKey}, then n: {isLastStep ? 'done' : 'next step'}
      </Text>
    ) : (
      <Text color={c.quiet} wrap="truncate-end">
        {where.focusKey} or /code-map: browse · /code-map popup · /walkthrough · /code-map hide
      </Text>
    )

    return (
      <Box flexDirection="column">
        <Box flexDirection={isStacked ? 'column' : 'row'}>
          {listColumn}
          {codeColumn}
        </Box>
        <Text color={c.quiet} wrap="truncate-end">
          {'─'.repeat(Math.max(e.props.bodyColumns, 1))}
        </Text>
        {keyRow}
      </Box>
    )
  })
}
