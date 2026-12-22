# Deploying Acadivo

This guide covers configuration, a single-server deployment with Docker, migrations and seed,
backups, HTTPS and scaling. Mobile release builds are in [MOBILE.md](./MOBILE.md).

## What runs where

| Component | Process | Needs |
|---|---|---|
| API + realtime + cron | `packages/api` → `node dist/index.js` (port 5000) | PostgreSQL, optionally Redis |
| Website | `apps/web` → Next.js standalone server (port 3000) | `NEXT_PUBLIC_API_URL` at build time |
| Extra realtime nodes (optional) | `packages/socket` (port 5001) | Redis shared with the API |
| Database | PostgreSQL 15/16 | daily backups |
| Cache / fan-out | Redis 7 (optional on one server, required for 2+ API instances) | |
| Reverse proxy | nginx (`docker/nginx.conf`) + Let's Encrypt (certbot) | domain + DNS |

## Environment variables

Copy `/.env.example` to `.env` (repo root) **or** `packages/api/.env` and fill it in. The API loads
`packages/api/.env` first, then the root `.env` (never overriding), and validates everything at
start-up (`packages/api/src/config/env.ts`) — it exits with a clear message when something required
is missing. **Never commit a real `.env`; the repository is public.**

### Required

| Variable | Example / how to make it | Meaning |
|---|---|---|
| `NODE_ENV` | `production` | `development`, `test` or `production` |
| `DATABASE_URL` | `postgresql://acadivo:STRONG@db-host:5432/acadivo?schema=public` | PostgreSQL connection |
| `JWT_ACCESS_SECRET` | `openssl rand -base64 64` | signs access tokens |
| `JWT_REFRESH_SECRET` | `openssl rand -base64 64` (different) | signs refresh tokens |
| `JWT_RESET_SECRET` | `openssl rand -base64 64` (different) | signs password-reset / 2FA-pending tokens |
| `ENCRYPTION_KEY` | `openssl rand -hex 32` | AES-256 key for CNIC and 2FA secrets. **Required in production. Never change it once data exists** (encrypted fields would become unreadable). Keep a copy in a password manager. |
| `WEB_URL` | `https://acadivo.pk` | website origin (CORS, links in emails/SMS, payment return URL) |
| `API_URL` | `https://api.acadivo.pk` | public API origin |

### Server and security

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `5000` | API port |
| `CORS_ORIGINS` | – | extra allowed browser origins, comma separated (`WEB_URL` is always allowed) |
| `TRUST_PROXY` | `false` (always on in production) | trust `X-Forwarded-*` from nginx/load balancer |
| `JWT_ACCESS_EXPIRY` / `JWT_REFRESH_EXPIRY` / `JWT_RESET_EXPIRY` | `15m` / `7d` / `1h` | token lifetimes |
| `RATE_LIMIT_WINDOW_MS` | `900000` | rate-limit window (15 min) |
| `RATE_LIMIT_MAX` | `1000` | requests per IP per window |
| `RATE_LIMIT_AUTH_MAX` | `10` | failed logins per account + IP per window |
| `RATE_LIMIT_AUTH_IP_MAX` | `300` | failed logins per IP (generous because carriers share IPs) |
| `RATE_LIMIT_OTP_IP_MAX` | `100` | OTP / reset requests per IP per hour |
| `RATE_LIMIT_WRITE_MAX`, `RATE_LIMIT_UPLOAD_MAX` | `300`, `60` | write and upload limits |
| `SCHOOL_TIMEZONE` | `Asia/Karachi` | the calendar day used for "today" everywhere |
| `LOG_LEVEL`, `LOG_FILE`, `LOG_ERROR_FILE` | `info`, `logs/app.log`, `logs/error.log` | logging |
| `AUDIT_TRAIL` | `on` | log every successful change in `AuditLog` |
| `METRICS_TOKEN` | – | bearer token for `/api/v1/metrics` in production (hidden when unset) |
| `API_DOCS_ENABLED` | off in production | `true` mounts Swagger UI at `/api/docs` in production |
| `API_DOCS_PATH` | – | path to `openapi.yaml` when it is not at `docs/openapi.yaml` |

