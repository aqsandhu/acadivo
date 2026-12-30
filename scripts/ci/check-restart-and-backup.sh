#!/bin/bash
# On the running demo stack: data survives a restart, the nightly backup job writes a dump, and that
# dump restores into an empty database with the same number of rows.
set -euo pipefail
C=(docker compose -f docker/docker-compose.yml --env-file .env)
users() { "${C[@]}" exec -T postgres psql -U acadivo -d "$1" -tAc 'SELECT count(*) FROM "User"'; }

before=$(users acadivo)
"${C[@]}" restart postgres redis api web
"${C[@]}" up -d --wait --wait-timeout 180
after=$(users acadivo)
[ "$before" = "$after" ] && [ "$before" -gt 50 ] || { echo "users before=$before after=$after"; exit 1; }
curl -fsS http://localhost:5000/api/v1/health | grep -q '"status":"ok"'
echo "✓ restart: $after users still there"

"${C[@]}" exec -T api node dist/scripts/run-job.js database-backup
"${C[@]}" exec -T postgres createdb -U acadivo acadivo_restore
"${C[@]}" exec -T api sh -ec '
  f=$(ls -t backups/acadivo_*.dump | head -1); ls -l "$f"
  base=${DATABASE_URL%%\?*}
  pg_restore --clean --if-exists --no-owner --exit-on-error --dbname "${base%/*}/acadivo_restore" "$f"'
restored=$(users acadivo_restore)
[ "$restored" = "$after" ] || { echo "restored $restored of $after users"; exit 1; }
echo "✓ backup restored: $restored users"
