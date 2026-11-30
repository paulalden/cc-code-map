# cc-code-map

A Claude Code mod: a pane listing the files Claude changes in a session,
and under each file the classes, modules, methods and functions each change
touched. Follow what is being written, and where it sits, as Claude works.

```
lib/order.rb                    +5 −4
  ~ Order#total                     6
  + Order#tax                      10
  - Order.build
lib/cart.rb                    +17 −0
  + Cart                            1
  + Cart#add                        6
```

- **`+` added, `~` changed, `-` removed:** over the whole session. Something
  added and later removed drops out; the line number is where it starts now.
- **Counts:** lines added and removed in the file, over every change.
- **Newest last:** the file changed last is at the bottom, and the pane
  scrolls to it after each change.
- **Opens itself** on Claude's first Edit or Write of the session, in a
  terminal at least 144 columns wide. `/code-map` opens it at any width.
- **`/code-map` closes it** too, and it then stays shut until you run
  `/code-map` again. So does its ✕, where Claude Code gets your clicks: in
  fullscreen mode, not under tmux with fullscreen off.
- **Where it sits:** above the prompt, about 8 rows tall, or docked beside
  the chat in fullscreen mode.

## Languages

Ruby, JavaScript and TypeScript, Python, Lua, shell, Perl, Go and Rust.
Other files show their counts alone.

Definitions are found by their first line, so the outline is a close guess,
not a parse: one spread over several lines, or made by a call (such as
`define_method`), is missed. In Python, code after a function at the top of
a file counts as part of it.

## Limits

- **Claude's Edit and Write only:** a file changed through Bash, such as by
  `sed` or a script, is not listed.
- **One session:** the map starts empty in each new session.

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
- **Test:** `claude plugin test .` runs `tests/register.test.tsx`.
- **Check:** `claude plugin validate .`
- **Type-check:** `npx -p typescript tsc -p .`, once Claude Code has loaded
  the mod and written its types to `.claude-plugin/types/`.

Tested on Claude Code 2.1.326.

## Licence

MIT
