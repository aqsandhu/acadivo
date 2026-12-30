#!/bin/bash
# Prints a .env for a throw-away system in CI: random secrets, mock providers. Never for a real server.
#   scripts/ci/make-env.sh demo        plain docker-compose.yml on localhost
#   scripts/ci/make-env.sh production  docker-compose.prod.yml behind https://acadivo.test
set -euo pipefail
b64() { openssl rand -base64 48 | tr -d '\n'; }
cat <<ENV
POSTGRES_USER=acadivo
POSTGRES_PASSWORD=$(openssl rand -hex 16)
POSTGRES_DB=acadivo
JWT_ACCESS_SECRET=$(b64)
JWT_REFRESH_SECRET=$(b64)
JWT_RESET_SECRET=$(b64)
ENCRYPTION_KEY=$(openssl rand -hex 32)
SMS_PROVIDER=mock
EMAIL_PROVIDER=mock
PUSH_PROVIDER=auto
AI_PROVIDER_MODE=mock
STORAGE_DRIVER=local
LOG_TO_FILE=false
SCHOOL_TIMEZONE=Asia/Karachi
BACKUP_DIR=/app/packages/api/backups
ENV
if [ "${1:-demo}" = production ]; then
  cat <<ENV
NODE_ENV=production
DOMAIN=acadivo.test
SERVER_NAMES=acadivo.test www.acadivo.test
WEB_URL=https://acadivo.test
API_URL=https://acadivo.test
NEXT_PUBLIC_API_URL=https://acadivo.test/api/v1
CORS_ORIGINS=https://www.acadivo.test
METRICS_TOKEN=$(openssl rand -hex 24)
GRAFANA_ADMIN_PASSWORD=$(openssl rand -hex 12)
ENV
else
  cat <<ENV
NODE_ENV=development
ALLOW_MOCK_PAYMENTS=true
RATE_LIMIT_MAX=1000000
RATE_LIMIT_AUTH_MAX=100000
RATE_LIMIT_AUTH_IP_MAX=100000
RATE_LIMIT_OTP_IP_MAX=100000
RATE_LIMIT_WRITE_MAX=100000
RATE_LIMIT_UPLOAD_MAX=100000
AI_RATE_LIMIT_PER_MINUTE=10000
ENV
fi
