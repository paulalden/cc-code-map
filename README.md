# cc-code-map

A Claude Code mod: a pane listing the files Claude changes in a session,
and under each file the classes, modules, methods and functions each change
touched. Follow what is being written, and where it sits, as Claude works.
Under tmux, `/code-map` opens a popup with each change itself.

```
▸ lib/cart.rb                        2 planned
▸ lib/order.rb              3 changes +5 −4
▾ lib/report.rb                      +17 −0
  + Report                                 1
    adds a report of totals per month
  + Report#monthly                         6
    sums order totals by month, as asked
  · Report#print                     planned
/code-map: see each change · /walkthrough: go through them · /code-map hide
```

- **`+` added, `~` changed, `-` removed:** over the whole session. Something
  added and later removed drops out; the line number is where it starts now.
- **One line per change:** under each item, what the change did and why,
  written by Haiku a moment after the change. See Options.
- **Counts:** lines added and removed in the file, over every change.
- **Newest last, and open:** the file changed last is at the bottom with
  its items shown; the others are one row each. The pane scrolls to the
  newest after each change.
- **Plans:** when you approve a plan, the files, classes and methods it
  will write show dim at the top, `·` for each. They go as they are
  written, so what is left shows what Claude has yet to do. A plan with a
  Structure section is read from it as written; see Plans below.
- **The last row** says where to go next: `/code-map`, `/walkthrough`, and
  `/code-map hide` to hide the pane.
- **Opens itself** on Claude's first Edit or Write of the session, or on a
  plan you approve, in a terminal at least 144 columns wide.

The pane sits above the prompt, 8 rows tall, growing to 16 for the file
changed last to fit; or docked beside the chat in fullscreen mode.

## The popup

Under tmux, `/code-map` opens a popup over the session, 90% of the window:

- **Left:** every file, and under each open one its classes and methods,
  with each one's line. The file changed last starts open, with the cursor
  on it; the others start closed.
- **Search:** type, and every method shows, in closed files too. Clear the
  search and the list folds back.
- **Right, the preview, on a file:** what the marks mean, then what this
  session changed in the file, as a diff, each change's hunks in turn.
- **The preview on a method:** its one line, then its code, from just
  above it to its end.
- **Enter on a file:** opens or closes it. While searching, it goes back
  to the folded list, on that file, open.
- **Enter on a method, or ctrl-o on any row:** opens the file in your
  `$EDITOR` at that line, inside the popup. On a planned row, or a file
  that is gone, it says so instead.
- **ctrl-d and ctrl-u:** scroll the preview half a page; shift-↑ and
  shift-↓ a line; the mouse wheel over it too.
- **ctrl-r:** reloads the list, for changes made while it is open.
- **Esc:** clears a search; with none, closes the popup.

