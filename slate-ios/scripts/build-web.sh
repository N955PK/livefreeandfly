#!/usr/bin/env bash
# Copies the web app (../bottomtime) into www/, the folder the iPhone app bundles. The web app stays the one
# source of truth: change it there, run this, then `npx cap sync ios`.
set -euo pipefail
cd "$(dirname "$0")/.."
SRC=../bottomtime
rm -rf www && mkdir -p www/vendor
cp "$SRC/index.html" "$SRC/manifest.webmanifest" "$SRC/land.txt" "$SRC/logo.png" www/
cp "$SRC"/icon-*.png "$SRC"/favicon*.png "$SRC"/teric.js www/
cp "$SRC"/vendor/sql-wasm.js "$SRC"/vendor/sql-wasm.wasm www/vendor/
# the sign-in library ships inside the app instead of coming from a CDN
if [ -f node_modules/@supabase/supabase-js/dist/umd/supabase.js ]; then
  cp node_modules/@supabase/supabase-js/dist/umd/supabase.js www/supabase.js
else
  echo "run npm install first (the sign-in library is missing)" >&2; exit 1
fi
echo "www/ ready: $(du -sh www | cut -f1)"
