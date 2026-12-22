<p align="center">
  <img width="320" alt="cc-code-map: Claude Code change navigator" src="docs/cc-code-map.png" />
</p>

<p align="center">
  <b>See what Claude is changing, while it changes it.</b><br>
  A pane above your Claude Code prompt that maps every file, class and method Claude touches.
</p>

<p align="center">
  <img width="846" alt="The code map pane above the Claude Code prompt: seven files changed this session, each with how many of its methods changed and the lines added and removed, and a row of hints underneath" src="https://github.com/user-attachments/assets/b003c0d3-af21-488b-9c3e-579621b75789" />
  <br>
  <sub>The pane at rest, with its key set to <kbd>ctrl</kbd>+<kbd>g</kbd>.</sub>
</p>

## What you get

- **A live map.** Each file Claude edits shows up in the pane as it happens, with the lines added and removed.
- **Down to the method.** Open a file to see which classes, methods and functions were touched.
- **The code beside the list.** Highlight a row to read its code, with this session's changes in green and red.
- **A note on every change.** One line on what changed and why, so you don't have to work it out.
- **A guided tour.** `/walkthrough` has Claude explain the changes step by step, moving the pane as it goes.
- **It picks up where you left off.** Restart with `--continue` and the map is still there.

## Install

Needs Claude Code 2.1.326 or later. In Claude Code, run:

```
/plugin install cc-code-map --marketplace paulalden/cc-code-map
```

Answer `y` to add the marketplace, then press <kbd>Enter</kbd> to accept the default.

<details>
<summary><b>Other ways to install</b></summary>

From a shell:

```
claude plugin install cc-code-map --marketplace paulalden/cc-code-map
```

Using a local copy? Add its folder to `~/.claude/settings.json`:

```json
{ "env": { "CLAUDE_CODE_PLUGIN_DIRS": "/path/to/cc-code-map" } }
```

To add more than one folder, separate them with `:`.

</details>

### Set the pane's key to ctrl+g

Add these two blocks to the `bindings` list in `~/.claude/keybindings.json`. Create the file if you don't have one:

```json
{
  "bindings": [
    { "context": "Chat", "bindings": { "ctrl+g": "abovePrompt:focus" } },
    { "context": "AbovePrompt", "bindings": { "ctrl+g": "abovePrompt:leave" } }
  ]
}
```

- **The first block:** <kbd>ctrl</kbd>+<kbd>g</kbd> at the prompt steps into the pane.
- **The second block:** <kbd>ctrl</kbd>+<kbd>g</kbd> in the pane steps back out.
- **The editor key moves:** <kbd>ctrl</kbd>+<kbd>g</kbd> opened your external editor. <kbd>ctrl</kbd>+<kbd>x</kbd> <kbd>ctrl</kbd>+<kbd>e</kbd> still does.
- **The pane's hint row** shows your key once it's bound. The map reads the file when the session starts and again after each of Claude's turns.

Skip this and the key is <kbd>ctrl</kbd>+<kbd>x</kbd>, then <kbd>Tab</kbd>, Claude Code's own.

## Getting started

1. **Ask Claude to change some code.** The pane opens above the prompt at the first edit, or when you approve a plan.
2. **Press <kbd>ctrl</kbd>+<kbd>g</kbd>**, or type `/code-map`, to step into the pane. Without the key setup, the key is <kbd>ctrl</kbd>+<kbd>x</kbd> then <kbd>Tab</kbd>.
3. **Move with <kbd>j</kbd> and <kbd>k</kbd>.**
4. **Press <kbd>l</kbd> to go in.** Once to open a file, again to step onto a method, and once more to see its code.
5. **Press <kbd>ctrl</kbd>+<kbd>g</kbd> or <kbd>Esc</kbd>** to go back to typing.

> [!NOTE]
> The pane only opens by itself in a terminal at least 144 columns wide. In a narrower one, type `/code-map` to open it.

## Commands

| Command | What it does |
| --- | --- |
| `/code-map` | Step into the pane to browse it. |
| `/walkthrough` | A guided tour of the session's changes. It completes to `/cc-code-map:walkthrough`. |
| `/code-map popup` | Open the searchable popup under tmux. Outside tmux, it prints the map as text in the chat, for you alone. |
| `/code-map hide` | Hide the pane. It stays hidden until you show it. |
| `/code-map show` | Show the pane again. |
| `/code-map pane` | Switch between hidden and shown. |
| `/code-map help` | List these commands and the pane's keys. |

In fullscreen mode, you can also click the pane's ✕ to hide it.

## Reading the map

