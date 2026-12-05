#!/bin/zsh
# Build "Jitoo Team.app" on the Desktop using only built-in macOS tools
# (osacompile, sips, iconutil). The icon is scripts/icon.png (1024px, drawn from scripts/icon.html).
set -euo pipefail
ROOT="${0:A:h:h}"
APP="$HOME/Desktop/Jitoo Team.app"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# 0. An app opened from Finder gets a bare PATH, without what ~/.zshrc adds (nvm, fnm, Volta...).
#    Save the folders where this Terminal finds node and claude; scripts/launch.sh adds them back.
NODE_BIN="$(command -v node || true)"
CLAUDE_BIN="$(command -v claude || true)"
[[ -n "$NODE_BIN" ]] || { echo "node was not found on your PATH. Install Node.js 22 or newer, then run this again." >&2; exit 1; }
[[ -n "$CLAUDE_BIN" ]] || echo "Warning: claude was not found on your PATH. Install Claude Code, then run this again." >&2
mkdir -p "$ROOT/data"
print -r -- "${NODE_BIN:h}${CLAUDE_BIN:+:${CLAUDE_BIN:h}}" > "$ROOT/data/path"

# 1. Icon: scale the saved 1024px PNG to every size macOS wants, then build an .icns.
cp "$ROOT/scripts/icon.png" "$WORK/icon.png"
mkdir "$WORK/icon.iconset"
for s in 16 32 128 256 512; do
  sips -z $s $s "$WORK/icon.png" --out "$WORK/icon.iconset/icon_${s}x${s}.png" >/dev/null
  d=$((s * 2))
  sips -z $d $d "$WORK/icon.png" --out "$WORK/icon.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$WORK/icon.iconset" -o "$WORK/icon.icns"

# 2. App: a stay-open JavaScript-for-Automation applet. The compiled part is a small stub
#    (scripts/app-stub.js) that loads scripts/app-main.js at launch, so app logic changes
#    need no rebuild. app-main.js starts the server and shows a native WebKit window.
if [[ -e "$APP" ]] && ! rm -rf "$APP" 2>/dev/null; then
  echo "macOS won't let this script replace an app that has already been opened (App Management protection)." >&2
  echo "Drag \"$APP\" to the Trash, then run: npm run desktop-app" >&2
  exit 1
fi
sed "s|__ROOT__|$ROOT|g" "$ROOT/scripts/app-stub.js" > "$WORK/main.js"
osacompile -l JavaScript -s -o "$APP" "$WORK/main.js"
cp "$WORK/icon.icns" "$APP/Contents/Resources/applet.icns"
# Newer macOS prefers the asset catalog (default script icon) over applet.icns: drop it.
rm -f "$APP/Contents/Resources/Assets.car"
plutil -remove CFBundleIconName "$APP/Contents/Info.plist" 2>/dev/null || true
# osacompile leaves no bundle identifier, so macOS can't list the app under
# Privacy & Security > Files and Folders, and it can't be allowed to read the project folder.
plutil -replace CFBundleIdentifier -string "com.jitoo.team" "$APP/Contents/Info.plist"
# Changing the bundle breaks osacompile's ad-hoc signature: re-sign it (ad hoc, local only).
codesign --force --deep --sign - "$APP" 2>/dev/null
touch "$APP"   # make Finder pick up the new icon

echo "Created: $APP"
