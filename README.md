<p align="center">
  <img width="320" alt="cc-code-map: Claude Code change navigator" src="docs/cc-code-map.png" />
</p>

<p align="center">
  <b>See what Claude is changing, while it changes it.</b><br>
  A pane above your Claude Code prompt that maps every file, class and method Claude touches.
</p>

<p align="center">
  <img width="846" alt="The code map pane under Claude's reply: two files open with their changed methods, the highlighted method's diff beside the list, and its note on what changed" src="docs/codemap.png" />
</p>

## What you get

- **A live map** of each file Claude edits, with lines added and removed.
- **Down to the method:** open a file to see which methods changed.
- **The code beside the list,** with this session's changes in green and red.
- **A note on every change:** one line on what changed and why.
- **A guided tour:** `/walkthrough` explains the changes step by step.

## Install

In Claude Code:

```
/plugin install cc-code-map --marketplace paulalden/cc-code-map
```

Answer `y` to add the marketplace, then press <kbd>Enter</kbd>.

To use a clone instead, add it to `~/.claude/settings.json`:

```json
{ "env": { "CLAUDE_CODE_PLUGIN_DIRS": "/path/to/cc-code-map" } }
```

### Optional: ctrl+g for the pane

Add to `~/.claude/keybindings.json`:

```json
{
  "bindings": [
    { "context": "Chat", "bindings": { "ctrl+g": "abovePrompt:focus" } },
    { "context": "AbovePrompt", "bindings": { "ctrl+g": "abovePrompt:leave" } }
  ]
}
```

This replaces ctrl+g for the external editor; <kbd>ctrl</kbd>+<kbd>x</kbd> <kbd>ctrl</kbd>+<kbd>e</kbd> still opens it. Without it, the pane key is <kbd>ctrl</kbd>+<kbd>x</kbd> <kbd>Tab</kbd>.

## Getting started

1. **Ask Claude to change some code.** The pane opens at the first edit.
2. **Press <kbd>ctrl</kbd>+<kbd>g</kbd>** or type `/code-map` to step in.
3. **Move with <kbd>j</kbd> and <kbd>k</kbd>.**
4. **Press <kbd>l</kbd> to go in:** open a file, step onto a method, see its code.
5. **Press <kbd>Esc</kbd>** to go back to typing.

> [!NOTE]
> The pane opens by itself only in terminals 144 columns or wider. Otherwise type `/code-map`.

## Keys

| Key | What it does |
| --- | --- |
| <kbd>j</kbd> <kbd>k</kbd> | down, up |
| <kbd>l</kbd> | go in: open a file, step onto a method, show its code |
| <kbd>h</kbd> | come back out |
| <kbd>Enter</kbd> | show or hide the code |
| <kbd>d</kbd> <kbd>u</kbd> | scroll the code |
| <kbd>Esc</kbd> | back to the prompt |

## Reading the map

| Mark | Meaning |
| :---: | --- |
| `+` | added |
| `~` | changed |
| `-` | removed |
| `·` | planned, not written yet |
| `✎` | what changed, and why |

The green and red numbers are lines added and removed this session. The newest file sits at the bottom, open.

## Commands

| Command | What it does |
| --- | --- |
| `/code-map` | step into the pane |
| `/walkthrough` | a guided tour of the changes |
| `/code-map popup` | a searchable popup, under tmux |
| `/code-map hide` / `show` | hide or show the pane |
| `/code-map help` | list commands and keys |

## /walkthrough

Claude walks you through one piece of the session's work, in the order the code runs, in at most 8 steps and a last *Try it* step.

```
  ✓ The total · Order#total
▌ 2 Where the tax is worked out · Order#tax
  3 The report · Report#monthly
  4 Try it
────────────────────────────────────────
What it does: adds VAT at 20% to the subtotal.
Why it changed: invoices showed prices without tax.
────────────────────────────────────────
   14 +  def tax(rate = 0.2)
   15 +    subtotal * rate
   16 +  end
────────────────────────────────────────
n: next p: back q: end  d: ⇣ u: ⇡  Esc
```

