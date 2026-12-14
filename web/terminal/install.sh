#!/bin/sh
# Terminal time tracking for Goal Shepherd, for macOS and Linux:
#   curl -fsSL @SITE@/install.sh | sh -s -- TOKEN
# It records when each command (and each Claude Code reply) started and ended, in which project,
# and sends that to your account, at most once an hour. Never the command itself, nor its output. A project is known by
# the address of its git remote, or else by its folder's name (never the path). Work in your home
# folder itself is not recorded.
# To remove it: sh ~/.goalshepherd/uninstall.sh
# Everything is inside main, called on the last line, so that half a download does nothing.
set -eu

main() {
  site='@SITE@'
  dir="$HOME/.goalshepherd"
  token=${1:-}
  case $token in
    ''|*[!A-Za-z0-9_-]*) fail "A token is needed. Copy the whole command from the Account page." ;;
  esac
  command -v curl >/dev/null || fail "curl is needed."
  command -v git >/dev/null || fail "git is needed."

  # Checked before anything is changed.
  printf 'Authorization: Bearer %s\n' "$token" |
    curl -fsS -m 20 -H @- -H 'Content-Type: text/plain' --data-binary '' "$site/api/terminal" >/dev/null ||
    fail "$site didn't accept the token. Get a new command from the Account page. Nothing was changed."

  mkdir -p "$dir/claude"
  chmod 700 "$dir"
  # A computer is listed once on the Account page: a new token takes the place of the one it had.
  if [ -f "$dir/header" ] && [ "$(cat "$dir/header")" != "Authorization: Bearer $token" ]; then
    curl -fsS -m 20 -X DELETE -H @"$dir/header" "$site/api/terminal" >/dev/null 2>&1 || true
  fi
  (umask 077; printf 'Authorization: Bearer %s\n' "$token" > "$dir/header")
  printf '%s\n' "$site" > "$dir/site"
  # Written aside and then moved into place, so that nothing running just now reads half a script.
  fresh="$dir/new.$$"
  mkdir -p "$fresh"
  write_files "$fresh"
  mv -f "$fresh"/* "$dir/"
  rmdir "$fresh"
  echo "Added $dir"

  # The line that loads the hook, in the start-up file of each shell in use.
  login=$(basename "${SHELL:-sh}")
  zshrc="${ZDOTDIR:-$HOME}/.zshrc"
  if [ -f "$zshrc" ] || [ "$login" = zsh ]; then
    add_line "$zshrc" '[ -f "$HOME/.goalshepherd/hook.zsh" ] && . "$HOME/.goalshepherd/hook.zsh" # goalshepherd'
  fi
  line='[ -n "$BASH_VERSION" ] && [ -f "$HOME/.goalshepherd/hook.bash" ] && . "$HOME/.goalshepherd/hook.bash" # goalshepherd'
  found=
  # A Mac's terminal starts login shells, which read the first of these three that there is.
  if [ "$(uname)" = Darwin ]; then
    for file in "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile"; do
      if [ -f "$file" ]; then
        if [ "$file" != "$HOME/.profile" ] || [ "$login" = bash ]; then add_line "$file" "$line"; found=1; fi
        break
      fi
    done
  fi
  if [ -f "$HOME/.bashrc" ]; then add_line "$HOME/.bashrc" "$line"; found=1; fi
  if [ -z "$found" ] && [ "$login" = bash ]; then
    if [ "$(uname)" = Darwin ]; then add_line "$HOME/.bash_profile" "$line"; else add_line "$HOME/.bashrc" "$line"; fi
  fi

  if [ -d "$HOME/.claude" ]; then
    if command -v python3 >/dev/null && python3 -I "$dir/claude_settings.py" add; then
      : > "$dir/claude.on"
    else
      echo "Claude Code's hooks were not added (this needs python3 and a readable settings.json)."
      echo "Time in Claude Code is counted only as the length of the 'claude' command."
    fi
  fi

  echo
  echo "Done. Open a new terminal to start. To remove it: sh ~/.goalshepherd/uninstall.sh"
  echo "Time counts toward a goal that has the project's address (such as https://github.com/you/project),"
  echo "or folder:NAME for a folder with no git remote, among its web resources."
}

fail() { echo "goalshepherd: $1" >&2; exit 1; }

add_line() { # file, line: added once
  if [ -f "$1" ] && grep -qF '# goalshepherd' "$1"; then return 0; fi
  # On a line of its own, with no more added than that, so that uninstalling gives back the file as it was.
  if [ -s "$1" ] && [ -n "$(tail -c 1 "$1")" ]; then echo >> "$1"; fi
  printf '%s\n' "$2" >> "$1"
  echo "Added a line to $1"
}

write_files() {
  cat > "$1/record.sh" <<'EOF'
# record.sh START END FOLDER: notes one stretch of work (times in seconds) and, if an hour has passed
# since the last send, sends what is waiting.
dir=$(dirname "$0")
remote=$(git -C "$3" remote get-url origin 2>/dev/null)
# The remote as a web address, without any user name or password that is in it.
case $remote in
  http://*|https://*) address=$(printf '%s' "${remote#*://}" | sed 's#^[^/]*@##') ;;
  ssh://*) address=$(printf '%s' "${remote#ssh://}" | sed 's#^[^/]*@##; s#^\([^/:]*\):[0-9]*/#\1/#') ;;
  *@*:*) address=$(printf '%s' "${remote#*@}" | sed 's#:#/#') ;;
  *) address= ;; # no remote, or one that is a folder on this computer
