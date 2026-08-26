#!/usr/bin/env bash
# Zero-downtime deploy for sakhi (tunnel.reelads.pro).
# Build FIRST, then reload — the old server keeps serving the whole time.
set -euo pipefail

export PATH="/home/hrushi-dev/.nvm/versions/node/v24.19.0/bin:$PATH"
cd /home/hrushi-dev/projects/sakhi

echo "==> installing deps"
pnpm install --frozen-lockfile

echo "==> building (old server still live on :3000)"
pnpm build

echo "==> reloading workers one at a time"
pm2 reload ecosystem.config.js --update-env

echo "==> health check"
for i in $(seq 1 30); do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/ || true)
  if [ "$code" = "200" ] || [ "$code" = "307" ] || [ "$code" = "302" ]; then
    echo "==> healthy (HTTP $code)"
    pm2 save
    exit 0
  fi
  sleep 1
done

echo "!! health check failed after 30s — check: pm2 logs sakhi" >&2
exit 1
