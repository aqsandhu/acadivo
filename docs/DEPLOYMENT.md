# Deploying Acadivo

This guide covers configuration, a single-server deployment with Docker, the first owner account,
migrations, HTTPS, backups, monitoring and scaling. Mobile release builds are in [MOBILE.md](./MOBILE.md).
A short, ordered owner checklist is in [GO_LIVE.md](./GO_LIVE.md) ([اردو](./GO_LIVE.ur.md)).

## What runs where

| Component | Process | Needs |
|---|---|---|
| API + realtime + cron | `packages/api` → `node dist/index.js` (port 5000) | PostgreSQL, Redis (optional on one server) |
| Website | `apps/web` → Next.js standalone server (port 3000) | `NEXT_PUBLIC_*` values **at build time** |
| Extra realtime nodes (optional) | `packages/socket` (port 5001) | Redis shared with the API |
| Database | PostgreSQL 15/16 | daily backups |
| Cache / fan-out | Redis 7 (optional on one server, required for 2+ API instances) | |
| Reverse proxy | nginx (`docker/nginx.conf`) + Let's Encrypt (certbot) | domain + DNS |
| Video for online classes / online PTMs | a Jitsi Meet server (`meet.jit.si` for trying, own/hosted Jitsi for production) | `JITSI_DOMAIN` |
| Map tiles (van tracking) | OpenStreetMap's public tile server by default, or your own tile server | `NEXT_PUBLIC_MAP_TILE_URL`, app `MAP_TILE_URL` |

## Domains, CORS and the web session cookie

The website keeps the access token in memory and the refresh token in the API's **HttpOnly cookie**
`acadivo_rt` (`SameSite=Lax`, `Secure` in production, `Path=/api/v1/auth`). A `SameSite=Lax` cookie is
only sent when the website and the API are on the **same site** (same registrable domain). So:

| Layout | Works? |
|---|---|
| One domain: `https://acadivo.pk` (website) with the API under `https://acadivo.pk/api/v1` — what `docker/nginx.conf` does | ✅ recommended |
| Sub-domains of one domain: `https://acadivo.pk` + `https://api.acadivo.pk` | ✅ (add the website origin to `CORS_ORIGINS` if it is not `WEB_URL`) |
| Different domains: `https://acadivo.vercel.app` + `https://api.acadivo.pk` | ❌ users are signed out on every page reload |

Rules the API enforces (`src/config/productionChecks.ts`, `src/app.ts`):

- `WEB_URL` and `API_URL` must be public `https://` addresses in production (the API refuses to start otherwise).
- Allowed browser origins = `WEB_URL` + `CORS_ORIGINS` (comma separated, `https://` only, no `*` —
  production refuses to boot with `*`). The same list decides which origins may use the refresh cookie;
  a refresh from any other origin gets `403 CSRF_CHECK_FAILED`.
- `www.` is a different origin: if both `acadivo.pk` and `www.acadivo.pk` serve the website, redirect one
  to the other in nginx, or list both (`WEB_URL=https://acadivo.pk`, `CORS_ORIGINS=https://www.acadivo.pk`).
- Mobile apps send no `Origin` and use tokens in the JSON body — CORS does not affect them.

## Environment variables

Copy `/.env.example` to `.env` (repo root, used by Docker) **or** `packages/api/.env` and fill it in.
The API loads `packages/api/.env` first, then the root `.env` (never overriding), and validates
everything at start-up (`packages/api/src/config/env.ts`) — it exits with a clear message when
something is missing or unsafe. **Never commit a real `.env`; the repository is public.**

### Required

| Variable | Example / how to make it | Meaning |
|---|---|---|
| `NODE_ENV` | `production` | `development`, `test` or `production` |
| `DATABASE_URL` | `postgresql://acadivo:STRONG@db-host:5432/acadivo?schema=public` | PostgreSQL connection (Docker builds it from `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB`) |
| `JWT_ACCESS_SECRET` | `openssl rand -base64 48` | signs access tokens |
| `JWT_REFRESH_SECRET` | `openssl rand -base64 48` (different) | signs refresh tokens |
| `JWT_RESET_SECRET` | `openssl rand -base64 48` (different) | signs reset / 2FA-pending / password-setup tokens |
| `ENCRYPTION_KEY` | `openssl rand -hex 32` | AES-256 key for CNIC and 2FA secrets. **Never change it once data exists**; keep a copy in a password manager. |
| `WEB_URL` | `https://acadivo.pk` | website origin (CORS, cookie origin check, links in SMS/email, payment return URL) |
| `API_URL` | `https://acadivo.pk` (one domain) or `https://api.acadivo.pk` | public API origin (signed file links `<API_URL>/uploads/…`) |

