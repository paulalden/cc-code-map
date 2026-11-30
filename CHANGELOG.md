# Changelog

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
