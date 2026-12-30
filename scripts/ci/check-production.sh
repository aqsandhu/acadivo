#!/bin/bash
# Runs docker-compose.prod.yml the way docs/DEPLOYMENT.md describes it, on one machine, with a
# self-signed certificate for acadivo.test, and checks what a real visitor would meet.
set -euo pipefail
C=(docker compose -f docker/docker-compose.yml -f docker/docker-compose.prod.yml --env-file .env)
D=acadivo.test
ok() { echo "✓ $*"; }
die() { echo "::error::$*"; "${C[@]}" ps -a; "${C[@]}" logs --tail 60; exit 1; }

scripts/ci/make-env.sh production > .env
grep -q "$D" /etc/hosts || echo "127.0.0.1 $D www.$D" | sudo tee -a /etc/hosts >/dev/null
mkdir -p secrets
grep '^METRICS_TOKEN=' .env | cut -d= -f2 | tr -d '\n' > secrets/metrics_token
sudo chown 65534:65534 secrets/metrics_token && sudo chmod 400 secrets/metrics_token

"${C[@]}" build
# The certificate certbot would fetch.
mkdir -p /tmp/le/live/$D
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=$D" -addext "subjectAltName=DNS:$D,DNS:www.$D" \
  -keyout /tmp/le/live/$D/privkey.pem -out /tmp/le/live/$D/fullchain.pem 2>/dev/null
docker volume create --label com.docker.compose.project=acadivo --label com.docker.compose.volume=certbot_data acadivo_certbot_data >/dev/null
docker run --rm -v acadivo_certbot_data:/le -v /tmp/le:/src:ro alpine cp -r /src/. /le/
CA=/tmp/le/live/$D/fullchain.pem
web() { curl -sS --cacert "$CA" "$@"; }

"${C[@]}" up -d --wait --wait-timeout 240 || die "not every service became healthy"
"${C[@]}" ps

[ "$("${C[@]}" ps api --format '{{.State}}' | grep -c running)" = 2 ] || die "expected 2 API replicas"
ok "2 API replicas run (migrations applied once each start)"
[ "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' http://$D/login)" = "301 https://$D/login" ] || die "http does not redirect to https"
ok "http → https"
web -D /tmp/h -o /tmp/login.html https://$D/login; grep -qi '^strict-transport-security' /tmp/h || die "no HSTS header"
grep -qi '^content-security-policy' /tmp/h || die "no CSP header"
grep -q 'Acadivo' /tmp/login.html || die "the login page did not render"
ok "login page over TLS with HSTS and CSP"
web -f https://$D/api/v1/health >/dev/null || die "API not reachable through nginx"
web "https://$D/socket.io/?EIO=4&transport=polling" | grep -q '"sid"' || die "realtime not reachable through nginx"
ok "API and realtime through nginx"
for p in 5432 6379 5000 3000; do (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null && die "port $p is open to the outside"; done
ok "database, redis, API and web ports are not published"

# First owner, first sign-in: the temporary password must be changed before anything opens.
out=$("${C[@]}" run --rm -T api node dist/scripts/bootstrap-owner.js --first-name Test --last-name Owner --phone 03001234567 --temp-password)
echo "$out" | sed -E 's/[A-Za-z0-9]{5}(-[A-Za-z0-9]{5}){3}/*****/' | tail -12
pw=$(echo "$out" | grep -oE '\b[A-Za-z0-9]{5}(-[A-Za-z0-9]{5}){3}\b' | head -1)
[ -n "$pw" ] || die "no temporary password printed"
res=$(web -X POST https://$D/api/v1/auth/login -H 'content-type: application/json' -d "{\"uniqueId\":\"SA-0001\",\"password\":\"$pw\"}")
echo "$res" | grep -q '"accessToken"' && die "a temporary password opened a session"
echo "$res" | grep -qi 'change' || die "first sign-in did not ask for a new password: $(echo "$res" | head -c 300)"
ok "owner account created; first sign-in asks for a new password"
! "${C[@]}" run --rm -T api node dist/prisma/seed.js >/tmp/seed.txt 2>&1 || die "the demo seed ran in production"
ok "demo seed refuses to run in production"
[ "$(web -o /dev/null -w '%{http_code}' https://$D/api/v1/metrics)" != 200 ] || die "metrics are public"
ok "metrics need the token"

# Monitoring: every target up, Grafana and Loki answer.
for i in $(seq 1 30); do
  t=$("${C[@]}" exec -T prometheus wget -qO- 'http://127.0.0.1:9090/api/v1/targets?state=active')
  down=$(echo "$t" | jq -r '.data.activeTargets[] | select(.health!="up") | "\(.labels.job) \(.scrapeUrl) \(.lastError)"')
  [ -z "$down" ] && break; sleep 4
done
[ -z "$down" ] || die "Prometheus targets down: $down"
ok "Prometheus: $(echo "$t" | jq '.data.activeTargets|length') targets up"
curl -fsS http://127.0.0.1:3001/api/health | grep -q '"database": *"ok"' || die "Grafana is not healthy"
n=$(curl -fsS -u "admin:$(grep ^GRAFANA_ADMIN_PASSWORD .env | cut -d= -f2)" 'http://127.0.0.1:3001/api/search?type=dash-db' | jq length)
[ "$n" -ge 1 ] || die "Grafana shows no dashboards"
ok "Grafana: $n dashboards"
sleep 20
bad=$("${C[@]}" ps -a --format '{{.Service}} {{.State}}' | grep -v ' running' || true)
[ -z "$bad" ] || die "stopped or restarting: $bad"
r=$(docker inspect -f '{{.Name}} {{.RestartCount}}' $("${C[@]}" ps -q) | awk '$2>0')
[ -z "$r" ] || die "containers restarted: $r"
ok "every container is still running, none restarted"
