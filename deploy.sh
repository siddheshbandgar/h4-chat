#!/usr/bin/env bash
# Git-based, zero-downtime release deploy for sakhi (tunnel.reelads.pro).
#
# Each deploy extracts a git commit into its OWN immutable release directory,
# builds there, then atomically repoints `current` and reloads pm2. The live
# server's directory is never touched.
#
# This replaces the old in-place approach, which rebuilt .next underneath the
# running server and served 500s for the entire build (verified in pm2 logs:
# "Failed to load static file for page: /500 ENOENT").
#
#   ./deploy.sh              # deploy HEAD
#   ./deploy.sh origin/main  # deploy what's pushed
#   ./deploy.sh v1.2.0       # deploy a tag
#   ./deploy.sh d4abcdb      # deploy any commit
set -euo pipefail

export PATH="/home/hrushi-dev/.nvm/versions/node/v24.20.0/bin:$PATH"

# Paths are defaults, not facts. Override via the environment to deploy this
# app from a different checkout, onto a different box, or under a different
# pm2 name. ecosystem.config.js reads DEPLOY_ROOT too, so `current` follows.
REPO="${REPO:-/home/hrushi-dev/projects/sakhi}"
DEPLOY_ROOT="${DEPLOY_ROOT:-/home/hrushi-dev/deploys/sakhi}"
APP="${APP:-sakhi}"
PORT="${PORT:-3000}"
export DEPLOY_ROOT APP PORT

RELEASES="$DEPLOY_ROOT/releases"
SHARED="$DEPLOY_ROOT/shared"
CURRENT="$DEPLOY_ROOT/current"

REF="${1:-HEAD}"
KEEP="${KEEP_RELEASES:-3}"
# Build resource limits. next build (Turbopack) sizes its Rust thread pool from
# CPU affinity, so taskset genuinely shrinks the pool rather than just throttling.
BUILD_CPUS="${BUILD_CPUS:-2,3}"
BUILD_MEMORY="${BUILD_MEMORY:-3G}"

cd "$REPO"

# ---------------------------------------------------------------- preflight
COMMIT=$(git rev-parse --short "$REF" 2>/dev/null) || { echo "!! unknown git ref: $REF" >&2; exit 1; }

if ! git diff --quiet HEAD 2>/dev/null || [ -n "$(git ls-files --others --exclude-standard)" ]; then
  echo "!! Working tree is dirty. A git deploy ships COMMITTED code only," >&2
  echo "!! so the changes below will NOT go live:" >&2
  git --no-pager diff --name-only HEAD 2>/dev/null | sed 's/^/     modified: /' >&2 || true
  git ls-files --others --exclude-standard | sed 's/^/     untracked: /' >&2
  echo "!! Commit them, or re-run with ALLOW_DIRTY=1 to deploy $COMMIT anyway." >&2
  [ "${ALLOW_DIRTY:-0}" = "1" ] || exit 1
  echo "!! ALLOW_DIRTY=1 set — continuing." >&2
fi

mkdir -p "$RELEASES" "$SHARED"
STAMP=$(date +%Y%m%d-%H%M%S)
RELEASE="$RELEASES/$STAMP-$COMMIT"

echo "==> release $STAMP-$COMMIT  (from $REF)"

# ------------------------------------------------------- build the release
mkdir -p "$RELEASE"
git archive "$REF" | tar -x -C "$RELEASE"

# Env files are gitignored, so `git archive` never includes them. They are synced
# from the repo into shared/ (one canonical copy for the running app), then linked
# into the release. Editing .env.local in the repo and deploying therefore Just
# Works, which is how it behaved before releases existed.
shopt -s nullglob
ENV_SYNCED=()
for src in "$REPO"/.env*; do
  base=$(basename "$src")
  [ -f "$src" ] || continue
  cp -p "$src" "$SHARED/$base"
  chmod 600 "$SHARED/$base"
  ln -sfn "$SHARED/$base" "$RELEASE/$base"
  ENV_SYNCED+=("$base")
