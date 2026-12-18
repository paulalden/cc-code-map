// What a change did: the classes and methods it added, changed or removed,
// found by outlining the file before and after, and the diff's text and
// counts. Pure: no engine, no state.

import type { MapFile, MapItem } from '../types'
import { MAX_CHANGE, MAX_FILES, MAX_ITEMS } from './limits'
import { languageOf, outline } from './outline'
import type { Definition } from './outline'

// Where each definition now starts and ends, by name.
export type Places = ReadonlyMap<string, { line: number; end: number }>

export const placesOf = (definitions: readonly Definition[]): Places =>
  new Map(definitions.map(one => [one.name, { line: one.line, end: one.end }]))

// What one change did to the file's definitions, outlined before and after.
export const compared = (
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
export const laid = (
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

// The parts of an Edit's or a Write's result the map reads.
export type Written = {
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
export const changeOf = (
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
export const merged = (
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
export const changeText = (result: Written): string => {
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
export const hunks = (result: Written): string => {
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

// A short fingerprint of a text, as a file's diff: the same text, the same
// fingerprint. Not for security: to tell whether a diff has changed.
export const fingerprint = (text: string): string => {
  let hash = 5381

  for (let i = 0; i < text.length; i += 1) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0

  return `${hash.toString(36)}.${text.length.toString(36)}`
}
