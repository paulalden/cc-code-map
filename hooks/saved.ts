// The map as savedList keeps it in map.json, and the checks restored reads
// it back through: anything not as savedList wrote it is left out. Pure:
// no engine, no state.

import type { MapFile, MapItem, PlanFile, PlanItem, Walk, WalkStep } from '../types'
import { KINDS } from './plan'
import { MAP_FILE } from './cache'
import { NO_WALK } from './walkthrough'

// The map as savedList keeps it in the session's folder.
export type SavedMap = { files: MapFile[]; plan: PlanFile[]; closed: boolean; walk?: Walk }

// "2 files", "1 plan"; nothing for none.
const counting = (count: number, what: string): string =>
  count === 0 ? '' : `${count} ${what}${count === 1 ? '' : 's'}`

const isText = (value: unknown): value is string => typeof value === 'string'
const isTextOrNone = (value: unknown): boolean => value === undefined || isText(value)
const isLineOrNone = (value: unknown): boolean => value === undefined || Number.isInteger(value)
const isKind = (value: unknown): boolean => KINDS.some(kind => kind === value)

// A file of a saved map, as savedList wrote it: drawn, anything else could
// throw, or show what was never there.
export const isSavedFile = (value: unknown): value is MapFile => {
  if (typeof value !== 'object' || value === null) return false

  const { path, root, added, removed, items, why, noted } = value as Partial<Record<keyof MapFile, unknown>>

  return (
    isText(path) &&
    isTextOrNone(root) &&
    Number.isInteger(added) &&
    Number.isInteger(removed) &&
    isTextOrNone(why) &&
    isTextOrNone(noted) &&
    Array.isArray(items) &&
    items.every(item => {
      if (typeof item !== 'object' || item === null) return false

      const { name, kind, line, end, why: itemWhy } = item as Partial<Record<keyof MapItem, unknown>>

      return isText(name) && isKind(kind) && isLineOrNone(line) && isLineOrNone(end) && isTextOrNone(itemWhy)
    })
  )
}

// A plan's file of a saved map, as savedList wrote it.
export const isSavedPlan = (value: unknown): value is PlanFile => {
  if (typeof value !== 'object' || value === null) return false

  const { path, items, why } = value as Partial<Record<keyof PlanFile, unknown>>

  return (
    isText(path) &&
    isTextOrNone(why) &&
    Array.isArray(items) &&
    items.every(item => {
      if (typeof item !== 'object' || item === null) return false

      const { name, kind, why: itemWhy } = item as Partial<Record<keyof PlanItem, unknown>>

      return isText(name) && isKind(kind) && isTextOrNone(itemWhy)
    })
  )
}

// A walk as map.json kept it, checked: none, if any of it is not whole.
const isRange = (range: unknown): range is [number, number] =>
  Array.isArray(range) && range.length === 2 && range.every(Number.isInteger)

export const walkOf = (saved: unknown): Walk => {
  if (typeof saved !== 'object' || saved === null) return NO_WALK

  const { goal, steps, at, lines, walked, notes } = saved as Partial<Record<keyof Walk, unknown>>
  const isStep = (step: unknown): step is WalkStep =>
    typeof step === 'object' &&
    step !== null &&
    typeof (step as WalkStep).title === 'string' &&
    ['string', 'undefined'].includes(typeof (step as WalkStep).path) &&
    ['string', 'undefined'].includes(typeof (step as WalkStep).name) &&
    ((step as WalkStep).lines === undefined || (Array.isArray((step as WalkStep).lines) && (step as WalkStep).lines!.every(isRange))) &&
    ((step as WalkStep).notes === undefined || (Array.isArray((step as WalkStep).notes) && (step as WalkStep).notes!.every(isText)))

  if (
    !Array.isArray(steps) ||
    !steps.every(isStep) ||
    !Number.isInteger(at) ||
    !Array.isArray(lines) ||
    !lines.every(isRange) ||
    !Array.isArray(walked) ||
    !walked.every(Number.isInteger) ||
    !(notes === undefined || (Array.isArray(notes) && notes.every(isText))) ||
    !(goal === undefined || typeof goal === 'string')
  ) {
    return NO_WALK
  }

  // A walk saved before notes, or with none yet, has none.
  // A walk saved before goals has none.
  return {
    ...(goal === undefined ? {} : { goal: goal as string }),
    steps,
    at: at as number,
    lines,
    walked: walked as number[],
    ...(notes === undefined ? {} : { notes }),
  }
}

// A saved map read back, as text: the map, its files and plans not whole
// left out and said in `left`; or, for one not whole at all, the problem.
export const mapRead = (
  text: string,
): { map: Required<SavedMap>; left?: string } | { problem: string } => {
  let saved: unknown

  try {
    saved = JSON.parse(text)
  } catch {
    return { problem: `${MAP_FILE} is not whole` }
  }

  if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) {
    return { problem: `${MAP_FILE} holds no map` }
  }

  const map = saved as Partial<Record<keyof SavedMap, unknown>>

  if (!Array.isArray(map.files)) return { problem: `${MAP_FILE} holds no list of files` }

  const savedPlans = Array.isArray(map.plan) ? map.plan : []
  const list = map.files.filter(isSavedFile)
  const plans = savedPlans.filter(isSavedPlan)
  const left = [
    counting(map.files.length - list.length, 'file'),
    counting(savedPlans.length - plans.length, 'plan'),
  ].filter(part => part !== '')

  return {
    map: { files: list, plan: plans, closed: map.closed === true, walk: walkOf(map.walk) },
    ...(left.length === 0 ? {} : { left: `${left.join(' and ')} not whole, left out` }),
  }
}
