# @acadivo/api

Express + Prisma + PostgreSQL API for Acadivo. Base path `/api/v1`.

## Run locally

```bash
# from the repo root
PUPPETEER_SKIP_DOWNLOAD=1 npm install

cd packages/api
cp ../../.env.example .env        # then set DATABASE_URL and the JWT_* secrets
npx prisma migrate deploy         # create the schema (or: npm run db:push while developing)
npm run db:seed                   # demo data (WIPES the database first)
npm run dev                       # http://localhost:5000  →  GET /api/v1/health
```

Interactive API docs (Swagger UI): <http://localhost:5000/api/docs> — mounted outside production
(or with `API_DOCS_ENABLED=true`). The spec is [`docs/openapi.yaml`](../../docs/openapi.yaml), generated
from the router stack and the routes' Zod schemas.

Redis is optional. Without `REDIS_URL` (or when Redis is down) the API uses an in-memory
fallback and `/api/v1/health` reports `redis: disabled` / `down` while staying healthy.

| Command | What it does |
|---|---|
| `npm run dev` | API with reload (ts-node, transpile only) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Jest + Supertest against `acadivo_test` (schema synced automatically) |
| `npm run db:push` | Sync `schema.prisma` into the dev database and regenerate the client |
| `npm run db:migrate` | Create/apply a migration while developing |
| `npm run db:seed` | Reset and load the demo data |
| `npm run job -- <name>` | Run one background job now (`npm run job` lists them) |
| `npm run docs:openapi` | Regenerate `docs/openapi.yaml` from the code (run after adding/changing a route or validator) |

## Demo accounts (seed)

Password for every demo account: **`Acadivo@123`** (demo data only — change `SEED_PASSWORD` to use another).
Sign in with the ID; the list is also printed at the end of `npm run db:seed`.

| Role | Lahore school (LHR001) | Karachi college (KHI001) |
|---|---|---|
| Super admin | `SA-0001` (platform) | |
| Principal | `PRN-LHR001-0001` | `PRN-KHI001-0001` |
| Administration | `ADM-LHR001-0001` | `ADM-KHI001-0001` |
| Teacher | `TCH-LHR001-0001` … `0006` | `TCH-KHI001-0001` … `0006` |
| Student | `STD-LHR001-0001` … `0030` | `STD-KHI001-0001` … `0020` |
| Parent | `PRT-LHR001-0001` … | `PRT-KHI001-0001` … |

A parent's ID is the child's ID with `PRT` instead of `STD` (`STD-LHR001-0001` → `PRT-LHR001-0001`).
Siblings share one parent account, so a few `PRT` numbers do not exist (every 7th student is a sibling).
`STD-LHR001-0003` has been absent for the last three school days, so the parent `PRT-LHR001-0003`
has an attendance alert.

## Conventions

- Responses: `{ success, message, data, meta? }`; errors: `{ success:false, message, error:{ code, details? } }`.
- `authMiddleware` sets `req.user = { id, userId, role, tenantId, uniqueId }` from the database on every request.
- Notifications: `notify({ tenantId, recipientIds | audience, title, body, type, data, channels })`
  in `src/services/notification.service.ts` (history row + realtime `notification:new` + push; optional SMS/email).
- External providers (push, SMS, email, storage) sit behind interfaces with console/mock defaults —
  see the "API CORE" block in `/.env.example`.
- Background jobs: `src/jobs/cron.jobs.ts` (disabled under `NODE_ENV=test` or `CRON_ENABLED=false`).

## Web auth cookie

The mobile app keeps using the tokens in the JSON body. The web app keeps the refresh token out of
JavaScript's reach:

