// The outline of a file: its classes, modules, methods and functions, by
// language. Pure: no engine, no state.

// A definition is found by its first line, which is never this long: a
// longer line is skipped, as the patterns slow on one. A file longer than
// the most lines is not outlined: the outline takes time with its length.
const MAX_DEFINITION = 400
const MAX_OUTLINE_LINES = 20_000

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

export type Language = {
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
export const languageOf = (path: string, text = ''): Language | undefined => {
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

export type Definition = {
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
export const outline = (text: string, language: Language): Definition[] => {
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