In production the API refuses to start when a JWT secret is shorter than 32 characters, looks like a
placeholder (`change_me…`, `example`, …), or two secrets are equal; when `ENCRYPTION_KEY` is missing or
reuses a JWT secret; or when `WEB_URL` / `API_URL` / `CORS_ORIGINS` are not public https URLs.

### Server and security

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `5000` | API port |
| `CORS_ORIGINS` | – | extra allowed browser origins (see above) |
| `TRUST_PROXY` | empty = 1 hop in production, off in development | `false`, a hop count (`2` = CDN + nginx) or trusted addresses (`loopback, 10.0.0.0/8`). `true` means 1 hop. Needed for real client IPs (rate limits, audit log) and HTTPS detection. |
| `JWT_ACCESS_EXPIRY` / `JWT_REFRESH_EXPIRY` / `JWT_RESET_EXPIRY` | `15m` / `7d` / `1h` | token lifetimes |
| `RATE_LIMIT_WINDOW_MS` | `900000` | rate-limit window (15 min) |
| `RATE_LIMIT_MAX` | `1000` | requests per IP per window |
| `RATE_LIMIT_AUTH_MAX` | `10` | failed logins / 2FA / reset attempts per account + IP |
| `RATE_LIMIT_AUTH_IP_MAX` | `300` | failed credential attempts per IP across all accounts (generous: carriers share IPs) |
| `RATE_LIMIT_OTP_IP_MAX` | `100` | OTP / reset-code requests per IP per hour |
| `RATE_LIMIT_WRITE_MAX`, `RATE_LIMIT_UPLOAD_MAX` | `300`, `60` | write and upload limits |
| `SCHOOL_TIMEZONE` | `Asia/Karachi` | the calendar day used for "today" everywhere |
| `LOG_LEVEL`, `LOG_FILE`, `LOG_ERROR_FILE`, `LOG_TO_FILE` | `info`, `logs/app.log`, `logs/error.log`, on | logging (`LOG_TO_FILE=false` → console only, e.g. under Docker) |
| `AUDIT_TRAIL` | `on` | log every successful change in `AuditLog` (`off` disables the generic trail) |
| `METRICS_TOKEN` | – | bearer token for `/api/v1/metrics` in production (endpoint hidden when unset) |
| `HEALTH_TOKEN` | `METRICS_TOKEN` | bearer token for `/api/v1/health/deep` in production |
| `TENANT_GUARD` | `throw` in dev/test, `log` in production | defence-in-depth check in `src/lib/prisma.ts` that a school user's bulk query is filtered by `tenantId`: `throw` \| `log` \| `off`. Leave empty. |
| `TENANT_GUARD_REPORT_FILE` | – | optional file where `log` mode appends each finding (JSON lines) |
| `API_DOCS_ENABLED` | off in production | `true` mounts Swagger UI at `/api/docs` in production |
| `API_DOCS_PATH` | – | path to `openapi.yaml` when it is not at `docs/openapi.yaml` |

### Redis

