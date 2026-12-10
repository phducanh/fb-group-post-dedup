#!/usr/bin/env bash
# Đóng gói BidWatch, thay bản trong /Applications rồi mở lại. Build lỗi thì app đang chạy không bị đụng tới.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

BUILT="out/BidWatch-darwin-arm64/BidWatch.app"
TARGET="/Applications/BidWatch.app"
PROCESS="$TARGET/Contents/MacOS/BidWatch"
QUIT_ATTEMPTS=40

npm run package

if pgrep -f "$PROCESS" >/dev/null; then
  echo "Đang thoát BidWatch…"
  osascript -e 'tell application "BidWatch" to quit'
  for _ in $(seq 1 "$QUIT_ATTEMPTS"); do
    pgrep -f "$PROCESS" >/dev/null || break
    sleep 0.5
  done
  if pgrep -f "$PROCESS" >/dev/null; then
    echo "BidWatch chưa thoát, giữ nguyên bản đang cài." >&2
    exit 1
  fi
fi

# Cất bản cũ để trả lại nếu chép bản mới bị lỗi.
BACKUP_DIR="$(mktemp -d)"
restore() {
  if [ -d "$BACKUP_DIR/BidWatch.app" ]; then
    echo "Cài lỗi, trả lại bản cũ." >&2
    rm -rf "$TARGET"
    mv "$BACKUP_DIR/BidWatch.app" "$TARGET"
  fi
  rm -rf "$BACKUP_DIR"
}
trap restore EXIT

if [ -d "$TARGET" ]; then mv "$TARGET" "$BACKUP_DIR/"; fi
ditto "$BUILT" "$TARGET"
codesign --verify --deep "$TARGET"
trap - EXIT
rm -rf "$BACKUP_DIR"

# Bỏ biến môi trường của VS Code: ELECTRON_RUN_AS_NODE khiến app chạy như node rồi thoát ngay.
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS -u VSCODE_INSPECTOR_OPTIONS open "$TARGET"
echo "Đã cài và mở lại BidWatch."
