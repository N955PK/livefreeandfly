#!/usr/bin/env bash
# One command to put the newest Slate on your iPhone: gets the latest code, rebuilds the web app into the iPhone shell,
# builds it, installs it on the connected phone, and opens it.
# Usage: npm run phone        (iPhone plugged in or on the same Wi-Fi, unlocked, and already set up for running from Xcode)
set -euo pipefail
cd "$(dirname "$0")/.."

git pull --ff-only
bash scripts/build-web.sh
npx cap sync ios

# the first connected iPhone
PHONE=$(xcrun devicectl list devices 2>/dev/null | awk '/iPhone/ && /(available|connected)/ { for (i = 1; i <= NF; i++) if ($i ~ /^[0-9A-F]{8}-[0-9A-F-]{20,}$/) { print $i; exit } }')
if [ -z "${PHONE:-}" ]; then
  echo "The code is up to date, but no iPhone was found. Plug it in and unlock it, or press Run in Xcode." >&2
  exit 1
fi

OUT="$PWD/ios/build"
echo "Building for the iPhone (the first build takes a few minutes)…"
xcodebuild build -project ios/App/App.xcodeproj -scheme App -configuration Debug \
  -destination "generic/platform=iOS" -derivedDataPath "$OUT" -allowProvisioningUpdates -quiet

APP="$OUT/Build/Products/Debug-iphoneos/App.app"
xcrun devicectl device install app --device "$PHONE" "$APP"
xcrun devicectl device process launch --device "$PHONE" org.livefreeandfly.slate || true
echo "Slate is updated on your iPhone."
