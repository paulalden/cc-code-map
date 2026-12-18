// The popup's list: one line a row, its fields by tab, as bin/code-map-view
// reads them. Pure: no engine, no state.

import type { MapFile, PlanFile } from '../types'
import { diffName } from './cache'
import { MARK, sgr } from './colours'
import type { Colours } from './colours'
import { rowsOf } from './rows'

// Tabs part a line's fields, so no field may hold one; and fzf draws
// escapes, so no field holds a control character.
const field = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')

export type Line = {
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
export const popupList = (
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
    } else if (row.type === 'item') {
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