esac
if [ -n "$address" ]; then
  address=${address%/}
  address=${address%.git}
else
  # Only the folder's name: a repository's top folder, else the folder itself.
  folder=$(git -C "$3" rev-parse --show-toplevel 2>/dev/null) || folder=$3
  if [ "$folder" = / ] || [ "$folder" = "$HOME" ] || [ "$folder" = "$(cd "$HOME" && pwd -P)" ]; then exit 0; fi
  # folder.invalid stands for "a folder": no site can have that name (see goals-core.js).
  address=folder.invalid/$(basename "$folder" | sed 's/%/%25/g; s/ /%20/g; s/?/%3F/g; s/#/%23/g; s/@/%40/g')
fi
printf '%s %s https://%s\n' "$1" "$2" "$address" >> "$dir/queue"

# At most one send an hour, failed ones included. The lock keeps two terminals from both sending.
find "$dir" -name lock -type d -mmin +5 -exec rmdir {} + 2>/dev/null
mkdir "$dir/lock" 2>/dev/null || exit 0
now=$(date +%s)
last=$(cat "$dir/sent" 2>/dev/null)
if [ $((now - ${last:-0})) -lt 3600 ]; then rmdir "$dir/lock"; exit 0; fi
echo "$now" > "$dir/sent"
rmdir "$dir/lock"

# What an interrupted send left behind goes back in the queue.
for old in $(find "$dir" -name 'sending.*' -mmin +5 2>/dev/null); do cat "$old" >> "$dir/queue" && rm -f "$old"; done
mv "$dir/queue" "$dir/sending.$$" 2>/dev/null || exit 0
if ! curl -fsS -m 20 -H @"$dir/header" -H 'Content-Type: text/plain' --data-binary @"$dir/sending.$$" \
    "$(cat "$dir/site")/api/terminal" >/dev/null 2>&1; then
  # Kept for next time, the latest 5000 at most.
  tail -n 5000 "$dir/sending.$$" >> "$dir/queue"
fi
rm -f "$dir/sending.$$"
EOF

  cat > "$1/hook.zsh" <<'EOF'
# Times each command for Goal Shepherd (see record.sh). The command itself is not kept.
zmodload zsh/datetime
_gs_preexec() {
  # Claude Code's own hooks time its replies, so that a session left open doesn't count.
  [[ ${1%% *} == claude && -f $HOME/.goalshepherd/claude.on ]] && return
  _gs_start=$EPOCHSECONDS _gs_dir=$PWD
}
_gs_precmd() {
  [[ -n $_gs_start ]] || return 0
  (sh "$HOME/.goalshepherd/record.sh" $_gs_start $EPOCHSECONDS "$_gs_dir" >/dev/null 2>&1 &)
  _gs_start=
}
autoload -Uz add-zsh-hook
add-zsh-hook preexec _gs_preexec
add-zsh-hook precmd _gs_precmd
EOF

  cat > "$1/hook.bash" <<'EOF'
# Times each command for Goal Shepherd (see record.sh). The command itself is not kept.
# For interactive shells, bash 3.2 (a Mac's own) and later.
_gs_preexec() {
  [ -n "${_gs_armed:-}" ] && [ -z "${COMP_LINE:-}" ] || return 0
  [ "$BASH_COMMAND" = _gs_precmd ] && return 0
  _gs_armed=
  # Claude Code's own hooks time its replies, so that a session left open doesn't count.
  case $BASH_COMMAND in claude|"claude "*) [ -f "$HOME/.goalshepherd/claude.on" ] && return 0 ;; esac
  _gs_start=$(date +%s) _gs_dir=$PWD
}
_gs_precmd() {
  local status=$?
  _gs_armed=
  if [ -n "${_gs_start:-}" ]; then
    (sh "$HOME/.goalshepherd/record.sh" "$_gs_start" "$(date +%s)" "$_gs_dir" >/dev/null 2>&1 &)
    _gs_start=
  fi
  return $status
}
if [[ $- == *i* && -z ${_gs_loaded:-} ]]; then
  _gs_loaded=1
  if [ -n "$(trap -p DEBUG)" ]; then
    echo "goalshepherd: another tool uses bash's DEBUG trap, so commands here aren't timed." >&2
  else
    _gs_rest=${PROMPT_COMMAND:-}
    _gs_rest=${_gs_rest%"${_gs_rest##*[![:space:];]}"}
    PROMPT_COMMAND="_gs_precmd${_gs_rest:+; $_gs_rest}; _gs_armed=1"
    unset _gs_rest
    trap '_gs_preexec' DEBUG
  fi
