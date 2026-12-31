# Acadivo architecture

Acadivo is one multi-tenant platform for every school, college and university in Pakistan.
One API, one website and one mobile app serve all institutes; each institute is a **tenant**
and sees only its own data. This page describes the system as it is in the code today
(rebuilt 2026-12-22; wave 4 — AI, billing and Phase 2 modules — 2026-12-23).

## System overview

```mermaid
flowchart LR
  subgraph Clients
    WEB["Website<br/>Next.js 16 (apps/web)<br/>English + Urdu RTL, dark mode"]
    MOB["Mobile app<br/>Flutter (apps/mobile)<br/>Android + iOS, offline cache,<br/>driver GPS (foreground service)"]
  end

  subgraph API["API process (packages/api)"]
    REST["Express REST<br/>/api/v1/*"]
    RT["Socket.io realtime<br/>(src/realtime)"]
    CRON["node-cron jobs<br/>(src/jobs)"]
    NOTIF["notification.service<br/>history + realtime + push + SMS/email"]
    DOCS["Swagger UI<br/>/api/docs (non-production)"]
  end

  PG[("PostgreSQL 16<br/>Prisma ORM")]
  RD[("Redis (optional)<br/>socket adapter, presence,<br/>OTP/blacklist, job locks")]

  subgraph Providers["Providers (env-selected, mock by default)"]
    FCM["Firebase Cloud Messaging"]
    SMS["SMS: Jazz / Zong / Telenor / Twilio"]
    MAIL["Email: SMTP / SendGrid"]
    STORE["Files: local disk or S3-compatible<br/>(Cloudinary for public assets)"]
    PAY["Payments: gateway interface<br/>(mock today; off in production)"]
    AI["AI: DeepSeek / Anthropic / OpenAI /<br/>OpenRouter / Groq / Gemini / custom<br/>(mock by default)"]
  end

  JITSI["Jitsi Meet<br/>(live classes, online PTMs)"]
  TILES["Map tiles<br/>(OpenStreetMap by default)"]

  WEB -- "HTTPS JSON + JWT" --> REST
  MOB -- "HTTPS JSON + JWT" --> REST
  WEB <-- "WSS /socket.io" --> RT
  MOB <-- "WSS /socket.io" --> RT
  REST --> PG
  CRON --> PG
  REST --> NOTIF
  CRON --> NOTIF
  NOTIF --> RT
  NOTIF --> FCM
  NOTIF --> SMS
  NOTIF --> MAIL
  REST --> STORE
  REST --> PAY
  REST --> AI
  WEB -. "embedded room" .-> JITSI
  MOB -. "join link" .-> JITSI
  WEB -.-> TILES
  MOB -.-> TILES
  RT <--> RD
  REST <--> RD
  FCM -. push .-> MOB
```

## Repository layout

