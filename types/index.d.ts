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
  // The last change's one line, for a file with no items to put it on.
  why?: string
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

declare module 'claude-code' {
  interface PluginState {
    'cc-code-map': {
      files: Shaped<MapFile[]>
      closed: Shaped<boolean>
      plan: Shaped<PlanFile[]>
    }
  }
}
