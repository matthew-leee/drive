#!/usr/bin/env bash
# Deploy locally built static bundles to the VPS serving https://drive.lickjai.date/
# Usage:
#   DRIVE_VPS_HOST="root@<vps-ip-or-ssh-alias>" ./scripts/deploy-static.sh [all|app|report]
set -euo pipefail

VPS_HOST="${DRIVE_VPS_HOST:-${1:-}}"
TARGET="${2:-all}"
if [[ "$VPS_HOST" == "all" || "$VPS_HOST" == "app" || "$VPS_HOST" == "report" ]]; then
  TARGET="$VPS_HOST"
  VPS_HOST="${DRIVE_VPS_HOST:-}"
fi
if [[ -z "$VPS_HOST" ]]; then
  echo "Usage: DRIVE_VPS_HOST=root@<vps-ip> ./scripts/deploy-static.sh [all|app|report]" >&2
  exit 1
fi

REMOTE_BASE="/root/pi-projects/drive"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

if [[ "$TARGET" == "all" || "$TARGET" == "app" ]]; then
  echo "==> Building simulator static bundle locally..."
  pnpm -r build
  echo "==> Syncing apps/web/dist -> ${VPS_HOST}:${REMOTE_BASE}/apps/web/dist/"
  rsync -avz --delete apps/web/dist/ "${VPS_HOST}:${REMOTE_BASE}/apps/web/dist/"
fi

if [[ "$TARGET" == "all" || "$TARGET" == "report" ]]; then
  echo "==> Syncing docs/m1-blue-pool-research (HTML + assets) -> ${VPS_HOST}:${REMOTE_BASE}/docs/m1-blue-pool-research/"
  rsync -avz --include='report.html' --include='assets/' --include='assets/**' --exclude='*' \
    docs/m1-blue-pool-research/ "${VPS_HOST}:${REMOTE_BASE}/docs/m1-blue-pool-research/"
fi

echo "==> Verifying live endpoints..."
for u in \
  "https://drive.lickjai.date/" \
  "https://drive.lickjai.date/uiux-report/report.html" \
  "https://drive.lickjai.date/blue-pool-report/report.html"; do
  printf "  %s -> " "$u"
  curl -sI "$u" | head -n 1
done