Press <kbd>Esc</kbd> to ask a question mid-tour; Claude knows which step you're on. Name a repo to tour it, as `/walkthrough fix-tax`.

## Plans

When you approve a plan, the files and methods it will write show dim, marked `·`, until Claude writes them. For an exact list, start the plan with a Structure section:

```
## Structure

- `lib/order.rb`: totals for an order
  - `+ Order#tax`: adds VAT at 20%
  - `~ Order#total`: includes the tax
```

Without one, Claude's Haiku model guesses from the plan.

## The popup

Under tmux, `/code-map popup` opens a searchable map with a live preview. Type to search, <kbd>Enter</kbd> to open, <kbd>ctrl</kbd>+<kbd>o</kbd> to edit, <kbd>Esc</kbd> to close. Needs [fzf](https://github.com/junegunn/fzf) 0.53+; uses [bat](https://github.com/sharkdp/bat) if installed.

To open it from a tmux key:

```
bind m display-popup -E -w 90% -h 90% "/path/to/cc-code-map/bin/code-map-view"
```

## Extras: reviewing and recording

Plain scripts, separate from the mod, run from a clone:

```
git clone https://github.com/paulalden/cc-code-map /path/to/cc-code-map
```

- **`bin/claude-review.sh`:** opens [tuicr](https://github.com/agavra/tuicr) beside Claude under tmux. Your review is pasted into Claude's prompt.
- **`claude-hooks/plan-length-guard.sh`:** sends back plans longer than 40 lines above `## Appendix`.
- **`claude-hooks/plan-decision-note.sh`:** after you approve a plan, asks Claude for a short "why" note in `~/.claude/decisions/`.
- **`claude-hooks/commit-per-turn.sh`:** commits each turn's changes with your prompt as the message, in repos that opt in with `git config claude.commitPerTurn true`.

```
bind v run-shell '/path/to/cc-code-map/bin/claude-review.sh #{pane_id}'
```

![tuicr beside Claude under tmux, with review comments on the diff](docs/review.png)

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

## Settings

The ✎ notes make small Haiku calls, shown in `/cost`. To turn them off:

```json
{
  "pluginConfigs": {
    "cc-code-map@cc-code-map": { "options": { "explain": false } }
  }
}
```

Use the key `cc-code-map` if loaded from a clone.

Colours take a hex code, a name or `ansi256(N)`:

| Option | What it colours | Default |
| --- | --- | --- |
| `added` | added lines | `#a3be8c` |
| `removed` | removed lines | `#bf616a` |
| `changed` | `~` and the highlight bar | `#ebcb8b` |
| `quiet` | notes, counts and hints | `#616d85` |
| `picked` | the highlighted row | `#343942` |
| `background` | the whole pane | `transparent` |

Under tmux, Claude Code rounds colours to 256. For exact ones, add `set -as terminal-overrides ',*:RGB'` to `tmux.conf` and set `CLAUDE_CODE_TMUX_TRUECOLOR` to `1` under `env` in `~/.claude/settings.json`.

## Good to know

- **Languages:** Ruby, JavaScript, TypeScript, Python, Lua, shell, Perl, Go and Rust. Others show line counts only.
- **Files changed only by shell commands** aren't listed until Claude edits them directly.
- **Claude's own files** under `~/.claude/` and `/tmp` are left out.
- **`--continue` and `--resume`** bring the map back.
- **Saved maps** live in `~/.cache/cc-code-map/`.

## Troubleshooting

- **No pane:** your terminal is under 144 columns. Type `/code-map`.
- **Keys don't reach the pane:** clear the prompt first.
- **Errors:** start with `claude --debug` and check the log.

## Developing

| Task | Command |
| --- | --- |
| Run from a clone | `claude --plugin-dir .` |
| Test the mod | `claude plugin test .` |
| Test the popup | `bash tests/code-map-view.test.sh` |
| Validate | `claude plugin validate .` |

Tested on Claude Code 2.1.326 to 2.1.352.

## Licence

MIT
