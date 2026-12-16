# Changelog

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
