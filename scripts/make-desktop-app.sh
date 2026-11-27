#!/bin/zsh
# Build "Claude Team.app" on the Desktop using only built-in macOS tools
# (osacompile, sips, iconutil) plus headless Chrome to draw the icon.
set -euo pipefail
ROOT="${0:A:h:h}"
APP="$HOME/Desktop/Claude Team.app"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
WORK="$(mktemp -d)"
# Exactly what the app runs (also used by scripts/app-selftest.sh).
APP_COMMAND="/bin/zsh -l '$ROOT/scripts/launch.sh'"
trap 'rm -rf "$WORK"' EXIT

# 1. Icon: render scripts/icon.html to a transparent 1024px PNG, then build an .icns.
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --window-size=1024,1024 \
  --default-background-color=00000000 --screenshot="$WORK/icon.png" "file://$ROOT/scripts/icon.html" >/dev/null 2>&1
mkdir "$WORK/icon.iconset"
for s in 16 32 128 256 512; do
  sips -z $s $s "$WORK/icon.png" --out "$WORK/icon.iconset/icon_${s}x${s}.png" >/dev/null
  d=$((s * 2))
  sips -z $d $d "$WORK/icon.png" --out "$WORK/icon.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$WORK/icon.iconset" -o "$WORK/icon.icns"
cp "$WORK/icon.png" "$ROOT/scripts/icon.png"

# 2. App: an AppleScript applet that runs launch.sh with a login zsh (so PATH has node/claude).
#    The script is passed to zsh as a file, so it needs no execute permission.
if [[ -e "$APP" ]] && ! rm -rf "$APP" 2>/dev/null; then
  echo "macOS won't let this script replace an app that has already been opened (App Management protection)." >&2
  echo "Drag \"$APP\" to the Trash, then run: npm run desktop-app" >&2
  exit 1
fi
osacompile -o "$APP" -e "do shell script \"$APP_COMMAND\""
cp "$WORK/icon.icns" "$APP/Contents/Resources/applet.icns"
# Newer macOS prefers the asset catalog (default script icon) over applet.icns: drop it.
rm -f "$APP/Contents/Resources/Assets.car"
plutil -remove CFBundleIconName "$APP/Contents/Info.plist" 2>/dev/null || true
# Changing the bundle breaks osacompile's ad-hoc signature: re-sign it (ad hoc, local only).
codesign --force --deep --sign - "$APP" 2>/dev/null
touch "$APP"   # make Finder pick up the new icon

echo "Created: $APP"
