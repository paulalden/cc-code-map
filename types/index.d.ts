// What the code map keeps for the session.

// A class, module, method or function a change touched.
export type MapItem = {
  // As written in the file, qualified by what holds it: `Order#total`.
  name: string
  kind: 'added' | 'changed' | 'removed'
  // Where it starts in the file now; absent once removed.
  line?: number
}

export type MapFile = {
  // As the tool named it: absolute.
  path: string
  // Lines added and removed, over every change to the file.
  added: number
  removed: number
  items: MapItem[]
}

declare module 'claude-code' {
  interface PluginState {
    'cc-code-map': {
      files: Shaped<MapFile[]>
      closed: Shaped<boolean>
    }
  }
}
