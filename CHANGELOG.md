# Changelog

## 0.7.0 (2026-12-18)

- **Instant steps:** Claude gives the whole route in one call, each step
  with its lines and notes, and the pane goes from step to step itself:
  n and p, j and k, the arrows, and Enter on a row, with no call to
  Claude. A step with no notes is still asked of Claude when reached.
- **The list is the route:** while walking, a row a step, in order, its
  title and the method or file it is, Try it last; the code takes 70% of
  the width.
- **Numbered code:** a file's diff on a step shows its line numbers, and
  the code starts a line above the lines that matter.
- **Plainer note labels:** What it does, Why it changed, Look at and How
  it fits, in place of Does, Why and Connects.
- **Notes in shades of steel blue:** lightest first, darker down the lines, so
  they read apart, as a diff's do, without looking busy.
- **The keys come to the pane:** when Claude's turn ends after a walk
  begins, or after a question, the pane takes the keys, so n works at
  once; a toast says how only if it can't.
- **Questions know the step:** a message typed while walking carries,
  for Claude only, the step the pane is on.

## 0.6.0 (2026-12-18)

- **/walkthrough explains in the pane:** Claude's notes on each step,
  what it does, why it changed, what to look at and what it connects to,
  show above its code in the pane, and the chat stays quiet. At *Try it*,
  the pane says what to run and what you should see. While walking, the
  pane is 20 rows, the notes kept to leave at least 4 for the code.
- **One piece of work, at most 8 steps:** `/walkthrough` walks the
  repository changed last, or the one you name after it, and names the
  others. A route over 9 steps, *Try it* among them, is refused.
- **Notes that would show wrong are refused:** over 120 characters, or
  with lines that miss the step's code, Claude is told why and calls
  again. So are lines that miss on any call, and a step whose method is
  gone since the route was given, the walk staying as it was.
- **A toast at the first step:** with the pane not given the keys, it
  says which keys do, then n for each next step.
- **Another step on request:** ask for one, as back or step 3.
- **Claude reads the code first:** its diffs have the room before tests'
  and docs', files left out for room are named, and a cut diff or a
  step's code past 80 lines says what was left out.
- **Answered after a reload:** a walkthrough call that comes before the
  reloaded mod registers its tool again registers it, rather than going
  unanswered.
- **A walk of other work is not carried on:** `/walkthrough` resumes a
  walk only when each of its steps is in the work being walked, and it is
  no longer than 9 steps; else Claude gives a new route.

- **Keys in the quiet colour, not dim:** the last row's words take the
  `quiet` colour. A theme that sets `inactive` dark, to fade the pane's
  ✕, draws dim text as faint, and the keys stay readable.
- **A damaged saved map is left out, not trusted:** started again, a
  `map.json` cut short, or a file or plan in it not as the mod wrote it,
  is skipped and said in the debug log; the rest comes back. Before, a
  `map.json` holding `null` threw in the session's start.
- **A session started again after 30 days keeps its copies:** the tidy-up
  passes over the session's own folder, so its diffs still have the files
  as they were before it.
- **The code in modules:** `register.tsx` wires the hooks and holds the
  state; the outline, changes, plans, diffs, saved map, walkthrough, and
  the pane's layout and drawing are modules beside it, the pure ones
  tested on their own.
- **`/code-map help`:** the commands, and the keys in the pane, with your
  key named. An argument it doesn't know points there.
- **An empty pane says what it is for:** each file Claude changes shows
  there, with its classes and methods, and `/code-map help` says more.
- **Your key, read again after each turn:** a key bound in
  `keybindings.json` after the session started is named in the hints.
- **The small model, bounded:** its calls for each change's line run 3 at
  once, the rest waiting, and each gives up after a minute.
- **Sturdier:** `/code-map` and the walkthrough tool are registered even
  if the map fails to come back; the pane says so if it can't be drawn,
  rather than breaking; `map.json` is written before the popup's files;
  a diff too long for one run shows its start and says so.
- **Every hook logs its own failure:** each of the map's hooks has a
  catch that sends what went wrong to the debug log, and the event goes
  on as if the map were not there. `/code-map` says the debug log has
  why, and the pane's keys log their failures too.
- **A file made binary says so:** after Bash writes a binary file over
  one on the map, its code view says diff has no lines to show, rather
  than that nothing changed.

## 0.5.0 (2026-12-16)

- **/walkthrough drives the pane:** Claude goes one step at a time, in the
  order the code runs, and moves the pane to each step's class or method,
  its code showing, through the mod's own `walkthrough` tool.
- **Four lines a step:** what it does now, why it changed, what to look
  at, and what connects to it; then Claude waits. No quiz.
- **n for the next step:** the first step gives the pane the keys; n on
  the last ends the walk.
- **Progress:** `3 of 8` and the step's title above the code; a ✓ beside
  each step walked, the number beside each to come.
- **Lines pointed at:** on the tint, the code starting just above them.
- **Try it:** the last step says how to try the change.
- **Kept across a restart:** after `--continue`, the pane is back on the
  step, and `/walkthrough` carries on.
- **Quieter keys:** the last row's words are dim, under a quiet rule, so
  the files stand out. The pane takes a row more for the rule.
- **Each change's line heads its code:** no longer under the item in the
  list, it sits at the top of the code when you show it, in grey italic
  after a ✎, above a rule. The list keeps to files, classes and methods.

## 0.4.0 (2026-12-16)

- **Move through every row:** ↑ and ↓, or j and k, move a highlight over
  the files and the classes and methods in them, a yellow ▌ on a faint
  tint. Held down, the list scrolls under it, a row either side in view.
