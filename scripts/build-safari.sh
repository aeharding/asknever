#!/usr/bin/env bash
# Generates the macOS + iOS Safari Web Extension Xcode project from dist/safari.
# Run on macOS with Xcode installed (e.g. mini.home.arpa):
#   npm run build && ./scripts/build-safari.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
DIST_SAFARI="$ROOT_DIR/dist/safari"
OUT_DIR="${1:-$ROOT_DIR/safari-xcode}"

[[ -d "$DIST_SAFARI" ]] || { echo "Run 'npm run build' first (missing $DIST_SAFARI)" >&2; exit 1; }
command -v xcrun >/dev/null 2>&1 || { echo "xcrun not found — run this script on macOS with Xcode installed." >&2; exit 1; }

rm -rf "$OUT_DIR"
xcrun safari-web-extension-converter "$DIST_SAFARI" \
  --project-location "$OUT_DIR" \
  --app-name "AskNever" \
  --bundle-identifier "dev.harding.asknever" \
  --swift \
  --no-open \
  --force

node "$SCRIPT_DIR/configure-safari-xcode.mjs" "$OUT_DIR"

echo "Generated and configured macOS + iOS Safari Web Extension project at: $OUT_DIR"
