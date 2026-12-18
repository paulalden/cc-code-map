// Paths and names: matching a path or a name as Claude or a plan wrote it
// to the map's, and showing a path short. Pure: no engine, no state.

// `Order#tax`, `Order.tax` and `tax` name one method: the shorter name's
// parts end the longer's.
const partsOf = (name: string): string[] =>
  name.split(/::|[#.:]/).filter(part => part !== '')

export const sameName = (a: string, b: string): boolean => {
  const [short, long] =
    partsOf(a).length <= partsOf(b).length
      ? [partsOf(a), partsOf(b)]
      : [partsOf(b), partsOf(a)]

  return (
    short.length > 0 &&
    short.every((part, i) => part === long[long.length - short.length + i])
  )
}

// A plan's path, often from the session's folder, against a written one,
// which is absolute. A path with a folder in it may also be from a folder
// below the session's; a bare name only from the session's own, or
// `order.rb` would match every `order.rb`.
export const samePath = (written: string, wanted: string, cwd: string, home: string): boolean => {
  const path = wanted.replace(/^\.\//, '')

  if (path.startsWith('~/')) return written === `${home}${path.slice(1)}`
  if (path.startsWith('/')) return written === path

  return (
    written === `${cwd}/${path}` ||
    (path.includes('/') && written.startsWith(`${cwd}/`) && written.endsWith(`/${path}`))
  )
}

// Claude's own files, not the code it writes for you: anything under
// ~/.claude (plans, memory, settings), and its scratchpad and other work in
// the temporary folders (/tmp, and macOS's /var/folders), unless the
// session itself is there.
const TEMPORARY = /^(?:\/private)?\/(?:tmp|var\/folders)\//
export const isClaudesOwn = (path: string, cwd: string, home: string): boolean =>
  path.includes('/.claude/plans/') ||
  (home !== '' && path.startsWith(`${home}/.claude/`)) ||
  (TEMPORARY.test(path) && !(cwd !== '' && path.startsWith(`${cwd}/`)))

// A path as you would type it from the session's folder.
export const shown = (path: string, cwd: string, home: string): string => {
  if (cwd && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1)
  if (home && path.startsWith(`${home}/`)) return `~${path.slice(home.length)}`

  return path
}

// A file's path as the pane and popup show it: from the session's folder;
// else from the top of its repository, named first when it is another
// repository than the session's; else from your home.
export const labelOf = (path: string, root: string | undefined, cwd: string, home: string): string => {
  if (cwd && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1)

  if (root && path.startsWith(`${root}/`)) {
    const inside = path.slice(root.length + 1)
    const isSessions = cwd === root || cwd.startsWith(`${root}/`)

    return isSessions ? inside : `${root.slice(root.lastIndexOf('/') + 1)}/${inside}`
  }

  return shown(path, cwd, home)
}