### Redis

| Variable | Meaning |
|---|---|
| `REDIS_URL` | e.g. `redis://:password@redis:6379`. Empty = in-memory fallback (single instance only). With it: realtime fans out across instances, presence is shared, OTP/blacklist/locks are shared. |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` | alternative to `REDIS_URL` |

### Providers (all default to mock — the app works without any account)

| Variable | Values | Fills in |
|---|---|---|
| `PUSH_PROVIDER` | `auto` (FCM when Firebase vars exist, else mock), `fcm`, `mock` | — |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | from the Firebase service-account JSON | push notifications. Put the private key in quotes with `\n` for new lines. |
| `SMS_PROVIDER` | `mock`, `jazz`, `zong`, `telenor`, `twilio` | OTP, alerts, SMS broadcasts |
| `JAZZ_API_ENDPOINT`, `JAZZ_API_KEY`, `JAZZ_API_SECRET` | from Jazz business SMS | when `SMS_PROVIDER=jazz` |
| `ZONG_API_ENDPOINT`, `ZONG_API_KEY` | from Zong | when `zong` |
| `TELENOR_API_ENDPOINT`, `TELENOR_API_KEY` | from Telenor | when `telenor` |
| `TWILIO_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | from Twilio | when `twilio` |
| `SMS_SENDER_ID` | `Acadivo` | masking/sender name approved by the operator |
| `EMAIL_PROVIDER` | `mock`, `smtp`, `sendgrid` | password-reset links, email broadcasts |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | SMTP server (Mailgun, SES, Gmail Workspace…) | when `smtp` |
| `SENDGRID_API_KEY` | SendGrid key | when `sendgrid` |
| `FROM_EMAIL`, `FROM_NAME` | `noreply@your-domain`, `Acadivo` | sender |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Cloudinary dashboard | file storage; when unset files go to local disk |
| `UPLOAD_DIR` | `uploads` | local upload folder (served at `/uploads`) — put it on a persistent volume |
| `REPORT_STORAGE_DIR` | `packages/api/storage/reports` | generated PDFs — persistent volume |
| `PAYMENT_GATEWAY` | `mock` | online fee payments. `mock` simulates the checkout; JazzCash / EasyPaisa adapters plug in behind the same interface once merchant accounts exist |

### Jobs and academic rules

| Variable | Default | Meaning |
|---|---|---|
| `CRON_ENABLED` | `true` | run background jobs in this process (keep `true` on every API instance; runs are locked) |
| `CRON_TIMEZONE` | `SCHOOL_TIMEZONE` | schedule time zone |
| `BACKUP_DIR` | – | daily `pg_dump` target; backups skipped when empty |
| `BACKUP_RETENTION_DAYS` | `14` | keep this many days |
| `ATTENDANCE_ABSENCE_ALERT_DAYS` | `3` | consecutive absences before the parent alert |
| `FEE_REMINDER_DAYS_BEFORE` | `3` | first fee reminder before the due date |
| `FEE_OVERDUE_REMINDER_EVERY_DAYS` | `7` | repeat reminders for overdue fees |

### Website (apps/web, build time)

| Variable | Meaning |
|---|---|
| `NEXT_PUBLIC_API_URL` | REST base used by the browser, e.g. `https://api.acadivo.pk/api/v1`. Baked into the build. |
| `API_URL` | API origin for the Next.js `/api/*` rewrite (server side) |

### Seed and tests

| Variable | Meaning |
|---|---|
| `SEED_PASSWORD` | password of every demo account (default `Acadivo@123`) |
| `SEED_ALLOW_PRODUCTION` | must be `true` to seed when `NODE_ENV=production` (the seed wipes data!) |
| `TEST_DATABASE_URL` | database for `npm test`; its name must end in `_test` |

