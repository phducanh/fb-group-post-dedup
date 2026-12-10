#!/usr/bin/env bash
# Đóng gói extension thành zip để tải lên Chrome Web Store.
# Chỉ gồm file chạy được; không gồm tests/, store/, scripts/, README.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

VERSION="$(node -p "require('./manifest.json').version")"
OUT_DIR="dist"
OUT_FILE="$OUT_DIR/group-post-dedup-$VERSION.zip"
FILES=(
  manifest.json
  core.js
  auction-core.js
  auction-records.js
  auction-wait.js
  auction-anon.js
  auction-sweep-window.js
  auction-sweep-steps.js
  auction-guard.js
  auction-alerts.js
  auction-ai-match.js
  auction-history.js
  auction-ai-rules.js
  auction-ai-group.js
  auction-sale.js
  auction-sale-ai.js
  auction-filter.js
  auction-backup.js
  auction-monitor.js
  auction-sync-merge.js
  auction-gh-sync.js
  content.js
  comment-block.js
  profile-block.js
  auction.js
  background.js
  auction-sweep.js
  content.css
  popup.html
  popup.css
  popup.js
  dashboard.html
  icons/icon16.png
  icons/icon48.png
  icons/icon128.png
)

# Bảng điều khiển dùng chung giao diện desktop/ui: dashboard.html phải khớp desktop/ui/index.html, và mọi file nó nạp
# (desktop/ui/*, desktop/yahoo/*, extension-app.*) được đóng gói theo.
node scripts/build-dashboard.js --check
while IFS= read -r asset; do
  case " ${FILES[*]} " in *" $asset "*) ;; *) FILES+=("$asset") ;; esac
done < <(node scripts/build-dashboard.js --list)
# Font của giao diện super sentai được CSS gọi tới nên không nằm trong danh sách trên.
FILES+=(desktop/ui/fonts/*.woff2)

for file in "${FILES[@]}"; do
  [ -f "$file" ] || { echo "Thiếu file: $file" >&2; exit 1; }
done

node --test tests/*.test.js >/dev/null

mkdir -p "$OUT_DIR"
rm -f "$OUT_FILE"
zip -q -X "$OUT_FILE" "${FILES[@]}"

echo "Đã tạo $OUT_FILE"
unzip -l "$OUT_FILE"
