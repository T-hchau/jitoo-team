#!/bin/zsh
# Start the Claude Team server in the background (if it isn't running) and open the dashboard.
# Used by the Desktop app; safe to run by hand too. A server started here stops by itself
# about 10 seconds after its last tab closes.
set -u
ROOT="${0:A:h:h}"
PORT="${PORT:-7420}"
URL="http://127.0.0.1:$PORT"
CHROME="/Applications/Google Chrome.app"

is_up() { curl -s -o /dev/null --max-time 1 "$URL/api/health"; }

if ! is_up; then
  mkdir -p "$ROOT/data"
  cd "$ROOT" || exit 1
  CLAUDE_TEAM_AUTO_STOP=1 nohup node server.js >> "$ROOT/data/server.log" 2>&1 < /dev/null &
  echo $! > "$ROOT/data/server.pid"
  disown
  for _ in {1..50}; do is_up && break; sleep 0.2; done
  if ! is_up; then
    echo "Claude Team did not start. See $ROOT/data/server.log" >&2
    exit 1
  fi
fi

[[ "${1:-}" == "--no-open" ]] && { echo "Claude Team is running at $URL"; exit 0; }

# An app window (no tabs or address bar) in the Chrome that is already running: launching the
# Chrome binary again hands the request to the running Chrome instead of starting a second copy.
# If Chrome isn't running, this starts it. Default browser if there is no Chrome.
if [[ -x "$CHROME/Contents/MacOS/Google Chrome" ]]; then
  nohup "$CHROME/Contents/MacOS/Google Chrome" --app="$URL" > /dev/null 2>&1 < /dev/null &
  disown
else
  open "$URL"
fi
