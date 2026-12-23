#!/bin/bash
# =============================================================================
# Acadivo — first Let's Encrypt certificate for the Docker deployment (run once per server)
# =============================================================================
# nginx's HTTPS site needs a certificate before it can start, and Let's Encrypt needs nginx to
# answer /.well-known/acme-challenge/ before it issues one. This script breaks the loop:
#   1. starts nginx in HTTP-only bootstrap mode (NGINX_MODE=http: ACME challenge + a "being set up" page)
#   2. asks Let's Encrypt for one certificate covering every name (webroot challenge)
#   3. restarts nginx in the normal HTTPS mode
# The `certbot` service of docker-compose.prod.yml renews the certificate afterwards.
#
# Usage (from the repository root, after .env exists):
#   scripts/certbot-init.sh                       # DOMAIN, SERVER_NAMES, CERTBOT_EMAIL from .env
#   scripts/certbot-init.sh -d acadivo.pk -d www.acadivo.pk -e you@acadivo.pk
#   scripts/certbot-init.sh --staging             # test against Let's Encrypt staging first (no rate limits)
#
# The FIRST -d (or DOMAIN) is the main name: nginx reads /etc/letsencrypt/live/<main name>/.
# Put the same values in .env: DOMAIN=acadivo.pk, SERVER_NAMES="acadivo.pk www.acadivo.pk".
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT/.env}"
COMPOSE=(docker compose -f "$ROOT/docker/docker-compose.yml" -f "$ROOT/docker/docker-compose.prod.yml" --env-file "$ENV_FILE")

# Read one KEY=value from .env without executing the file.
env_value() {
  [ -f "$ENV_FILE" ] || return 0
  grep -E "^$1=" "$ENV_FILE" | tail -n1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//'
}

DOMAINS=()
EMAIL="${CERTBOT_EMAIL:-$(env_value CERTBOT_EMAIL)}"
STAGING=""
while [ $# -gt 0 ]; do
  case "$1" in
    -d|--domain) DOMAINS+=("$2"); shift 2 ;;
    -e|--email) EMAIL="$2"; shift 2 ;;
    --staging) STAGING="--staging"; shift ;;
    -h|--help) sed -n '2,22p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1 (see --help)" >&2; exit 1 ;;
  esac
done

if [ ${#DOMAINS[@]} -eq 0 ]; then
  MAIN="${DOMAIN:-$(env_value DOMAIN)}"
  NAMES="${SERVER_NAMES:-$(env_value SERVER_NAMES)}"
  [ -n "$NAMES" ] || NAMES="${MAIN:+$MAIN www.$MAIN}"
  # shellcheck disable=SC2206
  DOMAINS=($NAMES)
  if [ -n "$MAIN" ] && [ "${DOMAINS[0]:-}" != "$MAIN" ]; then DOMAINS=("$MAIN" "${DOMAINS[@]/$MAIN}"); fi
fi
CLEAN=()
for d in "${DOMAINS[@]}"; do
  [ -z "$d" ] && continue
  if ! [[ "$d" =~ ^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$ ]]; then
    echo "Not a domain name: $d" >&2; exit 1
  fi
  CLEAN+=("$d")
done
DOMAINS=("${CLEAN[@]}")
if [ ${#DOMAINS[@]} -eq 0 ]; then
  echo "No domain: pass -d your-domain.pk (and -d www.your-domain.pk) or set DOMAIN in $ENV_FILE." >&2; exit 1
fi
if [ -z "$EMAIL" ]; then
  echo "No email: pass -e you@your-domain.pk or set CERTBOT_EMAIL in $ENV_FILE (Let's Encrypt expiry notices go there)." >&2; exit 1
fi

MAIN="${DOMAINS[0]}"
export DOMAIN="$MAIN" SERVER_NAMES="${DOMAINS[*]}"
echo "Main name: $MAIN   all names: ${DOMAINS[*]}   email: $EMAIL ${STAGING:+(staging)}"

echo "→ 1/3 nginx in HTTP-only bootstrap mode"
NGINX_MODE=http "${COMPOSE[@]}" up -d --no-deps --force-recreate nginx

echo "→ 2/3 requesting the certificate"
CERT_ARGS=()
for d in "${DOMAINS[@]}"; do CERT_ARGS+=(-d "$d"); done
"${COMPOSE[@]}" run --rm --no-deps --entrypoint certbot certbot certonly \
  --webroot --webroot-path /var/www/certbot \
  --cert-name "$MAIN" "${CERT_ARGS[@]}" \
  --email "$EMAIL" --agree-tos --no-eff-email --non-interactive --keep-until-expiring $STAGING

echo "→ 3/3 nginx in HTTPS mode"
NGINX_MODE=https "${COMPOSE[@]}" up -d --force-recreate nginx

echo "Done: https://$MAIN should now open with a padlock. Keep DOMAIN=$MAIN and SERVER_NAMES=\"${DOMAINS[*]}\" in .env."
echo "Renewal: the certbot service renews every 12 h; run \`docker compose … exec nginx nginx -s reload\` after a renewal (or restart nginx monthly)."
