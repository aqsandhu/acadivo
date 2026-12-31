# Acadivo API

The complete, always-current reference is the OpenAPI 3.1 spec **[`docs/openapi.yaml`](./openapi.yaml)**
(over 400 operations at the time of writing). It is generated from the code, so it
lists exactly the routes the server mounts, the roles allowed on each (`x-roles`), the
super-admin permission needed (`x-permissions`), and the request bodies / query parameters taken
from the Zod schemas the routes validate with.

- **Browse it live**: start the API (`npm run dev` in `packages/api`) and open
  <http://localhost:5000/api/docs> (Swagger UI). Click **Authorize** and paste an access token.
  Raw spec: `/api/docs/openapi.json`, `/api/docs/openapi.yaml`.
  Swagger UI is mounted when `NODE_ENV !== "production"`, or in production when `API_DOCS_ENABLED=true`.
- **Regenerate** after changing a route or a validator: `cd packages/api && npm run docs:openapi`.
- **Drift guard**: `tests/docs/openapi.test.ts` fails if a mounted route, its method or its roles
  are missing from the spec, or if the spec lists a route that no longer exists.

## Basics

| | |
|---|---|
| Base URL | `https://<api-host>/api/v1` (local: `http://localhost:5000/api/v1`) |
| Format | JSON (`Content-Type: application/json`); uploads are `multipart/form-data` |
| Auth | `Authorization: Bearer <accessToken>` |
| Time zone | dates are ISO-8601 UTC; "today" is computed in `SCHOOL_TIMEZONE` (Asia/Karachi) |
| Money | PKR decimals serialised as strings (`"2500.00"`) |
| Realtime | Socket.io on the API origin, path `/socket.io`, `auth: { token }` |

### Response envelope

```json
{ "success": true, "message": "Success", "data": { }, "meta": { "page": 1, "limit": 20, "total": 135, "totalPages": 7 } }
```

`meta` is present on paginated lists (endpoints that accept `page` and `limit`; `limit` ≤ 100).

### Errors

```json
{ "success": false, "message": "Validation failed",
  "error": { "code": "VALIDATION_ERROR", "details": { "password": ["Password must be at least 8 characters"] } } }
```

| HTTP | Typical `error.code` |
|---|---|
| 400 | `VALIDATION_ERROR`, `INVALID_QUERY`, `INVALID_PARAMS`, `INVALID_JSON`, `UPLOAD_ERROR` |
| 402 | `FEATURE_NOT_IN_PLAN` (premium feature, e.g. online classes or teacher AI, on a Free institution), `STUDENT_AI_NOT_SUBSCRIBED` |
| 401 | `AUTH_NO_TOKEN`, `TOKEN_EXPIRED`, `AUTH_INVALID_TOKEN`, `AUTH_TOKEN_REVOKED`, `AUTH_PASSWORD_CHANGED`, `INVALID_CREDENTIALS` |
| 403 | `RBAC_FORBIDDEN`, `TENANT_SUSPENDED`, `SA_PERMISSION_DENIED`, `SA_OWNER_ONLY`, ownership refusals |
| 404 | `NOT_FOUND` (also for records of another school) |
| 409 | `DUPLICATE`, `RELATION_CONFLICT`, `MULTIPLE_ACCOUNTS`, module rules (e.g. `PTM_SLOT_TAKEN`, `PTM_CUTOFF_PASSED`, `ORDERING_CLOSED`) |
| 413 | `PAYLOAD_TOO_LARGE` |
| 422 | `AI_CONTENT_BLOCKED` (`details.category`) |
| 429 | `RATE_LIMITED` (see `RateLimit-*` headers), `TOO_MANY_ATTEMPTS` (sign-in back-off, `details.retryAfterSeconds`), `AI_QUOTA_EXCEEDED` (`details.resetsAt`), `AI_RATE_LIMITED` |
| 501 | `GATEWAY_NOT_CONFIGURED` (online payment not set up on this server) |
| 500/503 | `INTERNAL_ERROR`, `DATABASE_UNAVAILABLE` (details are logged, never returned), `AI_PROVIDER_UNAVAILABLE` (`details.reason`) |

## Authentication flow