| Mark | Meaning |
| :---: | --- |
| `+` | Added this session |
| `~` | Changed |
| `-` | Removed |
| `·` | Planned: in a plan you approved, not written yet |
| `✎` | What the session's changes did, and why |

- **Green and red numbers:** lines added and removed in the file, over the whole session.
- **Grey count on a closed file:** how many of its classes and methods changed.
- **Beside a method:** the line it starts on.
- **▸ and ▾:** a closed and an open file.
- **The newest file is last.** The file Claude changed most recently sits at the bottom, open.
- **Something added then removed** in the same session drops out of the map.

## Browsing the pane

<p align="center">
  <img width="846" alt="Browsing the pane: README.md is highlighted with a yellow bar, and beside the list is its note, marked with a pencil, then this session's diff of the file" src="https://github.com/user-attachments/assets/f912ae08-3624-42e9-9e35-8380542e6e88" />
  <br>
  <sub>README.md highlighted: its ✎ note at the top, then everything this session changed in it.</sub>
</p>

| Key | What it does |
| --- | --- |
| <kbd>j</kbd> <kbd>k</kbd> | Move down and up. <kbd>↓</kbd> and <kbd>↑</kbd> work too. Hold to run through the list. |
| <kbd>l</kbd> | Go in: open a file, step onto its first method, then show its code. |
| <kbd>h</kbd> | Come back out: hide the code, then close the file. |
| <kbd>Enter</kbd> | Show or hide the highlighted row's code. |
| <kbd>d</kbd> <kbd>u</kbd> | Scroll the code. <kbd>PageDown</kbd>, <kbd>PageUp</kbd> and the mouse wheel work too. |
| <kbd>Esc</kbd> | Back to the prompt. |

What the code view shows:

- **For a file:** everything this session changed in it, as one diff.
- **For a method:** its code, numbered as the file is now. Added lines are green. Removed lines stay in place, in red.
- **For a planned row:** that it isn't written yet.
- **At the top:** the ✎ note on what the session's changes did to the file, and why.
- **Every file gets one, the same kind:** as each turn ends, from the file's whole diff, however it was changed: Edit, Write or a shell command such as `sed`. It is written again only once the diff changes.
- **A method's note** comes as soon as Claude's Edit or Write changes it; one changed by a shell command gets its note as the turn ends.

In a wide terminal the code sits beside the list. In a narrow one, it sits below.

<details>
<summary><b>Why h and l, and other details</b></summary>

- **Why h and l:** <kbd>←</kbd> and <kbd>→</kbd> belong to Claude Code, so the pane uses h and l, Vim's keys for left and right.
- **Text at the prompt:** the pane can't take the keys while something is typed at the prompt. A toast tells you which key to press once it's clear.
- **Where you are:** the keys' row ends with the file the highlight is in, as `file 3 of 12`. At the prompt it starts with how many files there are, as `12 files ·`.
- **A scroll bar** shows down the list's right edge when the list is longer than the pane: its thumb is the part in view.
- **Narrow panes** shorten the hints to arrows: `j: ↓ k: ↑ h: ▸ l: ▾  Esc`.
- **After Esc:** the file you were in stays open. At Claude's next change, the pane moves back to the newest file.
- **Size:** the pane is 8 rows tall, and grows to 16 to fit the newest file, or the code; 20 during a walkthrough. In fullscreen mode it docks beside the chat.

</details>

## /walkthrough

Type `/walkthrough` and Claude walks you through one piece of the session's work, a step at a time, in the order the code runs. You read each step in the pane: its code, and Claude's notes on it.

In a narrow terminal, a step looks like this:

```
  ✓ The total · Order#total
▌ 2 Where the tax is worked out · Order#tax
  3 The report · Report#monthly
  4 Try it
────────────────────────────────────────
2 of 4 · Where the tax is worked out
What it does: adds VAT at 20% to the subtotal.
Why it changed: invoices showed prices without tax.
Look at: 15, the rate applied.
How it fits: called by Order#total.
────────────────────────────────────────
   14 +  def tax(rate = 0.2)
   15 +    subtotal * rate
   16 +  end
────────────────────────────────────────
n: next p: back q: end  d: ⇣ u: ⇡  Esc
```