- **Keys as a file tree's:** j and k move; l goes in, opening a file, then
  going to its first row, then showing its code; h comes back out, hiding
  the code, then closing the file. A file opens only with l, and the
  highlight passes over a closed one. n and p are gone, and ⏎ shows the
  code, unlisted.
- **The code beside the list:** the highlighted row's code, or below it in
  a narrow pane; it follows the highlight. A method shows its own lines,
  numbered, with what this session added in green and removed in red, as
  the popup's preview does. A file shows its diff, as before. d and u,
  PageDown and PageUp, and the wheel scroll it.
- **A shorter key row:** `j: down k: up h: close l: open  Esc: back`.
- **Your key:** bind `abovePrompt:focus` in `~/.claude/keybindings.json`
  and the pane's last row, and its toast, name your key, not ctrl+x tab.
- **Kept across a restart:** `--continue` and `--resume` bring the map back
  as it was, with its plan, and the pane hidden if you had hidden it.

## 0.3.0 (2026-12-01)

- **Browse the pane:** `/code-map`, or ctrl+x tab, gives the pane the keys.
  n and p move between files, the one picked marked with a yellow ▶ on a
  faint tint; d shows the file's diff, and j and k scroll it. The pane keeps the file in view itself.
  If the pane can't take the keys, a toast says to press ctrl+x tab.
- **`/code-map popup`** opens the popup, which `/code-map` did before. A
  popup that fails to open always says so.
- **Hints:** the pane's last row names its keys and the popup; a typo after
  `/code-map` gets the command it was likely meant to be.
- **Plans:** a Structure heading may be `### Plan structure` or a bold
  `**Structure:**`, still read with no model call.
- **Limits:** a file over 20,000 lines shows its counts alone; one line
  longer than the diff keeps is cut to fit.
- **Claude's own files are left out:** plans, memory and anything else
  under `~/.claude/`, and its work in the temporary folders.
- **Popup header:** gone, for room; the keys are in the README.
- **Diffs kept before** under the older names, or in a pane's folder, are
  found again.
- **Colours:** Nord, as in cc-readable-transcript, each an option: green
  added, red removed, yellow changed and the picked file's pointer, Nord
  grey for quiet text in place of the terminal's dim, and a faint tint
  behind the picked file. The popup uses them too.
- **One diff per file:** all a session did to the file, from a copy of it
  as it was before the session first changed it to the file now. The pane,
  the popup and /walkthrough show it, and the counts come from it. Without
  a copy: git's changes not yet committed, then the changes kept one by
  one, then the last commit, each saying which; with none of those, why
  there is no diff.
- **A method's preview** marks what the session did to it in its code.
- **Read again after each turn:** diffs, counts, items and lines, so Bash's
  changes to a listed file show. Items are read from where the diff
  starts, so the list and the diff agree: the session's copy, or for
  git's diff, the last commit.
- **Background sessions:** each session keeps its map in its own folder;
  a pane's folder points at the session you last typed to there, and a
  background session asks tmux for that pane. A session parked behind
  another no longer shows its old map in the popup.
- **Narrow pane:** the diff goes below the list, the pane's width.
- **Pane background:** transparent, so your terminal's background shows
  behind the pane as behind the transcript, not Claude Code's grey. It is
  the `background` option.
- **Method preview:** starts at the method's first line, with no
  highlight bar that looked like a cursor.
- **Short paths:** from the session's folder, else from the top of the
  file's repository, named first when it isn't the session's.
- **Scripts with no extension** are outlined by the program their first
  line names, such as `#!/usr/bin/env bash`.
- **Popup:** a file with nothing listed in it has no ▸, so it doesn't look
  as if it opens; Enter opens it in your editor instead.

## 0.2.0 (2026-11-30)

- **Popup:** under tmux, `/code-map` opens every file and method in a popup,
  with each file's changes this session as a diff and each method's code.
  It needs fzf; bat colours it. Outside tmux, `/code-map` prints the map.
  Files open and close with Enter; only the file changed last starts open.
  Its header lists the keys; an fzf too old for it, or one that fails,
  says so, as does editing a planned row. A method's preview stops at its
  end. Esc clears a search before it closes; Enter on a file in a search
  goes back to the folded list, on that file. A file's preview says what
  the marks mean. `--check` says whether your fzf can run it.
- **Tidy cache:** a new session clears its pane's old diffs, and diffs in
  `~/.cache/cc-code-map/` untouched for 30 days are deleted. A write that
  fails goes to the debug log.
- **`/code-map hide` and `/code-map show`** for the pane, which `/code-map`
  did before; `/code-map pane` swaps. Any other argument gets a reply
  naming them.
- **The file changed last is open** in the pane, the others one row each.
  The pane grows from 8 rows to 16 for that file to fit.
- **One line per change:** under each changed item, what the change did and
  why, from Haiku, shown your last three messages. The `explain` option
  turns it off, and every model call with it.
- **Plans:** an approved plan's files and methods show dim until written.
  A Structure section is read as written, with no model call, its
  purposes the planned rows' lines; a newer plan's reading always wins.
- **The pane's last row** names `/code-map`, `/walkthrough` and
  `/code-map hide`.
- **Plan paths:** a bare file name matches only the session folder's file.
- **Tests for the popup:** `tests/code-map-view.test.sh`, and CI running
  both suites, the popup's against fzf 0.53.
- **/walkthrough:** Claude walks you through the session's changes in map
  order, then asks one question. It is also told what the plan has still
  to write and, under tmux, given the session's diffs.
- **Saved plans** in `~/.claude/plans/` are no longer listed.

## 0.1.0 (2026-11-27)

- **First version:** a pane listing the files Claude changes, with the
  classes, modules, methods and functions each change adds, changes or
  removes, and lines added and removed per file.