| Variable | Meaning |
|---|---|
| `REDIS_URL` | e.g. `redis://:password@redis:6379`. Empty = in-memory fallback (single instance only). With it: realtime fans out across instances, presence is shared, OTP/blacklist/locks are shared. |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` | alternative to `REDIS_URL` |

### Files and storage

Uploads are **private by default**: clients get links signed by the API (`<API_URL>/uploads/<key>?exp&sig`).
Only explicit public assets (school logos, ad banners, under `uploads/public/`) are world-readable.

| Variable | Default | Meaning |
|---|---|---|
| `STORAGE_DRIVER` | `local` | `local` = files on disk (`UPLOAD_DIR` + `REPORT_STORAGE_DIR`); `s3` = any S3-compatible service (AWS S3, DigitalOcean Spaces, Cloudflare R2, MinIO) |
| `UPLOAD_DIR` | `uploads` | local upload folder — put it on a persistent volume |
| `REPORT_STORAGE_DIR` | `packages/api/storage/reports` | generated PDFs (local driver) — persistent volume |
| `S3_BUCKET` | – | required with `STORAGE_DRIVER=s3`. **Keep the bucket private.** Layout: `<S3_PREFIX>/uploads/…`, `<S3_PREFIX>/reports/…` |
| `S3_REGION`, `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE` | `ap-south-1`, –, `false` | e.g. Spaces: `S3_ENDPOINT=https://sgp1.digitaloceanspaces.com`, `S3_REGION=sgp1`; MinIO needs `S3_FORCE_PATH_STYLE=true` |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | – | leave both empty to use the AWS default credential chain (IAM role). With keys the API redirects downloads to a 60-second presigned URL; with a role it streams the file. |
| `S3_PREFIX` | `acadivo` | key prefix inside the bucket |
| `S3_UPLOAD_ACL`, `S3_PUBLIC_URL` | – | for **public assets only**: `public-read` ACL and their base URL (e.g. a CDN `https://cdn.acadivo.pk`) |
| `FILE_URL_TTL_SECONDS` | `900` | lifetime of signed links to private files (30 … 86400) |
| `FILE_URL_SECRET` | derived from `JWT_ACCESS_SECRET` | optional dedicated key (32+ chars) for signing file links |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | – | optional; when set, only **public** assets (logos, ad banners) go to Cloudinary — private files never do |

### Messaging providers (all default to mock — the app works without any account)

With `SMS_PROVIDER=mock` codes are **masked** in production logs, so nobody can finish a first login by
SMS: connect a real SMS provider before go-live (see [GO_LIVE.md](./GO_LIVE.md)).

| Variable | Values | Fills in |
|---|---|---|
| `PUSH_PROVIDER` | `auto` (FCM when Firebase vars exist, else mock), `fcm`, `mock` | — |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | from the Firebase service-account JSON | push notifications. Put the private key in quotes with `\n` for new lines. |
| `SMS_PROVIDER` | `mock`, `jazz`, `zong`, `telenor`, `twilio` | OTP, alerts, SMS copies of notifications |
| `JAZZ_API_ENDPOINT`, `JAZZ_API_KEY`, `JAZZ_API_SECRET` | from Jazz business SMS | when `SMS_PROVIDER=jazz` |
| `ZONG_API_ENDPOINT`, `ZONG_API_KEY` | from Zong | when `zong` |
| `TELENOR_API_ENDPOINT`, `TELENOR_API_KEY` | from Telenor | when `telenor` |
| `TWILIO_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | from Twilio | when `twilio` |
| `SMS_SENDER_ID` | `Acadivo` | masking/sender name approved by the operator |
| `EMAIL_PROVIDER` | `mock`, `smtp`, `sendgrid` | password-reset links, email broadcasts |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | SMTP server (Mailgun, SES, Google Workspace…) | when `smtp` |
| `SENDGRID_API_KEY` | SendGrid key | when `sendgrid` |
| `FROM_EMAIL`, `FROM_NAME` | `noreply@your-domain`, `Acadivo` | sender |

SMS copies of notifications are a premium feature (`SMS` in Super admin → AI & pricing → Premium
features): a school on Free gets in-app + push only. Login, password and first-login codes and
account-creation texts are never gated.

### Payments

| Variable | Default | Meaning |
|---|---|---|
| `PAYMENT_GATEWAY` | `mock` | gateway behind school fee payments, canteen wallet top-ups and Acadivo plan / student AI checkout. Only `mock` exists today; JazzCash / EasyPaisa adapters plug in behind the same interface once merchant accounts exist. |
| `ALLOW_MOCK_PAYMENTS` | `false` | In production the mock gateway is **off**: online payment answers `501 GATEWAY_NOT_CONFIGURED` ("not set up yet"), because a simulated checkout marks fees as paid without money. Set `true` **only on a demo/staging server**. |

Until a real gateway exists, schools pay for plans by bank transfer and the super admin sets the plan on
the school (Schools → school → Subscription → Change plan); families top up canteen wallets at the office.

### AI (teacher answers, student checks)

| Variable | Default | Meaning |
|---|---|---|
| `AI_PROVIDER_MODE` | `mock` | `mock` = built-in deterministic answers, nothing leaves the server; `live` = the provider + model set per tier in Super admin → AI & pricing |
| `ALLOW_MOCK_AI` | – | in production the mock is refused (`503 AI_PROVIDER_UNAVAILABLE`) unless `true` (demo servers only) |
| `AI_PROVIDER_DEEPSEEK_API_KEY`, `AI_PROVIDER_DEEPSEEK_BASE_URL` | –, `https://api.deepseek.com` | DeepSeek (default model of the Basic tier and the student plan) |
| `AI_PROVIDER_ANTHROPIC_API_KEY`, `AI_PROVIDER_ANTHROPIC_BASE_URL` | –, `https://api.anthropic.com` | Anthropic (default of Standard and Premium) |
| `AI_PROVIDER_OPENAI_API_KEY`, `AI_PROVIDER_OPENAI_BASE_URL` | –, `https://api.openai.com/v1` | OpenAI |
| `AI_PROVIDER_OPENROUTER_API_KEY`, `AI_PROVIDER_OPENROUTER_BASE_URL` | –, `https://openrouter.ai/api/v1` | OpenRouter |
| `AI_PROVIDER_GROQ_API_KEY`, `AI_PROVIDER_GROQ_BASE_URL` | –, `https://api.groq.com/openai/v1` | Groq |
| `AI_PROVIDER_GEMINI_API_KEY`, `AI_PROVIDER_GEMINI_BASE_URL` | –, `https://generativelanguage.googleapis.com` | Google Gemini |
| `AI_PROVIDER_CUSTOM_API_KEY`, `AI_PROVIDER_CUSTOM_BASE_URL` | – | any other OpenAI-compatible endpoint (provider id `CUSTOM`; both required) |
| `AI_ANTHROPIC_EFFORT` | `medium` | Anthropic reasoning effort `low` \| `medium` \| `high` (`off` omits it for older models) |
| `AI_ANTHROPIC_FALLBACKS` | on for Opus/Sonnet 5.x | server-side refusal fallback; `off` disables |
| `AI_TIMEOUT_MS`, `AI_MAX_RETRIES`, `AI_RETRY_BACKOFF_MS` | `60000`, `2`, `500` | per-call timeout and retries |
| `AI_BREAKER_THRESHOLD`, `AI_BREAKER_COOLDOWN_MS` | `5`, `60000` | circuit breaker: failures in a row → provider paused for the cooldown |
| `AI_RATE_LIMIT_PER_MINUTE` | `10` | AI calls per user per minute (on top of monthly quotas) |
| `ENTITLEMENTS_CACHE_MS` | `30000` | how long plan / feature lookups are cached |
| `PLAN_ABUSE_MAX_STUDENTS`, `PLAN_ABUSE_MAX_TEACHERS` | `100000`, `10000` | safety ceilings per institution (normal use is free and unlimited) |

