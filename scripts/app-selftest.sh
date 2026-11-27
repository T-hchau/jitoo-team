#!/bin/zsh
# Run the Desktop app's launch command the way the app does: same command, same minimal
# environment AppleScript's `do shell script` provides. Starts the server but opens no window.
ROOT="${0:A:h:h}"
env -i HOME="$HOME" USER="$USER" PATH=/usr/bin:/bin:/usr/sbin:/sbin \
  /bin/zsh -l "$ROOT/scripts/launch.sh" --no-open