| Path | What it is |
|---|---|
| `packages/api` | Express + Prisma REST API, embedded Socket.io realtime, cron jobs, Swagger UI. Entry `src/index.ts`, app `src/app.ts`. |
| `packages/api/prisma` | `schema.prisma` (data model) and `seed.ts` (demo data). |
| `packages/shared` | Types and constants shared by API and web: roles, socket event names (`src/constants/socketEvents.ts`). |
| `packages/socket` | Optional extra realtime-only node (reuses the API's realtime module; needs Redis). Not needed for one server. |
| `apps/web` | Next.js 14 website (App Router, Tailwind, Radix UI, axios). One area per role. |
| `apps/mobile` | Flutter app (Riverpod, go_router, dio, Hive cache, FCM). |
| `docker/` | Dockerfiles, docker-compose (dev + prod), nginx config. |
| `infrastructure/` | Terraform + Kubernetes manifests (starting point, review before use). |
| `monitoring/` | Prometheus / Grafana config for `/api/v1/metrics`. |
| `docs/` | This documentation, `openapi.yaml`, user guides. |

## Request lifecycle (REST)

`src/app.ts` builds the Express app in this order:

1. **helmet** security headers (strict CSP, no framing, no referrer), **CORS** (`WEB_URL` + `CORS_ORIGINS`;
   mobile apps send no Origin and are allowed), **HTTPS enforcement** in production.
2. Logging (morgan), compression, Prometheus metrics, JSON body (1 MB limit), input sanitising,
   global rate limit (`RATE_LIMIT_MAX` per IP per window).
3. Public: `/health`, `/`, `/uploads/*` (locally stored files; documents always download).
4. Audit trail: every successful state-changing `/api/v1` request is written to `AuditLog`.
5. Routers. Each role area is mounted with `authMiddleware` → `tenantGuard()` → `authorize(role…)`,
   and the module router checks the role again (defence in depth):

   | Mount | Roles |
   |---|---|
   | `/api/v1/auth` | public + signed-in (own rate limits for login/OTP) |
   | `/api/v1/super-admin` | SUPER_ADMIN (+ granular permission per route) |
   | `/api/v1/principal` | PRINCIPAL |
   | `/api/v1/school-admin` | ADMIN, PRINCIPAL |
   | `/api/v1/teacher`, `/student`, `/parent` | that role only |
   | `/api/v1/attendance`, `/homework`, `/marks`, `/exams`, `/timetable`, `/result`, `/report`, `/fee`, `/qa`, `/communication`, `/advertisement` | shared modules; role per route |
   | `/api/v1/live-classes` | school roles; premium feature `ONLINE_CLASSES` (402 without it) |
   | `/api/v1/ptm`, `/library`, `/canteen` | school roles; role per route (library desk / canteen counter also for teachers given the LIBRARIAN / CANTEEN_MANAGER duty) |
   | `/api/v1/transport` | staff, PARENT/STUDENT (own van), **DRIVER** (`/transport/driver/*`) |
   | `/api/v1/alumni` | staff, **ALUMNI**, STUDENT (mentors, jobs, mentorship requests) |
   | `/api/v1/billing` | SUPER_ADMIN, PRINCIPAL, ADMIN, TEACHER, STUDENT, PARENT (plans, entitlements, checkout) |
   | `/api/v1/ai` | TEACHER (draft), STUDENT (verify), PARENT/TEACHER (history) |
   | `/api/v1/cash` | **CASHIER**, **SUPER_CASHIER**, PRINCIPAL, ADMIN, SUPER_ADMIN; role per route, always the caller's own tenant (`?tenantId=` is ignored); `/cash/plans/*` only for the platform's two roles |
   | `/api/v1/upload` | the six core roles |
   | `/api/v1/notifications`, `/users` | any signed-in user (DRIVER, ALUMNI and the cashiers included) |
   | `/api/v1/export`, `/import` | ADMIN, PRINCIPAL, SUPER_ADMIN |

6. Validation: `validate(zodSchema, "body" | "query" | "params")` → 400 with per-field details.
7. Controllers call services; services query Prisma **always filtered by `tenantId`** and apply
   ownership rules (student = self, parent = linked children, teacher = assigned classes).
8. Responses: `{ success, message, data, meta? }`; errors: `{ success:false, message, error:{ code, details? } }`.
9. `/api/docs` (Swagger UI) outside production, then 404 and the global error handler.

The full endpoint list with roles is in [`openapi.yaml`](./openapi.yaml) (see [API.md](./API.md)).

## Authentication and identity

- **Roles** (`UserRole`): SUPER_ADMIN, PRINCIPAL, ADMIN, TEACHER, STUDENT, PARENT, plus four narrow roles:
  **DRIVER** (school van driver: transport driver endpoints, notifications, own account), **ALUMNI**
  (former student: alumni network, notifications, own account), **CASHIER** (one school's cash desk) and
  **SUPER_CASHIER** (the platform's plan sales). Narrow roles get nothing else.
- **Login ID**: `ROLE-SCHOOLCODE-NNNN` (`PRN`, `ADM`, `TCH`, `STD`, `PRT`, `DRV`, `ALM`, `CSH`), super admins `SA-0001`, super cashiers `SC-0001`;
  the platform owner may have a chosen name instead (`OWNER_LOGIN_NAME`). Any letter case signs in.
  A student moved to alumni keeps the number (`STD-LHR001-0123` → `ALM-LHR001-0123`); the old ID still signs in.
  A parent's ID is the child's student ID with `STD` → `PRT`; brothers and sisters share one parent account.
  IDs are generated in `src/utils/idGenerator.ts` from a per-school counter (`IdCounter`).
- **First login**: accounts are created without a password. The user enters their ID, gets a
  6-digit SMS code on the phone the school recorded (5-minute expiry, 5 tries, 60 s resend cooldown)
  and sets a password (≥ 8 characters with a letter and a number).
- **Tokens**: short-lived JWT access token (default 15 min) + rotating refresh token stored hashed in
  `RefreshToken` with reuse detection (a reused token revokes the whole family). Logout blacklists
  the access token. `authMiddleware` re-reads the user on every request, so deactivation, role
  changes, password changes and school suspension take effect immediately.
- **2FA** (optional): TOTP authenticator app + recovery codes (`/auth/2fa/*`).
- **Wrong passwords** never lock an account outright: after 5 failures for one ID from one network,
  that network waits 1, 2, 4, 8, then 15 minutes per further failure (`429 TOO_MANY_ATTEMPTS`); 20
  failures in an hour across networks → only networks that signed in to that account in the last 30 days
  are accepted for the rest of the hour. "Forgot password" always works; an admin "unlock" clears it.
  Limits are per account + IP because Pakistani mobile carriers put many users behind one IP.
- **Temporary passwords** set by an administrator cannot open a session: login answers
  `403 PASSWORD_SETUP_REQUIRED` with a `setupToken`, and the user must choose their own password.
- **Encryption at rest** of sensitive fields (CNIC/B-Form, 2FA secrets) with AES-256-GCM using
  `ENCRYPTION_KEY`; CNIC lookups use a keyed hash.

## Multi-tenancy

Single PostgreSQL database, shared schema, **row-level isolation by `tenantId`** on every tenant
table (see [DATABASE.md](./DATABASE.md#tenant-isolation)). Isolation is enforced in three layers:
the token's tenant (`req.user.tenantId`), `tenantGuard` (rejects any request naming another tenant),
and explicit `tenantId` filters in every query. Background jobs loop over active schools and run
inside `runWithTenant()`, which scopes Prisma queries automatically. Super admins live in an internal
`SYSTEM` tenant and may act across tenants.

## Realtime

Socket.io is embedded in the API process (`src/realtime`), same origin, path `/socket.io`.

- Handshake auth with the access token (`auth: { token }`); the server emits `auth:expired` when the
  token expires and accepts `auth:refresh` with a new one.
- Each socket joins rooms for its user, school and role, so notifications and messages reach every
  device of a user.
- Events (constants in `packages/shared/src/constants/socketEvents.ts`, also mirrored in the mobile
  `shared_contract.dart`): `session:ready`, `message:new`, `message:read`, `message:deleted`,
  `notification:new`, `notification:read`, `announcement:new`, `typing`, `presence`
  (+ `presence:subscribe/unsubscribe/query`), and for van tracking `transport:subscribe` /
  `transport:unsubscribe` (C→S, per vehicle, only staff, the vehicle's driver and families on its route),
  `transport:location`, `transport:trip`, `transport:rider` (S→C).
- Messages are created through REST (`POST /api/v1/communication/messages`); realtime only delivers.
- **Scaling**: with `REDIS_URL` set, the `@socket.io/redis-adapter` fans emits out to every API
  instance and presence is stored in Redis, so several API containers (or extra `packages/socket`
  nodes) can run behind a load balancer. Without Redis everything still works on a single instance.

## Notifications pipeline

`services/notification.service.ts` is the single entry point (`notify()`):

1. resolves the audience (users, roles, classes/sections, parents of students, whole school);
2. saves a `Notification` row per recipient (history, read state); principal and super-admin
   broadcasts also write a `BroadcastLog` row (who sent what to how many);
3. emits `notification:new` over realtime;
4. sends push through the push provider (FCM, skipped per user preference / muted categories;
   Android channels `acadivo_default` and `acadivo_silent`);
5. optionally sends SMS and email (super-admin broadcasts and selected alerts).

Providers are chosen by environment variable and default to **mock** (logged to the console), so the
whole flow runs without any paid account: `PUSH_PROVIDER`, `SMS_PROVIDER`, `EMAIL_PROVIDER`,
`PAYMENT_GATEWAY`, `AI_PROVIDER_MODE`; files go to local disk unless `STORAGE_DRIVER=s3`. In production
the mock payment gateway and the mock AI are refused unless explicitly allowed (`ALLOW_MOCK_PAYMENTS`,
`ALLOW_MOCK_AI`), and the mock SMS provider masks codes in the log.

## Background jobs (`src/jobs/cron.jobs.ts`)

All times Asia/Karachi (`CRON_TIMEZONE` / `SCHOOL_TIMEZONE`). Each run takes a lock (Redis when
available) so several API instances never run the same job twice. Disabled with `CRON_ENABLED=false`
and under tests. Run one on demand: `npm run job -- <name>` in `packages/api`.

| Job | When | What |
|---|---|---|
| `fee-reminders` | 08:00 daily | due/overdue fee reminders to parents and students |
| `absence-alerts` | 18:30 daily | alert parents after 3 consecutive absent school days |
| `attendance-summary-current` | 23:30 daily | refresh this month's per-student summary |
| `attendance-summary-monthly` | 01:00 on the 1st | finalise last month and tell parents |
| `subscription-expiry` | 09:00 daily | warn principal/admin 7, 3 and 1 day before expiry |
| `subscriptions-expire` | 00:15 daily | mark ended subscriptions EXPIRED |
| `database-backup` | 02:00 daily | `pg_dump` into `BACKUP_DIR`, keep `BACKUP_RETENTION_DAYS` |
| `housekeeping` | 03:30 Sunday | remove dead device tokens |
| `ads-dispatch` | every 15 min | send the notification of ads whose start time arrived |
| `ads-expire` | hourly :05 | expire ads past their end date |
| `notices-archive` | hourly :10 | archive notices past their expiry |
| `live-class-reminders` | every minute | reminder `LIVE_CLASS_REMINDER_MINUTES` before a live class; close classes that ended |
| `ptm-reminders` | every 5 min | PTM reminders a day before and an hour before |
| `library-reminders` | 07:30 daily | due-soon and overdue library reminders |
| `transport-stale-trips` | every 10 min | close trips with no GPS update for `TRANSPORT_TRIP_STALE_MINUTES` |
| `transport-track-retention` | 03:40 daily | delete GPS points older than `TRANSPORT_TRACK_RETENTION_DAYS` |

## AI and billing (wave 4)

Owner's model: **normal use is free** for every institution and user; a fee applies only to AI and
premium features. Contract: [AI_AND_BILLING_CONTRACT.md](./AI_AND_BILLING_CONTRACT.md).

- **Tiers** FREE / BASIC / STANDARD / PREMIUM (`PlatformPlan`, prices in PKR, edited in Super admin →
  Plans). Paid tiers differ by the AI model: each tier maps to a provider + model + monthly request quota
  in the AI settings (`PlatformSetting` key `ai`, edited in Super admin → AI & pricing). Defaults: Basic =
  DeepSeek, Standard/Premium = Anthropic models.
- **Premium features** (configurable list): `AI_TEACHER`, `SMS`, `ONLINE_CLASSES`; `AI_STUDENT_VERIFY` is
  the student's own purchase. `modules/billing/entitlements.ts` → `hasFeature(tenantId, feature)` /
  `requireFeature(feature)` (402 `FEATURE_NOT_IN_PLAN`), cached `ENTITLEMENTS_CACHE_MS`. An expired paid
  tier counts as FREE. A tenant without `SMS` silently gets no SMS copies of notifications (auth codes are
  never gated).
- **Teacher AI** (`POST /ai/teacher/questions/:id/draft`, mode `generate` | `refine`) returns text only;
  the teacher edits and sends through Q&A with `aiAssisted: true` (badge). Usage is counted per
  institution per calendar month (`AiUsage`, scope TEACHER).
- **Student AI** (`POST /ai/student/questions/:id/verify`) needs a `StudentAiSubscription` (bought by the
  student or a parent; default Rs 199 a month, 20 checks a day on the plan's model then a cheaper fallback model, no monthly count). Verdict CORRECT / PARTIALLY_CORRECT / NEEDS_REVIEW;
  NEEDS_REVIEW privately notifies the teacher. Re-checking an unchanged answer is cached and free.
- **Providers** (`src/services/ai`): OpenAI-compatible and native adapters; keys only in env
  (`AI_PROVIDER_*_API_KEY`); timeout, retries and a circuit breaker per provider; per-user rate limit.
  `AI_PROVIDER_MODE=mock` answers deterministically; in production the mock is refused unless
  `ALLOW_MOCK_AI=true`. Prompts are PII-redacted before they are stored (`AiInteraction`); a moderation
  step blocks unsafe content (422 `AI_CONTENT_BLOCKED`) and self-harm raises an urgent private
  safeguarding notification to the teacher, class teacher and principal.
- **Payments for Acadivo itself** (`BillingPayment`) go through the same payment-gateway interface as
  school fees. Only the mock gateway exists; in production it is off unless `ALLOW_MOCK_PAYMENTS=true`
  (checkout answers 501 `GATEWAY_NOT_CONFIGURED`), so plans are set by the super admin until a real gateway
  is added.

## Phase 2 modules

| Module | Path | Highlights |
|---|---|---|
| Online classes | `modules/live-class` | premium `ONLINE_CLASSES`; teacher schedules for a section + subject (weekly series), Jitsi room (random name, optional JWT per room) or external https link; join window; automatic attendance on join (`LiveClassAttendance`, PRESENT/LATE), teacher corrections; recording link |
| Parent-teacher meetings | `modules/ptm` | free; school PTM days generate slots per teacher; teacher's own slots; one booking per slot and per child+teacher+PTM enforced by unique keys; cancel/reschedule cut-off; online meetings get a Jitsi room; notes optionally shared with the parent |
| Library | `modules/library` | catalogue + numbered copies (accession/barcode), CSV/XLSX import, issue/return/renew with per-role limits, fines (optionally charged to the fee record), holds queue, reminders, reports; LIBRARIAN duty (`StaffModuleGrant`) |
| Canteen | `modules/canteen` | menu (EN/UR names, days, stock), per-date menus, pre-orders before a cutoff, per-student wallet (staff top-ups, online top-up through the gateway, parent daily limit), order states, refunds, reports; CANTEEN_MANAGER duty |
| Transport | `modules/transport` | vehicles, DRIVER accounts (`Driver`), routes with ordered stops, one assignment per student; trips (PICKUP/DROP) with GPS positions, rider marks, delay reports, approach alerts; positions readable only while a trip is ACTIVE and only by staff + that route's families; track kept 30 days |
| Cash office | `modules/cash` | drawers with a ledger: every cash payment (fee, top-up, fine, plan) writes its `CashEntry` in the payment's own transaction; closing needs a count and a note for a difference; the office confirms; a wrong receipt is reversed (never deleted) after approval, which puts the fee back or takes the plan period back. One sale per school or student at a time (row lock). Contract: [CASH_OFFICE_CONTRACT.md](./CASH_OFFICE_CONTRACT.md) |
| Alumni | `modules/alumni` | STUDENT → ALUMNI switch (`AlumniProfile`, revertible), opt-in directory privacy per field, institution events/news with comments + RSVP, moderated job/internship posts, mentorship (student → school approval → mentor accepts/declines) |

## Advertisements

Super admins (with `ADS_MANAGE`) create ads with targeting by role, province, city, school type
and specific schools. Publishing sends a notification to the matching users; tapping it opens the
**Offers** page (web `/offers`, mobile Offers screen) which lists all active ads for that user.
Ads are never requested or shown on daily-work pages. Impressions and clicks are recorded
(`AdImpression`) for statistics.

## Files and PDFs

- Uploads (`/api/v1/upload/*`, multipart field `file`/`files`) are type- and size-checked and stored
  per tenant through the storage service (`src/services/storage`): local disk (`UPLOAD_DIR`) or any
  S3-compatible bucket (`STORAGE_DRIVER=s3`, bucket kept private). Files are **private by default**:
  every JSON response and realtime event re-signs file links (`<API_URL>/uploads/<key>?exp&sig`, valid
  `FILE_URL_TTL_SECONDS`), only for users of the owning school. Public assets (logos, ad banners) live
  under `uploads/public/` (Cloudinary or `S3_PUBLIC_URL` when configured).
- Progress-report PDFs, report cards and fee receipts are generated server-side with PDFKit
  (Urdu font bundled) and stored under `REPORT_STORAGE_DIR`; download endpoints check ownership.

## Web app (apps/web)

Next.js 16 App Router (React 19). `src/proxy.ts` (Next 16's name for middleware) sets a strict
per-request nonce Content-Security-Policy (`src/lib/security/csp.ts`, with the Jitsi host in `frame-src`
and the map-tile host in `img-src`) and, using the non-secret `acadivo_role` cookie only as a routing
hint, redirects signed-out users to `/login` and keeps each role in its own area (`/super-admin`,
`/principal`, `/admin`, `/teacher`, `/student`, `/parent`, `/driver`, `/alumni`); shared pages:
`/messages`, `/notices`, `/notifications`, `/offers`, `/profile`, and `/payments/mock/[ref]` (simulated
checkout, only where the mock gateway is allowed). Navigation per role: `src/components/layout/nav.ts`. All API paths live in
`src/lib/api/endpoints.ts`. Real access control is always the API's. English/Urdu (RTL) toggle and
dark mode in the header.

Web session: the access token lives in memory only (never localStorage/sessionStorage); the refresh
token is the API's HttpOnly `acadivo_rt` cookie (Path=/api/v1/auth, SameSite=Lax). On page load the
app calls `POST /auth/refresh` (credentials included, header `X-Requested-With: acadivo-web`) to
restore the session; refreshes are serialised across tabs with a Web Lock (the API revokes a session
when a rotated refresh token is reused), sign-out is broadcast to other tabs, and `401
AUTH_TOKEN_REVOKED` signs the tab out. Web and API should share a site (e.g. app.example.pk +
api.example.pk) so the SameSite=Lax cookie is sent.

## Mobile app (apps/mobile)

Flutter, one codebase for Android and iOS. Role-based home with feature tiles
(`lib/features/shell/features.dart`, all eight roles), offline cache of every screen and a write queue for
attendance and questions (`lib/core/repo.dart`), FCM push + local notifications with per-category sound
switches, Urdu (Noto Nastaliq) + English, dark mode, tokens in Keystore/Keychain. The driver's phone is the
only one that ever uses location (`lib/core/location.dart`: only during a trip, Android foreground service
with a visible notification, batches positions when offline). See [MOBILE.md](./MOBILE.md).

## Observability

- `/health`, `/api/v1/health`, `/api/v1/health/live|db|redis` for probes; `/api/v1/health/deep` (token in production).
- `/api/v1/metrics` Prometheus metrics (open outside production; `Authorization: Bearer METRICS_TOKEN` in production).
- Winston logs (`LOG_LEVEL`, files under `logs/`), audit log table, login history table.
