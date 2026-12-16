# cc-code-map


<img width="1692" height="430" alt="image" src="https://github.com/user-attachments/assets/b003c0d3-af21-488b-9c3e-579621b75789" />
<img width="2088" height="696" alt="image" src="https://github.com/user-attachments/assets/f912ae08-3624-42e9-9e35-8380542e6e88" />


A Claude Code mod: a pane listing the files Claude changes in a session,
and under each file the classes, modules, methods and functions each change
touched. Follow what is being written, and where it sits, as Claude works,
then browse each file's changes from the pane itself.

```
▸ lib/cart.rb                        2 planned
▸ lib/order.rb              3 changes +5 −4
▾ lib/report.rb                      +17 −0
  + Report                                 1
  + Report#monthly                         6
  · Report#print                     planned
──────────────────────────────────────────────────────────────────────────────────
ctrl+x tab or /code-map: browse · /code-map popup · /walkthrough · /code-map hide
```

- **`+` added, `~` changed, `-` removed:** over the whole session. Something
  added and later removed drops out; the line number is where it starts now.
- **One line per change:** what the change did and why, written by Haiku
  a moment after the change. It heads the item's code when you show it,
  in grey italic after a ✎, above a rule, and follows the item in the
  popup. See Options.
- **Counts:** lines added and removed in the file this session, from the
  same diff the pane and popup show, so the two agree.
- **Read again after each turn:** each file's diff, counts and items, and
  where each item now starts, so a change made through Bash shows too.
- **Kept with the session:** started again with `--continue` or
  `--resume`, the map is as it was, the pane showing it unless you hid it.
  Plugin state ends with the process, and what Claude Code keeps with the
  transcript is capped at 100,000 characters a value, so the map saves
  itself in the session's folder under `~/.cache/cc-code-map/sessions/`.
  A walkthrough under way is kept too.
- **Newest last, and open:** the file changed last is at the bottom with
  its items shown; the others are one row each. After each change the pane
  shows it, from the row just above.
- **Plans:** when you approve a plan, the files, classes and methods it
  will write show dim at the top, `·` for each. They go as they are
  written, so what is left shows what Claude has yet to do. A plan with a
  Structure section is read from it as written; see Plans below.
- **The last row** says where to go next: how to browse and with which
  keys, the popup, `/walkthrough`, and `/code-map hide` to hide the pane.
  A quiet rule parts it from the list, and its words are dim, so the files
  stand out. Claude Code draws each key's letter in its accent colour.
- **Opens itself** on Claude's first Edit or Write of the session, or on a
  plan you approve. Claude Code seats a pane opened unasked only in a
  terminal at least 144 columns wide; `/code-map` opens it at any width.
- **Claude's own files are left out:** its plans, memory and anything else
  under `~/.claude/`, and its scratchpad and other work in the temporary
  folders, `/tmp` and macOS's `/var/folders`, unless the session is there.
- **Paths are short:** a file is shown from the session's folder; else from
  the top of its git repository, with the repository's name first when it
  isn't the session's (`cc-code-map/hooks/register.tsx`); else from `~`.

The pane sits above the prompt, 8 rows tall, growing to 16 for the file
changed last to fit, or for the code; or docked beside the chat in
fullscreen mode.

## Browsing the pane

`/code-map`, or ctrl+x tab from the prompt, gives the pane the keys. Bind
`abovePrompt:focus` to another key in `~/.claude/keybindings.json` and the
pane names yours instead. Its last row then lists the keys, as a file
tree's:

```
▸ lib/order.rb      3 changes +5 −4 │ ✎ sums order totals by month, as asked
▾ lib/report.rb              +17 −0 │ ───────────────────────────────────────
  + Report                        1 │     6   def monthly
▌ + Report#monthly                6 │       -    0
                                    │     7 +    orders.sum(&:total)
                                    │     8   end
───────────────────────────────────────────────────────────────────
j: down k: up h: close l: open  d: code down u: code up  Esc: back
```

- **j and k, or ↑ and ↓:** move the highlight a row: files, and the
  classes and methods in open ones. The row it is on has a yellow ▌ on a
  faint tint. Hold a key down to run through the list; it scrolls, keeping
  a row either side of the highlight in view.
- **Files open only with l:** the file changed last starts open; the
  highlight passes over a closed file.
- **l goes in:** on a closed file, it opens it; on an open one, it goes to
  its first row; on a class or method, it shows its code.
- **h comes back out:** it hides the code, then closes the highlighted
  row's file, the highlight going up to it.
