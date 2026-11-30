import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { MapFile, MapItem } from '../types'

const PANE = 'code-map'
const TITLE = 'Code map'
const COMMAND = 'code-map'

// Above the prompt, the pane asks for this many rows, not a third of the
// screen. Docked beside a fullscreen transcript, it takes the dock's height.
const ROWS = 8

// The session's files, oldest first, and each file's items. Capped, as
// state is kept whole.
const MAX_FILES = 200
const MAX_ITEMS = 100

const files = atom({ plugin: 'cc-code-map', key: 'files' } as const, [], {
  shape: 'files-1',
})

// Set when you close the pane: a change then leaves it closed, and
// /code-map opens it again.
const closed = atom({ plugin: 'cc-code-map', key: 'closed' } as const, false, {
  shape: 'closed-1',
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
  // From 1.
  line: number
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

    return {
      key: count > 1 ? `${one.name} ${count}` : one.name,
      name: one.name,
      kind: one.kind,
      line: one.at + 1,
      body: lines.slice(one.at, last).join('\n'),
    }
  })
}

// What one change did to the file's definitions.
const compared = (
  before: string,
  after: string,
  language: Language,
): MapItem[] => {
  const old = new Map(outline(before, language).map(one => [one.key, one]))
  const items: MapItem[] = []

  for (const now of outline(after, language)) {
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
  lines: ReadonlyMap<string, number>,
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
    const line =
      item.kind === 'removed' ? undefined : (lines.get(item.name) ?? item.line)

    return line === undefined
      ? { name: item.name, kind: item.kind }
      : { name: item.name, kind: item.kind, line }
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
  change: { items: MapItem[]; lines: ReadonlyMap<string, number> } | undefined,
): MapFile[] => {
  const before = list.find(file => file.path === path)
  const file: MapFile = {
    path,
    added: (before?.added ?? 0) + counts.added,
    removed: (before?.removed ?? 0) + counts.removed,
    items: change
      ? laid(before?.items ?? [], change.items, change.lines)
      : (before?.items ?? []),
  }

  return [...list.filter(one => one.path !== path), file].slice(-MAX_FILES)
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
  | { type: 'file'; file: MapFile }
  | { type: 'item'; file: MapFile; item: MapItem }

export const register: Register = on => {
  // The session's folder and your home, for showing paths.
  let cwd = ''
  let home = ''

  on('session.start', async ($, e, next) => {
    cwd = e.cwd
    home = (await $.env.get('HOME').catch(() => undefined)) ?? ''
    await $.command.register({
      name: COMMAND,
      description:
        'Show the files Claude changed this session, and their classes and methods',
    })

    return next(e)
  })

  // Opens the pane, or closes it. Closed this way, or with its ✕, it stays
  // shut until opened here. With fullscreen off under tmux, Claude Code
  // gets no clicks, so this is the way to close it there.
  on('command.run', { command: COMMAND }, async $ => {
    const isOpen = (await $.ui.panes()).some(pane => pane.id === PANE)

    if (isOpen) {
      await update($, closed, () => true)
      await $.ui.close({ id: PANE })

      return { text: 'Code map closed. /code-map opens it again.' }
    }

    await update($, closed, () => false)
    await $.ui.open({ id: PANE, title: TITLE, rows: ROWS })
    void $.ui.scroll({ in: PANE, to: 'end' }).catch(() => undefined)

    return { text: 'Code map opened. /code-map closes it.' }
  })

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person') {
      await update($, closed, () => true)
    }

    return next(e)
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
        result.staged !== true
      ) {
        const path = result.filePath
        const counts =
          result.type === 'create' && typeof result.content === 'string'
            ? { added: lineCount(result.content), removed: 0 }
            : counted(result.structuredPatch)
        const language = languageOf(path)
        const both = language ? texts(result) : undefined
        const change =
          language && both
            ? {
                items: compared(both.before, both.after, language),
                lines: new Map(
                  outline(both.after, language).map(one => [one.name, one.line]),
                ),
              }
            : undefined

        await update($, files, list => merged(list, path, counts, change))

        const isOpen = (await $.ui.panes()).some(pane => pane.id === PANE)

        if (!isOpen && !(await read($, closed))) {
          await $.ui.open({ id: PANE, title: TITLE, rows: ROWS })
        }

        // The newest change in view.
        if (isOpen || !(await read($, closed))) {
          void $.ui.scroll({ in: PANE, to: 'end' }).catch(() => undefined)
        }
      }
    } catch {
      // Left out of the map.
    }

    return ran
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const list = await read($, files)

    if (list.length === 0) {
      return <Text dimColor>No code changed yet.</Text>
    }

    // What changed last, at the bottom, as the transcript runs. Every row is
    // drawn; the pane shows as many as fit, scrolled to the newest after
    // each change.
    const rows: Row[] = list.flatMap((file): Row[] => [
      { type: 'file', file },
      ...file.items.map((item): Row => ({ type: 'item', file, item })),
    ])

    return (
      <Box flexDirection="column">
        {rows.map(row => {
          if (row.type === 'file') {
            return (
              <Box key={row.file.path} flexDirection="row">
                <Box flexGrow={1} flexShrink={1}>
                  <Text bold wrap="truncate-start">
                    {shown(row.file.path, cwd, home)}
                  </Text>
                </Box>
                <Box flexShrink={0}>
                  <Text color="success"> +{row.file.added}</Text>
                  <Text color="error"> −{row.file.removed}</Text>
                </Box>
              </Box>
            )
          }

          const { item } = row

          return (
            <Box key={`${row.file.path} ${item.name}`} flexDirection="row">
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
      </Box>
    )
  })
}