API keys live **only** in the environment: never in the database, never returned by the API (the AI
settings page shows only which variable is set). Fill in only the providers you use; the super admin
then picks provider + model per tier, quotas, the student plan price and the premium feature list.

### Online classes and parent-teacher meetings (Jitsi)

| Variable | Default | Meaning |
|---|---|---|
| `JITSI_DOMAIN` | `meet.jit.si` | Jitsi server for live classes and online PTMs. `meet.jit.si` needs no account for testing but may ask the first person to sign in; for production run your own (or a hosted) Jitsi. |
| `NEXT_PUBLIC_JITSI_DOMAIN` | `meet.jit.si` | **web build time**: the same host, so the page may embed it (CSP `frame-src`, camera/microphone Permissions-Policy) |
| `JITSI_APP_ID`, `JITSI_APP_SECRET` | – | self-hosted Jitsi with JWT auth (prosody "token", HS256): every join link carries a short-lived token for exactly that room; teachers join as moderators |
| `JITSI_JWT_AUDIENCE` | `jitsi` | JWT `aud` claim |
| `LIVE_CLASS_JOIN_EARLY_MINUTES` | `10` | students / parents may join this early |
| `LIVE_CLASS_TEACHER_EARLY_MINUTES` | `30` | teachers may open the room this early |
| `LIVE_CLASS_LATE_AFTER_MINUTES` | `10` | joining later than this marks the student LATE |
| `LIVE_CLASS_REMINDER_MINUTES` | `10` | reminder before the start |
| `LIVE_CLASS_MAX_DURATION_MINUTES` | `240` | longest class |
| `PTM_CANCEL_CUTOFF_HOURS` | `6` | default hours before a meeting until which parents may cancel / move it (a PTM day can set its own) |
| `PTM_BOOKING_CLOSE_MINUTES` | `30` | booking a slot closes this long before it |
| `PTM_JOIN_EARLY_MINUTES` | `10` | online PTM join window |

