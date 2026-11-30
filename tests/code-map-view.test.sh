#!/usr/bin/env bash
# Tests for bin/code-map-view, the popup: each mode fzf runs, against a map
# folder made here, and the popup's own messages, with a stand-in fzf.
#
#   bash tests/code-map-view.test.sh
#
# The list's fields, by tab, as popupList in hooks/register.tsx writes them:
# shown, kind, path, line, diff, name, why, a method's last line.

set -u

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
view="$here/../bin/code-map-view"
work=$(mktemp -d "${TMPDIR:-/tmp}/code-map-test.XXXXXX")
trap 'find "$work" -delete' EXIT

passed=0
failed=0

check() {
  local name=$1 got=$2 want=$3

  if [[ $got == "$want" ]]; then
    passed=$((passed + 1))
  else
    failed=$((failed + 1))
    printf 'FAIL %s\n  want: %q\n  got:  %q\n' "$name" "$want" "$got"
  fi
}

has() {
  local name=$1 got=$2 part=$3

  if [[ $got == *"$part"* ]]; then
    passed=$((passed + 1))
  else
    failed=$((failed + 1))
    printf 'FAIL %s\n  wanted it to hold: %q\n  got: %q\n' "$name" "$part" "$got"
  fi
}

plain() { sed $'s/\e\\[[0-9;]*m//g'; }

# A map of two written files and a planned one, as the mod writes it.
export HOME="$work/home"
dir="$HOME/.cache/cc-code-map/9"
code="$work/project"
mkdir -p "$dir" "$code/lib (old)"

printf 'class Cart\n  def add\n  end\nend\n' >"$code/lib (old)/cart.rb"
printf 'class Order\n  def tax\n    1\n  end\n\n  def total\n    2\n  end\nend\n' >"$code/order.rb"

{
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
    'lib/report.rb  1 planned' plan lib/report.rb 1 r.diff lib/report.rb 'report totals' '' \
    '  · Report#total  planned' planned lib/report.rb 1 r.diff Report#total 'sums it' '' \
    'lib (old)/cart.rb  +4 −0' file "$code/lib (old)/cart.rb" 1 c.diff 'lib (old)/cart.rb' '' '' \
    '  + Cart#add 2' item "$code/lib (old)/cart.rb" 2 c.diff Cart#add 'adds to the cart' 3 \
    'order.rb  +9 −0' file "$code/order.rb" 2 o.diff order.rb '' '' \
    '  + Order#tax 2' item "$code/order.rb" 2 o.diff Order#tax 'adds tax' 4 \
    '  - Order#old' removed "$code/order.rb" 2 o.diff Order#old '' ''
} >"$dir/list"
echo 5 >"$dir/start"
printf -- '--- a/order.rb\n+++ b/order.rb\n@@ -0,0 +1,5 @@\n+class Order\n+  def tax\n-  def old\n' >"$dir/o.diff"

# This popup's own folder, as the popup starts it: the newest file open.
state="$work/state"
mkdir -p "$state"
printf '%s\n' "$code/order.rb" >"$state/open"
printf '%s\n' "$code/order.rb" >"$state/cursor"
echo folded >"$state/mode"

rows() { "$view" --rows "$dir" "$state" | cut -f1 | plain; }

# Folded: every file, and the open one's methods.
check 'rows, folded' "$(rows)" $'▸ lib/report.rb  1 planned\n▸ lib (old)/cart.rb  +4 −0\n▾ order.rb  +9 −0\n  + Order#tax 2\n  - Order#old'

# No row under the cursor: nothing.
check 'enter on no row does nothing' "$("$view" --enter "$dir" "$state" '' '' '' '')" ''

# A path with a backslash in it opens and closes like any other.
slashed=$'/tmp/back\\slash/a.rb'
"$view" --enter "$dir" "$state" file "$slashed" 1 '' >/dev/null
check 'a backslash path opens' "$(grep -cxF "$slashed" "$state/open")" 1
"$view" --enter "$dir" "$state" file "$slashed" 1 '' >/dev/null
check 'a backslash path closes' "$(grep -cxF "$slashed" "$state/open")" 0
printf '%s\n' "$code/order.rb" >"$state/cursor"

# Esc clears a search first, and only then closes.
check 'esc clears a search' "$("$view" --esc 'tax')" 'clear-query'
check 'esc closes' "$("$view" --esc '')" 'abort'

