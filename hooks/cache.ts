// Where the map keeps its own files: each session's folder under the
// cache, and the names of a file's diff and of its copy from before the
// session; and the tidy-up that deletes old ones.

import type { EngineInterface } from 'claude-code'

import { RUN_MS } from './limits'
import type { Where } from './state'

// The copy of a file as it was before this session first changed it.
export const beforeName = (path: string): string => diffName(path).replace(/\.diff$/, '.before')

// Where the map keeps its files.
export const cacheOf = (home: string): string => `${home}/.cache/cc-code-map`

// A file's diff, named for its path by two 32-bit hashes, so two paths
// sharing a name is not a worry.
export const diffName = (path: string): string => {
  let djb = 5381
  let fnv = 0x811c9dc5

  for (let at = 0; at < path.length; at += 1) {
    const code = path.charCodeAt(at)

    djb = ((djb * 33) ^ code) >>> 0
    fnv = Math.imul(fnv ^ code, 0x01000193) >>> 0
  }

  return `${djb.toString(16).padStart(8, '0')}${fnv.toString(16).padStart(8, '0')}.diff`
}

export const MAP_FILE = 'map.json'

// The name a file's diff had before: one 32-bit hash of its path, a name
// two paths could share.
export const oldDiffName = (path: string): string => {
  let hash = 5381

  for (let at = 0; at < path.length; at += 1) {
    hash = ((hash * 33) ^ path.charCodeAt(at)) >>> 0
  }

  return `${hash.toString(16)}.diff`
}

// The map's folders, kept tidy at the start of a session: diffs untouched
// for 30 days go from a pane's folder, as left by the map before sessions
// had their own; and a session's files untouched for 30 days, then any
// session folder left empty. A pane's list and owner stay: its session may
// only be idle.
export async function tidied($: EngineInterface, where: Where): Promise<void> {
  if (where.home === '') return

  const cache = cacheOf(where.home)

  await $.process.run([
    'find',
    cache,
    '-mindepth',
    '2',
    '-maxdepth',
    '2',
    '-type',
    'f',
    '-name',
    '*.diff',
    '-mtime',
    '+30',
    '-delete',
  ], { timeoutMs: RUN_MS })
  // Never this session's own: one started again after 30 days still has
  // the copies its files were diffed from.
  const own = where.session === '' ? [] : ['-not', '-path', `${cache}/sessions/${where.session}/*`]

  await $.process.run([
    'find',
    `${cache}/sessions`,
    '-mindepth',
    '2',
    '-maxdepth',
    '2',
    '-type',
    'f',
    '-mtime',
    '+30',
    ...own,
    '-delete',
  ], { timeoutMs: RUN_MS })
  await $.process.run(['find', `${cache}/sessions`, '-mindepth', '1', '-maxdepth', '1', '-type', 'd', '-empty', '-delete'], { timeoutMs: RUN_MS })
}