fi
EOF

  cat > "$1/claude.sh" <<'EOF'
# Claude Code's hooks: claude.sh start (a prompt was sent) or stop (the reply is finished).
# Only the session's id and folder are read. It prints nothing, and never stops Claude.
dir=$(dirname "$0")
input=$(cat)
field() { printf '%s' "$input" | sed -n 's/.*"'"$1"'" *: *"\([^"]*\)".*/\1/p' | head -n 1; }
session=$(field session_id | tr -cd 'A-Za-z0-9_-')
[ -n "$session" ] || exit 0
kept="$dir/claude/$session"
if [ "$1" = start ]; then
  { date +%s; field cwd; } > "$kept" 2>/dev/null
elif [ -f "$kept" ]; then
  { read -r start; read -r folder; } < "$kept"
  rm -f "$kept"
  sh "$dir/record.sh" "$start" "$(date +%s)" "$folder" >/dev/null 2>&1 &
fi
exit 0
EOF

  cat > "$1/claude_settings.py" <<'EOF'
"""Adds (or removes) Goal Shepherd's two hooks in Claude Code's settings.json. Other hooks and
settings are kept as they are, and a file that can't be read as expected is left alone."""
import json
import os
import shutil
import sys
from pathlib import Path

MINE = ".goalshepherd/claude.sh"
path = Path.home() / ".claude" / "settings.json"
add = sys.argv[1] == "add"
try:
    text = path.read_text() if path.exists() else ""
    settings = json.loads(text) if text.strip() else {}
    hooks = settings.setdefault("hooks", {})
    for event, action in (("UserPromptSubmit", "start"), ("Stop", "stop")):
        groups = []
        for group in hooks.get(event, []):
            others = [h for h in group.get("hooks", []) if MINE not in h.get("command", "")]
            if len(others) == len(group.get("hooks", [])):
                groups.append(group)
            elif others:
                groups.append({**group, "hooks": others})
        if add:
            groups.append({"hooks": [{"type": "command", "command": f'sh "$HOME/{MINE}" {action}'}]})
        if groups:
            hooks[event] = groups
        else:
            hooks.pop(event, None)
    if not hooks:
        del settings["hooks"]
except (OSError, ValueError, AttributeError, TypeError) as error:
    sys.exit(f"goalshepherd: {path} was left as it is: {error}")
result = json.dumps(settings, indent=2, ensure_ascii=False) + "\n"
# Written only if something changes, so that running the installer again leaves the file alone.
if (add or text) and settings != (json.loads(text) if text.strip() else {}):
    # The copy is of the file as it was before Goal Shepherd, so a later run must not replace it.
    if text and MINE not in text:
        shutil.copy2(path, f"{path}.before-goalshepherd")
    # Written through a link, if the file is one.
    real = Path(os.path.realpath(path))
    new = real.with_name(real.name + ".new")
    new.write_text(result)
    if text:
        shutil.copymode(real, new)
    os.replace(new, real)
    print(f"{'Added hooks to' if add else 'Removed hooks from'} {path}")
EOF

  cat > "$1/uninstall.sh" <<'EOF'
# Removes Goal Shepherd's terminal time tracking. Then disconnect it on the Account page.
dir="$HOME/.goalshepherd"
for file in "${ZDOTDIR:-$HOME}/.zshrc" "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile"; do
  if [ -f "$file" ] && grep -q '# goalshepherd$' "$file"; then
    grep -v '# goalshepherd$' "$file" > "$dir/startup.tmp"
    cat "$dir/startup.tmp" > "$file"
    echo "Removed the line from $file"
  fi
done
if [ -f "$HOME/.claude/settings.json" ] && command -v python3 >/dev/null; then
  python3 -I "$dir/claude_settings.py" remove || echo "Take the goalshepherd hooks out of ~/.claude/settings.json by hand."
fi
rm -rf "$dir"
echo "Removed $dir. Open terminals stop recording once closed."
EOF
}

main "$@"
