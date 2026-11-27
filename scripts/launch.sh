#!/bin/zsh
# Start the Claude Team server in the background (if it isn't running) and open the dashboard.
# Used by the Desktop app; safe to run by hand too. A server started here stops by itself
# about 10 seconds after its last tab closes.
set -u
ROOT="${0:A:h:h}"
PORT="${PORT:-7420}"
URL="http://127.0.0.1:$PORT"

PID_FILE="$ROOT/data/server.pid"

is_up() { curl -s -o /dev/null --max-time 1 "$URL/api/health"; }

# True when server code changed after the running server started (the pid file is written at
# start). Page files (public/) don't count: a reload picks those up without a restart.
is_stale() {
  [[ -f "$PID_FILE" ]] || return 1
  [[ -n "$(find "$ROOT/server.js" "$ROOT/src" "$ROOT/bin" -type f -newer "$PID_FILE" 2>/dev/null | head -n 1)" ]]
}

# An outdated server is restarted so new features work. Its sessions pause and stay resumable.
if is_up && is_stale; then
  echo "Server code changed since it started: restarting it. Paused sessions can be resumed."
  zsh "$ROOT/scripts/stop.sh"
  for _ in {1..50}; do is_up || break; sleep 0.2; done
fi

if ! is_up; then
  mkdir -p "$ROOT/data"
  cd "$ROOT" || exit 1
  CLAUDE_TEAM_AUTO_STOP=1 nohup node server.js >> "$ROOT/data/server.log" 2>&1 < /dev/null &
  echo $! > "$PID_FILE"
  disown
  for _ in {1..50}; do is_up && break; sleep 0.2; done
  if ! is_up; then
    echo "Claude Team did not start. See $ROOT/data/server.log" >&2
    exit 1
  fi
fi

[[ "${1:-}" == "--no-open" ]] && { echo "Claude Team is running at $URL"; exit 0; }

# Run by hand (npm run open): open the dashboard in the default browser.
# The Desktop app passes --no-open and shows it in its own window instead.
open "$URL"
