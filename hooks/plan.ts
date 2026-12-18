// A plan, read: by the small model's reply, or from its Structure section;
// checked and capped before it is kept. Pure: no engine, no state.

import type { PlanFile, PlanItem } from '../types'
import { MAX_FILES, MAX_ITEMS, MAX_WHY } from './limits'

// The JSON in a reply, which may come wrapped in a code fence or a line of
// prose.
export const parsed = (text: string, open: string, close: string): unknown => {
  const start = text.indexOf(open)
  const end = text.lastIndexOf(close)

  if (start === -1 || end <= start) return undefined

  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return undefined
  }
}

export const oneLine = (text: string): string => {
  // Control characters, as escapes the popup would draw, go too.
  const line = text.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim()

  return line.length > MAX_WHY ? `${line.slice(0, MAX_WHY - 1)}…` : line
}

// A note begun as a sentence, as "Adds tax", begins as the rest do, "adds
// tax". A first word in capitals, as README, or a name, as Order#tax, is
// kept as it is.
export const lowered = (line: string): string =>
  /^[A-Z][a-z]*\b/.test(line) && !/^[A-Za-z]+[#.:]/.test(line) ? `${line[0]!.toLowerCase()}${line.slice(1)}` : line

export const KINDS = ['added', 'changed', 'removed'] as const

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
export const planned = (reply: string): PlanFile[] => checkedPlan(parsed(reply, '[', ']'))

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
export const structured = (text: string): PlanFile[] => {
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