# Enter on a file opens it, and aims the cursor at it.
out=$("$view" --enter "$dir" "$state" file "$code/lib (old)/cart.rb" 1)
has 'enter on a file reloads' "$out" 'reload('
check 'enter on a file aims at it' "$(cat "$state/cursor")" "$code/lib (old)/cart.rb"
has 'enter on a file opens it' "$(rows)" $'▾ lib (old)/cart.rb  +4 −0\n  + Cart#add 2'

# Again, it closes.
"$view" --enter "$dir" "$state" file "$code/lib (old)/cart.rb" 1 >/dev/null
check 'enter again closes it' "$(rows | grep -c 'Cart#add')" 0

# A planned file opens too.
"$view" --enter "$dir" "$state" plan lib/report.rb 1 >/dev/null
has 'enter on a planned file opens it' "$(rows)" $'▾ lib/report.rb  1 planned\n  · Report#total  planned'

# Enter on a method edits it, its path quoted for a path with ( ) and a space.
out=$("$view" --enter "$dir" "$state" item "$code/lib (old)/cart.rb" 2)
has 'enter on a method edits' "$out" 'execute:'
has 'enter on a method quotes its path' "$out" 'lib\ \(old\)/cart.rb'

# The cursor goes back to its file's row after a reload.
check 'loaded puts the cursor on its file' "$("$view" --loaded "$dir" "$state" '')" 'pos(1)'
printf '%s\n' "$code/order.rb" >"$state/cursor"
# Rows now: report (open), its Report#total, cart (closed), order.rb.
check 'loaded finds a file further down' "$("$view" --loaded "$dir" "$state" '')" 'pos(4)'
check 'loaded leaves a search alone' "$("$view" --loaded "$dir" "$state" 'tax')" ''

# Searching shows every row; clearing it folds them again.
has 'search reloads' "$("$view" --search "$dir" "$state" 'tax')" 'reload('
check 'search shows every row' "$(rows | wc -l | tr -d ' ')" 7
check 'search again does nothing' "$("$view" --search "$dir" "$state" 'taxes')" ''
has 'clearing reloads' "$("$view" --search "$dir" "$state" '')" 'reload('
check 'clearing folds again' "$(cat "$state/mode")" folded

# Enter on a file while searching: back to the folded list, on that file,
# open.
"$view" --search "$dir" "$state" 'cart' >/dev/null
out=$("$view" --enter "$dir" "$state" file "$code/lib (old)/cart.rb" 1 'cart')
has 'enter on a file in a search clears it' "$out" 'clear-query+reload('
check 'enter on a file in a search folds' "$(cat "$state/mode")" folded
has 'enter on a file in a search opens it' "$(rows)" $'▾ lib (old)/cart.rb  +4 −0\n  + Cart#add 2'
check 'enter on a file in a search aims at it' "$(cat "$state/cursor")" "$code/lib (old)/cart.rb"
# It stays open, even when it already was.
"$view" --enter "$dir" "$state" file "$code/lib (old)/cart.rb" 1 'cart' >/dev/null
has 'enter in a search never closes' "$(rows)" '  + Cart#add 2'

# ctrl-r keeps the cursor on the row's file.
has 'refresh reloads' "$("$view" --refresh "$dir" "$state" "$code/lib (old)/cart.rb")" 'reload('
check 'refresh aims at the file' "$(cat "$state/cursor")" "$code/lib (old)/cart.rb"

# Editing: the editor at the line, or a message for what isn't there.
check 'edit opens the editor at the line' \
  "$(EDITOR='echo' "$view" --edit item "$code/order.rb" 2)" "+2 $code/order.rb"
# An editor with a space in its path, and a flag, read as the shell reads it.
mkdir -p "$work/my tools"
printf '#!/usr/bin/env bash\necho "editor:$*"\n' >"$work/my tools/ed"
chmod +x "$work/my tools/ed"
check 'edit reads EDITOR as the shell does' \
  "$(EDITOR="'$work/my tools/ed' --wait" "$view" --edit item "$code/order.rb" 2)" \
  "editor:--wait +2 $code/order.rb"
has 'edit on a planned row says why not' \
  "$("$view" --edit planned lib/report.rb 1 <<<x | plain)" 'Planned: not written yet'
