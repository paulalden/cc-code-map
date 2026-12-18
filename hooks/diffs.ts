// Each file's diff this session, kept in the session's folder and built
// with diff or git; and the code the pane shows for a row: a file's diff,
// or a method's lines, numbered, with what changed marked.

import type { EngineInterface } from 'claude-code'

import type { MapFile } from '../types'
import { beforeName, diffName } from './cache'
import type { Written } from './changes'
import { shown } from './paths'
import type { Row } from './rows'
import { RUN_MS } from './limits'
import { queued } from './state'
import type { CodeView, DiffView, Where, Whole } from './state'

const MAX_DIFF = 200_000

// What /walkthrough is shown of each file's diff, and of all of them.
const MAX_WALKTHROUGH_DIFF = 4000
const MAX_WALKTHROUGH_DIFFS = 16_000

// Tests and docs, which a walkthrough leaves out or takes last: their
// diffs have what room the code's leave.
export const isAside = (path: string): boolean =>
  /(^|\/)(tests?|specs?|__tests__|docs?)\//i.test(path) ||
  /[._-](test|spec)\.[a-z0-9]+$/i.test(path) ||
  /\.(md|markdown|txt|rst)$/i.test(path)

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
export const countsOf = (lines: readonly string[]): { added: number; removed: number } => ({
  added: lines.filter(line => line.startsWith('+')).length,
  removed: lines.filter(line => line.startsWith('-')).length,
})

// Adds a change to its file's diff, which starts again for a file new to
// the map: one a session before left there is not this one's.
export async function savedDiff(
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
    const held = where.built.diffs.get(path)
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

    where.built.diffs.set(path, text)
    where.built.views.delete(path)
    where.built.wholes.delete(path)

    if (dir !== undefined) await $.fs.write(at, text)
  })
}

// A file's diff as shown, built once until the file or the turn changes.
export async function diffOf($: EngineInterface, where: Where, path: string): Promise<DiffView> {
  const known = where.built.views.get(path)

  if (known !== undefined) return known

  const view = await builtDiff($, where, path)

  where.built.views.set(path, view)

  return view
}

// All this session did to a file, in one diff: from the file as it was
// before this session first changed it to the file now, so a change made
// any way, Bash too, is in it. Without that copy, as for a session that
// began before the map kept one, git's changes not yet committed; then
// the changes the map kept one by one; then the file's last commit. Each
// of those with a line saying which.
// A diff longer than a run of diff keeps.
const TRUNCATED = 'The diff is longer than the map reads: its start.'
// A file diff reads as binary, as one Bash wrote: no lines to show.
const BINARY = 'A binary file now: diff has no lines to show.'

