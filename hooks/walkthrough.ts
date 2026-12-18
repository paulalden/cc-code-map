// /walkthrough's tool: its spec, and the checks a call's route and lines
// go through before the pane moves; and its answers, the step's code
// written out for Claude. Pure: no engine, no state.

import type { ToolSpec } from 'claude-code'

import type { MapFile, PlanFile, Walk, WalkStep } from '../types'
import { sameName, samePath, shown } from './paths'
import { oneLine } from './plan'
import { numbered } from './diffs'
import type { CodeView, Where } from './state'

// The tool /walkthrough has Claude move the pane with, as Claude calls it:
// by a prefix, or by the name alone. The hook answers only the name the
// registration gave back.
const WALK_TOOL = 'walkthrough'
export const WALK_TOOL_NAMES = /(?:^|__)walkthrough$/

// What n in the pane sends for the next step.
export const WALK_NEXT = 'Next step.'

// The most steps a route takes, Try it among them, and lines pointed at in
// one; the longest title; the most of a step's code a call answers with;
// and the most notes on a step, and the longest.
const MAX_WALK_STEPS = 9
const MAX_WALK_RANGES = 10
const MAX_WALK_TITLE = 60
export const MAX_WALK_CODE = 80
const MAX_WALK_NOTES = 5
const MAX_WALK_NOTE = 120
// The goal, drawn above every step: two or three rows, wrapped.
const MAX_WALK_GOAL = 240

// The code starts this many lines above the first line pointed at.
export const WALK_LEAD = 1

// The row of the last step, how to try the change, which has no file.
export const TRY_KEY = 'try it'

// What n sends for a step Claude has still to write notes on.
export const stepAsked = (at: number, from: number): string => (at === from + 1 ? WALK_NEXT : `Step ${at + 1}.`)
export const WALK_SPEC: ToolSpec = {
  name: WALK_TOOL,
  title: 'Code map walkthrough',
  description:
    "For /walkthrough only. Shows a walkthrough in the code map pane: the route listed, each step's code beside it, the lines that matter tinted, and your `notes` on it above the code, for the person to read there. Give the whole route in one call, as `steps` with `step: 1`, each step with its `lines` and `notes`: the pane then goes from step to step itself as the person presses n and p, with no call to you. Call it with `end: true` when the walkthrough is over. A step given without notes is shown by a call with its `step`, `lines` and `notes` when the person reaches it.",
  inputSchema: {
    type: 'object',
    properties: {
      goal: {
        type: 'string',
        description:
          'Given with the route: one or two sentences, under 240 characters, on what the person asked for and what the work does for them now, as they would see it. The pane shows it above every step.',
      },
      steps: {
        type: 'array',
        description:
          'The route, in the order the code runs, given once at the start: at most 9 steps, Try it among them. Each step is a file, or a class or method in one, as the code map lists them. The last step is { "title": "Try it" }, with no path.',
        items: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'The file, as the code map lists it.' },
            name: {
              type: 'string',
              description: 'A class or method in it, as the code map lists it; left out for the whole file.',
            },
            title: {
              type: 'string',
              description:
                'A short sentence, under 60 characters, on what happens at this step, as "A turn ends: every file is read again". Not a name or a label.',
            },
            lines: {
              type: 'array',
              description: 'The lines that matter in it, as numbered in the file now: ranges, as [[12, 15], [20, 20]].',
              items: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 2, maxItems: 2 },
            },
            notes: {
              type: 'array',
              description:
                'What the pane shows above its code, a line each, under 120 characters, for someone who did not write it: "What it does: " what happens here, in the words of what the person sees; "Why it changed: " the problem it solves, what was wrong or missing before; "Look at: " what to see in the lines; "How it fits: " what runs it, and what it runs next. At Try it: "Run: …", "See: …". Plain words; no code; any name the code makes up explained the first time.',
              items: { type: 'string' },
              maxItems: 5,
            },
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
      notes: {
        type: 'array',
        description:
          'What the pane shows above its code, a line each, under 120 characters, for someone who did not write it: "What it does: " what happens here, in the words of what the person sees; "Why it changed: " the problem it solves, what was wrong or missing before; "Look at: " what to see in the lines; "How it fits: " what runs it, and what it runs next. At Try it: "Run: …", "See: …". Plain words; no code; any name the code makes up explained the first time.',
        items: { type: 'string' },
        maxItems: 5,
      },
      end: { type: 'boolean', description: 'Ends the walkthrough: the pane shows the map again.' },
    },
  },
  isDeferred: false,
  isReadOnly: true,
}

