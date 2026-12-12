#!/bin/sh
# The launcher (CONTRACT section 1): finds Node 20 or later and hands over to wink.mjs.
# A host app often cannot see Node even where it is installed, so it looks in four places,
# in order: the path, the place it remembered last time, the person's login shell, and the
# usual install places. It remembers what it found in the state directory. Only faults are
# written to stderr, because the host records anything there as an error.
#
# With no Node 20 or later anywhere it looks (stage 5, section 6), it writes one sentence on one
# line to stderr: what is missing, the minimum, the old version it met if any, and the one link
# the README's first paragraph gives. It then downloads, installs, starts and writes nothing.
#
# It reads a Node's version by starting it once (`node --version`), and beside the remembered path
# it keeps a record, node-version in the state directory: the major version on its first line,
# the Node's path on its second, written when the Node it uses changes.
#
# `start.sh check` is the pack's check before each message the person sends (its hooks, the
# rulings after the real host). With a record whose path is still there and whose version is 20
# or later, it prints nothing and starts nothing. Otherwise it looks once, as the gate's start
# does (starting Node to read its version), records what it found, and prints nothing; or, with
# no Node 20 or later anywhere, it prints the launcher's own sentence as the host's JSON on
# stdout: a message shown to the person, and context for the model. It always exits 0, so it
# never stops the person's message.

mode=$1
# the launcher's own folder, by the shell alone (no program started, as the check needs)
dir=.
case $0 in
  */*) dir=${0%/*} ;;
esac
state=${WINK_STATE:-$HOME/.local/state/wink}
memory="$state/node-path"
record="$state/node-version"
get=https://nodejs.org/en/download
old=
major=

# whole PATH: true when PATH is a whole number.
whole() {
  case $1 in
    ''|*[!0-9]*) return 1 ;;
  esac
  return 0
}

# The record of the Node last used: its major version and its path. The check trusts it while
# that path is still there and the version is 20 or later; anything else means looking once.
had_major=
had_path=
{ read -r had_major; read -r had_path; } 2>/dev/null < "$record"
if [ "$mode" = check ]; then
  if [ -n "$had_path" ] && [ -x "$had_path" ] && whole "$had_major" && [ "$had_major" -ge 20 ]
  then
    exit 0
  fi
  mode=look
fi

# ok PATH: true when PATH is a Node that runs and is version 20 or later, its major version then
# in $major. A Node older than 20 is never used; the first one met is kept in $old, to be named in
# the refusal.
ok() {
  [ -n "$1" ] || return 1
  [ -x "$1" ] || return 1
  _v=$("$1" --version 2>/dev/null </dev/null)
  _m=${_v#v}
  _m=${_m%%.*}
  case $_v in
    v[0-9]*) ;;
    *) return 1 ;;
  esac
  whole "$_m" || return 1
  if [ "$_m" -ge 20 ]; then
    major=$_m
    return 0
  fi
  [ -n "$old" ] || old=$_v
  return 1
}

# real PATH: the file PATH finally points to, links followed (plain POSIX: macOS may lack realpath
# and readlink -f). fnm's `node` is a link through a folder that lasts one shell; never remember
# that.
real() {
  _f=$1
  _n=0
  while [ -L "$_f" ] && [ $_n -lt 40 ]; do
    _l=$(readlink "$_f") || break
    case $_l in
      /*) _f=$_l ;;
      *) _f=$(dirname "$_f")/$_l ;;
    esac
    _n=$((_n + 1))
  done
  _d=$(cd -P "$(dirname "$_f")" 2>/dev/null && pwd -P) || return 1
  printf '%s/%s\n' "$_d" "$(basename "$_f")"
}

# hand SENTENCE: the sentence as the host's JSON for a hook before the person's message, shown to
# the person (systemMessage) and given to the model (additionalContext). It is one line, so only
# " and \ need escaping.
hand() {
  _s=$(printf '%s' "$1" | sed 's/[\\"]/\\&/g')
  _c="$_s Tell the person this first: Wink's tools cannot answer until Node is installed."
  printf '{"systemMessage":"%s","hookSpecificOutput":' "$_s"
  printf '{"hookEventName":"UserPromptSubmit","additionalContext":"%s"}}\n' "$_c"
}

# The remembered path is checked every time (it exists, it runs, it is 20 or later); if not, look
# again.
remembered=
{ read -r remembered < "$memory"; } 2>/dev/null
found=path
node=$(command -v node 2>/dev/null)
if ! ok "$node"; then
  found=remembered
  node=$remembered
fi
if ! ok "$node"; then
  found=login-shell
  node=$("${SHELL:-/bin/sh}" -lc 'node -p process.execPath' 2>/dev/null </dev/null | tail -n 1)
fi
if ! ok "$node"; then
  found=known-place
  node=
  for candidate in "$HOME/.local/share/fnm/aliases/default/bin/node" \
      "$HOME/Library/Application Support/fnm/aliases/default/bin/node" \
      "$HOME"/.nvm/versions/node/*/bin/node "$HOME/.volta/bin/node" \
      /opt/homebrew/bin/node /usr/local/bin/node; do
    if ok "$candidate"; then
      node=$candidate
      break
    fi
  done
fi

# None found: the one sentence, and nothing started or written.
if [ -z "$node" ]; then
  had="found none"
  fix="install it from $get"
  if [ -n "$old" ]; then
    had="found only Node $old"
    fix="install a newer one from $get"
  elif [ -n "$remembered" ] && [ ! -e "$remembered" ]; then
    had="found none (the one it used before is gone from $remembered)"
  fi
  said="WinkOS cannot start because it needs Node 20 or later on this computer and $had;"
  said="$said $fix, then restart the app."
  if [ "$mode" = look ]; then
    hand "$said"
    exit 0
  fi
  printf '%s\n' "$said" >&2
  exit 127
fi

# Remember the real file and its version, only when they changed; a failure to remember is not a
# fault.
lasting=$(real "$node")
if ok "$lasting"; then
  node=$lasting
fi
if [ "$node" != "$remembered" ] && mkdir -p "$state" 2>/dev/null; then
  printf '%s\n' "$node" > "$memory" 2>/dev/null
fi
if [ "$major $node" != "$had_major $had_path" ] && mkdir -p "$state" 2>/dev/null; then
  printf '%s\n%s\n' "$major" "$node" > "$record" 2>/dev/null
fi
[ "$mode" != look ] || exit 0

WINK_NODE_FOUND_BY=$found exec "$node" "$dir/wink.mjs" "$@"
