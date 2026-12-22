#!/bin/sh
# Acadivo API container entrypoint: apply pending database migrations, then start the server.
# Set RUN_MIGRATIONS=false when migrations run elsewhere (Kubernetes migration Job, CI deploy step).
set -e

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo "[entrypoint] prisma migrate deploy"
  /app/node_modules/.bin/prisma migrate deploy --schema=/app/packages/api/prisma/schema.prisma
fi

exec "$@"
