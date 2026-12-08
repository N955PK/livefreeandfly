#!/usr/bin/env bash
# Copies the web app (../bottomtime) into www/, the folder the iPhone app bundles. The web app stays the one
# source of truth: change it there, run this, then `npx cap sync ios`.
set -euo pipefail
cd "$(dirname "$0")/.."
SRC=../bottomtime
rm -rf www && mkdir -p www/vendor
cp "$SRC/index.html" "$SRC/manifest.webmanifest" "$SRC/land.txt" "$SRC/coast.txt" "$SRC/logo.png" www/
cp "$SRC"/icon-*.png "$SRC"/favicon*.png "$SRC"/teric.js www/
cp "$SRC"/sample-dives.uddf www/   # the dives behind "Try it with sample dives"
mkdir -p www/dc && cp "$SRC"/dc/*.js www/dc/   # the readers for each brand of dive computer
cp "$SRC"/vendor/sql-wasm.js "$SRC"/vendor/sql-wasm.wasm www/vendor/
# the sign-in library ships inside the app instead of coming from a CDN
if [ -f node_modules/@supabase/supabase-js/dist/umd/supabase.js ]; then
  cp node_modules/@supabase/supabase-js/dist/umd/supabase.js www/supabase.js
else
  echo "run npm install first (the sign-in library is missing)" >&2; exit 1
fi
# the page needs Capacitor's own runtime to reach the app's native plugins; the website does not load it
if [ -f node_modules/@capacitor/core/dist/capacitor.js ]; then
  cp node_modules/@capacitor/core/dist/capacitor.js www/capacitor.js
  python3 - <<'PY'
p = "www/index.html"
s = open(p, encoding="utf-8").read()
tag = '<script src="capacitor.js"></script>'
# an app does not pinch-zoom or zoom into a field the way a web page does
s = s.replace("viewport-fit=cover", "viewport-fit=cover, maximum-scale=1, user-scalable=no", 1)
assert "<head>" in s
if tag not in s:
    s = s.replace("<head>", "<head>" + tag, 1)
open(p, "w", encoding="utf-8").write(s)
PY
else
  echo "run npm install first (the Capacitor runtime is missing)" >&2; exit 1
fi
echo "www/ ready: $(du -sh www | cut -f1)"