| | |
|---|---|
| Cookie | `acadivo_rt` = the refresh token |
| Flags | `HttpOnly; Secure` (production) `; SameSite=Lax; Path=/api/v1/auth; Max-Age=<refresh lifetime>` |
| Set by | every response that issues tokens: `POST /auth/login`, `/auth/2fa/verify`, `/auth/first-login/set-password`, `/auth/change-password`, `/auth/refresh` (rotation) |
| Cleared by | `POST /auth/logout`, `POST /auth/logout-all`, and any refresh that fails with 401 |
| Read by | `POST /auth/refresh` only (and `/auth/logout`, to end the cookie's session). It authenticates nothing else — every other route needs the Bearer access token. |

`POST /api/v1/auth/refresh` takes the refresh token from the body (`{ refreshToken }`, mobile) **or**
from the cookie (web, empty body). The body wins. When the token comes from the cookie the request
must pass the CSRF defence — both of:

1. header **`X-Requested-With: acadivo-web`** (a custom header forces a CORS preflight, which only
   passes for allowed origins), and
2. an **`Origin`** header that is `WEB_URL` or listed in `CORS_ORIGINS` (localhost outside production).

Otherwise: `403 CSRF_CHECK_FAILED` (the token is not consumed). The web client calls
`fetch(API + "/auth/refresh", { method: "POST", credentials: "include", headers: { "X-Requested-With": "acadivo-web" } })`
and keeps the access token in memory only.

CORS answers with `Access-Control-Allow-Credentials: true` and echoes only explicit origins; `*` is
never sent (a `*` entry in `CORS_ORIGINS` is ignored). A login that arrives with a foreign `Origin`
gets its tokens in the body but **no cookie** (login-CSRF protection).

`/auth/reset-password` does not sign the user in, so it sets no cookie.

## Private files

Uploads are private by default. `POST /upload/*` answers `{ url, visibility: "private", urlExpiresInSeconds }`
where `url` is `<API_URL>/uploads/<key>?exp=…&sig=…` — valid ~15 minutes (`FILE_URL_TTL_SECONDS`).

- **Clients render whatever URL the API returns.** Every JSON response and realtime event re-signs
  the private file links inside it (avatars, attachments, logos, ad images …), so a link from a
  fresh response always works. A link kept for longer than 15–20 minutes stops working — reload
  the data, do not cache URLs.
- **Send the URL back as you got it** when attaching a file to homework, a message, a profile:
  the API strips the signature and stores the canonical address.
- A client that can add headers to file requests (mobile) may instead call the unsigned URL
  (`url.split("?")[0]`) with `Authorization: Bearer <access token>`; the API checks that the file
  belongs to the caller's school. That address is stable, so it is the one to use as a cache key.
- Links are only signed for users of the school that owns the file (platform staff: any). A link
  to another school's file is returned unsigned and answers `403`.
- Public assets are opt-in: `POST /upload/image?visibility=public` (or form field `purpose=logo|ad|banner`),
  images only, roles SUPER_ADMIN / PRINCIPAL / ADMIN → `<API_URL>/uploads/public/…` (or the bucket / CDN URL on S3).
- Errors: `403 FILE_LINK_INVALID`, `403 FILE_LINK_EXPIRED`, `403 FILE_FORBIDDEN`.

## Sign-in rules worth knowing

- **Failed attempts** never lock an account. After 5 failures for one ID from one network that
  network waits 1, 2, 4, 8, then 15 minutes per further failure: `429 TOO_MANY_ATTEMPTS` with
  `error.details.retryAfterSeconds` (same answer for IDs that do not exist). 20 failures in an hour
  across networks → only networks that signed in to that account in the last 30 days are accepted
  for the rest of the hour; "Forgot password" always works and ends it. Admin "unlock" clears everything.
- **Uniform answers.** Unknown ID, wrong password and "no password yet" all give
  `401 INVALID_CREDENTIALS`. `POST /auth/first-login/request-otp` always answers 200 with the same
  text and `maskedPhone: null`.
- **Temporary passwords** (anything an administrator chose or generated) cannot open a session:
  login answers `403 PASSWORD_SETUP_REQUIRED` with `error.details = { reason: "TEMPORARY_PASSWORD",
  setupToken, expiresInSeconds }`. Finish with `POST /auth/first-login/set-password
  { identifier, setupToken, newPassword }` (signs in), or with the usual SMS-code flow.
- **2FA codes are single use**; change-password, 2FA enable / disable / recovery codes and the 2FA
  sign-in step pause for 15 minutes after 5 wrong answers (`429 TOO_MANY_ATTEMPTS`).
- `npm run backfill:cnic [-- --dry-run]` encrypts legacy clear-text CNIC values (idempotent).

## Adding an endpoint

1. Route in `src/modules/<module>/<module>.routes.ts` with `authorize(...roles)` and `validate(zodSchema, source)`.
2. Service queries filtered by `tenantId` + ownership check; respond with `ApiResponse.success`.
   The tenant guard (`src/lib/prisma.ts`) throws `TenantGuardError` in development and tests when a
   school user's request issues a `findMany` / `updateMany` / `deleteMany` on tenant data that is
   neither filtered by `tenantId` nor pinned to an id / foreign key. If a query is cross-school on
   purpose, wrap it in `withoutTenantGuard(() => …)` (`src/lib/requestContext.ts`) and say why.
3. Test in `tests/` (jest + supertest).
4. `npm run docs:openapi` — `tests/docs/openapi.test.ts` fails until the spec lists the new route with
   the same roles. Response schemas for new resources go in `scripts/openapi/components.ts`.

## Tests

`npm test` runs every suite in band. On a full run the test database is emptied before each suite;
when you run selected files (`npx jest -c tests/jest.config.js tests/core/health.test.ts`) the reset
is skipped so people sharing one test database do not wipe each other's data
(`TEST_DB_RESET=on|off` forces either). Helpers: `tests/helpers` — `createTenant`, `createUser(role)`,
`loginAs(role)`.