Variables in `.env.example` that the current code does **not** read (left for compatibility):
`JWT_SECRET`, `JWT_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `TWILIO_TOKEN`, `SMS_JAZZ_API`, `SMS_ZONG_API`,
`SMS_UFONE_API`, `CLOUDINARY_SECRET` (the API reads `CLOUDINARY_API_SECRET`), `S3_*`/`AWS_*`
(S3 storage is not implemented yet — use Cloudinary or a persistent disk), `STRIPE_*`,
`RATE_LIMIT_MAX_REQUESTS` (the API reads `RATE_LIMIT_MAX`), `PAK_SMS_PROVIDER`.

## Local development

```bash
# PostgreSQL 16 + Redis running locally (or: docker compose -f docker/docker-compose.yml up -d postgres redis)
npm install
cp .env.example packages/api/.env          # set DATABASE_URL and the JWT_* secrets
cd packages/api
npx prisma migrate deploy && npx prisma generate
npm run db:seed                            # demo schools and accounts (password Acadivo@123)
npm run dev                                # API + realtime on :5000, Swagger UI on /api/docs
cd ../../apps/web && npm run dev           # website on :3000
```

## Production on one server (Docker)

Recommended starting size: 2 vCPU / 4 GB RAM (DigitalOcean, AWS Lightsail/EC2, Hetzner), managed
PostgreSQL if the budget allows, Ubuntu 22.04+.

1. **DNS**: `A` records for `acadivo.pk` / `www` (website) and `api.acadivo.pk` (API) → server IP.
2. **Secrets**: create `.env` on the server from `.env.example` (all *Required* values, providers,
   `REDIS_URL`, `TRUST_PROXY=true`, `BACKUP_DIR=/backups`, `NEXT_PUBLIC_API_URL`).
3. **Build and start**:
   ```bash
   docker compose -f docker/docker-compose.yml -f docker/docker-compose.prod.yml --env-file .env up -d --build
   ```
4. **Migrate** (every deploy, before traffic): 
   ```bash
   docker compose exec api npx prisma migrate deploy
   ```
5. **First super admin**: run the seed only on a throw-away/demo database. For a real launch create
   the owner account with the seed on an empty database and change its password at once, or insert it
   with `prisma studio`; then onboard schools from the Super Admin panel (each school's principal and
   administration accounts are created there, IDs are generated automatically).
6. **HTTPS** — see below. 7. **Backups** — see below. 8. **Monitoring**: Prometheus/Grafana stack in
   `docker-compose.prod.yml` scrapes `/api/v1/metrics` (set `METRICS_TOKEN`).

### Known gaps in the Docker files (as of 2026-12-22)

These are tracked for the DevOps pass; check them before the first production deploy:

- `docker/docker-compose.yml` passes `JWT_SECRET`/`JWT_EXPIRES_IN` to the API but the API needs
  `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_RESET_SECRET` and `ENCRYPTION_KEY` (it also passes
  `TWILIO_TOKEN`/`CLOUDINARY_SECRET` instead of `TWILIO_AUTH_TOKEN`/`CLOUDINARY_API_SECRET`). Prefer
  `env_file: ../.env` for the api service.
- `docker/nginx.conf` proxies `location /api/` to `http://api_backend/` (trailing slash), which strips
  `/api` from the path; the API serves `/api/v1/...`, so use `proxy_pass http://api_backend;`.
  `/socket.io/` goes to the optional `socket` service; with a single API it should point at `api:5000`
  (sticky sessions, `ip_hash`).
- `docker/Dockerfile.api` runner image has no `pg_dump`, which the backup job needs
  (`apk add postgresql16-client`), and copies the API's own `node_modules` to `node_modules_api`,
  which Node does not search — check that `node dist/index.js` starts in the built image.
- `apps/web/next.config.js` rewrites `/api/:path*` to `${API_URL}/:path*`, dropping the `/api` prefix.
  It is unused when `NEXT_PUBLIC_API_URL` is an absolute URL (the default).

### Without Docker (PM2 / systemd)

```bash
npm ci
cd packages/api
npx prisma generate && npm run build && npx prisma migrate deploy
NODE_ENV=production node dist/index.js        # or: pm2 start dist/index.js --name acadivo-api -i 2
cd ../../apps/web && NEXT_PUBLIC_API_URL=https://api.acadivo.pk/api/v1 npm run build && npm start
```

