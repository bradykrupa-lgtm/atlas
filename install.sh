#!/bin/bash
# Installs Atlas into your Applications folder and approves it for this Mac.
# Run it from Terminal:  bash ~/Downloads/Atlas/install.sh
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$HERE/Atlas.app"

if [ ! -d "$APP" ]; then
  echo "Can't find Atlas.app next to this script. Unzip the download first, then run this again."
  exit 1
fi

if [ -w /Applications ]; then TARGET=/Applications; else TARGET="$HOME/Applications"; mkdir -p "$TARGET"; fi

echo "Installing Atlas to $TARGET…"
osascript -e 'tell application "Atlas" to quit' >/dev/null 2>&1 || true
sleep 1
rm -rf "$TARGET/Atlas.app"
ditto "$APP" "$TARGET/Atlas.app"

# Atlas isn't from the App Store, so macOS marks the download as untrusted.
# These two lines clear that mark and give the app a local signature so this Mac will open it.
xattr -cr "$TARGET/Atlas.app"
codesign --force --deep --sign - "$TARGET/Atlas.app" >/dev/null 2>&1 || true

open "$TARGET/Atlas.app"
echo "Done. Atlas is in $TARGET and opening now."
echo "First stop: Atlas > Settings to give it an AI brain (Claude API key or Ollama)."