async function builtDiff($: EngineInterface, where: Where, path: string): Promise<DiffView> {
  const before = where.dir === undefined ? undefined : `${where.dir}/${beforeName(path)}`

  if (before !== undefined && (await $.fs.exists(before).catch(() => false))) {
    const now = (await $.fs.exists(path).catch(() => false)) ? path : '/dev/null'
    const ran = await $.process.run(['diff', '-u', before, now], { timeoutMs: RUN_MS }).catch(() => undefined)

    // 0: the same; 1: they differ; 2: trouble. Longer than a run keeps,
    // the diff is cut: its last line, maybe part of one, goes, and it says so.
    if (ran !== undefined && ran.exitCode <= 1) {
      if (ran.exitCode === 1 && /^Binary files .* differ$/m.test(ran.stdout) && hunksOf(ran.stdout).length === 0) {
        return { lines: [], note: BINARY, source: 'session' }
      }

      return ran.isStdoutTruncated
        ? { lines: hunksOf(ran.stdout).slice(0, -1), note: TRUNCATED, source: 'session' }
        : { lines: hunksOf(ran.stdout), source: 'session' }
    }
  }

  const uncommitted = await gitDiffOf($, path, 'uncommitted')

  if (uncommitted.lines.length > 0) return uncommitted

  const text =
    where.built.diffs.get(path) ??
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
export async function keptBefore($: EngineInterface, where: Where, path: string, result: Written): Promise<void> {
  const dir = where.dir
  const text =
    typeof result.originalFile === 'string' ? result.originalFile : result.type === 'create' ? '' : undefined

  if (dir === undefined || text === undefined) return

  await queued($, where, 'keeping a file as it was', async () => {
    const at = `${dir}/${beforeName(path)}`

    if (!(await $.fs.exists(at).catch(() => true))) await $.fs.write(at, text)
  })
}

// Git's diff for a file: its changes not yet committed, or its last
// commit's. Hunks alone, and a line saying which.
async function gitDiffOf(
  $: EngineInterface,
  path: string,
  which: 'uncommitted' | 'commit',
): Promise<DiffView> {
  const folder = path.slice(0, path.lastIndexOf('/'))
  let isCut = false
  // Cut short, its last line may be part of one: left out, as diff's is,
  // and the note says so.
  const git = (argv: string[]) =>
    $.process
      .run(['git', '-C', folder, ...argv], { timeoutMs: RUN_MS })
      .then(
        ran => {
          if (ran.exitCode !== 0) return ''
          if (!ran.isStdoutTruncated) return ran.stdout

          isCut = true

          return ran.stdout.slice(0, Math.max(0, ran.stdout.lastIndexOf('\n')))
        },
        () => '',
      )
  const cut = (note: string) => (isCut ? `${note} ${TRUNCATED}` : note)

  if (which === 'uncommitted') {
    const lines = hunksOf(await git(['diff', 'HEAD', '--', path]))

    return lines.length > 0
      ? { lines, note: cut("Git's changes not yet committed:"), source: 'uncommitted' }
      : { lines: [], source: 'none' }
  }

  const last = await git(['log', '-1', '-p', '--format=%h %s', '--', path])
  const lines = hunksOf(last)

  return lines.length > 0
    ? { lines, note: cut(`No changes now. Its last commit, ${last.split('\n')[0]}:`), source: 'commit' }
    : { lines: [], source: 'none' }
}

// A file's whole diff, built once until the file or the turn changes.
async function wholeOf($: EngineInterface, where: Where, path: string): Promise<Whole | null> {
  const known = where.built.wholes.get(path)

  if (known !== undefined) return known

  const whole = await builtWhole($, where, path)

  where.built.wholes.set(path, whole)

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
      { timeoutMs: RUN_MS },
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
export const numbered = (line: number): string => String(line).padStart(5)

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
export async function codeFor($: EngineInterface, where: Where, row: Row): Promise<CodeView> {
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
      // With no lines, a note says why in their place.
      note: diff.lines.length === 0 ? undefined : diff.note,
      empty: diff.source === 'none' ? NO_RECORD : diff.lines.length === 0 && diff.note !== undefined ? diff.note : 'No changes to this file.',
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

// The session's diffs, for /walkthrough, so Claude goes through what was
// written, not what it recalls: in map order, each and all cut to a
// length. When they don't all fit, the code's are kept first, the newest
// first, then tests' and docs'; those left out are named. Under tmux,
// where the popup keeps them.
export async function diffsFor($: EngineInterface, where: Where, list: readonly MapFile[]): Promise<string> {
  // The code's diffs first, the newest first; then tests and docs.
  const newest = [...list].reverse()
  const order = [...newest.filter(file => !isAside(file.path)), ...newest.filter(file => isAside(file.path))]
  const kept = new Map<string, string>()
  const crowded = new Set<string>()
  let left = MAX_WALKTHROUGH_DIFFS

  for (const file of order) {
    if (left <= 0) {
      crowded.add(file.path)
      continue
    }

    const view = await diffOf($, where, file.path)
    const body = view.source === 'commit' || view.source === 'none' ? '' : view.lines.join('\n').trim()

    if (body === '') continue

    const room = Math.min(MAX_WALKTHROUGH_DIFF, left)
    const part = body.slice(0, room)
    const cut = body.length > room ? '\n… cut here: read the file for the rest' : ''

    kept.set(file.path, `${shown(file.path, where.cwd, where.home)}:\n\`\`\`diff\n${part}${cut}\n\`\`\``)
    left -= part.length
  }

  const parts = list.flatMap(file => kept.get(file.path) ?? [])
  const leftOut = list.filter(file => crowded.has(file.path)).map(file => shown(file.path, where.cwd, where.home))
  const more = leftOut.length === 0 ? '' : `\n\nLeft out for room: ${leftOut.join(', ')}. Read them if a step needs them.`

  return parts.length === 0 ? '' : `\n\nThe changes, as diffs, in the same order:\n\n${parts.join('\n\n')}${more}`
}

// A file as its repository's last commit holds it: where this session has
// no copy of its own, the start git's diff is from. None outside a
// repository, or for a file the commit lacks.
export async function headOf($: EngineInterface, path: string): Promise<string | undefined> {
  const at = path.lastIndexOf('/')
  const ran = await $.process
    .run(['git', '-C', path.slice(0, at), 'show', `HEAD:./${path.slice(at + 1)}`], { timeoutMs: RUN_MS })
    .catch(() => undefined)

  return ran !== undefined && ran.exitCode === 0 && !ran.isStdoutTruncated ? ran.stdout : undefined
}

// The repository a file is in: the nearest folder above it holding .git,
// below your home. Remembered by folder, so each is looked at once.
export async function rootOf($: EngineInterface, where: Where, path: string): Promise<string | undefined> {
  const walked: string[] = []
  let dir = path.slice(0, path.lastIndexOf('/'))
  let root: string | null = null

  while (dir !== '' && dir !== where.home) {
    const known = where.built.roots.get(dir)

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

  for (const one of walked) where.built.roots.set(one, root)

  return root ?? undefined
}