### School van tracking (role DRIVER)

| Variable | Default | Meaning |
|---|---|---|
| `NEXT_PUBLIC_MAP_TILE_URL` | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | **web build time**: map tile template (no key, no account; respect the OpenStreetMap tile usage policy). With heavy use point it at your own / a paid tile host and build the app with `--dart-define=MAP_TILE_URL=<same template>`. `{s}` shards are allowed by the CSP. |
| `TRANSPORT_APPROACH_METERS`, `TRANSPORT_APPROACH_SECONDS` | `1000`, `300` | "van is approaching" alert: distance or ETA to the rider's stop, whichever comes first |
| `TRANSPORT_TRACK_RETENTION_DAYS` | `30` | days the GPS track is kept; older points are deleted nightly |
| `TRANSPORT_TRIP_STALE_MINUTES` | `90` | a trip with no GPS update this long is closed automatically |

Live positions are shared only while a trip is ACTIVE, only with the parents/students of that van's
route and the school's staff.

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

### Website (apps/web) — build time

`NEXT_PUBLIC_*` values are compiled into the browser bundle: **rebuild the website after changing them.**

| Variable | Meaning |
|---|---|
| `NEXT_PUBLIC_API_URL` | REST base used by the browser, e.g. `https://acadivo.pk/api/v1` |
| `NEXT_PUBLIC_MEDIA_ORIGINS` | extra origins that serve pictures (comma separated), e.g. `S3_PUBLIC_URL` / a CDN. The API origin and `https://res.cloudinary.com` are always allowed. |
| `NEXT_PUBLIC_JITSI_DOMAIN` | see Jitsi above |
| `NEXT_PUBLIC_MAP_TILE_URL` | see van tracking above |
| `API_URL` | API origin for the server-side `/api/*` rewrite (Docker: `http://api:5000`) |

### Docker Compose

| Variable | Meaning |
|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | database container (strong password!) |
| `API_IMAGE`, `WEB_IMAGE` | pre-built images to run instead of building |
| `API_REPLICAS`, `WEB_REPLICAS` | `2` each in production |
| `RUN_MIGRATIONS` | `true`: the API container runs `prisma migrate deploy` on start; `false` when a separate job does it |
| `GRAFANA_ADMIN_USER`, `GRAFANA_ADMIN_PASSWORD` | Grafana login (prod compose refuses to start without a password) |
| `CERTBOT_DOMAIN`, `CERTBOT_EMAIL` | Let's Encrypt |

### Seed and tests

| Variable | Meaning |
|---|---|
| `SEED_PASSWORD` | password of every demo account (default `Acadivo@123`) |
| `SEED_ALLOW_PRODUCTION` | the seed refuses `NODE_ENV=production` unless this is `true`. **Never set it on a real server** — the seed wipes all data and creates demo accounts with a known password. |
| `TEST_DATABASE_URL` | database for `npm test`; its name must end in `_test` |

### Variables in `.env.example` that the code does not read

Kept for compatibility, safe to leave empty: `JWT_SECRET`, `JWT_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`,
`TWILIO_TOKEN` (the API reads `TWILIO_AUTH_TOKEN`), `SMS_JAZZ_API`, `SMS_ZONG_API`, `SMS_UFONE_API`,
`CLOUDINARY_SECRET` (the API reads `CLOUDINARY_API_SECRET`), `STRIPE_*`, `RATE_LIMIT_MAX_REQUESTS`
(the API reads `RATE_LIMIT_MAX`), `PAK_SMS_PROVIDER`, `SENTRY_DSN`, `SENTRY_ENVIRONMENT`,
`NEXT_PUBLIC_GA_ID`, `NEXT_PUBLIC_GTM_ID`, `SOCKET_URL`, `APP_URL`, `PRISMA_LOG_LEVEL`.

## Local development

```bash
# PostgreSQL 16 + Redis running locally (or: docker compose -f docker/docker-compose.yml up -d postgres redis)
npm install
cp .env.example packages/api/.env          # set DATABASE_URL and the JWT_* secrets
cd packages/api
npx prisma migrate deploy && npx prisma generate
npm run db:seed                            # demo schools and accounts (password Acadivo@123) — WIPES the database
npm run dev                                # API + realtime on :5000, Swagger UI on /api/docs
cd ../../apps/web && npm run dev           # website on :3000
```