// What the tool's answer tells Claude to do next. Its notes, not given:
// call again with them. Given: nothing in the chat, the pane says it all.
export const WALK_NOTES =
  'Now call this tool again with this `step` and its `notes`, for the pane to show above the code: four lines, each under 120 characters, for someone who did not write the code. "What it does: " what happens here, in the words of what the person sees. "Why it changed: " the problem it solves: what was wrong or missing before. "Look at: " the lines that matter, and what to see in them. "How it fits: " what runs it, and what it runs next. Plain words; don\'t quote the code; explain any name the code makes up. If the lines you pointed at are wrong, give the right `lines` with them. Say nothing in the chat.'

export const WALK_SHOWN =
  'Say nothing in the chat: the pane shows it. Stop and wait: I say next, or press n in the pane, for the next step, or ask for another, as back or step 3. If I ask a question, answer it briefly in the chat, then wait again.'

export const WALK_TRY =
  'Now call this tool again with this `step` and its `notes`, for the pane to show: "Run: " the command to run or the key to press, and "See: " what I should see, each under 120 characters. Say nothing in the chat.'

export const WALK_TRIED =
  'Say nothing in the chat: the pane shows how to try it. Stop. When I move on to other work, call this tool with end: true.'

// The whole route given with its notes: the pane goes on alone.
export const WALK_GIVEN =
  "Say nothing in the chat: the pane shows the walk, and goes from step to step as I press n and p, with no call to you. If I ask a question, my message says the step the pane is on: answer it briefly in the chat, then wait. When I move on to other work, call this tool with end: true."

// What a message typed while walking carries for Claude: the step shown.
export const walkContext = (w: Walk, where: Where): string => {
  const step = w.steps[w.at]!

  return `The code map pane is on step ${w.at + 1} of ${w.steps.length} of the walkthrough: ${stepLabel(step, where)}, "${step.title}".${w.lines.length === 0 ? '' : ` Its lines: ${w.lines.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(', ')}.`}`
}

export type WalkInput = { goal?: unknown; steps?: unknown; step?: unknown; lines?: unknown; notes?: unknown; end?: unknown }

export type WalkAnswer = { result: string } | { deny: string }

// A step's row in the list: its method's, else its file's; none for the
// last, how to try the change.
export const stepKey = (step: WalkStep): string | undefined =>
  step.path === undefined ? undefined : step.name === undefined ? step.path : `${step.path} ${step.name}`

export const stepLabel = (step: WalkStep, where: Where): string => {
  if (step.path === undefined) return step.title

  const path = shown(step.path, where.cwd, where.home)

  return step.name === undefined ? path : `${step.name} in ${path}`
}

export const isNone = (value: unknown): boolean => value === undefined || value === null || value === ''

// The route the tool was given, each step found on the map; else why not,
// for Claude to put right.
export function routeOf(input: unknown, list: readonly MapFile[], where: Where): WalkStep[] | string {
  if (!Array.isArray(input) || input.length === 0) {
    return '`steps` is a list of steps: each a `title`, with the `path` and `name` the code map lists, or neither for the last, Try it.'
  }

  if (input.length > MAX_WALK_STEPS) {
    return `At most ${MAX_WALK_STEPS} steps, Try it among them: walk the main path of one piece of work, through the classes and methods that matter, and leave the rest out.`
  }

  const paths = list.map(file => shown(file.path, where.cwd, where.home))
  const steps: WalkStep[] = []

  for (const [at, one] of input.entries()) {
    const { path, name, title, lines, notes } = (typeof one === 'object' && one !== null ? one : {}) as Record<string, unknown>
    const label = `Step ${at + 1}`

    if (typeof title !== 'string' || title.trim() === '') return `${label} has no title.`

    const short = oneLine(title).slice(0, MAX_WALK_TITLE)
    const ranges = rangesOf(lines)

    if (typeof ranges === 'string') return `${label}: ${ranges}`

    const said = notesOf(notes)

    if (said !== undefined && !Array.isArray(said)) return `${label}: ${said.problem}`

    // Its lines and notes, as given.
    const extra = { ...(ranges.length === 0 ? {} : { lines: ranges }), ...(said === undefined ? {} : { notes: said }) }

    if (isNone(path)) {
      if (!isNone(name)) return `${label} names ${String(name)} but no path.`
      if (ranges.length > 0) return `${label}, Try it, has no file: give it notes, not lines.`

      steps.push({ title: short, ...extra })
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
      steps.push({ path: file.path, title: short, ...extra })
      continue
    }

    if (typeof name !== 'string') return `${label}'s name is not text.`

    const exact = file.items.filter(item => item.name === name)
    const near = exact.length > 0 ? exact : file.items.filter(item => sameName(item.name, name))

    if (near.length !== 1) {
      const names = file.items.map(item => item.name).join(', ')

      return `${label}: ${near.length === 0 ? 'no' : 'more than one'} ${name} in ${shown(file.path, where.cwd, where.home)} on the code map. Its classes and methods: ${names === '' ? 'none' : names}. Or leave the name out, for the whole file.`
    }

    steps.push({ path: file.path, name: near[0]!.name, title: short, ...extra })
  }

  return steps
}

