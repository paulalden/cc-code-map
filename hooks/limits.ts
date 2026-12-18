// The map's limits, shared by the modules that keep and read it, and the
// small model it asks.

// The session's files, oldest first, and each file's items. Capped, as
// state is kept whole.
export const MAX_FILES = 200
export const MAX_ITEMS = 100

// The small model that writes each change's one line and reads a plan;
// how long one call may take, and how many run at once.
export const MODEL = 'haiku'
export const MODEL_MS = 60_000
export const MAX_MODEL_CALLS = 3

// What it is shown of a change, of what you asked, and of a plan; and how
// many of your messages: a short one, such as "yes, go on", says little
// alone.
export const MAX_CHANGE = 8000
export const MAX_ASKED = 2000
export const MAX_PLAN = 20_000
export const ASKED_KEPT = 3
export const MAX_WHY = 120

// How long diff, git or find may run for the map: well short of the 30
// seconds $.process.run allows by default, as Claude's edit waits on the
// map's diff.
export const RUN_MS = 10_000