## Production on one server (Docker)

Recommended starting size: 2 vCPU / 4 GB RAM (DigitalOcean, AWS Lightsail/EC2, Hetzner), Ubuntu 22.04+,
managed PostgreSQL if the budget allows. The default layout is **one domain**: nginx serves the website
at `/` and proxies `/api/`, `/socket.io/` and `/uploads/` to the API.

1. **DNS**: `A` records for `acadivo.pk` and `www.acadivo.pk` → server IP.
2. **Your domain in the config files** (they ship with `acadivo.com`):
   `docker/nginx.conf` (`server_name` and the two `ssl_certificate` paths) and, if you use it,
   `scripts/certbot-init.sh` (`DOMAINS`).
3. **Secrets**: create `.env` in the repo root from `.env.example`: everything under *Required*,
   `POSTGRES_PASSWORD`, `NODE_ENV=production`, `WEB_URL=https://acadivo.pk`, `API_URL=https://acadivo.pk`,
   `NEXT_PUBLIC_API_URL=https://acadivo.pk/api/v1`, `CORS_ORIGINS=https://www.acadivo.pk` (if www is served),
   `METRICS_TOKEN`, `GRAFANA_ADMIN_PASSWORD`, `LOG_TO_FILE=false`, the providers you have, and
   `AI_PROVIDER_MODE=live` + keys when AI should work. `chmod 600 .env`.