// The lines a call points at, as ranges; one line, as 12, is a range of
// one. Else why not.
export function rangesOf(input: unknown): [number, number][] | string {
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

// Claude's notes on a step, a line each, for the pane; none given, none.
// Else why not: a note too long is refused, not cut, so none is half said.
// The walk's goal, as one line of plain text; none, if not given.
export function goalOf(input: unknown): string | undefined | { problem: string } {
  if (isNone(input)) return undefined
  if (typeof input !== 'string') return { problem: '`goal` is text: what was asked for, and what the work does now.' }

  // eslint-disable-next-line no-control-regex
  const line = input.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim()

  if (line.length > MAX_WALK_GOAL) {
    return { problem: `\`goal\` is ${line.length} characters: keep it under ${MAX_WALK_GOAL}, one or two sentences.` }
  }

  return line === '' ? undefined : line
}

export function notesOf(input: unknown): string[] | undefined | { problem: string } {
  if (isNone(input)) return undefined

  const wrong = `\`notes\` is a list of 1 to ${MAX_WALK_NOTES} lines of text, as ["What it does: …", "Why it changed: …", "Look at: …", "How it fits: …"].`

  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_WALK_NOTES) return { problem: wrong }

  const notes: string[] = []

  for (const [at, note] of input.entries()) {
    if (typeof note !== 'string') return { problem: wrong }

    // One line of plain text: no escapes or other control characters.
    // eslint-disable-next-line no-control-regex
    // Not oneLine, which cuts to its own length.
    const line = note.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim()

    if (line === '') return { problem: `Note ${at + 1} is empty.` }
    if (line.length > MAX_WALK_NOTE) {
      return { problem: `Note ${at + 1} is ${line.length} characters: keep each under ${MAX_WALK_NOTE}, so the pane keeps room for the code.` }
    }

    notes.push(line)
  }

  return notes
}

// One piece of work on the map, for /walkthrough: the files of one
// repository, the one named after /walkthrough, else the one changed last;
// what the plan has still to write there; and the others, by name.
export type Work = {
  label: string
  files: MapFile[]
  plans: PlanFile[]
  others: { label: string; count: number }[]
  // What was named and matched nothing, said so.
  unmatched?: string
}

const OUTSIDE = 'files outside a repository'

// What was typed after /walkthrough, as the skill's text carries it.
export const argsOf = (text: string): string => /^ARGUMENTS:[ \t]*(.*)$/m.exec(text)?.[1]?.trim() ?? ''

export function workOf(
  list: readonly MapFile[],
  plans: readonly PlanFile[],
  named: string,
  cwd: string,
  home: string,
): Work {
  const groups = new Map<string, MapFile[]>()

  for (const file of list) groups.set(file.root ?? '', [...(groups.get(file.root ?? '') ?? []), file])

  const labelOf = (root: string) => (root === '' ? OUTSIDE : shown(root, cwd, home))
  const latest = list.at(-1)?.root ?? ''
  const wanted = named.toLowerCase()
  // Named: the repository of that name, else the newest whose path holds it.
  const roots = [...groups.keys()].filter(root => root !== '').reverse()
  const match =
    wanted === ''
      ? undefined
      : (roots.find(root => root.slice(root.lastIndexOf('/') + 1).toLowerCase() === wanted) ??
        roots.find(root => labelOf(root).toLowerCase().includes(wanted)))
  const root = match ?? latest
  const files = groups.get(root) ?? []
  const isOurs = (plan: PlanFile) => files.some(file => samePath(file.path, plan.path, cwd, home))
  const isNobodys = (plan: PlanFile) => !list.some(file => samePath(file.path, plan.path, cwd, home))
  // A plan's file not written yet: with the repository it is in, else with
  // the work changed last.
  const full = (path: string) =>
    path.startsWith('/') ? path : path.startsWith('~/') ? `${home}${path.slice(1)}` : `${cwd}/${path}`
  const homeOf = (path: string) => roots.find(one => full(path).startsWith(`${one}/`)) ?? latest

  return {
    label: labelOf(root),
    files,
    plans: plans.filter(plan => isOurs(plan) || (isNobodys(plan) && homeOf(plan.path) === root)),
    others: [...groups.entries()]
      .filter(([other]) => other !== root)
      .map(([other, them]) => ({ label: labelOf(other), count: them.length })),
    ...(wanted !== '' && match === undefined ? { unmatched: named } : {}),
  }
}

