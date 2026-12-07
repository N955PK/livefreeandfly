#!/usr/bin/env bash
# Sets the Apple signing team for this Mac only (written to ios/signing.local.xcconfig, which is not committed).
# Usage: bash scripts/set-team.sh TEAMID      (the 10-character Team ID of your Personal Team or paid team)
set -euo pipefail
[ $# -eq 1 ] && [[ "$1" =~ ^[A-Z0-9]{10}$ ]] || { echo "usage: set-team.sh TEAMID (ten letters and digits)" >&2; exit 1; }
cd "$(dirname "$0")/.."
printf 'DEVELOPMENT_TEAM = %s\n' "$1" > ios/signing.local.xcconfig
echo "Signing team set to $1 for this Mac."