```text
POST /api/v1/auth/login            { "identifier": "TCH-LHR001-0001", "password": "…" }
  → { user, tokens: { accessToken, refreshToken }, requires2FA: false }
  → or { requires2FA: true, twoFactorToken } → POST /api/v1/auth/2fa/verify { twoFactorToken, code }

POST /api/v1/auth/refresh          { "refreshToken": "…" }   (rotating; reuse revokes the session family)
POST /api/v1/auth/logout           { "refreshToken": "…" }

First login (account has no password yet — every new account, parents included):
POST /api/v1/auth/first-login/request-otp    { "identifier": "PRT-LHR001-0001" }  → SMS to the phone on record
POST /api/v1/auth/first-login/set-password   { "identifier", "code", "newPassword" } → signed in

Forgot password:
POST /api/v1/auth/forgot-password  { "identifier" }   → SMS code (or email link)
POST /api/v1/auth/reset-password   { "identifier", "code", "newPassword" } | { "token", "newPassword" }
```

`identifier` accepts the login ID (preferred), email or phone. Passwords: at least 8 characters
with a letter and a number. Access tokens last 15 minutes by default, refresh tokens 7 days.

**Web clients** do not keep the refresh token: every token-issuing response also sets the HttpOnly
cookie `acadivo_rt` (`SameSite=Lax`, `Path=/api/v1/auth`), and the website restores its session with
`POST /auth/refresh` with an empty body, `credentials: "include"` and the header
`X-Requested-With: acadivo-web`, from an origin in `WEB_URL` / `CORS_ORIGINS` (otherwise
`403 CSRF_CHECK_FAILED`). The website and the API must therefore be on the same site — see
[DEPLOYMENT.md](./DEPLOYMENT.md#domains-cors-and-the-web-session-cookie) and `packages/api/README.md`.

**Temporary passwords** (set by an administrator) never open a session: login answers
`403 PASSWORD_SETUP_REQUIRED` with `error.details = { reason: "TEMPORARY_PASSWORD", setupToken }`; finish
with `POST /auth/first-login/set-password { identifier, setupToken, newPassword }`.

## Roles and scope

`x-roles` in the spec lists who may call an operation. Beyond the role check, every query is
limited to the caller's school, and:

| Role | Sees |
|---|---|
| `SUPER_ADMIN` | everything, across schools; sub-admins only what their permissions allow (`SCHOOLS_MANAGE`, `SUBSCRIPTIONS_MANAGE`, `ANALYTICS_VIEW`, `ANNOUNCEMENTS_SEND`, `ADS_MANAGE`, `USERS_DATA_VIEW`, `SUPER_ADMINS_MANAGE`, `AUDIT_VIEW`) |
| `PRINCIPAL` | the whole school; may also use the `/school-admin` endpoints |
| `ADMIN` | school/college administration: the whole school |
| `TEACHER` | classes/sections they teach (subject assignment, class-teacher, or timetable) |
| `STUDENT` | only themselves |
| `PARENT` | only children linked to their account |
| `DRIVER` | only their own vehicle, its route, stops and riders' first names, and their own trips (`/transport/driver/*`) |
| `ALUMNI` | the alumni network of their institution (`/alumni`) and their own account |
| `CASHIER` | their school's cash desk: `/cash` (own drawer, wallets, fines) and the collecting side of `/fee`; cannot change what is owed |
| `SUPER_CASHIER` | the platform's plan sales (`/cash/plans/*`) and their own drawer; never a school's fees, people or drawers |

## Endpoint groups

| Group (tag) | Base path | What it covers |
|---|---|---|
| Auth | `/auth` | login, refresh, logout, first-login OTP, reset, 2FA, sessions, profile |
| Me | `/users/me` | own profile, language/theme/sound preferences |
| Notifications | `/notifications` | history, unread count, mark read, FCM device tokens, per-category preferences |
| Super Admin | `/super-admin` | schools (onboard, edit, suspend, delete/restore, school accounts), plans, subscriptions, analytics, users directory, broadcasts (in-app/push/SMS/email), ads, sub-admins + permissions, audit log, settings |
| Principal | `/principal` | dashboard, people directories, broadcasts + preview + sent history, direct and bulk messages, noticeboard, attendance/academic reports, fee defaulters + reminders, teacher activity, report requests |
| School Administration | `/school-admin` | accounts for teachers/staff/students/parents (IDs auto-generated, parent auto-created), activate/deactivate/reset/unlock, classes, sections, subjects, teacher assignments, noticeboard, notifications, fee notices, reports, settings |
| Teacher | `/teacher` | dashboard, classes, students, timetable, pending grading, notify class students/parents |
| Student | `/student` | dashboard, profile, timetable, attendance, homework, results, marks, fees, teachers |
| Parent | `/parent` | children and, per child: timetable, attendance, homework, results, marks, fees, teachers, reports, report request |
| Attendance | `/attendance` | class sheet, mark/bulk, history, monthly summary, 3-day absence alerts |
| Homework | `/homework` | create (with attachments), submit, submissions, grade, late flag |
| Exams / Marks / Results | `/exams`, `/marks`, `/result` | exams, marks entry, grading schemes, compile/publish results, rankings, report card PDF |
| Progress Reports | `/report` | parent request → teacher prefill/complete/reject → PDF; teacher-initiated progress reports |
| Q&A | `/qa` | student questions, teacher answers, share with class, class feed |
| Communication | `/communication` | contacts, conversations, messages with read receipts, unread count, announcements, notify |
| Timetable | `/timetable` | entries, bulk, clash check; changes notify teachers and students |
| Fees | `/fee` | structures, records, generate monthly records, installments, discounts (incl. sibling), payments, receipts (PDF), online payment (JazzCash/EasyPaisa via gateway), defaulters, reminders |
| Cash office | `/cash` | cash drawers (open, count, close, confirm), petty cash and bank deposits, day book, taking back a receipt (ask, approve, reject), cashier accounts, wallet top-ups and library fines at the counter, plan sales by the platform — see [CASH_OFFICE_CONTRACT.md](./CASH_OFFICE_CONTRACT.md) |
| Advertisements | `/advertisement` | user feed (Offers page), impression/view/click; admin CRUD + publish (also under `/super-admin/advertisements`) |
| Billing | `/billing` | plans, entitlements, institution subscription + checkout + cancel, student AI plan + checkout, payment confirm (mock) — see [AI_AND_BILLING_CONTRACT.md](./AI_AND_BILLING_CONTRACT.md) |
| AI | `/ai` | teacher draft (`generate` / `refine`), student verify, verification history; super-admin settings and usage under `/super-admin/ai` |
| Online classes | `/live-classes` | list/overview, schedule (weekly series), update, cancel, end, join (returns the join link inside the window), attendance (premium `ONLINE_CLASSES`) |
| Parent-teacher meetings | `/ptm` | PTM days (events), slots, the child's teachers, bookings (book, cancel, reschedule, notes/outcome, join) |
| Library | `/library` | settings, librarians, books + copies, import, loans (issue/return/renew/lost/fine), holds, my books, children, reports, reminders |
| Canteen | `/canteen` | settings, managers, items, menu per date, wallets (limit, staff top-up, online top-up + confirm), orders (place, cancel, status, bulk), prep list, reports |
| Transport | `/transport` | family view (`/my`, history), driver (`/driver/me`, trips: start, location, rider mark, delay, end), drivers, vehicles, routes + stops, assignments, live fleet, trips, van attendance |
| Alumni | `/alumni` | own profile, directory, batches, mentors, members (graduate / revert), posts (events, news, jobs, moderation, comments, RSVP), mentorship requests |
| Uploads | `/upload` | image / document / any file / multiple (max 5) |
| Import / Export | `/import`, `/export` | CSV/XLSX templates and bulk import; CSV exports |
| Health / Metrics | `/health`, `/metrics` | probes; Prometheus |

Older paths kept for older app builds are marked `deprecated: true` in the spec (for example
`/auth/verify-2fa`, `/timetable/timetable`, `/marks/marks`, `/user/preferences`).

## Realtime events

| Event | Direction | Payload |
|---|---|---|
| `session:ready` | server → client | user id, role, school after the handshake |
| `auth:expired` / `auth:refresh` | both | refresh the access token on a live socket |
| `message:new` | server → client | the new message |
| `message:read` | both | client sends `{ messageIds }`; server tells the sender who read |
| `message:deleted` | server → client | `{ messageId, conversationId? }` |
| `notification:new` | server → client | the notification row |
| `notification:read` | server → client | ids read on another device + unread count |
| `announcement:new` | server → client | new notice |
| `typing` | both | client sends `{ to, isTyping, conversationId? }`; only between users allowed to chat |
| `presence`, `presence:subscribe/unsubscribe/query` | both | online / last seen |
| `transport:subscribe` / `transport:unsubscribe` | client → server | `{ vehicleId }`; allowed for the school's staff, the vehicle's driver and families on its route |
| `transport:location` | server → client | live position of a van on an active trip |
| `transport:trip` | server → client | trip started / ended / delayed |
| `transport:rider` | server → client | a child boarded / was dropped / absent (to that child's family and staff) |

Names are defined once in `packages/shared/src/constants/socketEvents.ts`.