- **One piece of work:** the repository changed last, or the one you name, as `/walkthrough fix-tax`. Claude names the others in one line.
- **At most 8 steps, then *Try it*:** the classes and methods that matter, in the order the code runs.
- **The list is the route:** a row a step, its title and the method or file it is.
- **Each step:** its code, numbered as in the file now, with the lines that matter tinted.
- **What the work is for:** above every step, a line on what you asked for and what the work does for you now.
- **Each step says what happens there:** its title is a short sentence, not a name.
- **Claude's notes, in the pane:** above the code, what happens, the problem it solves, what to look at, and what runs it, each line in its own colour. Written for someone who didn't write the code.
- **Instant steps:** Claude writes every step's notes up front, so <kbd>n</kbd>, <kbd>p</kbd>, <kbd>↑</kbd>, <kbd>↓</kbd> and <kbd>Enter</kbd> on a row move at once, with no wait for Claude.
- **The keys come to the pane:** once Claude's turn ends, the pane takes the keys, so <kbd>n</kbd> works straight away. If it can't, a toast says which key gives it them.
- **A quiet chat:** Claude says nothing there and waits.
- **Questions:** press <kbd>Esc</kbd> and ask. Claude is told which step you're on, and the pane takes the keys back after it answers.
- **Progress:** a ✓ marks each step you've seen, and a number each one still to come.
- **The last step, *Try it*:** in the pane, the command to run or the key to press, and what you should see.
- **Stopping:** press <kbd>q</kbd> in the pane, or <kbd>n</kbd> on the last step, and the pane shows the map again. Or type `/code-map hide`, or move on to other work.
- **Coming back:** after `--continue`, the pane is back on your step, and `/walkthrough` carries on when the walk is of the same work.

<details>
<summary><b>How it works</b></summary>

- **The tour never asks for permission.** Claude moves the pane with the mod's own `walkthrough` tool, which does nothing else.
- **Claude is given the map of one repository,** and what the last approved plan still has to write there.
- **Notes that would show wrong are refused:** one over 120 characters, or with lines that miss the step's code, for any step of the route. Claude is told why and calls again.
- **A step given without notes** is asked of Claude when you reach it, as before.
- **A step gone since the route was given is refused:** as a method added this session and then renamed. Claude gives the route again.
- **A route over 9 steps is refused,** so a long session still gets a short walk.
- **It also gets the session's diffs,** up to about 16,000 characters, so it explains what was written rather than what it remembers. The code's diffs come first, then tests' and docs'; files left out for room are named.

</details>

## Plans

When you approve a plan, the files and methods it will write appear dim, marked `·`. Each one leaves the list once Claude writes it, so you can see what's left to do.

Without help, Claude's Haiku model reads the plan and guesses them, while the ✎ notes are on. For an exact list, start the plan with a Structure section.

<details>
<summary><b>Get an exact plan list</b></summary>

Start the plan like this:

```
## Structure

- `lib/order.rb`: totals for an order
  - `+ Order#tax`: adds VAT at 20%
  - `~ Order#total`: includes the tax
```

- **One bullet per file,** its path in backticks.
- **Under it, one bullet per class or method:** its mark and name in backticks, then what it's for.
- **Other headings work too:** `### Plan structure`, or a bold `**Structure:**` line.
- **Ask for it every time** by adding the format to your `CLAUDE.md`.
- **Paths start from the session's folder.** `lib/order.rb` also matches in a folder below. A bare `order.rb` only matches at the top.

</details>

## The popup

If you use tmux, `/code-map popup` opens the map in a large, searchable popup with a live preview.

- **The list:** every file, and the classes and methods in the open ones.
- **Search:** start typing to find any method, even in closed files.
- **The preview:** a file's whole diff for this session, or a method's code with its changes marked.