Its header lists the keys. It needs [fzf](https://github.com/junegunn/fzf)
0.53 or later, and says so if yours is older; it colours code with
[bat](https://github.com/sharkdp/bat) where installed. Your own fzf
defaults apply, except where they would read a row as a file name, so
keys of your own, such as one to hide the preview, still work.
`bin/code-map-view --check` says whether your fzf can run it.

To open it from a tmux key instead, bind the script, which finds the pane
under the popup:

```
bind m display-popup -E -w 90% -h 90% "/path/to/cc-code-map/bin/code-map-view"
```

Outside tmux, `/code-map` prints the map as text instead.

## Commands

- **`/code-map`:** the popup, or the map as text outside tmux.
- **`/code-map hide` and `/code-map show`:** the pane. Hidden, it stays
  shut until you show it again. `/code-map pane` swaps between the two.
- **Anything else after `/code-map`** gets a reply naming these.
- **Its ✕** also hides it, where Claude Code gets your clicks: in
  fullscreen mode, not under tmux with fullscreen off.

## /walkthrough

Type `/walkthrough`, which completes to `/cc-code-map:walkthrough`. Claude
goes through the session's changes in map order: one line for each class
and method, how they connect, then one question to check you followed. It
is given the map, what the last plan you approved has still to write, and,
under tmux, the session's diffs, up to about 16,000 characters, so it goes
through what was written rather than what it recalls.

## Plans

A plan that opens with a Structure section is read from it, at once, with
no model call. Each file is a bullet with its path in backticks; under it,
each class or method a bullet with its mark and name in backticks, then
its purpose:

```
## Structure

- `lib/order.rb`: totals for an order
  - `+ Order#tax`: adds VAT at 20%
  - `~ Order#total`: includes the tax
```

The purpose is the planned row's line in the popup. A CLAUDE.md can ask
for this section in every plan. Any other plan is read by Haiku, a guess at
its files and methods; see Options.

A path is from the session's folder. One with a folder in it, such as
`lib/order.rb`, also matches that path in a folder below; a bare name,
such as `order.rb`, only the session folder's own.

## Languages

Ruby, JavaScript and TypeScript, Python, Lua, shell, Perl, Go and Rust.
Other files show their counts alone.

Definitions are found by their first line, so the outline is a close guess,
not a parse: one spread over several lines, or made by a call (such as
`define_method`), is missed. In Python, code after a function at the top of
a file counts as part of it.

## Options

- **`explain`, on by default:** the line under each change. Each change
  makes one small Haiku call, shown your last three messages and the
  change itself, up to about 8,000 characters. A plan with no Structure
  section makes one call too. The cost is added to the session's `/cost`.
  Off, the mod makes no model calls at all. To turn it off, in
  `~/.claude/settings.json`:

```json
{
  "pluginConfigs": {
    "cc-code-map@cc-code-map": { "options": { "explain": false } }
  }
}
```

Installed from a clone through `CLAUDE_CODE_PLUGIN_DIRS`, the key is
`cc-code-map` alone.

## Limits

- **Claude's Edit and Write only:** a file changed through Bash, such as by
  `sed` or a script, is not listed.
- **One session:** the map starts empty in each new session.
- **The last plan only:** the map shows the last plan you approved. One
  with no Structure section is a guess by Haiku.
- **Saved plans are left out:** a Write to `~/.claude/plans/` is not code.
- **The popup's files:** kept in `~/.cache/cc-code-map/`, a folder for each
  tmux pane. A new session clears its pane's diffs, and diffs untouched
  for 30 days are deleted; a pane's small list file stays. Each file's
  diff keeps its latest 200,000 characters.
- **The popup shows the map as it opened:** ctrl-r reads it again.
- **Diffs start with this version:** a session already running when the mod
  updates shows no diff for files it changed before.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install cc-code-map --marketplace paulalden/cc-code-map
```

Answer `y` to add the marketplace, then pick a scope with Enter.

From a shell:

```
claude plugin install cc-code-map --marketplace paulalden/cc-code-map
```

Or from a clone, in `~/.claude/settings.json`, with several folders
separated by `:`:

```json
{ "env": { "CLAUDE_CODE_PLUGIN_DIRS": "/path/to/cc-code-map" } }
```

## Developing

- **Run it:** `claude --plugin-dir .` from a clone. Claude Code reloads the
  mod when its files change.
- **Test the mod:** `claude plugin test .` runs `tests/register.test.tsx`.
- **Test the popup:** `bash tests/code-map-view.test.sh`, with a stand-in
  fzf for its error paths, and your own fzf for its options.
  `shellcheck bin/code-map-view tests/*.sh`.
- **CI:** `.github/workflows/test.yml` runs both suites, the popup's
  against fzf 0.53.
- **Check:** `claude plugin validate .`
- **Type-check:** `npx -p typescript tsc -p .`, once Claude Code has loaded
  the mod and written its types to `.claude-plugin/types/`.

Tested on Claude Code 2.1.326.

## Licence

MIT
