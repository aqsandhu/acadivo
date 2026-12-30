#!/usr/bin/env bash
# =============================================================================
# render-build.sh — build Acadivo for ONE web service (website + API + realtime on one port).
# Used by render.yaml (Render.com, native Node runtime); works on any Linux box with Node 22.
#
#   SKIP_NPM_CI=1          reuse the installed node_modules (local runs)
#   PRUNE_DEV=false        keep development packages after the build (default: remove them,
#                          the running service needs none of them)
#   NEXT_PUBLIC_API_URL    default /api/v1 — relative, so the website calls the API on its own
#                          address, whatever domain that is. NEXT_PUBLIC_* values are compiled in:
#                          changing one needs a new build.
# No secret is needed or printed here; the database is not touched (see render-start.sh).
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
log() { echo "[render-build] $*"; }

export HUSKY=0 NEXT_TELEMETRY_DISABLED=1 PUPPETEER_SKIP_DOWNLOAD=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

if [ "${SKIP_NPM_CI:-}" != "1" ]; then
  log "installing packages (with the build tools)"
  # Hosts set NODE_ENV=production, which would leave out TypeScript, Next's build tools and friends.
  npm ci --include=dev --no-audit --no-fund
fi

log "API: prisma client + TypeScript"
(
  cd packages/api
  npx prisma generate
  npm run build
  npm run build:scripts
)

log "website: next build (NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL:-/api/v1})"
(
  cd apps/web
  NODE_ENV=production NEXT_PUBLIC_API_URL="${NEXT_PUBLIC_API_URL:-/api/v1}" npm run build
)

# The standalone server (apps/web/.next/standalone/apps/web/server.js) serves these two folders
# itself, but `next build` does not copy them there.
STANDALONE="apps/web/.next/standalone/apps/web"
[ -f "$STANDALONE/server.js" ] || { log "ERROR: $STANDALONE/server.js is missing (next.config.js must keep output: 'standalone')"; exit 1; }
rm -rf "$STANDALONE/.next/static" "$STANDALONE/public"
mkdir -p "$STANDALONE/.next"
cp -R apps/web/.next/static "$STANDALONE/.next/static"
cp -R apps/web/public "$STANDALONE/public"

if [ "${PRUNE_DEV:-true}" = "true" ] && [ "${SKIP_NPM_CI:-}" != "1" ]; then
  log "removing development packages (smaller service, faster start)"
  npm prune --omit=dev --no-audit --no-fund
  # The generated Prisma client lives in node_modules/.prisma: make sure it survived the prune.
  (cd packages/api && npx prisma generate)
fi

log "done"