It needs [fzf](https://github.com/junegunn/fzf) 0.53 or later, and colours code with [bat](https://github.com/sharkdp/bat) if you have it. Outside tmux, `/code-map popup` prints the map as text.

<details>
<summary><b>Popup keys</b></summary>

| Key | What it does |
| --- | --- |
| Type | Search. Clear it to fold the list back. |
| <kbd>↓</kbd> <kbd>↑</kbd> or <kbd>ctrl</kbd>+<kbd>n</kbd> <kbd>ctrl</kbd>+<kbd>p</kbd> | Move down and up. |
| <kbd>Enter</kbd> | Open or close a file. On a method, open it in your `$EDITOR` at that line. |
| <kbd>ctrl</kbd>+<kbd>o</kbd> | Open any row in your `$EDITOR`. |
| <kbd>ctrl</kbd>+<kbd>d</kbd> <kbd>ctrl</kbd>+<kbd>u</kbd> | Scroll the preview half a page. <kbd>shift</kbd>+<kbd>↓</kbd> <kbd>shift</kbd>+<kbd>↑</kbd> scroll a line. |
| <kbd>ctrl</kbd>+<kbd>r</kbd> | Reload, for changes made while it's open. |
| <kbd>Esc</kbd> | Clear the search, or close the popup. |

</details>

<details>
<summary><b>More about the popup</b></summary>

- **Your fzf defaults apply,** so your own keys still work, except where they'd read a row as a file name.
- **Check your fzf:** `bin/code-map-view --check` says whether it can run the popup.
- **A file with nothing listed** has no ▸, and <kbd>Enter</kbd> opens it in your editor.
- **Older sessions:** for a session from before the map kept copies of files, the preview falls back to git's uncommitted changes, then the changes the map kept one by one, then the file's last commit. A line says which.
- **Open it from a tmux key** by binding the script, which finds the pane under the popup:

  ```
  bind m display-popup -E -w 90% -h 90% "/path/to/cc-code-map/bin/code-map-view"
  ```

</details>

## Reviewing and recording

Optional extras that show what changed and why. They are plain scripts,
not part of the mod: set up the ones you want. They run from a clone:

```
git clone https://github.com/paulalden/cc-code-map /path/to/cc-code-map
```

### A review split under tmux

`bin/claude-review.sh` opens [tuicr](https://github.com/agavra/tuicr) beside
the Claude pane. Comment on lines with `c`, export with `y`, and quit with
`:q`: the review is pasted into Claude's prompt. Needs tuicr and tmux.

```
bind v run-shell '/path/to/cc-code-map/bin/claude-review.sh #{pane_id}'
```

### Claude Code hooks

Three hooks in `claude-hooks/`, added to `~/.claude/settings.json` with the
path to your copy of this repo:

- **`plan-length-guard.sh`** (PreToolUse, matcher `ExitPlanMode`) sends a
  plan back to Claude when more than 40 non-blank lines sit above its
  `## Appendix`, at most twice. `CLAUDE_PLAN_BUDGET` changes the limit;
  `CLAUDE_PLAN_GUARD=off` turns it off.
- **`plan-decision-note.sh`** (PostToolUse, matcher `ExitPlanMode`) asks
  Claude, once you approve a plan, for a short "why" note in
  `~/.claude/decisions/<repo>/`. Add that folder to
  `permissions.additionalDirectories`. `CLAUDE_DECISION_NOTES=off` turns it
  off.
- **`commit-per-turn.sh`** (Stop) commits what Claude changed each turn,
  with your prompt as the message, in repos that opt in with
  `git config claude.commitPerTurn true`. Squash before pushing.

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "ExitPlanMode", "hooks": [{ "type": "command", "command": "/path/to/cc-code-map/claude-hooks/plan-length-guard.sh" }] }
    ],
    "PostToolUse": [
      { "matcher": "ExitPlanMode", "hooks": [{ "type": "command", "command": "/path/to/cc-code-map/claude-hooks/plan-decision-note.sh" }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "/path/to/cc-code-map/claude-hooks/commit-per-turn.sh" }] }
    ]
  }
}
```

The plan guard checks the shape your CLAUDE.md asks of plans: a TL;DR,
decisions, structure and at most 8 steps above the appendix, with detail
below it.

## Settings

### The ✎ notes

- **Cost:** small calls to Claude's Haiku model: one for each Edit or Write that changes a method, and one for each file whose diff changed in a turn, as the turn ends. A plan with no Structure section costs one call too.
- **What it reads:** your last three messages and the change, or for a file's note its whole diff, up to about 8,000 characters.
- **Where the cost shows:** in `/cost`, with the rest of the session.

To turn the notes off, add this to `~/.claude/settings.json`. The mod then makes no model calls at all.

```json
{
  "pluginConfigs": {
    "cc-code-map@cc-code-map": { "options": { "explain": false } }
  }
}
```

Installed from a local copy? Use the key `cc-code-map`.

To see each option and its value now, run `claude plugin configure cc-code-map` from a shell.

### Colours

You can set each colour in the same `options` block: a hex code, a name such as `green`, or `ansi256(N)`. One that is not a colour is drawn in its default, and a toast names it when the session starts. The defaults come from [Nord](https://www.nordtheme.com), as in [cc-readable-transcript](https://github.com/paulalden/cc-readable-transcript).

| Option | What it colours | Default |
| --- | --- | --- |
| `added` | `+`, added lines | `#a3be8c` |
| `removed` | `-`, removed lines | `#bf616a` |
| `changed` | `~`, and the ▌ on the highlighted row | `#ebcb8b` |
| `quiet` | Notes, planned rows, counts, line numbers and hints | `#616d85` |
| `picked` | The tint behind the highlighted row | `#343942` |
| `background` | Behind the whole pane. `transparent` shows your terminal's own. | `transparent` |

