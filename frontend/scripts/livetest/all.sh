#!/bin/sh
# Every scene plan, one after the other (each opens its own browser and a fresh app).
#   sh scripts/livetest/all.sh [chromium-path]
set -u
cd "$(dirname "$0")/../.."
npx vite build --config scripts/livetest/vite.config.scene.js > /dev/null || exit 1
fail=0
for p in full badcalib flows settings; do
  echo "== $p"
  node scripts/livetest/drive.mjs --plan "$p" --w 1536 --h 674 ${1:+--chromium "$1"} 2>&1 | grep -E "^ *[0-9.]+ +(ok|FAIL)|passed ·" || true
  [ "${PIPESTATUS:-0}" = 0 ] || fail=1
done
# The dashboard with a long history (165 made-up sessions in the mock).
for p in dashboard weekly; do
  echo "== $p"
  node scripts/livetest/drive.mjs --plan "$p" --sessions 165 --w 1536 --h 860 ${1:+--chromium "$1"} 2>&1 | grep -E "^ *[0-9.]+ +(ok|FAIL)|passed ·" || true
done
exit $fail