4. **First certificate** (nginx's TLS block needs it before nginx can start):
   ```bash
   docker run --rm -p 80:80 -v acadivo_certbot_data:/etc/letsencrypt certbot/certbot \
     certonly --standalone -d acadivo.pk -d www.acadivo.pk --email you@acadivo.pk --agree-tos --non-interactive
   ```
   The `certbot` service renews it every 12 hours afterwards.
5. **Build and start**:
   ```bash
   docker compose -f docker/docker-compose.yml -f docker/docker-compose.prod.yml --env-file .env up -d --build
   ```
   The API container applies migrations on start (`RUN_MIGRATIONS=true`). Check:
   `curl https://acadivo.pk/api/v1/health/live` and `docker compose … logs api`.
6. **Owner account** — see [First super admin](#first-super-admin-production). **Do not run the seed.**
7. **Backups**, **monitoring**: see below.

### Things to check in the Docker files before the first deploy

- `docker/Dockerfile.web` and the compose `web.build.args` pass only `NEXT_PUBLIC_API_URL` (and the
  Dockerfile accepts `NEXT_PUBLIC_MEDIA_ORIGINS`, which compose does not pass). `NEXT_PUBLIC_JITSI_DOMAIN`
  and `NEXT_PUBLIC_MAP_TILE_URL` are not build arguments yet, so a Docker-built website always uses
  `meet.jit.si` and the OpenStreetMap tiles. With your own Jitsi / tile server / S3 CDN, add them as
  `ARG`/`ENV` in `Dockerfile.web` and as build args in the compose files.
- `monitoring/prometheus.yml` reads the API metrics token from `/etc/prometheus/metrics_token`, which
  `docker-compose.prod.yml` does not mount. Mount a file containing `METRICS_TOKEN` there, or the API
  scrape fails.
- `scripts/seed-prod.sh` is an old script for a schema that no longer exists (it inserts into a
  `roles` table). Do not use it.

### Without Docker (PM2 / systemd)

```bash
npm ci
cd packages/api
npx prisma generate && npm run build && npx prisma migrate deploy
NODE_ENV=production node dist/index.js        # or: pm2 start dist/index.js --name acadivo-api -i 2
cd ../../apps/web
NEXT_PUBLIC_API_URL=https://acadivo.pk/api/v1 NEXT_PUBLIC_JITSI_DOMAIN=meet.your-domain.pk npm run build && npm start
```

## First super admin (production)

The demo seed is for development and demo servers only: it **deletes all data** and creates demo
schools whose accounts all share one known password. It refuses to run when `NODE_ENV=production`
(unless `SEED_ALLOW_PRODUCTION=true` — never set that on a real server). Platform plans
(Free/Basic/Standard/Premium with the default prices) are created automatically the first time plans are
read; AI settings start from their defaults.

There is no bootstrap command yet; create the owner account once with SQL. Replace the name, phone
(`+92…`, it receives the first-login SMS) and email:

```sql
-- psql "$DATABASE_URL"   (Docker: docker compose exec postgres psql -U acadivo acadivo)
BEGIN;
INSERT INTO "Tenant" ("id", "name", "code", "type", "city", "address", "phone", "email", "status", "subscriptionPlan", "maxTeachers", "maxStudents", "updatedAt")
VALUES (gen_random_uuid()::text, 'Acadivo Platform', 'SYSTEM', 'SCHOOL', 'Lahore', 'Head office', '+923001234567', 'owner@acadivo.pk', 'ACTIVE', 'PREMIUM', 0, 0, now());
INSERT INTO "User" ("id", "uniqueId", "passwordHash", "role", "tenantId", "firstName", "lastName", "phone", "email", "isActive", "isVerified", "passwordSetupRequired", "updatedAt")
SELECT gen_random_uuid()::text, 'SA-0001', '!', 'SUPER_ADMIN', "id", 'Owner', 'Name', '+923001234567', 'owner@acadivo.pk', true, true, true, now()
FROM "Tenant" WHERE "code" = 'SYSTEM';
INSERT INTO "SuperAdminProfile" ("userId", "isOwner", "updatedAt")
SELECT "id", true, now() FROM "User" WHERE "uniqueId" = 'SA-0001';
COMMIT;
```

Then open the website → **"First time here? Set your password"** → `SA-0001` → the SMS code → choose a
strong password → **Profile → Two-step verification** on. (Tested against a fresh database migrated with
`prisma migrate deploy`.)

**No SMS provider yet?** Use a temporary password instead: generate a hash on the server
(`cd packages/api && node -e "console.log(require('bcryptjs').hashSync(process.argv[1], 12))" 'Temp-Pass-123'`),
put it in place of `'!'` and replace `"passwordSetupRequired"` with `"mustChangePassword"` in the
`INSERT INTO "User"` column list. Logging in with the temporary password on the **website** then asks for
a new password at once (a temporary password can never open a session).

More super admins: Super admin → **Super admin team** (they get `SA-0002`, … and only the permissions you tick).

## Demo / staging server

A separate server (own database!) with demo data for sales and training:
`NODE_ENV=production`, `SEED_ALLOW_PRODUCTION=true` **only for the one seed run**, `ALLOW_MOCK_PAYMENTS=true`,
`ALLOW_MOCK_AI=true` (or real AI keys), `SEED_PASSWORD=<something not public>`. The API image contains
only the compiled server (no `ts-node`), so run the seed from a checkout of the repository with the demo
database's URL: `cd packages/api && npm ci && DATABASE_URL=<demo db> NODE_ENV=production
SEED_ALLOW_PRODUCTION=true SEED_PASSWORD=… npm run db:seed` (the production checks need the demo server's
real secrets in `packages/api/.env`), and never keep `SEED_ALLOW_PRODUCTION` in a server's `.env`. The seed creates no van driver or alumni accounts: create a driver
under Transport → Drivers and move a student under Alumni → Move students to alumni.

## Migrations

- Development: edit `schema.prisma`, then `npx prisma migrate dev --name <change>`; commit the new
  folder in `prisma/migrations`.
- Production: `npx prisma migrate deploy` on every release, before the new API version takes traffic
  (the Docker entrypoint does it). Never use `db push` or `migrate reset` against production.
- Migrations so far: `20261222000000_init` (baseline), `20261222120000_auth_hardening`,
  `20261223130000_phase2_ai_billing` (AI + billing, live classes, PTM, library, canteen, transport, alumni,
  roles `DRIVER` and `ALUMNI`). A database created earlier with `db push` can be baselined with
  `npx prisma migrate resolve --applied <migration>`.

## Seed (development and demo only)

`npm run db:seed` (packages/api) **deletes all data** and creates: plans, the `SYSTEM` tenant with
super admin `SA-0001`, two demo institutes (`LHR001` school in Lahore, `KHI001` college in Karachi)
with principal, administration, teachers, classes, timetable, students, parents, 30 days of
attendance, homework, exams, published results, fees, notices, messages, Q&A, notifications and two
ads. Every account's password is `Acadivo@123` (or `SEED_PASSWORD`). It contains no data for library,
canteen, transport, alumni, live classes or PTM yet.

## HTTPS

- Terminate TLS at nginx with Let's Encrypt (above), or at a cloud load balancer / Cloudflare
  (then set `TRUST_PROXY` to the number of proxies).
- Redirect HTTP → HTTPS (done in `docker/nginx.conf`), HSTS, TLS 1.2+.
- In production the API redirects plain-HTTP GETs to HTTPS and refuses other plain-HTTP requests
  (`HTTPS_REQUIRED`), sends HSTS, and reads the proxy's `X-Forwarded-Proto`. Health probes are exempt.
- The refresh cookie is `Secure` in production — the website must be served over HTTPS.
- The mobile release build talks to HTTPS only (`--dart-define=API_BASE_URL=https://…`).
- Data at rest: enable disk / managed-database encryption at your host, plus the application-level field
  encryption (`ENCRYPTION_KEY`).

## Backups

1. Set `BACKUP_DIR` (a mounted volume; the prod compose sets `/app/packages/api/backups`) — the API runs
   `pg_dump` daily at 02:00 and keeps `BACKUP_RETENTION_DAYS` days. A manual backup now:
   `docker compose exec -T postgres pg_dump -U acadivo -Fc acadivo > acadivo_$(date +%F).dump`
   (without Docker: `npm run job -- database-backup` in `packages/api`).
2. Copy the folder off the server every day (e.g. `rclone` / `aws s3 sync` to object storage in another
   region). A backup on the same disk is not a backup. Keep `ENCRYPTION_KEY` safe separately — without it
   encrypted fields cannot be read.
3. Managed Postgres: also turn on automated snapshots / point-in-time recovery.
4. Test a restore every month on a spare database:
   `pg_restore --clean --no-owner --dbname "$DATABASE_URL" acadivo_<date>.dump`.
5. Files: with `STORAGE_DRIVER=local` back up `UPLOAD_DIR` and `REPORT_STORAGE_DIR` (the Docker volumes
   `api_uploads`, `api_reports`); with S3 turn on bucket versioning / replication.

## Monitoring

- Uptime: an external check (UptimeRobot, Better Stack …) on `https://<domain>/api/v1/health/live`
  every minute, plus the website `/`.
- Readiness / details: `/api/v1/health/db`, `/api/v1/health/redis`, `/api/v1/health/deep`
  (`Authorization: Bearer HEALTH_TOKEN` in production).
- Metrics: `docker-compose.prod.yml` runs Prometheus, Grafana, Loki/Promtail and exporters; Prometheus
  scrapes `/api/v1/metrics` with `METRICS_TOKEN` (mount the token file, see above). Alert rules:
  `monitoring/alert_rules.yml`. Keep Grafana off the public internet (SSH tunnel or a firewall rule).
- Logs: `docker compose logs -f api`; the audit log is in Super admin → Audit log.
- Watch the AI cost in Super admin → AI & pricing → Usage by school.

## Scaling

- **API**: stateless; run several instances behind the load balancer. Set `REDIS_URL` so that
  - realtime emits (messages, notifications, van positions) reach sockets on every instance (`@socket.io/redis-adapter`),
  - presence, OTP state, token blacklist and rate-limit/job locks are shared,
  - cron jobs run once (Redis lock) even though every instance schedules them.
- **Realtime**: Socket.io needs **sticky sessions** when clients fall back to HTTP long-polling
  (nginx `ip_hash` — already in `docker/nginx.conf`). Extra realtime-only nodes:
  `npm start -w @acadivo/socket` with the same `REDIS_URL` and JWT secrets.
- **Database**: a bigger instance / read replicas first; indexes lead with `tenantId`. PgBouncer for many
  API instances.
- **Files**: use `STORAGE_DRIVER=s3` before running more than one API server (or share one network volume).
- **Video**: a busy school needs its own Jitsi (or a hosted Jitsi plan); `meet.jit.si` is for trying out.
- **Map tiles**: with many parents watching vans, use your own or a paid tile server.
- **Website**: Next.js standalone output scales horizontally; put a CDN in front of static assets.

## Health checks

`GET /health` (process), `GET /api/v1/health` (summary), `/api/v1/health/live` (load balancer),
`/api/v1/health/db`, `/api/v1/health/redis`, `/api/v1/health/deep` (token in production).