done
shopt -u nullglob
if [ ${#ENV_SYNCED[@]} -eq 0 ]; then
  echo "!! no .env files found in $REPO — the app will boot without secrets." >&2
  exit 1
fi
echo "==> env: ${ENV_SYNCED[*]}"

# Carry the ISR + build cache forward so a fresh directory doesn't start cold.
if [ -d "$CURRENT/.next/cache" ]; then
  mkdir -p "$RELEASE/.next"
  cp -a "$CURRENT/.next/cache" "$RELEASE/.next/cache"
fi

# Traceability: what is actually running, without needing a clean tree.
{
  echo "ref:        $REF"
  echo "commit:     $(git rev-parse HEAD)"
  echo "subject:    $(git log -1 --pretty=%s "$REF")"
  echo "deployed:   $(date -Is)"
} > "$RELEASE/RELEASE_INFO"

cd "$RELEASE"

echo "==> installing deps (in the release, not under the live server)"
pnpm install --frozen-lockfile

echo "==> building on cores $BUILD_CPUS, mem high-water $BUILD_MEMORY"
echo "    (live site keeps serving from $(readlink "$CURRENT" 2>/dev/null || echo 'first deploy') throughout)"
# deploymentId is baked into assets at build time AND compared at runtime,
# so it must be exported for the build as well as passed to pm2 below.
export DEPLOYMENT_VERSION="$COMMIT"
systemd-run --user --scope --quiet \
  -p "MemoryHigh=$BUILD_MEMORY" \
  -p "MemoryMax=4G" \
  -- taskset -c "$BUILD_CPUS" nice -n 19 ionice -c 3 pnpm build

# ------------------------------------------------------------- activate
# ln -sfn alone is NOT atomic (it unlinks, then symlinks). Creating a temp link
# and mv -T over it uses rename(), which is atomic.
echo "==> pointing current -> $STAMP-$COMMIT"
ln -sfn "$RELEASE" "$DEPLOY_ROOT/.current.tmp"
mv -Tf "$DEPLOY_ROOT/.current.tmp" "$CURRENT"

# pm2 re-resolves the cwd symlink on respawn (verified), so new workers pick up
# the new release while draining workers keep serving the old one. But pm2 will
# NOT pick up a *changed* cwd on reload (also verified) — that needs a restart.
PM_CWD=$(pm2 jlist 2>/dev/null | node -e '
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
  try{const a=JSON.parse(s).find(x=>x.name===process.argv[1]);
  console.log(a?a.pm2_env.pm_cwd:"")}catch(e){console.log("")}})' "$APP")

if [ "$PM_CWD" != "$CURRENT" ]; then
  echo "==> one-time cutover: pm2 cwd is '$PM_CWD', needs '$CURRENT'"
  echo "    pm2 cannot change cwd on reload, so this restart briefly drops traffic."
  pm2 delete "$APP" >/dev/null 2>&1 || true
  pm2 start "$CURRENT/ecosystem.config.js" --update-env
else
  echo "==> reloading workers one at a time (zero downtime)"
  pm2 reload "$CURRENT/ecosystem.config.js" --update-env
fi

# ---------------------------------------------------------- health + prune
echo "==> health check"
for i in $(seq 1 30); do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:$PORT/ || true)
  if [ "$code" = "200" ] || [ "$code" = "307" ] || [ "$code" = "302" ]; then
    echo "==> healthy (HTTP $code)"
    pm2 save >/dev/null
    ACTIVE=$(readlink -f "$CURRENT")
    ls -1dt "$RELEASES"/*/ 2>/dev/null | tail -n +$((KEEP + 1)) | while read -r old; do
      [ "$(readlink -f "$old")" = "$ACTIVE" ] && continue   # never delete what's live
      echo "==> pruning $(basename "$old")"
      rm -rf "$old"
    done
    echo "==> deployed $STAMP-$COMMIT"
    exit 0
  fi
  sleep 1
done

echo "!! health check failed after 30s — check: pm2 logs $APP" >&2
echo "!! rollback: ln -sfn <previous-release> $DEPLOY_ROOT/.current.tmp && mv -Tf $DEPLOY_ROOT/.current.tmp $CURRENT && pm2 reload $APP" >&2
exit 1
