// What the small model is asked: a line for each change, and the files
// and methods a plan will write. Pure: the prompts alone, no engine.

import { MAX_PLAN } from './limits'

const WHY_ASK = `Claude has just changed a file in a code project. For each name listed below, write one plain line, at most 12 words, on what this change does to it and why, as far as the person's request shows. Start each line with a lowercase verb.

Reply with JSON alone, no prose, shaped like:
{"Order#tax": "adds 20% VAT so order totals include tax"}`

// The file's own line, as a turn ends: from everything the session has
// done to it, so each file's line says the same kind of thing.
const WHOLE_ASK = `Below is everything this session has changed in a file of a code project, as one diff. Write one plain line, at most 12 words, on what these changes do to the file and why, as far as the person's request shows, under the key "*". Then, for each name listed below, one line on what the changes do to it. Start each line with a lowercase verb.

Reply with JSON alone, no prose, shaped like:
{"*": "adds VAT to order totals", "Order#tax": "adds 20% VAT so order totals include tax"}`

export type Explaining = {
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
  // For the file's own line: the fingerprint of the whole diff given as
  // the change. Absent for one Edit's or Write's lines on its names.
  noted?: string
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

export type Reading = {
  text: string
  // Whether the small model may read a plan with no Structure section.
  mayAsk: boolean
  // False once a newer plan is approved: this one's reading is dropped.
  isLatest: () => boolean
}

// The ask for a change's lines: what you asked, the file, the names it
// touched, and the change.
export const whyAsked = (ask: Explaining): string => `${ask.noted === undefined ? WHY_ASK : WHOLE_ASK}

What the person asked, their latest message last:
${ask.asked === '' ? '(not known)' : ask.asked}

The file: ${ask.label}
The names: ${ask.names.length === 0 ? '(none)' : ask.names.join(', ')}

The change:
${ask.change}`

// The ask for a plan's files and methods: the plan, cut to the most read.
export const planAsked = (text: string): string => `${PLAN_ASK}${text.slice(0, MAX_PLAN)}`
