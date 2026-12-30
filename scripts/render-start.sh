#!/usr/bin/env bash
# =============================================================================
# render-start.sh — run Acadivo as ONE web service: website + API + realtime on one public port.
# Used by render.yaml (Render.com free web service: 512 MB RAM, 0.1 CPU, no disk, no shell);
# works on any Linux box after scripts/render-build.sh.
#
#   visitor ──► $PORT  API process (packages/api/dist/index.js)
#                        /api/*  /uploads/*  /socket.io/*  /health  → answered here
#                        everything else → streamed to the website on 127.0.0.1:$WEB_PORT
#
# Steps: build DATABASE_URL (if not given) → prisma migrate deploy → start the API on $PORT →
# start the website (Next.js standalone) on 127.0.0.1. If either process stops, the other is
# stopped too and this script exits non-zero, so the host restarts the service.
#
# The owner account (first super admin) is created by the API itself at start when OWNER_PHONE and
# OWNER_INITIAL_PASSWORD are set (src/modules/super-admin/ownerBootstrap.ts). A wrong value there
# is logged and never stops the service.
#
# Secrets are never printed: no `set -x`, and no value of a variable is echoed.
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
log() { echo "[render-start] $*"; }
warn() { echo "[render-start] WARNING: $*" >&2; }

export NODE_ENV="${NODE_ENV:-production}"
export NEXT_TELEMETRY_DISABLED=1
PORT="${PORT:-10000}"
WEB_PORT="${WEB_PORT:-3000}"
if [ "$WEB_PORT" = "$PORT" ]; then WEB_PORT=$((PORT + 1)); fi

API_ENTRY="packages/api/dist/index.js"
WEB_DIR="apps/web/.next/standalone/apps/web"
[ -f "$API_ENTRY" ] && [ -f "$WEB_DIR/server.js" ] || { log "ERROR: the build output is missing. Run scripts/render-build.sh first."; exit 1; }

# ── Public address ────────────────────────────────────────────────────────────
# Render gives every service RENDER_EXTERNAL_URL (https://<name>.onrender.com). With your own
# domain set WEB_URL and API_URL to it (both the same: one address for website and API).
if [ -z "${WEB_URL:-}" ] && [ -n "${RENDER_EXTERNAL_URL:-}" ]; then export WEB_URL="$RENDER_EXTERNAL_URL"; fi
if [ -z "${API_URL:-}" ]; then
  if [ -n "${WEB_URL:-}" ]; then export API_URL="$WEB_URL"; elif [ -n "${RENDER_EXTERNAL_URL:-}" ]; then export API_URL="$RENDER_EXTERNAL_URL"; fi
fi
if [ -z "${WEB_URL:-}" ] || [ -z "${API_URL:-}" ]; then
  log "ERROR: WEB_URL / API_URL are not set and there is no RENDER_EXTERNAL_URL. Set both to the public https address."
  exit 1
fi

# ── Database URL ──────────────────────────────────────────────────────────────
# Either DATABASE_URL as a whole, or the parts (so a password with special characters needs no
# hand-made URL): DB_HOST, DB_USER, DB_PASSWORD (+ DB_PORT 5432, DB_NAME postgres).
#   schema=acadivo        not "public": Supabase publishes the public schema through its Data API
#   sslmode=require       managed Postgres only accepts TLS
#   connection_limit=5    Supabase's session pooler gives a free project 15 connections in all;
#                         5 leaves room for a second instance during a deploy and for migrations
#   pool_timeout / connect_timeout   patient: the CPU share is small and a sleeping database is slow
if [ -z "${DATABASE_URL:-}" ]; then
  if [ -z "${DB_HOST:-}" ] || [ -z "${DB_USER:-}" ] || [ -z "${DB_PASSWORD:-}" ]; then
    log "ERROR: the database is not configured. Set DB_HOST, DB_USER and DB_PASSWORD (or DATABASE_URL)."
    exit 1
  fi
  DATABASE_URL="$(node -e '
    const e = process.env;
    const enc = encodeURIComponent;
    const host = e.DB_HOST.trim();
    if (!/^[A-Za-z0-9.-]+$/.test(host)) { console.error("[render-start] ERROR: DB_HOST must be a host name only (no postgres://, no port, no path)."); process.exit(1); }
    const port = (e.DB_PORT || "5432").trim();
    if (!/^\d{1,5}$/.test(port)) { console.error("[render-start] ERROR: DB_PORT must be a number."); process.exit(1); }
    const q = new URLSearchParams({
      schema: e.DB_SCHEMA || "acadivo",
      sslmode: e.DB_SSLMODE || "require",
      connection_limit: e.DB_CONNECTION_LIMIT || "5",
      pool_timeout: e.DB_POOL_TIMEOUT || "30",
      connect_timeout: e.DB_CONNECT_TIMEOUT || "30",
    });
    process.stdout.write(`postgresql://${enc(e.DB_USER.trim())}:${enc(e.DB_PASSWORD)}@${host}:${port}/${enc((e.DB_NAME || "postgres").trim())}?${q}`);
  ')"
  export DATABASE_URL
  log "database: ${DB_HOST}:${DB_PORT:-5432}, schema ${DB_SCHEMA:-acadivo}"
