#!/bin/sh
# Every scene plan, one after the other (each opens its own browser and a fresh app).
#   sh scripts/livetest/all.sh [chromium-path]
set -u
CHROMIUM="${1:-}"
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
# The calibration phone step and every screen on a small phone (24 Dec: cut-off button).
for sz in "1536 674" "375 667"; do
  set -- $sz
  echo "== phonestep $1x$2"
  node scripts/livetest/drive.mjs --plan phonestep --w "$1" --h "$2" ${CHROMIUM:+--chromium "$CHROMIUM"} 2>&1 | grep -E "^ *[0-9.]+ +(ok|FAIL)|passed ·" || true
done
echo "== mobilesweep 375x667"
node scripts/livetest/drive.mjs --plan mobilesweep --sessions 165 --w 375 --h 667 ${CHROMIUM:+--chromium "$CHROMIUM"} 2>&1 | grep -E "^ *[0-9.]+ +(ok|FAIL)|passed ·" || true
exit $fail