has 'edit on a removed row says why not' \
  "$(EDITOR='echo' "$view" --edit removed "$code/order.rb" 2 <<<x | plain)" 'Removed: no longer in the file'
has 'edit on a gone file says so' \
  "$("$view" --edit item "$code/gone.rb" 1 <<<x | plain)" "The file is gone: $code/gone.rb"

# The right side.
out=$("$view" --preview "$dir" file "$code/order.rb" 2 o.diff order.rb '' | plain)
has 'a file shows its diff' "$out" '+  def tax'
has 'a file says what the marks mean' "$out" '+ added   ~ changed   - removed   · planned'
check 'a file leaves out the diff header' "$(grep -c '^+++ ' <<<"$out")" 0
out=$("$view" --preview "$dir" item "$code/order.rb" 2 o.diff Order#tax 'adds tax' 4 | plain)
has 'a method shows its line' "$out" 'adds tax'
has 'a method shows its code' "$out" 'def tax'
check 'a method shows no more than itself' "$(grep -c 'def total' <<<"$out")" 0
out=$("$view" --preview "$dir" item "$code/order.rb" 2 o.diff Order#tax 'adds tax' '' | plain)
has 'a method with no end shows the rest of the file' "$out" 'def total'
has 'a thing removed shows the diff' \
  "$("$view" --preview "$dir" removed "$code/order.rb" 2 o.diff Order#old '' '' | plain)" '-  def old'

# Without bat: the code numbered, and the diff coloured, by the script.
nobat="$work/nobat"
mkdir -p "$nobat"
for tool in awk sed cat; do ln -s "$(command -v "$tool")" "$nobat/$tool"; done
out=$(PATH=$nobat "$BASH" "$view" --preview "$dir" item "$code/order.rb" 2 o.diff Order#tax 'adds tax' 4)
has 'without bat, code is numbered' "$out" '    2    def tax'
check 'without bat, it stops at its end' "$(grep -c 'def total' <<<"$out")" 0
out=$(PATH=$nobat "$BASH" "$view" --preview "$dir" file "$code/order.rb" 2 o.diff order.rb '' '')
has 'without bat, the diff is coloured' "$out" $'\e[32m+  def tax\e[39m'
has 'a planned row says so' \
  "$("$view" --preview "$dir" planned lib/report.rb 1 r.diff Report#total 'sums it' | plain)" \
  'Planned: not written yet.'
has 'a file with no diff says so' \
  "$("$view" --preview "$dir" file "$code/lib (old)/cart.rb" 1 c.diff cart.rb '' | plain)" \
  'No changes kept for this file.'

# The popup itself, with a stand-in fzf in front of the real one.
bin="$work/bin"
mkdir -p "$bin"

fake_fzf() {
  # $1: how the check of the options ends; $2: how the list ends.
  cat >"$bin/fzf" <<EOF
#!/usr/bin/env bash
[[ \$1 == --version ]] && { echo '0.44.0 (test)'; exit 0; }
if [[ " \$* " == *" --filter "* ]]; then
  [[ $1 -eq 2 ]] && echo 'unknown option: --no-tmux' >&2
  exit $1
fi
cat >/dev/null
exit $2
EOF
  chmod +x "$bin/fzf"
}

popup() { PATH="$bin:$PATH" "$view" "$@" <<<x 2>/dev/null | plain; }

# The real fzf, where there is one, takes every option the popup gives it.
if command -v fzf >/dev/null 2>&1; then
  check "fzf $(fzf --version | cut -d' ' -f1) takes the popup's options" "$("$view" --check)" ok
else
  echo "skip: no fzf to check the popup's options against"
fi

fake_fzf 2 0
check 'check names what an old fzf refuses' \
  "$(PATH="$bin:$PATH" "$view" --check)" 'unknown option: --no-tmux'

fake_fzf 1 130
check 'Esc closes quietly' "$(popup %9)" ''

fake_fzf 2 0
has 'an fzf too old says so' "$(popup %9)" \
  "Your fzf, 0.44.0 (test), can't run the code map popup: unknown option: --no-tmux. It needs fzf 0.53 or later."

fake_fzf 1 2
has 'an fzf error says so' "$(popup %9)" 'fzf stopped with an error (2)'

has 'no map yet says so' "$(popup %8)" 'No code changed yet'

echo "$passed passed, $failed failed"
[[ $failed -eq 0 ]]
