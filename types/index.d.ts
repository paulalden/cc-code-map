// What the code map keeps for the session.

// A class, module, method or function a change touched.
export type MapItem = {
  // As written in the file, qualified by what holds it: `Order#total`.
  name: string
  kind: 'added' | 'changed' | 'removed'
  // Where it starts in the file now, and its last line; absent once
  // removed.
  line?: number
  end?: number
  // What the last change to it did, and why, in one line. Written by a
  // small model a moment after the change.
  why?: string
}

export type MapFile = {
  // As the tool named it: absolute.
  path: string
  // The repository it is in, when it is in one: its path is shown from
  // there.
  root?: string
  // Lines added and removed, over every change to the file.
  added: number
  removed: number
  items: MapItem[]
  // What the session has done to the file and why, in one line: read from
  // its whole diff as a turn ends, so every file's says the same kind of
  // thing, changed by Edit, Write or Bash. And the diff it was read from,
  // as a fingerprint: the line is asked for again once the diff differs.
  why?: string
  noted?: string
}

// What an approved plan said it would write.
export type PlanItem = {
  name: string
  kind: 'added' | 'changed' | 'removed'
  // Its purpose, as a plan's Structure section gives it.
  why?: string
}

export type PlanFile = {
  // As the plan wrote it: often relative to the session's folder.
  path: string
  items: PlanItem[]
  // Its purpose, as a plan's Structure section gives it.
  why?: string
}

// A step of /walkthrough: a file, or a class or method in one, as the map
// keeps it; or neither, for the last step, how to try the change.
export type WalkStep = {
  // Absolute, as the map keeps it.
  path?: string
  name?: string
  // A few words, shown above the step's code.
  title: string
  // The lines that matter in it, and Claude's notes on it: given with the
  // route, or when Claude shows the step. With them, the pane goes to the
  // step itself, with no call to Claude.
  lines?: [number, number][]
  notes?: string[]
}

// A walkthrough under way: its route, in the order the code runs; the
// step shown, by its place, -1 for none; the lines pointed at in it, as
// numbered in the file now; the steps shown so far; and Claude's notes on
// the step shown, which the pane draws above its code.
export type Walk = {
  // What the work is for: what was asked, and what it does now. Drawn
  // above every step, so each step reads as part of it.
  goal?: string
  steps: WalkStep[]
  at: number
  lines: [number, number][]
  walked: number[]
  notes?: string[]
}

declare module 'claude-code' {
  interface PluginState {
    'cc-code-map': {
      files: Shaped<MapFile[]>
      closed: Shaped<boolean>
      plan: Shaped<PlanFile[]>
      walk: Shaped<Walk>
    }
  }

  // The tool /walkthrough has Claude move the pane with.
  interface McpToolInputs {
    'mcp__cc-code-map__walkthrough': {
      goal?: string
      steps?: { path?: string; name?: string; title: string; lines?: [number, number][]; notes?: string[] }[]
      step?: number
      lines?: [number, number][]
      notes?: string[]
      end?: boolean
    }
  }
}