The popup uses the same colours.

<details>
<summary><b>Exact colours under tmux</b></summary>

Under tmux, Claude Code draws with 256 colours, so a hex code becomes the nearest of them. `picked` left at its default becomes the grey Claude Code puts behind your messages.

For the exact colour, set a palette entry in your terminal and point the option at it. In Kitty:

```
color27 #ebcb8b
color28 #a3be8c
color29 #bf616a
color21 #616d85
color30 #343942
```

Then in `~/.claude/settings.json`:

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

</details>

## Languages

Ruby, JavaScript, TypeScript, Python, Lua, shell, Perl, Go and Rust. A script with no extension is recognised by its first line, such as `#!/usr/bin/env bash`. Other files show their line counts only.

The outline is a close guess, not a full parse:

- **One line at a time.** It finds a definition by its first line, so it misses one spread over several lines.
- **Written out only.** It misses a method made by a call, such as `define_method`.
- **Python:** code after a top-level function counts as part of it.

## Good to know

- **Only files Claude edits directly are listed.** A file changed only by a shell command, such as `sed`, is not. Once a file is listed, shell changes to it show after the turn.
- **Your files only.** Claude's own files are left out: plans, memory and anything under `~/.claude/`, and its scratch work in `/tmp` and `/var/folders`.
- **One session at a time.** A new session starts with an empty map. `--continue` and `--resume` bring the last one back.

<details>
<summary><b>Limits and where the map keeps its files</b></summary>

- **Short paths:** a file shows from the session's folder, else from the top of its git repository, else from `~`.
- **The last plan only:** the map shows the last plan you approved.
- **How much:** the newest 200 files, and the first 100 classes and methods in each. A file over 20,000 lines shows its counts only.
- **Where it's kept:** `~/.cache/cc-code-map/sessions/`, a folder per session. It holds the map, the popup's list, and a copy of each file from before the session first changed it.
- **Cleaned up:** other sessions' files untouched for 30 days are deleted. A session's own are kept, so one started again later still has them.
- **A saved map that is damaged** is left out, not trusted: what isn't as the mod wrote it is skipped, the debug log says so, and the rest comes back.
- **Which session a popup shows:** the one you last typed to in that tmux pane. A background session asks tmux which pane you're typing in.
- **The popup shows the map as it opened.** Press <kbd>ctrl</kbd>+<kbd>r</kbd> to read it again.
- **Files changed before an update:** a session running when the mod updated has no copies of them, so it shows git's diff instead. A file git doesn't track has nothing to diff from, and the pane says so.

</details>

## Troubleshooting

- **No pane:** Claude Code shows a pane above the prompt by itself only in a terminal at least 144 columns wide. A toast says so the first time. `/code-map` opens it in any width.
- **The keys don't reach the pane:** something is typed at the prompt. Clear it, then press your pane key, <kbd>ctrl</kbd>+<kbd>x</kbd> <kbd>Tab</kbd> by default.
- **Something went wrong:** the mod writes what failed to Claude Code's debug log. Start Claude Code with `claude --debug`: each line says what the map was doing, as `mapping a change: …`, then the error.
- **Uninstall:** run `/plugin uninstall cc-code-map`. Its saved maps are in `~/.cache/cc-code-map/`, which you can delete.

## Developing

| Task | Command |
| --- | --- |
| Run it from a clone | `claude --plugin-dir .` (reloads when files change) |
| Test the mod | `claude plugin test .` |
| Test the popup | `bash tests/code-map-view.test.sh` |
| Lint the scripts | `shellcheck bin/code-map-view tests/*.sh` |
| Validate | `claude plugin validate .` |
| Type-check | `npx -p typescript tsc -p .` |

- **Type-checking** needs Claude Code to have loaded the mod once, which writes its types to `.claude-plugin/types/`.
- **Where the code lives:** `hooks/register.tsx` wires the hooks and holds the plugin state. Each part it uses is a module beside it: the outline, changes, plans, diffs, the saved map, the walkthrough, and the pane's layout and drawing.
- **State stays in `register.tsx`:** Claude Code reads and writes an atom only in the file that makes it, so the code that changes the map's state is there.
- **The pure modules** have tests of their own, in `tests/outline.test.ts`, `tests/units.test.ts` and `tests/modules.test.ts`.
- **The popup's tests** use a stand-in fzf for its error paths, and your own fzf for its options.
- **CI** runs both suites, the popup's against fzf 0.53: see `.github/workflows/test.yml`.

Tested on Claude Code 2.1.326.

## Licence

MIT