- **⏎ shows the code too:** ⏎ again hides it. While it shows, it follows
  the highlight.
- **The code, for a file:** its diff this session, as the popup shows it.
- **The code, for a class or method:** its lines, numbered as the file is
  now, from its first line to its last. Lines added are green; lines
  removed are red, where they were, with no number.
- **The code, for a planned row:** that it is not written yet.
- **Where it shows:** in a wide pane, beside the list; in a narrow one, as
  docked beside the transcript, below it, the pane's width, under a rule.
- **d and u, PageDown and PageUp, the wheel:** move the code down and up.
- **A narrow pane** names the keys in short: `j: ↓ k: ↑ h: ▸ l: ▾  Esc`,
  with `d: ⇣ u: ⇡` while the code shows.
- **Esc:** back to the prompt. Left on a class or method, its file stays
  open; else the file changed last is open. The code shows only while the
  pane has the keys, and the pane goes back to the file changed last at
  the next change.

A pane is given single letters, so these are plain letters. ← and → are
Claude Code's own, so the pane leaves them be, and h and l close and open.
The popup, where letters search, moves with ctrl-n and ctrl-p, fzf's own
keys for it.

If something is typed at the prompt when `/code-map` asks for the keys, the
pane can't take them; a toast then says which key to press.

## The popup

Under tmux, `/code-map popup` opens a popup over the session, 90% of the
window, with search:

- **Left:** every file, and under each open one its classes and methods,
  with each one's line. The file changed last starts open, with the cursor
  on it; the others start closed.
- **Search:** type, and every method shows, in closed files too. Clear the
  search and the list folds back.
- **Right, the preview, on a file:** what the marks mean, then all this
  session did to the file, in one diff: from the file as it was before
  the session first changed it to the file now. The pane's diff is the
  same.
- **The preview on a method:** its one line, then its code, from its
  first line to its end, with what this session did to it marked in it:
  lines added in green, lines removed in red where they were. Nothing in
  it is a cursor: scroll it with the keys below.
- **A session the map followed before it kept a copy of each file:** git's
  changes not yet committed; then the changes the map kept one by one;
  then the file's last commit. A line says which.
- **Enter on a file:** opens or closes it. While searching, it goes back
  to the folded list, on that file, open. A file with nothing listed in it
  has no ▸, and Enter opens it in your `$EDITOR` instead.
- **Enter on a method, or ctrl-o on any row:** opens the file in your
  `$EDITOR` at that line, inside the popup. On a planned row, or a file
  that is gone, it says so instead.
- **ctrl-d and ctrl-u:** scroll the preview half a page; shift-↑ and
  shift-↓ a line; the mouse wheel over it too.
- **↑ ↓, or ctrl-n and ctrl-p:** move, as ↑ and ↓ do in the pane.
- **ctrl-r:** reloads the list, for changes made while it is open.
- **Esc:** clears a search; with none, closes the popup.

