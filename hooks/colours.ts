// Colours: the mod's options read into colours the pane draws with, and
// their escapes for the popup. Pure: no engine, no state.

export const MARK = { added: '+', changed: '~', removed: '-' } as const

// Colours
//
// Each set in the plugin's options; these are the defaults, from Nord. A
// colour is a hex code, a name such as "green", or ansi256(N). Under tmux,
// Claude Code draws with 256 colours, so a hex code becomes the nearest of
// them; for the exact colour, set your terminal's palette entry N to it and
// use ansi256(N).
const COLOURS = {
  // `+`, the lines added, a diff's added lines: Nord green.
  added: '#a3be8c',
  // `-`, the lines removed, a diff's removed lines: Nord red.
  removed: '#bf616a',
  // `~`, and the pointer on the file the pane's keys are on: Nord yellow.
  changed: '#ebcb8b',
  // What is there to read only if you want to: each change's line, planned
  // rows, counts, line numbers, hints. Nord grey10.
  quiet: '#616d85',
  // Behind the file the pane's keys are on: 3% of Nord yellow over Nord's
  // background, as the tint behind tool rows.
  picked: '#343942',
  // Behind the whole pane: nothing, so your terminal's own background shows
  // through, as behind the transcript. Left out, Claude Code paints the
  // docked pane its own grey.
  background: 'transparent',
}

export type Colours = typeof COLOURS

// A walkthrough step's notes: a colour each line, so each reads apart, as
// the diff's added and removed lines do. Nord's frost cyan, purple,
// orange, blue and teal, none the diff's green, red or yellow.
export const NOTE_COLOURS = ['#88c0d0', '#b48ead', '#d08770', '#81a1c1', '#8fbcbb'] as const

const COLOUR = /^(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3}|[a-zA-Z]+|ansi256\(\d{1,3}\))$/

// Under tmux, the nearest of the 256 colours to the default tint is a light
// grey: there, left at its default, it is the grey Claude Code puts behind
// your messages instead.
const PICKED_UNDER_TMUX = 'ansi256(237)'

// The colour settings set to something that is not a colour, so the map
// can say which: each is drawn in its default.
export const badColours = (options: Readonly<Record<string, unknown>>): string[] =>
  (Object.keys(COLOURS) as (keyof Colours)[]).filter(key => {
    const value = options[key]

    return typeof value === 'string' && value.trim() !== '' && !COLOUR.test(value.trim())
  })

// A value that is not a colour falls back to the default, so a typo never
// leaves the map undrawn.
export const coloursOf = (options: Readonly<Record<string, unknown>>, isTmux: boolean): Colours => {
  const pick = (key: keyof Colours): string => {
    const value = options[key]

    return typeof value === 'string' && COLOUR.test(value.trim()) ? value.trim() : COLOURS[key]
  }
  const chosen = Object.fromEntries(
    (Object.keys(COLOURS) as (keyof Colours)[]).map(key => [key, pick(key)]),
  ) as Colours

  return isTmux && chosen.picked === COLOURS.picked ? { ...chosen, picked: PICKED_UNDER_TMUX } : chosen
}

const NAMED: Record<string, number> = {
  black: 30,
  red: 31,
  green: 32,
  yellow: 33,
  blue: 34,
  magenta: 35,
  cyan: 36,
  white: 37,
  gray: 90,
  grey: 90,
}

// A colour as the terminal's escape for text in it, for the popup.
export const sgrOf = (colour: string): string => {
  const ansi = /^ansi256\((\d{1,3})\)$/.exec(colour)

  if (ansi) return `38;5;${ansi[1]}`

  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(colour)?.[1]

  if (hex) {
    const full = hex.length === 3 ? [...hex].map(digit => `${digit}${digit}`).join('') : hex
    const [r, g, b] = [0, 2, 4].map(at => parseInt(full.slice(at, at + 2), 16))

    return `38;2;${r};${g};${b}`
  }

  return String(NAMED[colour.toLowerCase()] ?? 39)
}

// The popup list's text in the map's colours.
export const sgr = (colours: Colours) => {
  const paint = (colour: string) => (text: string) => `\x1b[${sgrOf(colour)}m${text}\x1b[39m`

  return {
    bold: (text: string) => `\x1b[1m${text}\x1b[22m`,
    dim: paint(colours.quiet),
    added: paint(colours.added),
    changed: paint(colours.changed),
    removed: paint(colours.removed),
  }
}
