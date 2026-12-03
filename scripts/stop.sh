#!/bin/zsh
# Stop the background Jitoo Team server started by launch.sh (its panes stop too; resume them later).
ROOT="${0:A:h:h}"
PID_FILE="$ROOT/data/server.pid"

if [[ ! -f "$PID_FILE" ]]; then
  echo "Jitoo Team is not running (no pid file)."
  exit 0
fi
PID="$(cat "$PID_FILE")"
# Only stop it if that pid really is our server.
if ps -p "$PID" -o command= 2>/dev/null | grep -q "node server.js"; then
  kill "$PID" && echo "Stopped Jitoo Team (pid $PID)."
else
  echo "Jitoo Team is not running."
fi
rm -f "$PID_FILE"