It has no header: the keys are above. It needs [fzf](https://github.com/junegunn/fzf)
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

Outside tmux, `/code-map popup` prints the map as text instead.

## Commands

- **`/code-map`:** gives the pane the keys, to browse it.
- **`/code-map popup`:** the popup, or the map as text outside tmux.
- **`/code-map hide` and `/code-map show`:** the pane. Hidden, it stays
  shut until you show it again. `/code-map pane` swaps between the two.
- **Anything else after `/code-map`** gets a reply naming these, and the
  one it was likely meant to be.
- **Its ✕** also hides it, where Claude Code gets your clicks: in
  fullscreen mode, not under tmux with fullscreen off.

## /walkthrough

Type `/walkthrough`, which completes to `/cc-code-map:walkthrough`. Claude
walks through the session's changes one step at a time, in the order the
code runs, and the pane follows it:

```
▾ lib/order.rb                     +5 −4
  ~ Order#total                         ✓
  + Order#tax                           2
▸ lib/report.rb                    +17 −0
────────────────────────────────────────
2 of 4 · Where the tax is worked out
   14 +  def tax(rate = 0.2)
   15 +    subtotal * rate
   16 +  end
────────────────────────────────────────
n: next  j: ↓ k: ↑ h: ▸ l: ▾  d: ⇣ u: ⇡  Esc
```

- **The route:** Claude plans it first, from where the code is entered
  through what it calls. The last step, Try it, says how to try the change.
- **Each step:** the pane highlights its class or method and shows its
  code, the lines that matter on the tint, with the step's title above.
- **Four lines:** what it does now, why it changed, what to look at, and
  what calls it and what it calls. No code is quoted: the pane shows it.
- **Progress:** a ✓ beside each step walked, the number beside each to
  come.
- **Next:** n in the pane. The first step gives the pane the keys; Esc to
  type a question, then your key and n to go on, or type next.
- **The end:** n on the last step, `/code-map hide`, or Claude ends it when
  you move on to other work.
- **Resumed:** after `--continue`, the pane is back on the step, and
  `/walkthrough` carries on from it.

Claude moves the pane with the mod's own tool, `walkthrough`, which asks no
permission: it only moves the pane. Claude is given the map, what the last
plan you approved has still to write, and, under tmux, the session's diffs,
up to about 16,000 characters, so it goes through what was written rather
than what it recalls.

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

The heading may also be `### Plan structure`, or a bold `**Structure:**`
line. The purpose is the planned row's line in the popup. A CLAUDE.md can
ask for this section in every plan. Any other plan is read by Haiku, a
guess at its files and methods; see Options.

A path is from the session's folder. One with a folder in it, such as
`lib/order.rb`, also matches that path in a folder below; a bare name,
such as `order.rb`, only the session folder's own.

## Languages

Ruby, JavaScript and TypeScript, Python, Lua, shell, Perl, Go and Rust.
A script with no extension is read by the program its first line names,
such as `#!/usr/bin/env bash`. Other files show their counts alone.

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

## Colours

Each colour is an option too. A colour is a hex code, a name such as
`green`, or `ansi256(N)`. The defaults are from
[Nord](https://www.nordtheme.com), as in
[cc-readable-transcript](https://github.com/paulalden/cc-readable-transcript).

| Option       | What it colours                                                  | Default       |
| ------------ | ---------------------------------------------------------------- | ------------- |
| `added`      | `+`, the lines added, a diff's added lines                       | `#a3be8c`     |
| `removed`    | `-`, the lines removed, a diff's removed lines                   | `#bf616a`     |
| `changed`    | `~`, and the ▌ on the row the pane's highlight is on             | `#ebcb8b`     |
| `quiet`      | each change's line, planned rows, counts, line numbers and hints | `#616d85`     |
| `picked`     | the tint behind the row the pane's highlight is on               | `#343942`     |
| `background` | behind the whole pane: `transparent` shows your terminal's own   | `transparent` |

The popup draws its list and diffs in the same colours.

Under tmux, Claude Code draws with 256 colours, so a hex code becomes the
nearest of them, and `picked` left at its default becomes the grey Claude
Code puts behind your messages. For the exact colour, set your terminal's
palette entry N to it and use `ansi256(N)`. In Kitty:

```
color27 #ebcb8b
color28 #a3be8c
color29 #bf616a
color21 #616d85
color30 #343942
```

```json
{
  "pluginConfigs": {
    "cc-code-map@cc-code-map": {
      "options": {
        "added": "ansi256(28)",
        "removed": "ansi256(29)",
        "changed": "ansi256(27)",
        "quiet": "ansi256(21)",
        "picked": "ansi256(30)"
      }
    }
  }
}
```

## Limits

- **Listed by Claude's Edit and Write:** a file changed only through Bash,
  such as by `sed` or a script, is not listed. Once listed, a file's
  changes through Bash show after the turn.
- **One session:** the map starts empty in each new session.
- **How much:** the newest 200 files, and in each its first 100 classes and
  methods. A file over 20,000 lines shows its counts alone.
- **The last plan only:** the map shows the last plan you approved. One
  with no Structure section is a guess by Haiku.
- **Claude's own files are left out:** a Write under `~/.claude/`, such as a
  saved plan or a memory, or in a temporary folder, is not your code.
- **The map's files:** kept in `~/.cache/cc-code-map/sessions/`, a folder
  for each session: the popup's list, and each file as it was before the
  session first changed it. Files untouched for 30 days are deleted.
- **Which session a popup shows:** each tmux pane's folder holds an
  `owner`, the session you last typed to there. A background session,
  which has no tmux pane of its own, asks tmux which pane you are typing
  in as you send each prompt.
- **The popup shows the map as it opened:** ctrl-r reads it again.
- **Copies start with this version:** a session already running when the
  mod updates has none for the files it changed before; it shows git's
  diff for them instead. A file git doesn't track, such as one it
  ignores, has nothing to diff from: the pane and popup say so, and its
  counts are the ones the map kept change by change.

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