## Migrations

- Development: edit `schema.prisma`, then `npx prisma migrate dev --name <change>`; commit the new
  folder in `prisma/migrations`.
- Production: `npx prisma migrate deploy` on every release, before the new API version takes traffic.
  Never use `db push` or `migrate reset` against production.
- The baseline migration is `20261222000000_init`. A database created earlier with `db push` can be
  marked as baselined with `npx prisma migrate resolve --applied 20261222000000_init`.

## Seed

`npm run db:seed` (packages/api) **deletes all data** and creates: plans, the `SYSTEM` tenant with
super admin `SA-0001`, two demo institutes (`LHR001` school in Lahore, `KHI001` college in Karachi)
with principal, administration, teachers, classes, timetable, students, parents, 30 days of
attendance, homework, exams, published results, fees, notices, messages, Q&A, notifications and two
ads. Every account's password is `Acadivo@123` (or `SEED_PASSWORD`). It refuses to run in production
unless `SEED_ALLOW_PRODUCTION=true`.

## HTTPS

- Terminate TLS at nginx with Let's Encrypt (`certbot` service in the compose files, `CERTBOT_DOMAIN`,
  `CERTBOT_EMAIL`), or at a cloud load balancer / Cloudflare.
- Redirect HTTP → HTTPS (done in `docker/nginx.conf`), enable HSTS, TLS 1.2+.
- In production the API redirects plain-HTTP GETs to HTTPS and refuses other plain-HTTP requests
  (`HTTPS_REQUIRED`), sends HSTS, and reads the proxy's `X-Forwarded-Proto` — keep `TRUST_PROXY=true`
  behind nginx. Health probes are exempt.
- The mobile release build talks to HTTPS only (`--dart-define=API_BASE_URL=https://…`).
- Data in transit is encrypted by TLS; data at rest by the database/disk encryption of your host
  (enable it on managed Postgres and volumes) plus the application-level field encryption above.

## Backups

1. Set `BACKUP_DIR` (a mounted volume) — the API runs `pg_dump` daily at 02:00 and keeps
   `BACKUP_RETENTION_DAYS` days. Run one now: `npm run job -- database-backup`.
2. Copy the folder off the server every day (e.g. `rclone`/`aws s3 sync` to object storage in
   another region). Keep `ENCRYPTION_KEY` safe separately — without it encrypted fields cannot be read.
3. Managed Postgres: also turn on automated snapshots / point-in-time recovery.
4. Test a restore every month:
   `pg_restore --clean --no-owner --dbname "$DATABASE_URL" acadivo_<date>.dump`.
5. Back up `UPLOAD_DIR` and `REPORT_STORAGE_DIR` too when files are kept on local disk.

## Scaling

- **API**: stateless; run several instances behind the load balancer. Set `REDIS_URL` so that
  - realtime emits reach sockets on every instance (`@socket.io/redis-adapter`),
  - presence, OTP state, token blacklist and rate-limit/job locks are shared,
  - cron jobs run once (Redis lock) even though every instance schedules them.
- **Realtime**: Socket.io needs **sticky sessions** when clients may fall back to HTTP long-polling
  (nginx `ip_hash`, or cookie-based stickiness on the load balancer). Extra realtime-only nodes:
  `npm start -w @acadivo/socket` with the same `REDIS_URL` and JWT secrets.
- **Database**: add read replicas / a bigger instance first; indexes already lead with `tenantId`.
  Use PgBouncer when running many API instances.
- **Files**: move uploads to Cloudinary (set `CLOUDINARY_*`) before running more than one API server,
  or share one network volume.
- **Website**: Next.js standalone output scales horizontally; put a CDN in front of static assets.

## Health checks

`GET /health` (process), `GET /api/v1/health/live`, `/api/v1/health/db`, `/api/v1/health/redis`.
Use `/api/v1/health/db` for readiness and `/health` for liveness.