fi

# ── File storage ──────────────────────────────────────────────────────────────
# STORAGE_DRIVER=s3 before the bucket and keys are filled in must not keep the service down:
# fall back to local files (which this host deletes at every restart) and say so loudly.
if [ "${STORAGE_DRIVER:-local}" = "s3" ]; then
  missing=""
  for name in S3_BUCKET S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY; do
    if [ -z "${!name:-}" ]; then missing="$missing $name"; fi
  done
  if [ -n "$missing" ]; then
    warn "=================================================================="
    warn "STORAGE_DRIVER=s3 but these are empty:$missing"
    warn "Falling back to LOCAL files. On this host local files are DELETED"
    warn "at every restart and deploy — uploaded files will be LOST."
    warn "Fill in the S3_* values (docs/DEPLOYMENT.md, Render + Supabase)."
    warn "=================================================================="
    export STORAGE_DRIVER=local
  fi
fi

# ── Migrations ────────────────────────────────────────────────────────────────
if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  attempts="${MIGRATE_ATTEMPTS:-5}"
  n=1
  until node node_modules/prisma/build/index.js migrate deploy --schema packages/api/prisma/schema.prisma; do
    if [ "$n" -ge "$attempts" ]; then
      log "ERROR: prisma migrate deploy failed $n times. Check DB_HOST / DB_USER / DB_PASSWORD and that the database is awake."
      exit 1
    fi
    warn "prisma migrate deploy failed (attempt $n of $attempts); trying again in $((n * 5)) s"
    sleep $((n * 5))
    n=$((n + 1))
  done
fi

# ── Processes ─────────────────────────────────────────────────────────────────
# Memory on a 512 MB box: V8's old space is capped so a leak ends in a clean restart of one
# process instead of the host killing everything. API_MAX_OLD_SPACE_MB / WEB_MAX_OLD_SPACE_MB
# change the caps on a bigger machine.
API_HEAP="${API_MAX_OLD_SPACE_MB:-224}"
WEB_HEAP="${WEB_MAX_OLD_SPACE_MB:-128}"
API_PID=""
WEB_PID=""
STOPPING=0

stop_all() {
  STOPPING=1
  for pid in $API_PID $WEB_PID; do kill -TERM "$pid" 2>/dev/null || true; done
}
trap 'log "stop signal received"; stop_all' TERM INT

log "starting the API on port $PORT"
(
  cd packages/api
  export PORT WEB_INTERNAL_ORIGIN="http://127.0.0.1:$WEB_PORT"
  exec node --max-old-space-size="$API_HEAP" dist/index.js
) &
API_PID=$!

# Give the API a head start: the public port (and the health check on it) opens sooner when the
# two start-ups do not share the small CPU. Until the website is up, a visitor gets a short
# "starting" page that reloads itself.
waited=0
until (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; do
  if ! kill -0 "$API_PID" 2>/dev/null || [ "$waited" -ge "${API_HEAD_START_SECONDS:-90}" ] || [ "$STOPPING" = "1" ]; then break; fi
  sleep 1
  waited=$((waited + 1))
done

if [ "$STOPPING" != "1" ] && kill -0 "$API_PID" 2>/dev/null; then
  log "starting the website on 127.0.0.1:$WEB_PORT"
  (
    cd "$WEB_DIR"
    # The website runs no server-side data access: it gets none of the API's secrets.
    for name in $(compgen -e); do
      case "$name" in
        DATABASE_URL | DB_* | JWT_* | ENCRYPTION_KEY | METRICS_TOKEN | HEALTH_TOKEN | OWNER_* | S3_* | FILE_URL_SECRET | *_API_KEY | *_API_SECRET | *_SECRET | *_PASSWORD | *_TOKEN | *_PRIVATE_KEY | SMTP_* | TWILIO_* | FIREBASE_* | REDIS_*) unset "$name" ;;
      esac
    done
    export PORT="$WEB_PORT" HOSTNAME=127.0.0.1
    exec node --max-old-space-size="$WEB_HEAP" server.js
  ) &
  WEB_PID=$!
fi

# Wait until one of them stops (or a stop signal arrives), then stop the other.
set +e
if [ -n "$WEB_PID" ]; then wait -n "$API_PID" "$WEB_PID"; else wait "$API_PID"; fi
code=$?
set -e
if [ "$STOPPING" = "1" ]; then
  wait $API_PID $WEB_PID 2>/dev/null || true
  log "stopped"
  exit 0
fi
log "ERROR: a process stopped unexpectedly (exit code $code); stopping the service so the host restarts it"
stop_all
wait $API_PID $WEB_PID 2>/dev/null || true
exit 1