// A walk to carry on in a walk of this work: each of its steps in it, and
// no longer than a route may be now. One of other work, or saved before the
// cap, as a long walk over many repositories, starts again.
export const isWalkOf = (w: Walk, files: readonly MapFile[]): boolean =>
  w.steps.length <= MAX_WALK_STEPS &&
  w.steps.every(step => step.path === undefined || files.some(file => file.path === step.path))

export const isPointedAt = (w: Walk, line: number | undefined): boolean =>
  line !== undefined && w.lines.some(([from, to]) => line >= from && line <= to)

// The walk on step `at`: its lines and notes as given, else as the step
// keeps them, from the route or an earlier call; kept on the step too, so
// going back to it needs no call. And the steps walked.
export function walkTo(
  w: Walk,
  at: number,
  isNew: boolean,
  lines: [number, number][] | undefined,
  notes: string[] | undefined,
): Walk {
  const step = w.steps[at]
  const isAgain = !isNew && at === w.at
  const pointed = step?.path === undefined ? [] : (lines ?? step.lines ?? (isAgain ? w.lines : []))
  const kept = notes ?? step?.notes ?? (isAgain ? w.notes : undefined)
  const steps =
    step === undefined
      ? w.steps
      : w.steps.map((one, place) =>
          place !== at
            ? one
            : { ...one, ...(pointed.length === 0 ? {} : { lines: pointed }), ...(kept === undefined ? {} : { notes: kept }) },
        )

  return {
    ...(w.goal === undefined ? {} : { goal: w.goal }),
    steps,
    at,
    lines: pointed,
    walked: [...new Set([...w.walked, at])].sort((a, b) => a - b),
    ...(kept === undefined ? {} : { notes: kept }),
  }
}

// Whether the pane can show step `at` itself: it has notes to show.
export const isShowable = (w: Walk, at: number): boolean => (w.steps[at]?.notes?.length ?? 0) > 0

// Lines pointed at, none of them in the step's code: refused, so the pane
// never tints, or notes never point at, what is not there.
export const isMissed = (w: Walk, code: { lines: readonly { line?: number }[] } | undefined): boolean =>
  w.lines.length > 0 &&
  code !== undefined &&
  code.lines.length > 0 &&
  !code.lines.some(line => isPointedAt(w, line.line))

// No walkthrough under way: no steps, on none.
export const NO_WALK: Walk = { steps: [], at: -1, lines: [], walked: [] }
export const isWalkOn = (w: Walk): boolean => w.at >= 0 && w.at < w.steps.length

// A step's code for Claude, numbered as in the file now, the lines it
// pointed at marked ▌.
export function codeText(code: CodeView | undefined, w: Walk): string {
  const lines = (code?.lines ?? []).slice(0, MAX_WALK_CODE).map(line => {
    const isRemoved = line.number === undefined && line.text.startsWith('-')
    const number = line.number ?? (line.line === undefined || isRemoved ? '     ' : numbered(line.line))

    return `${isPointedAt(w, line.line) ? '▌' : ' '}${number} ${line.text}`
  })
  const rest = (code?.lines.length ?? 0) - MAX_WALK_CODE
  const more = rest > 0 ? `\n… and ${rest} more line${rest === 1 ? '' : 's'}, left out here: read the file for them.` : ''

  return lines.length === 0 ? (code?.empty ?? 'It is not on the code map now.') : `\`\`\`\n${lines.join('\n')}${more}\n\`\`\``
}

// The tool's answer for the step shown: where it is, its code, the steps
// still to walk, and what Claude does next: give its notes, or, given,
// say nothing in the chat.
export function walkAnswer(where: Where, w: Walk, code: CodeView | undefined): string {
  const step = w.steps[w.at]!
  const of = `Step ${w.at + 1} of ${w.steps.length}`
  const ahead = w.steps.slice(w.at + 1).map((one, i) => `${w.at + 2 + i}. ${stepLabel(one, where)}`)
  const still = ahead.length === 0 ? 'This is the last step.' : `Still to walk: ${ahead.join('; ')}.`
  const hasNotes = (w.notes?.length ?? 0) > 0

  if (step.path === undefined) {
    return [`${of}: ${step.title}.${hasNotes ? ' The pane shows your notes.' : ''}`, still, hasNotes ? WALK_TRIED : WALK_TRY].join('\n\n')
  }

  // Lines that miss the code are refused before this.
  const isMarked = (code?.lines ?? []).some(line => isPointedAt(w, line.line))
  const marked = isMarked ? ', the lines you pointed at marked ▌' : ''
  const shows = hasNotes ? 'The pane shows your notes above its code' : 'The pane shows its code'

  return [`${of}: ${stepLabel(step, where)}, "${step.title}". ${shows}${marked}:`, codeText(code, w), still, hasNotes ? WALK_SHOWN : WALK_NOTES].join('\n\n')
}
