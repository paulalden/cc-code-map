import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { MapFile, MapItem, PlanFile, PlanItem } from '../types'

const PANE = 'code-map'
const TITLE = 'Code map'
const COMMAND = 'code-map'
// What /code-map takes after it, for the pane.
const PANE_ARGS = ['hide', 'show', 'pane']
const WALKTHROUGH = 'cc-code-map:walkthrough'

// Above the prompt, the pane asks for this many rows, not a third of the
// screen, and more, up to the most, for the file changed last to fit.
// Docked beside a fullscreen transcript, it takes the dock's height.
const ROWS = 8
const MAX_ROWS = 16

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
// longer line is skipped, as the patterns slow on one.
const MAX_DEFINITION = 400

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

const languageOf = (path: string): Language | undefined => {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')

  return (
    BY_NAME[name] ??
    (dot > 0 ? BY_EXTENSION[name.slice(dot + 1).toLowerCase()] : undefined)
  )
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

  return found.map((one, i) => {
    const after = found.slice(i + 1)
    const next =
      one.kind === 'holder'
        ? (after[0]?.at ?? lines.length)
        : (after.find(later => later.indent <= one.indent)?.at ?? lines.length)
    // Or where what holds it ends: a line indented less, such as a class's
    // closing `end`, or for a holder its own closing line. Else adding a
    // method at the end of a class would change the one before it.
    const out = lines.findIndex(
      (line, at) =>
        at > one.at &&
        line.trim() !== '' &&
        ((/^\s*/.exec(line)?.[0] ?? '').length < one.indent ||
          (one.kind === 'holder' && (/^\s*/.exec(line)?.[0] ?? '').length === one.indent)),
    )
    // Or, for a member, at its own closing line, kept: `}` or `end` at its
    // indent. Else code after a function at the top of a file would count
    // as part of it.
    const closer =
      one.kind === 'member'
        ? lines.findIndex(
            (line, at) =>
              at > one.at &&
              (/^\s*/.exec(line)?.[0] ?? '').length === one.indent &&
              CLOSER.test(line),
          )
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

// The file's entry with this change laid over it, moved to the end, as the
// file changed last.
const merged = (
  list: readonly MapFile[],
  path: string,
  counts: { added: number; removed: number },
  change: { items: MapItem[]; places: Places } | undefined,
): MapFile[] => {
  const before = list.find(file => file.path === path)
  const file: MapFile = {
    path,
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
const STRUCTURE = /^#{1,6}\s+Structure\s*$/i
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

// A path as you would type it from the session's folder.
const shown = (path: string, cwd: string, home: string): string => {
  if (cwd && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1)
  if (home && path.startsWith(`${home}/`)) return `~${path.slice(home.length)}`

  return path
}

const MARK = { added: '+', changed: '~', removed: '-' } as const
const MARK_COLOR = {
  added: 'success',
  changed: 'warning',
  removed: 'error',
} as const

type Row =
  | {
      type: 'file'
      // The file's path, or for a planned file the plan's.
      key: string
      label: string
      // Absent for a file the plan names and nothing has written yet, which
      // has the plan's entry instead.
      file?: MapFile
      plan?: PlanFile
      isOpen: boolean
      count: number
    }
  | { type: 'item'; key: string; item: MapItem }
  | { type: 'why'; key: string; text: string }
  | { type: 'planned'; key: string; item: PlanItem }

// The pane opens the file changed last, the popup every file.
const rowsOf = (
  list: readonly MapFile[],
  plans: readonly PlanFile[],
  cwd: string,
  home: string,
  isAllOpen: boolean,
): Row[] => {
  const newest = list[list.length - 1]?.path
  const rows: Row[] = []

  // Planned files nothing has written yet, at the top: still to come.
  for (const want of plans) {
    if (list.some(file => samePath(file.path, want.path, cwd, home))) continue

    const open = isAllOpen

    rows.push({
      type: 'file',
      key: want.path,
      label: want.path,
      plan: want,
      isOpen: open,
      count: want.items.length,
    })

    if (open) {
      for (const item of want.items) {
        rows.push({ type: 'planned', key: `${want.path} ${item.name}`, item })
      }
    }
  }

  // Written files, the last changed at the bottom and open.
  for (const file of list) {
    const want = plans.find(one => samePath(file.path, one.path, cwd, home))
    const waiting = (want?.items ?? []).filter(
      item => !file.items.some(done => sameName(done.name, item.name)),
    )
    const open = isAllOpen || file.path === newest

    rows.push({
      type: 'file',
      key: file.path,
      label: shown(file.path, cwd, home),
      file,
      isOpen: open,
      count: file.items.length + waiting.length,
    })

    if (!open) continue

    if (file.why !== undefined && file.items.length === 0) {
      rows.push({ type: 'why', key: `${file.path} why`, text: file.why })
    }

    for (const item of file.items) {
      rows.push({ type: 'item', key: `${file.path} ${item.name}`, item })

      if (item.why !== undefined) {
        rows.push({ type: 'why', key: `${file.path} ${item.name} why`, text: item.why })
      }
    }

    for (const item of waiting) {
      rows.push({ type: 'planned', key: `${file.path} ${item.name} planned`, item })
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
  // The tmux pane, and the popup's folder; absent outside tmux.
  pane?: string
  dir?: string
  // The folder's writes, one at a time, in order.
  queue: Promise<unknown>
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

const SGR = {
  bold: (text: string) => `\x1b[1m${text}\x1b[22m`,
  dim: (text: string) => `\x1b[2m${text}\x1b[22m`,
  added: (text: string) => `\x1b[32m${text}\x1b[39m`,
  changed: (text: string) => `\x1b[33m${text}\x1b[39m`,
  removed: (text: string) => `\x1b[31m${text}\x1b[39m`,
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
): { text: string; start: number } => {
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
    const { text, start } = popupList(
      await read($, files),
      await read($, plan),
      where.cwd,
      where.home,
    )

    await $.fs.write(`${dir}/list`, text)
    await $.fs.write(`${dir}/start`, `${start}\n`)
  })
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

  if (dir === undefined || change === '') return

  await queued($, where, 'writing a diff', async () => {
    const at = `${dir}/${diffName(path)}`
    const label = shown(path, where.cwd, where.home)
    const top = `--- a/${label}\n+++ b/${label}\n`
    const before = isNew ? top : String(await $.fs.read(at).catch(() => top))
    let text = `${before}${change}\n`

    // Too long: the oldest hunks go, or, inside one hunk too long to keep
    // whole, its oldest lines, under a header that says so.
    if (text.length > MAX_DIFF) {
      const from = text.length - MAX_DIFF
      const hunk = text.indexOf('\n@@', from)
      const kept =
        hunk === -1
          ? `@@ earlier lines left out @@\n${text.slice(text.indexOf('\n', from) + 1)}`
          : text.slice(hunk + 1)

      text = `${top}${kept}`
    }

    await $.fs.write(at, text)
  })
}

// The pane's rows for the file changed last, from its name to the last
// row.
const rowsWanted = (rows: readonly Row[]): number => {
  const newest = rows.map(row => row.type === 'file' && row.file !== undefined).lastIndexOf(true)
  const needed = (newest === -1 ? rows.length : rows.length - newest) + 1

  return Math.min(Math.max(needed, ROWS), MAX_ROWS)
}

// The session's diffs, for /walkthrough, so Claude goes through what was
// written, not what it recalls: in map order, each and all cut to a
// length, the newest kept first when they don't all fit; under tmux, where
// the popup keeps them.
async function diffsFor($: EngineInterface, where: Where, list: readonly MapFile[]): Promise<string> {
  const dir = where.dir

  if (dir === undefined) return ''

  const parts: string[] = []
  let left = MAX_WALKTHROUGH_DIFFS

  for (const file of [...list].reverse()) {
    if (left <= 0) break

    const text = await $.fs.read(`${dir}/${diffName(file.path)}`).catch(() => '')
    const body = String(text).split('\n').slice(2).join('\n').trim()

    if (body === '') continue

    const cut = body.length > Math.min(MAX_WALKTHROUGH_DIFF, left)
    const kept = body.slice(0, Math.min(MAX_WALKTHROUGH_DIFF, left))

    parts.unshift(`${shown(file.path, where.cwd, where.home)}:\n\`\`\`diff\n${kept}${cut ? '\n…' : ''}\n\`\`\``)
    left -= kept.length
  }

  return parts.length === 0 ? '' : `\n\nThe changes, as diffs, in the same order:\n\n${parts.join('\n\n')}`
}

// The popup's folders, kept tidy at the start of a session. One that starts
// with an empty map drops the diffs a session before in its pane left.
// Diffs anywhere untouched for 30 days go too; a pane's list stays, as its
// session may only be idle.
async function tidied($: EngineInterface, where: Where): Promise<void> {
  const dir = where.dir

  if (dir === undefined) return

  const base = dir.slice(0, dir.lastIndexOf('/'))

  if ((await read($, files)).length === 0) {
    await $.process.run(['find', dir, '-maxdepth', '1', '-type', 'f', '-name', '*.diff', '-delete'])
  }

  await $.process.run([
    'find',
    base,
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
}

// What went wrong in the map's own work, to the debug log alone: the map is
// only a view, so it never stops Claude or fills the transcript.
function logged($: EngineInterface, what: string, error: unknown): void {
  $.ui.log(`${what}: ${error instanceof Error ? error.message : String(error)}`, { to: 'debug' })
}

// Opens the pane, or sizes it again, unless you hid it, and brings the
// newest into view, unless you are in it.
async function reveal($: EngineInterface, where: Where): Promise<void> {
  const pane = (await $.ui.panes()).find(one => one.id === PANE)

  if (pane?.isFocused) return
  if (!pane && (await read($, closed))) return

  const rows = rowsOf(await read($, files), await read($, plan), where.cwd, where.home, false)

  await $.ui.open({ id: PANE, title: TITLE, rows: rowsWanted(rows) })
  void $.ui.scroll({ in: PANE, to: 'end' }).catch(() => undefined)
}

export const register: Register = (on, options) => {
  // The session's folder and your home, for showing paths, and the popup's
  // folder.
  const where: Where = { cwd: '', home: '', queue: Promise.resolve() }
  // Your last few messages, so a change's one line can say what it was for.
  let asked: string[] = []
  const explains = options.explain !== false
  const latest = new Map<string, number>()
  let calls = 0
  // How many plans you approved: only the last one's reading is kept.
  let plans = 0

  on('session.start', async ($, e, next) => {
    const pane = (await $.env.get('TMUX_PANE').catch(() => undefined)) ?? ''

    where.cwd = e.cwd
    where.home = (await $.env.get('HOME').catch(() => undefined)) ?? ''
    where.pane = pane === '' ? undefined : pane
    where.dir =
      pane === '' || where.home === ''
        ? undefined
        : `${where.home}/.cache/cc-code-map/${pane.replace(/^%/, '')}`
    // A session before in this pane left its own list.
    await savedList($, where)
    void queued($, where, 'tidying the popup files', () => tidied($, where))
    await $.command.register({
      name: COMMAND,
      description:
        'Browse the changes Claude made this session, file by file; /code-map hide or show for the pane',
    })

    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (!e.text.startsWith('/') && e.text.trim() !== '') {
      asked = [...asked, e.text.trim()].slice(-ASKED_KEPT)
    }

    return next(e)
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const args = e.args.trim()

    if (args !== '' && !PANE_ARGS.includes(args)) {
      return {
        text: `/code-map doesn't know "${oneLine(args)}". /code-map shows each change; /code-map hide and /code-map show hide or show the pane, and /code-map pane swaps.`,
        isTextDisplayOnly: true,
      }
    }

    // `/code-map hide` and `/code-map show` say which; `/code-map pane`
    // swaps. Hidden this way, or with its ✕, the pane stays hidden until
    // shown here. With fullscreen off under tmux, Claude Code gets no
    // clicks, so this is the way to hide it there.
    if (PANE_ARGS.includes(args)) {
      const isOpen = (await $.ui.panes()).some(pane => pane.id === PANE)

      if (args === 'hide' || (args === 'pane' && isOpen)) {
        await update($, closed, () => true)

        if (isOpen) await $.ui.close({ id: PANE })

        return { text: 'Code map pane hidden. /code-map show brings it back.' }
      }

      await update($, closed, () => false)
      await reveal($, where)

      return { text: 'Code map pane shown. /code-map hide hides it.' }
    }

    // Outside tmux, the map as text, for you alone.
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
        if (ran.exitCode !== 0 && ran.stderr.trim() !== '') {
          $.ui.toast(`Code map popup: ${oneLine(ran.stderr)}`)
        }
      })
      .catch(() => undefined)

    return {}
  })

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person') {
      await update($, closed, () => true)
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
        // A plan being saved is not code.
        !result.filePath.includes('/.claude/plans/')
      ) {
        const path = result.filePath
        const counts =
          result.type === 'create' && typeof result.content === 'string'
            ? { added: lineCount(result.content), removed: 0 }
            : counted(result.structuredPatch)
        const language = languageOf(path)
        const both = language ? texts(result) : undefined
        const now = language && both ? outline(both.after, language) : undefined
        const change =
          language && both && now
            ? {
                items: compared(outline(both.before, language), now),
                places: placesOf(now),
              }
            : undefined

        // Told inside the update, so two changes to a new file at once
        // don't both take it for new and start its diff over.
        let isNew = false

        await update($, files, list => {
          isNew = !list.some(file => file.path === path)

          return merged(list, path, counts, change)
        })
        await savedDiff($, where, path, isNew, hunks(result))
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

    return { ...base, text: `${base.text}\n\n${map}${diffs}` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const rows = rowsOf(await read($, files), await read($, plan), where.cwd, where.home, false)

    if (rows.length === 0) {
      return <Text dimColor>No code changed yet.</Text>
    }

    // What changed last, at the bottom, as the transcript runs. Every row is
    // drawn; the pane shows as many as fit, scrolled to the newest after
    // each change. The last row says where the changes themselves are:
    // Claude Code draws no pane title above the prompt.
    return (
      <Box flexDirection="column">
        {rows.map(row => {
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
              <Box key={row.key} flexDirection="row">
                <Box flexShrink={0}>
                  <Text dimColor>{row.isOpen ? '▾ ' : '▸ '}</Text>
                </Box>
                <Box flexGrow={1} flexShrink={1}>
                  <Text bold={!isPlanned} dimColor={isPlanned} wrap="truncate-start">
                    {row.label}
                  </Text>
                </Box>
                <Box flexShrink={0}>
                  {isPlanned ? (
                    <Text dimColor>{right}</Text>
                  ) : changes === '' ? null : (
                    <Text dimColor>{changes}</Text>
                  )}
                  {row.file === undefined ? null : (
                    <Text color="success"> +{row.file.added}</Text>
                  )}
                  {row.file === undefined ? null : (
                    <Text color="error"> −{row.file.removed}</Text>
                  )}
                </Box>
              </Box>
            )
          }

          if (row.type === 'why') {
            return (
              <Box key={row.key}>
                <Text dimColor wrap="truncate-end">
                  {'    '}
                  {row.text}
                </Text>
              </Box>
            )
          }

          if (row.type === 'planned') {
            return (
              <Box key={row.key} flexDirection="row">
                <Box flexShrink={0}>
                  <Text dimColor>{'  · '}</Text>
                </Box>
                <Box flexGrow={1} flexShrink={1}>
                  <Text dimColor wrap="truncate-end">
                    {row.item.name}
                  </Text>
                </Box>
                <Box flexShrink={0}>
                  <Text dimColor> planned</Text>
                </Box>
              </Box>
            )
          }

          const { item } = row

          return (
            <Box key={row.key} flexDirection="row">
              <Box flexShrink={0}>
                <Text color={MARK_COLOR[item.kind]}>
                  {'  '}
                  {MARK[item.kind]}{' '}
                </Text>
              </Box>
              <Box flexGrow={1} flexShrink={1}>
                <Text
                  wrap="truncate-end"
                  dimColor={item.kind === 'removed'}
                >
                  {item.name}
                </Text>
              </Box>
              {item.line === undefined ? null : (
                <Box flexShrink={0}>
                  <Text dimColor> {item.line}</Text>
                </Box>
              )}
            </Box>
          )
        })}
        <Text dimColor wrap="truncate-end">
          /code-map: see each change · /walkthrough: go through them · /code-map hide
        </Text>
      </Box>
    )
  })
}
