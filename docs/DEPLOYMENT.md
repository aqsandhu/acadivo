# Deploying Acadivo

This guide covers configuration, a single-server deployment with Docker, the first owner account,
migrations, HTTPS, backups, monitoring and scaling. Mobile release builds are in [MOBILE.md](./MOBILE.md).
A short, ordered owner checklist is in [GO_LIVE.md](./GO_LIVE.md) ([اردو](./GO_LIVE.ur.md)).
To try Acadivo without paying for a server first, see [Render + Supabase (free start)](#render--supabase-free-start).

## What runs where

| Component | Process | Needs |
|---|---|---|
| API + realtime + cron | `packages/api` → `node dist/index.js` (port 5000) | PostgreSQL, Redis (optional on one server) |
| Website | `apps/web` → Next.js standalone server (port 3000) | `NEXT_PUBLIC_*` values **at build time** |
| Extra realtime nodes (optional) | `packages/socket` (port 5001) | Redis shared with the API |
| Database | PostgreSQL 15/16 | daily backups |
| Cache / fan-out | Redis 7 (optional on one server, required for 2+ API instances) | |
| Reverse proxy | nginx (templates in `docker/nginx/`) + Let's Encrypt (certbot) | domain + DNS |
| Video for online classes / online PTMs | a Jitsi Meet server (`meet.jit.si` for trying, own/hosted Jitsi for production) | `JITSI_DOMAIN` |
| Map tiles (van tracking) | OpenStreetMap's public tile server by default, or your own tile server | `NEXT_PUBLIC_MAP_TILE_URL`, app `MAP_TILE_URL` |

## Domains, CORS and the web session cookie

The website keeps the access token in memory and the refresh token in the API's **HttpOnly cookie**
`acadivo_rt` (`SameSite=Lax`, `Secure` in production, `Path=/api/v1/auth`). A `SameSite=Lax` cookie is
only sent when the website and the API are on the **same site** (same registrable domain). So:

| Layout | Works? |
|---|---|
| One domain: `https://acadivo.pk` (website) with the API under `https://acadivo.pk/api/v1` — what `docker/nginx/` does, and what the [single web service](#render--supabase-free-start) does without nginx | ✅ recommended |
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
| `DATABASE_URL` | `postgresql://acadivo:STRONG@db-host:5432/acadivo?schema=public` | PostgreSQL connection (Docker builds it from `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB`; `scripts/render-start.sh` from `DB_HOST` / `DB_USER` / `DB_PASSWORD`). Any schema works (`?schema=acadivo`): migrations, raw SQL, the seed and the tests all follow the schema of the connection. |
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
| `S3_DELIVERY` | `redirect` | `redirect`: browsers fetch from the bucket (presigned GET; bucket / CDN URL for public assets). `proxy`: the API streams **every** file itself, public assets too (their URL is `<API_URL>/uploads/public/…`) — for a fully private bucket without ACLs (Supabase Storage), and the website's CSP then needs no storage origin. |
| `FILE_URL_LEGACY_ORIGINS` | – | former public addresses of the API (comma separated origins). After `API_URL` moves to a new domain, file links stored under the old address are still recognised and handed out under the new one. |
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
| `DOMAIN` | your main domain, e.g. `acadivo.pk` (prod compose refuses to start without it): nginx's certificate folder `/etc/letsencrypt/live/<DOMAIN>/` |
| `SERVER_NAMES` | every name nginx answers to (default `<DOMAIN> www.<DOMAIN>`) |
| `NGINX_MODE` | `https` (default) or `http` = HTTP-only bootstrap site before the first certificate (`scripts/certbot-init.sh` sets it) |
| `CERTBOT_EMAIL` | Let's Encrypt account / expiry notices (`scripts/certbot-init.sh`) |
| `METRICS_TOKEN_FILE` | file with the `METRICS_TOKEN` value for Prometheus, default `secrets/metrics_token` in the repo root |
| `OWNER_FIRST_NAME`, `OWNER_LAST_NAME`, `OWNER_PHONE`, `OWNER_EMAIL`, `OWNER_TEMP_PASSWORD` | optional input of the owner bootstrap command (flags win) |
| `OWNER_INITIAL_PASSWORD` | hosts without a shell: with `OWNER_PHONE` **and** this set, the API creates the owner at start-up, with this value (20+ characters, generated) as the one-time password. See [First super admin](#first-super-admin-production). |
| `OWNER_LOGIN_NAME` | optional login name for the owner instead of `SA-0001`, e.g. `AQSandhu` (4–30 letters, digits or dots, starting with a letter). See [The owner's login name](#the-owners-login-name). |

### One web service (website + API on one port)

| Variable | Meaning |
|---|---|
| `WEB_INTERNAL_ORIGIN` | e.g. `http://127.0.0.1:3000`. When set, the API's port also serves the website: `/api/*`, `/uploads/*`, `/socket.io/*` and `/health` are answered by the API, every other request is streamed to the Next.js server at this address **before** any API middleware (`packages/api/src/gateway/webGateway.ts`). Empty (default) = the API serves only itself. `scripts/render-start.sh` sets it. |
| `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_PORT` (5432), `DB_NAME` (`postgres`), `DB_SCHEMA` (`acadivo`), `DB_SSLMODE` (`require`), `DB_CONNECTION_LIMIT` (5), `DB_POOL_TIMEOUT` (30), `DB_CONNECT_TIMEOUT` (30) | `scripts/render-start.sh` builds `DATABASE_URL` from these when `DATABASE_URL` is empty (user and password are URL-encoded for you). |
| `RUN_MIGRATIONS` (true), `MIGRATE_ATTEMPTS` (5), `WEB_PORT` (3000), `API_MAX_OLD_SPACE_MB` (224), `WEB_MAX_OLD_SPACE_MB` (128) | start-script switches: apply migrations at start, retries, the website's internal port, V8 heap caps sized for a 512 MB machine |
| `PRUNE_DEV` (true), `SKIP_NPM_CI` | `scripts/render-build.sh`: remove development packages after the build; reuse installed packages (local runs) |

### Seed and tests

| Variable | Meaning |
|---|---|
| `SEED_PASSWORD` | password of every demo account (default `Acadivo@123`) |
| (`--force-demo` flag) | with `NODE_ENV=production` the seed refuses to run unless the command line says `--force-demo`, and even then refuses a database that holds any institution other than the demo ones. **Never on a real server** — the seed wipes all data and creates demo accounts with a known password. (`SEED_ALLOW_PRODUCTION` is no longer read.) |
| `TEST_DATABASE_URL` | database for `npm test`; its name must end in `_test` |

### Removed from `.env.example`

Nothing read these, so they were removed (an old `.env` may still have them; they are ignored):
`JWT_SECRET`, `JWT_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `SMS_JAZZ_API`, `SMS_ZONG_API`, `SMS_UFONE_API`,
`CLOUDINARY_SECRET` (use `CLOUDINARY_API_SECRET`), `STRIPE_*`, `RATE_LIMIT_MAX_REQUESTS` (use `RATE_LIMIT_MAX`),
`SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `NEXT_PUBLIC_GA_ID`, `NEXT_PUBLIC_GTM_ID`, `APP_URL`, `PRISMA_LOG_LEVEL`,
`CERTBOT_DOMAIN` (use `DOMAIN` / `SERVER_NAMES`). `TWILIO_TOKEN` still works as a fallback name for
`TWILIO_AUTH_TOKEN`.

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
2. **Secrets**: create `.env` in the repo root from `.env.example`: everything under *Required*,
   `POSTGRES_PASSWORD`, `NODE_ENV=production`, `WEB_URL=https://acadivo.pk`, `API_URL=https://acadivo.pk`,
   `NEXT_PUBLIC_API_URL=https://acadivo.pk/api/v1`, `CORS_ORIGINS=https://www.acadivo.pk` (if www is served),
   **`DOMAIN=acadivo.pk`** (and `SERVER_NAMES="acadivo.pk www.acadivo.pk"` if you serve other names),
   `CERTBOT_EMAIL`, `METRICS_TOKEN`, `GRAFANA_ADMIN_PASSWORD`, `LOG_TO_FILE=false`, the providers you have,
   `AI_PROVIDER_MODE=live` + keys when AI should work, and — with your own Jitsi / tile server / CDN —
   `NEXT_PUBLIC_JITSI_DOMAIN`, `NEXT_PUBLIC_MAP_TILE_URL`, `NEXT_PUBLIC_MEDIA_ORIGINS` (build arguments of the
   website image). `chmod 600 .env`. No file needs editing for your domain: nginx's config is rendered
   from `docker/nginx/*.template` with `DOMAIN` / `SERVER_NAMES` when the container starts.
3. **Prometheus token file** (the API's `/api/v1/metrics` needs the bearer token):
   ```bash
   mkdir -p secrets && printf '%s' "<the METRICS_TOKEN value>" > secrets/metrics_token
   sudo chown 65534:65534 secrets/metrics_token && sudo chmod 400 secrets/metrics_token   # Prometheus runs as nobody
   ```
   (`secrets/` is git-ignored; another path: `METRICS_TOKEN_FILE`.)
4. **Build and start**:
   ```bash
   docker compose -f docker/docker-compose.yml -f docker/docker-compose.prod.yml --env-file .env up -d --build
   ```
   The API container applies migrations on start (`RUN_MIGRATIONS=true`). nginx cannot start its HTTPS
   site yet (no certificate) — that is the next step.
5. **First certificate**: `scripts/certbot-init.sh` (reads `DOMAIN`, `SERVER_NAMES`, `CERTBOT_EMAIL` from `.env`,
   or `-d acadivo.pk -d www.acadivo.pk -e you@acadivo.pk`; add `--staging` for a dry run against Let's
   Encrypt's test server). It starts nginx in HTTP-only bootstrap mode (`NGINX_MODE=http`: only the ACME
   challenge, every other page answers "being set up"), obtains one certificate for all names and restarts
   nginx in HTTPS mode. The `certbot` service renews it every 12 hours; reload nginx after a renewal
   (`docker compose … exec nginx nginx -s reload`, e.g. from a monthly cron job).
   Check: `curl https://acadivo.pk/api/v1/health/live` and `docker compose … logs api`.
6. **Owner account** — `bootstrap-owner`, see [First super admin](#first-super-admin-production). **Do not run the seed.**
7. **Backups**, **monitoring**: see below.

### One-off commands in the API image

The API image contains only compiled JavaScript (no `ts-node`); the operational scripts are compiled
too (`packages/api/tsconfig.scripts.json`, `npm run build:scripts`) and run with plain `node`:

```bash
C="docker compose -f docker/docker-compose.yml -f docker/docker-compose.prod.yml --env-file .env"
$C run --rm api node dist/scripts/bootstrap-owner.js --help           # first owner super admin
$C run --rm api node dist/scripts/run-job.js                          # list jobs; add a name to run one now
$C run --rm api node dist/scripts/backfill-cnic.js --dry-run          # one-off data fix
$C run --rm api node dist/prisma/seed.js --force-demo                 # demo data — demo/staging servers ONLY
```

`run` starts a fresh container from the image (it applies pending migrations first, like the
service; add `-e RUN_MIGRATIONS=false` to skip that). From a checkout without Docker, the same commands are
`npm run bootstrap:owner -- …`, `npm run job -- …`, `npm run backfill:cnic -- …`, `npm run db:seed -- …`
in `packages/api`.

### Without Docker (PM2 / systemd)

```bash
npm ci
cd packages/api
npx prisma generate && npm run build && npm run build:scripts && npx prisma migrate deploy
NODE_ENV=production node dist/index.js        # or: pm2 start dist/index.js --name acadivo-api -i 2
NODE_ENV=production node dist/scripts/bootstrap-owner.js --help   # once: the owner account
cd ../../apps/web
NEXT_PUBLIC_API_URL=https://acadivo.pk/api/v1 NEXT_PUBLIC_JITSI_DOMAIN=meet.your-domain.pk npm run build && npm start
```

## Render + Supabase (free start)

A way to put Acadivo online **without paying anything first**: one free web service on
[Render](https://render.com) runs the website, the API and realtime together; the database and the
files live in a free [Supabase](https://supabase.com) project. It is meant for trying the product
with a first school — read [what the free plans do not give you](#what-the-free-plans-do-not-give-you)
before real data goes in.

```
browser ──https──►  https://<name>.onrender.com        (one Render web service, one port)
                      │  API process (packages/api)
                      │    /api/v1/*   /socket.io/*   /uploads/*   /health   → answered here
                      │    everything else ──► website (Next.js) on 127.0.0.1:3000, same machine
                      ▼
                    Supabase:  Postgres (session pooler, port 5432, schema "acadivo")
                               Storage (S3 endpoint, PRIVATE bucket — files are streamed by the API)
```

Website and API share **one address**, so the `SameSite=Lax` session cookie works
([Domains, CORS and the web session cookie](#domains-cors-and-the-web-session-cookie)) and no CORS
setting is needed. The pieces: [`render.yaml`](../render.yaml) (Render Blueprint),
`scripts/render-build.sh`, `scripts/render-start.sh`, the gateway in
`packages/api/src/gateway/webGateway.ts`.

### 1. Supabase (database and files)

1. Create a project (region **Southeast Asia (Singapore)**, close to the Render region). Choose a
   strong **database password** and keep it in your password manager.
2. **Connect → Session pooler** (the IPv4 one, port `5432` — Render has no IPv6, so the "direct
   connection" does not work, and the "transaction pooler" on port 6543 is not suited to migrations).
   Note the **host** (like `aws-0-ap-southeast-1.pooler.supabase.com`) and the **user**
   (like `postgres.<project ref>`).
3. **Storage → New bucket**: name `acadivo`, **Public bucket: off**.
4. **Storage → S3** (settings): note the **endpoint**
   (`https://<project ref>.storage.supabase.co/storage/v1/s3`) and the **region**; create an
   **access key** and note the access key ID and the secret (shown once).

Nothing else is set up in Supabase: no tables (the service creates them), no policies. Acadivo keeps
its tables in its own schema `acadivo`, because Supabase publishes the `public` schema through its
Data API; the schema is created automatically.

### 2. Render (the service)

1. Render → **New → Blueprint** → connect the GitHub repository → Render reads `render.yaml`.
2. It asks for the values marked `sync: false`:

   | Variable | Value |
   |---|---|
   | `DB_HOST` | the session pooler host — **host name only** (no `postgresql://`, no port) |
   | `DB_USER` | `postgres.<project ref>` |
   | `DB_PASSWORD` | the database password (any characters; it is encoded for you) |
   | `OWNER_FIRST_NAME`, `OWNER_LAST_NAME` | the owner's name |
   | `OWNER_PHONE` | the owner's Pakistani mobile number, `03XXXXXXXXX` |
   | `S3_ENDPOINT` | `https://<project ref>.storage.supabase.co/storage/v1/s3` |
   | `S3_REGION` | the region shown on Supabase's S3 page, e.g. `ap-southeast-1` |
   | `S3_BUCKET` | `acadivo` |
   | `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | the Storage access key |

   Render generates `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_RESET_SECRET`, `ENCRYPTION_KEY`,
   `METRICS_TOKEN` and `OWNER_INITIAL_PASSWORD` itself (random 256-bit values). **Copy
   `ENCRYPTION_KEY` into your password manager** (service → Environment): if it is ever lost or
   changed, encrypted CNIC numbers and two-step secrets cannot be read again.
3. **Apply.** The first build takes several minutes. At every start the service applies pending
   database migrations (`prisma migrate deploy`, with retries), then starts the API on Render's
   port and the website behind it. Check `https://<name>.onrender.com/api/v1/health/live` → `ok`,
   then open `https://<name>.onrender.com`.

The five `S3_*` values may be left empty at first: the service then starts with **local files** and
prints a loud warning in the log. Local files on Render are **deleted at every restart**, so fill them
in (service → Environment) before anyone uploads something that matters.

`sync: false` values are only asked for when the Blueprint is first created. Later changes — and any
new variable — are made on the service's **Environment** page; saving redeploys the service.

### 3. The owner account

Render's free plan has no shell, so the owner is created by the API itself, at the first start, from
`OWNER_FIRST_NAME`, `OWNER_LAST_NAME`, `OWNER_PHONE` and the generated `OWNER_INITIAL_PASSWORD`
(it runs only when `OWNER_PHONE` and `OWNER_INITIAL_PASSWORD` are both set).

1. Render → service → **Environment** → reveal `OWNER_INITIAL_PASSWORD` and copy it.
2. Open the website → sign in with **`SA-0001`** and that value. The website asks for your own
   password at once; the initial value can never open a session and is useless afterwards.
3. **Delete `OWNER_INITIAL_PASSWORD`** on the Environment page, then turn on
   **Profile → Two-step verification**.

The log (service → Logs) says `[owner] Owner account created: SA-0001 …`, or — on later starts —
`already exists … Nothing changed`. A wrong value never stops the service: the log says which variable
to correct (`[owner] The owner account was NOT created: OWNER_PHONE is not a Pakistani mobile number …`)
without repeating names, numbers or the password. The initial password is stored only as a bcrypt hash.

### What the free plans do not give you

| | What happens | What to do |
|---|---|---|
| **Sleep** (Render free) | After **15 minutes without a visitor** the service is stopped. The next visitor waits about a minute while it starts (Render shows a loading page, then Acadivo's own short "starting" page). | Fine for a trial. For real use: a paid instance type (the `plan:` line in `render.yaml`, or the dashboard), which never sleeps. |
| **Background jobs** | Fee reminders, absence alerts, live-class reminders and the other scheduled jobs run **only while the service is awake**; a job whose time passes during sleep is skipped. | Paid instance, or an uptime monitor that opens `/api/v1/health/live` every 10 minutes during school hours (this uses up the 750 free hours a month faster, but they are enough for one service). |
| **Small machine** | 512 MB RAM and a tenth of a CPU: pages are slower (a sign-in takes a few seconds), fine for a handful of users at a time. Render may restart a free service at any time. | Paid instance when a school uses it daily. |
| **No disk** | Nothing written to the service's own disk survives a restart. | Keep `STORAGE_DRIVER=s3` with the Supabase bucket filled in. `LOG_TO_FILE=false` is already set (logs are on Render's Logs page). |
| **No automatic database backups** (Supabase free) | Supabase's free plan keeps **no backups** you can restore, and the nightly `pg_dump` job is off here (`BACKUP_DIR` empty — there is no disk to put it on). A mistake or a lost project loses the data. | Before real school data: Supabase Pro (daily backups), or run `pg_dump` from your own computer on a schedule: `pg_dump "postgresql://<DB_USER>:<password>@<DB_HOST>:5432/postgres" --schema=acadivo -Fc -f acadivo_$(date +%F).dump`. Also keep a copy of the bucket. |
| **Paused project** (Supabase free) | A free project with no activity for about a week is paused; the website then cannot reach its database (`/api/v1/health/live` still answers, sign-in fails; the log says the database cannot be reached). | Open the Supabase dashboard and restore the project; a monitor that keeps the site in use prevents it. |
| **Database connections** | The session pooler gives a free project 15 connections. The service uses at most 5 (`DB_CONNECTION_LIMIT`), which leaves room for the second copy that runs for a moment during a deploy. | Leave it at 5 on the free plan. |
| **No SMS, AI, payments yet** | `SMS_PROVIDER=mock`: no codes are delivered, so **nobody but the owner can set a first password or reset one by SMS** until a provider is connected. AI and online payment answer "not set up yet" (production refuses the mock for both). Outgoing SMTP ports are blocked on Render's free plan — use `EMAIL_PROVIDER=sendgrid` rather than `smtp`. | Add the provider's variables on the Environment page ([Messaging providers](#messaging-providers-all-default-to-mock--the-app-works-without-any-account), [AI](#ai-teacher-answers-student-checks)). |
| **Build minutes** | The free plan has 500 build minutes a month, so a push does **not** deploy by itself (`autoDeployTrigger: "off"`). | Deploy by hand: service → **Manual Deploy**. |
| **Charges with a card on file** | Outbound traffic above 5 GB a month is billed ($0.15 per GB, December 2026) and Render's docs describe no cap for it; extra build minutes stop at the spend limit (Workspace settings → Build Pipeline). Without a card Render stops the service until the next month instead. | Watch Billing → Included Bandwidth. |

**Visitor addresses.** Rate limits and the audit log use the visitor's IP address, which arrives through
Render's proxies: `TRUST_PROXY=3` (set in `render.yaml`) gives the real address. It was measured on the
live service on 31 December 2026: unset, the log showed an internal `10.…` address for everybody. If the
log ever shows `10.…` or a CDN address again, adjust the number; never set it higher than needed.

### Adding your own domain later

No code change and no rebuild — only settings:

1. Render → service → **Settings → Custom Domains** → add `acadivo.pk` (and `www.acadivo.pk`), then
   create the DNS records Render shows. Render issues the certificate itself.
2. Environment: `WEB_URL=https://acadivo.pk` and `API_URL=https://acadivo.pk` (the same value), and
   `FILE_URL_LEGACY_ORIGINS=https://<name>.onrender.com` so files uploaded before the move keep opening.
   If `www` is served too: `CORS_ORIGINS=https://www.acadivo.pk` — or better, let Render redirect
   `www` to the main name.
3. Save (the service restarts). The website was built with the relative `NEXT_PUBLIC_API_URL=/api/v1`,
   so it follows whatever address the visitor used. Use **one** address from then on: the mobile apps
   are built with `--dart-define=API_BASE_URL=https://acadivo.pk/api/v1`.

### Moving to a bigger setup

- Paid Render instance: change `plan:` in `render.yaml` (or in the dashboard); the same service then
  never sleeps, so the scheduled jobs run on time.
- The same two scripts run on any Linux machine with Node 22 (`bash scripts/render-build.sh`, then
  `PORT=8080 WEB_URL=… API_URL=… DATABASE_URL=… bash scripts/render-start.sh` with the secrets in
  the environment) — a small VPS without Docker and without nginx (put a TLS proxy such as Caddy in
  front).
- More than one instance needs Redis (`REDIS_URL`) — see [Scaling](#scaling) — and the Docker setup
  above is then the better fit.

## First super admin (production)

The demo seed is for development and demo servers only: it **deletes all data** and creates demo
schools whose accounts all share one known password. With `NODE_ENV=production` it refuses to run unless
the command line says `--force-demo`. Platform plans (Free/Basic/Standard/Premium with the default prices)
are created by the bootstrap command (and automatically the first time plans are read); AI settings start
from their defaults.

Create the owner account **once** with the bootstrap command. It creates the internal `SYSTEM` tenant (if
missing) and the first super admin with the owner flag — normally `SA-0001`, every permission. It never
deletes anything, is safe to run twice (the same owner → "already exists", exit 0) and refuses when a
different owner exists (exit 2). Every run is in the audit log (severity CRITICAL).

```bash
C="docker compose -f docker/docker-compose.yml -f docker/docker-compose.prod.yml --env-file .env"

# A) An SMS provider is connected: the owner sets the password with the first-login SMS code.
$C run --rm api node dist/scripts/bootstrap-owner.js \
  --first-name Abdul --last-name Qadir --phone 03001234567 --email owner@acadivo.pk

# B) No SMS provider yet: a one-time temporary password is printed ONCE (store it in your password manager
#    for the next few minutes only). The first sign-in on the website asks for a new password at once —
#    a temporary password can never open a session.
$C run --rm api node dist/scripts/bootstrap-owner.js \
  --first-name Abdul --last-name Qadir --phone 03001234567 --email owner@acadivo.pk --temp-password
```

Without Docker: `cd packages/api && npm run bootstrap:owner -- <the same flags>`. `--dry-run` checks the
input and changes nothing; `--help` lists the options (they can also come from `OWNER_FIRST_NAME`,
`OWNER_LAST_NAME`, `OWNER_PHONE`, `OWNER_EMAIL`, `OWNER_TEMP_PASSWORD=true`). The phone must be a Pakistani
mobile number (`03…` or `+92…`); it receives the first-login and password-reset codes. On a production
server with `SMS_PROVIDER=mock`, mode A is refused (the code could never arrive) — use B.

Then: open the website → **"First time here? Set your password"** → `SA-0001` → the SMS code (A), or sign
in with `SA-0001` and the temporary password (B) → choose a strong password → **Profile → Two-step
verification** on.

**C) No shell at all** (Render free plan and similar hosts): set `OWNER_FIRST_NAME`, `OWNER_LAST_NAME`,
`OWNER_PHONE` and a generated `OWNER_INITIAL_PASSWORD` (20+ characters) in the environment. When
`OWNER_PHONE` and `OWNER_INITIAL_PASSWORD` are both set, the API creates the owner itself at start-up
with that value as the one-time password — same guarantees as B (stored only as a hash, must be changed
at the first sign-in, never opens a session), and it is never printed. An existing owner means "nothing
changed"; a wrong value is logged without personal data and does not stop the service. Delete
`OWNER_INITIAL_PASSWORD` after the first sign-in. The command line tool reads the same variable
(never a flag). Details: [Render + Supabase → The owner account](#3-the-owner-account).

### The owner's login name

Set `OWNER_LOGIN_NAME` (e.g. `AQSandhu`) and restart: the API gives the owner that name instead of the
generated `SA-0001`. It signs in in any letter case, is shown everywhere the ID was, and **the old ID no
longer signs in** (the phone number and email still do). Password, two-step verification and open sessions
stay as they are; the change is in the audit log. To change the name again, change the variable and restart;
removing the variable keeps the name. A bad or taken name is logged (`[owner] The login name was NOT changed: …`)
and changes nothing. Only the owner can have one: everybody else keeps the generated ID.

More super admins: Super admin → **Super admin team** (they get `SA-0002`, … and only the permissions you tick).
The old SQL recipe is no longer needed.

## Demo / staging server

A separate server (own database!) with demo data for sales and training: `NODE_ENV=production`,
`ALLOW_MOCK_PAYMENTS=true`, `ALLOW_MOCK_AI=true` (or real AI keys), `SEED_PASSWORD=<something not public>`,
then once:

```bash
docker compose -f docker/docker-compose.yml -f docker/docker-compose.prod.yml --env-file .env \
  run --rm -e SEED_PASSWORD=… api node dist/prisma/seed.js --force-demo
```

The seed refuses a database that holds any institution other than the demo ones (`SYSTEM`, `LHR001`,
`KHI001`), so it cannot wipe a real server even with the flag. Running it again resets the demo data.

## Migrations

- Development: edit `schema.prisma`, then `npx prisma migrate dev --name <change>`; commit the new
  folder in `prisma/migrations`.
- Production: `npx prisma migrate deploy` on every release, before the new API version takes traffic
  (the Docker entrypoint does it). Never use `db push` or `migrate reset` against production.
- Migrations so far: `20261222000000_init` (baseline), `20261222120000_auth_hardening`,
  `20261223130000_phase2_ai_billing` (AI + billing, live classes, PTM, library, canteen, transport, alumni,
  roles `DRIVER` and `ALUMNI`), `20261223180000_manual_billing_grants` (offline payment reference / method /
  note on plan payments, for manual grants). A database created earlier with `db push` can be baselined with
  `npx prisma migrate resolve --applied <migration>`.

## Seed (development and demo only)

`npm run db:seed` (packages/api; in the image `node dist/prisma/seed.js`) **deletes all data** and creates:
plans, the `SYSTEM` tenant with super admin `SA-0001`, two demo institutes — `LHR001` school in Lahore on the
**Standard** plan (paid by bank transfer, recorded as an offline payment) and `KHI001` college in Karachi on
**Free** — with principal, administration, teachers, classes, timetable, students, parents, 30 days of
attendance, homework, exams, published results, fees, notices, messages, Q&A, notifications and two ads.
Phase 2 data in each institute: a van driver (`DRV-…`) with a vehicle, route, stops, six riders and
yesterday's trip; three alumni (`ALM-…`, former students) with directory profiles, a reunion event, a job
post, an RSVP, a comment and a mentorship request; library books, copies, loans (one overdue) and a hold
(a teacher has the librarian duty); canteen items, the next school day's menu, wallets with top-ups and two
orders; a parent-teacher meeting day with six slots and one booking; and — on `LHR001` only, because online
classes are a premium feature — three upcoming live classes. The first `LHR001` student has the Student AI
plan (paid by JazzCash, recorded offline). Every account's password is `Acadivo@123` (or `SEED_PASSWORD`);
the seed prints every demo ID at the end. With `NODE_ENV=production` it needs `--force-demo` (see above).

## HTTPS

- Terminate TLS at nginx with Let's Encrypt (above), or at a cloud load balancer / Cloudflare
  (then set `TRUST_PROXY` to the number of proxies).
- Redirect HTTP → HTTPS (done in `docker/nginx/site-https.conf.template`), HSTS, TLS 1.2+.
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
4. Test a restore every month on a spare database (libpq does not know Prisma's `?schema=public`, so cut it off):
   `pg_restore --clean --if-exists --no-owner --exit-on-error --dbname "${DATABASE_URL%%\?*}" acadivo_<date>.dump`.
   The "System check" workflow does exactly this on demo data (`scripts/ci/check-restart-and-backup.sh`).
5. Files: with `STORAGE_DRIVER=local` back up `UPLOAD_DIR` and `REPORT_STORAGE_DIR` (the Docker volumes
   `api_uploads`, `api_reports`); with S3 turn on bucket versioning / replication.

## Monitoring

- Uptime: an external check (UptimeRobot, Better Stack …) on `https://<domain>/api/v1/health/live`
  every minute, plus the website `/`.
- Readiness / details: `/api/v1/health/db`, `/api/v1/health/redis`, `/api/v1/health/deep`
  (`Authorization: Bearer HEALTH_TOKEN` in production).
- Metrics: `docker-compose.prod.yml` runs Prometheus, Grafana, Loki/Promtail and exporters; Prometheus
  scrapes `/api/v1/metrics` with `METRICS_TOKEN`, read from `secrets/metrics_token` (`METRICS_TOKEN_FILE`;
  see production step 3; keep it equal to `METRICS_TOKEN`). Keep Grafana off the public internet: it
  listens on `127.0.0.1:3001` only, open it through an SSH tunnel (`ssh -L 3001:127.0.0.1:3001 server`,
  then `http://localhost:3001`, user `admin`, password `GRAFANA_ADMIN_PASSWORD`).
- What is measured (Prometheus jobs in `monitoring/prometheus.yml`):

  | Job | Source | Metrics |
  |---|---|---|
  | `acadivo-api` | every API replica | `acadivo_http_requests_total`, `acadivo_http_request_duration_seconds`, `acadivo_socket_connections_active`, `acadivo_redis_connected`, `acadivo_active_connections`, Node.js `acadivo_nodejs_*` / `acadivo_process_*` |
  | `website` | blackbox-exporter opens `http://nginx/nginx-health`, `https://nginx/nginx-health`, `http://web:3000/login` | `probe_success`, `probe_ssl_earliest_cert_expiry` |
  | `postgres-exporter`, `redis-exporter`, `node-exporter`, `loki` | database, Redis, the server, the log store | `pg_*`, `redis_*`, `node_*`, `loki_*` |

  Realtime (Socket.io) runs inside the API, so there is no separate socket job. The `route` label is the
  route pattern (`/api/v1/students/:id`); requests that match no route are counted as `unmatched`.
- Dashboards (Grafana → Dashboards → Acadivo, files in `monitoring/grafana/dashboards/`): System Overview,
  API Performance, Socket Real-time, Logs & Security. Logs come from every container through
  Promtail → Loki with the labels `service` (compose service: `api`, `web`, `nginx`, `postgres` …),
  `container` and `logstream`; they are kept 30 days. Example: `{service="api"} |= "error"`.
- Alerts: `monitoring/alert_rules.yml` (API down / replica down / restarting / errors / slow / lost Redis,
  website down, certificate expiring, database, Redis, memory, CPU, disk, monitoring target down, log
  spike). There is **no Alertmanager yet**, so alerts are shown, not sent: Grafana → Alerting → Alert
  rules, the "Alerts firing" panel, or Prometheus `/alerts`. To receive e-mail / Slack notices, add a
  `prom/alertmanager` service and uncomment the `alerting:` block in `monitoring/prometheus.yml`. Until
  then keep the external uptime check above: it is the only thing that tells you when the whole server
  is off. During the HTTP-only bootstrap (`NGINX_MODE=http`) `WebsiteDown` fires for
  `https://nginx/nginx-health` until the first certificate is installed.
- After changing a rule, test it:
  `docker run --rm -v "$PWD/monitoring:/m:ro" --entrypoint promtool prom/prometheus:v2.50.0 test rules /m/alert_rules.test.yml`,
  then `docker compose … restart prometheus`.
- Logs: `docker compose logs -f api`; the audit log is in Super admin → Audit log.
- Watch the AI cost in Super admin → AI & pricing → Usage by school.

## Scaling

- **API**: stateless; run several instances behind the load balancer. Set `REDIS_URL` so that
  - realtime emits (messages, notifications, van positions) reach sockets on every instance (`@socket.io/redis-adapter`),
  - presence, OTP state, token blacklist and rate-limit/job locks are shared,
  - cron jobs run once (Redis lock) even though every instance schedules them.
- **Realtime**: Socket.io needs **sticky sessions** when clients fall back to HTTP long-polling
  (nginx `ip_hash` — already in `docker/nginx/nginx.conf.template`). Extra realtime-only nodes:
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
