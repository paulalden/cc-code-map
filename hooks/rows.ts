// The pane's rows: each file, its classes and methods, and what a plan
// has still to write, in the order the pane lists them. Pure: no engine,
// no state.

import type { MapFile, MapItem, PlanFile, PlanItem, WalkStep } from '../types'
import { MARK } from './colours'
import { labelOf, sameName, samePath, shown } from './paths'

// Each row's `path` is its file's key: the file's path, or for a planned
// file the plan's.
export type Row =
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
  // A walkthrough's step, in the route's order: by its place, its title,
  // and what it is, a method or a file; and the row whose code it shows,
  // none for Try it.
  | { type: 'step'; key: string; path: string; at: number; title: string; label: string; target?: Row }

// While walking, the list is the route: a row a step, Try it last. A step
// on the same row as an earlier one is left out, as its row is the same.
export const stepRows = (
  steps: readonly WalkStep[],
  list: readonly MapFile[],
  cwd: string,
  home: string,
  tryKey: string,
): Row[] => {
  const rows: Row[] = []

  for (const [at, step] of steps.entries()) {
    if (step.path === undefined) {
      rows.push({ type: 'step', key: tryKey, path: '', at, title: step.title, label: '' })
      continue
    }

    const file = list.find(one => one.path === step.path)
    const item = file?.items.find(one => one.name === step.name)
    const key = step.name === undefined ? step.path : `${step.path} ${step.name}`

    if (rows.some(row => row.key === key)) continue

    const target: Row | undefined =
      file === undefined
        ? undefined
        : item !== undefined
          ? { type: 'item', key, path: file.path, item }
          : { type: 'file', key, path: file.path, label: '', file, isOpen: true, count: file.items.length }

    rows.push({
      type: 'step',
      key,
      path: step.path,
      at,
      title: step.title,
      label: step.name ?? labelOf(step.path, file?.root, cwd, home),
      ...(target === undefined ? {} : { target }),
    })
  }

  return rows
}

// The pane opens the files it is given, or else the file changed last; the
// popup opens every file.
export const rowsOf = (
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
export const listing = (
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
