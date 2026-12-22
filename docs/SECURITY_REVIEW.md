# Acadivo — Security Review (wave 2)

Date: 2026-12-22 · Scope: `packages/api` (full), plus the security-relevant parts of `apps/web` and the dependency tree.
Yardstick: OWASP ASVS 4.0 Level 2 and the OWASP API Security Top 10 (2023). Acadivo holds children's data, so every finding
that touches identity numbers, results, fees or private messages was treated as at least Medium.

## 1. Result in one screen

| Severity | Found | Fixed in this wave | Still open |
|---|---|---|---|
| High | 4 | 3 | 1 (dependencies — needs major upgrades, section 5) |
| Medium | 7 | 5 | 2 |
| Low | 14 | 9 | 5 |
| **Total** | **25** | **17** | **8** |

**Update after wave 3 (section 7):** six of the eight open items are fixed; the two left (dependencies, web token
storage + CSP) are owned by the API-DEPS and WEB-PLATFORM agents.

- The authorization model built in wave 1 held up: **no unauthenticated route, no cross-tenant read or write, and no
  cross-family read or write was found** by the automated sweeps (roughly 9,000 requests across 423 routes).
- The serious problems were elsewhere: fees could be marked paid without money on a live server, a limited platform
  sub-admin could reach every school's data through shared routes, and link fields accepted `javascript:` URLs.
- 59 new security tests in `packages/api/tests/security/` now guard all of it. They run with the normal `npm test`.

## 2. How it was tested

| Suite (`tests/security/…`) | What it proves | Tests |
|---|---|---|
| `route-matrix.test.ts` + `route-matrix.data.ts` | Walks the live Express router. Every route must be declared in the reviewed matrix; protected routes answer 401 with no token, a garbage token, a wrong-key token and an `alg=none` token; every role outside a route's list is refused, every role inside it gets through. | 5 |
| `tenant-isolation.test.ts` | Two fully populated schools. Every parametrised route is called by every role of school A with school B's ids and valid bodies; every list route is called with B's ids as filters and with B's tenant id (query, body, header). Nothing of B may come back and B's rows must be byte-identical afterwards. | 4 |
| `ownership.test.ts` | Inside one school: other family's parent, classmate, student of another section, unassigned teacher, subject teacher, class teacher, administration. Every GET route is swept for private markers (messages, private Q&A, fees, marks, report requests, notifications, draft results); 45 forbidden writes are fired and the data compared. | 3 |
| `privilege.test.ts` | Mass assignment on all profile/person editors, role escalation inside a school, platform sub-admin permission rules, mock-payment abuse. | 14 |
| `auth-hardening.test.ts` | bcrypt cost, password policy, JWT algorithm pinning and type confusion, refresh rotation + reuse detection, session revocation, lockout, enumeration, OTP brute force (sequential and parallel), secrets in logs. | 18 |
| `data-exposure.test.ts` | Encryption at rest, response scan for secret keys/values on every GET route for every role, CNIC masking, error hygiene, stored XSS, CSV injection, PDF generation, upload validation / traversal / serving, security headers, CORS, HTTPS + HSTS, metrics token. | 15 |

Run them:

```bash
cd packages/api
TEST_DATABASE_URL=postgresql://postgres@localhost:5432/acadivo_sec_test TEST_DB_RESET=on \
  npx jest -c tests/jest.config.js --runInBand tests/security
```

Note for whoever runs tests: the harness reads **`TEST_DATABASE_URL`** (not `DATABASE_URL`) and refuses any database whose
name does not end in `_test`.

**The matrix is a gate on purpose.** A new endpoint makes `route-matrix.test.ts` fail until its line is added to
`route-matrix.data.ts` (who may call it) and, if it has an `:id`, to `resolve.ts` (which resource it addresses). That is
the review step. Three routes added by other agents during this wave (`/health/deep`, `/api/docs/openapi.{json,yaml}`)
were reviewed and declared public: both are closed in production unless a token / flag is set.

## 3. Findings fixed in this wave

| # | Sev. | Issue | Where | Fix | Test |
|---|---|---|---|---|---|
| F1 | **High** | **Fees could be cleared without paying.** `PAYMENT_GATEWAY` defaults to `mock`, and the mock checkout lets the payer confirm their own payment. On a production server any parent or student could mark their dues as paid. | `modules/fee/payment.gateway.ts` | In production the mock gateway is off (online payment answers `501 GATEWAY_NOT_CONFIGURED`, an open mock session cannot be confirmed) unless a demo server sets `ALLOW_MOCK_PAYMENTS=true`. Documented in `.env.example`. | `privilege` › money |
| F2 | **High** | **Platform sub-admin permission bypass.** `/export`, `/import`, `/fee`, `/result`, `/exams`, `/attendance`, `/marks`, `/homework`, `/timetable` admit `SUPER_ADMIN` with `?tenantId=`. They never looked at the sub-admin's permissions, so an "ads only" sub-admin could export any school's students and parents, and create or delete fee and exam records. | `app.ts`, `middleware/superAdminPermissions.ts` | New `superAdminTenantDataGuard` on all school-data mounts: reading needs `USERS_DATA_VIEW`, writing needs `SCHOOLS_MANAGE`. Owners unaffected. | `privilege` › platform sub-admins |
| F3 | **High** | **Stored XSS through link fields.** `z.string().url()` accepts `javascript:`, `data:` and `java⇥script:` URLs. Notice attachments, ad links, avatars and logos were stored as given and the web renders attachments as `<a href>` (`file-picker.tsx`, `ChatApp.tsx`). A principal/admin account (or the ad manager) could run script in every viewer's session, where the tokens live. | 9 validators (school-admin, principal, communication, homework, advertisement, super-admin, auth, user, student) | New `utils/safeUrl.ts` (`isHttpUrl`: http/https only, no control characters, whitespace, quotes or embedded credentials) applied to every link field. | `data-exposure` › stored content |
| F4 | Medium | `GET /super-admin/users/:id` returned the 2FA recovery-code hashes, `cnicHash`, `loginAttempts` and the raw CNIC ciphertext. | `super-admin/platform.helpers.ts` (`safeUser`) | `safeUser` strips every secret column and returns `cnicMasked`; the full number only on the audited single-profile view. | `data-exposure` › response scan |
| F5 | Medium | **CNIC stored in clear text** for principal/admin accounts created by the platform (the only code path that skipped encryption). | `super-admin/schools.service.ts` | Uses `protectCnic` (AES-256-GCM + keyed lookup hash) like every other path. The test also asserts no clear-text CNIC / 2FA secret exists in the table. | `privilege`, `data-exposure` |
| F6 | Medium | **Full CNIC / B-Form in every list.** The school-admin teacher, staff, student and parent lists returned the decrypted number for every row (100 identity numbers per page). | `school-admin/people.service.ts` | Lists return `cnic: null` + `cnicMasked`; the full number only on the single-record view. | `data-exposure` › identity numbers |
| F7 | Medium | **OTP attempt limit could be beaten with parallel requests** (the counter was read, compared, then incremented). | `auth/otp.service.ts` | One attempt is claimed atomically in the database before the code is compared. 40 simultaneous guesses now consume exactly 5 attempts and burn the code. | `auth-hardening` › OTP |
| F8 | Medium | **Logout did not end the access token** — a copied token kept working for up to 15 minutes. | `auth/auth.controller.ts` | Logout and logout-all blacklist the presenting access token until its expiry (the middleware already checked the list). | `auth-hardening` › sessions |
| F9 | Low | JWT algorithm not pinned explicitly (relied on library defaults). | `utils/jwt.ts`, `auth/token.service.ts` | `HS256` on every sign and verify. `none`, HS384/HS512 and RS256-confusion tokens are rejected. | `auth-hardening` › JWT |
| F10 | Low | OTPs and reset tokens were logged whenever `NODE_ENV` was anything but `production` (staging, unset). | `auth/auth.messaging.ts` | Logged only when `NODE_ENV` is exactly `development`. | `auth-hardening` › logs |
| F11 | Low | A student could read the private note their parent wrote to the teacher in a report request. | `report/report.service.ts` | Note removed from the student's view (list, detail and embedded report data). | `ownership` |
| F12 | Low | A malformed multipart upload (e.g. NUL byte in the file name) produced a 500. | `middleware/errorHandler.ts` | Mapped to `400 UPLOAD_MALFORMED`. | `data-exposure` › uploads |
| F13 | Low | The HTTP→HTTPS redirect echoed an unvalidated `Host` header. | `middleware/httpsEnforcement.ts` | Host must be a well-formed host name, else 400. | `data-exposure` › production |
| F14 | Low | Class rankings answered `200 []` for another school's class id (no data leaked, but inconsistent with the 404 used everywhere else). | `result/result.service.ts` | 404. | `tenant-isolation` |
| F15 | Low | The web app sent no security headers of its own and advertised `X-Powered-By: Next.js`. | `apps/web/next.config.js` | `poweredByHeader: false` + X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy, COOP on every page. | config loads; no automated test |
| F16 | Low | Platform user search matched substrings against the encrypted CNIC column (useless, and would match legacy clear-text rows). | `super-admin/people.service.ts` | Exact match through the keyed hash. | — |
| F17 | Low | Device-token registration spread the request body after the caller's identity (safe today only because the schema strips unknown keys). | `notification/notification.routes.ts` | Identity applied last. | `ownership` |

Edits outside `modules/**` and middleware, as the contract asks to be reported: `src/app.ts` (one extra middleware on the
school-data mounts), `src/utils/jwt.ts` (algorithm pin), new `src/utils/safeUrl.ts`, `apps/web/next.config.js` (headers),
`.env.example` (`ALLOW_MOCK_PAYMENTS`). No schema change. Nothing deleted.

## 4. What was checked and found sound

- **Authentication on every route.** 423 routes; 23 public (health, sign-in/recovery, API description, metrics) and each of
  those is either harmless or token-gated in production.
- **Tenant isolation.** Every query is tenant-scoped; foreign ids give 403/404; `tenantId` named in header, query or body
  is refused for non-platform users; foreign ids inside request bodies (class, teacher, student, fee structure, exam,
  recipients) are refused.
- **Ownership.** Parent ↔ own children only, student ↔ self, teacher ↔ assigned sections (and own subject for marks),
  draft results invisible to students and parents on all five routes including PDFs, private Q&A, conversations limited
  to members (not even the principal reads a parent–teacher chat), fee data closed to teachers.
- **Mass assignment.** All update schemas are Zod objects (unknown keys stripped) or `.strict()` (rejected). `role`,
  `tenantId`, `uniqueId`, `isActive`, `passwordHash`, `isOwner`, `permissions` cannot be written through any editor.
- **Privilege rules.** Administration staff cannot create, edit, reset or deactivate administration or principal
  accounts; a sub-admin cannot grant what it lacks, touch the owner or change itself.
- **Passwords and sessions.** bcrypt cost 12; 8+ characters with a letter and a digit; lockout after 5 failures for
  15 minutes (wave 3: replaced by per-network progressive delays, see W5); refresh tokens stored hashed, rotated, reuse kills the session family, concurrent rotation is single-winner;
  password change, admin reset and deactivation revoke everything; role and tenant always read from the database.
- **Enumeration.** Login gives one answer for unknown id and wrong password, with a dummy hash comparison to equalise
  timing; forgot-password gives one answer for known, unknown and throttled.
- **SQL injection.** No `queryRawUnsafe` with user input. All raw SQL uses tagged templates; the one `Prisma.raw` and the
  one `executeRawUnsafe` take compile-time identifiers.
- **Uploads.** Allow-list + magic-byte check, 10 MB (5 MB images), server-generated names in a per-tenant folder,
  `nosniff`, documents forced to download, no directory listing, traversal blocked.
- **Exports.** Formula cells neutralised in CSV and XLSX. **PDFs** are drawn with pdfkit from data (no HTML rendering).
- **SSRF / redirects.** The only outbound request goes to the SMS gateway URL from the environment. No open redirect.
- **Web.** No `dangerouslySetInnerHTML`; the role cookie only steers navigation, the API decides access.
- **Headers / transport.** helmet with `default-src 'none'`, frame denial, no-referrer; CORS reflects configured origins
  only; production refuses to boot with weak, placeholder or reused secrets, a wildcard CORS origin or non-https URLs;
  HTTP is redirected or refused and HTTPS responses carry a one-year HSTS; no cookies, so no CSRF surface (wave 3: one httpOnly refresh cookie
  with a header + Origin CSRF defence, see W2).
- **Mobile.** Tokens in `flutter_secure_storage`; cleartext traffic and backups disabled in the manifest.

## 5. Open items

| # | Sev. | Issue | Why it is not fixed here | Recommended action |
|---|---|---|---|---|
| O1 | **High** | **Vulnerable dependencies.** `npm audit --omit=dev`: 24 at the repo root (2 critical, 17 high, 5 moderate); 18 in `packages/api` (1 critical, 14 high, 3 moderate). | Every available fix is a **major** version jump (no safe in-range upgrade exists), and `package.json` / the lockfile are shared with agents building in parallel. | See the table below. Do it as one dedicated step with a full build + test run. |
| O2 | ~~Medium~~ **fixed (wave 3)** | **Uploaded files are readable by anyone who has the URL** (no login). Names carry 96 random bits, so they cannot be guessed, but a forwarded link to a homework submission or chat attachment keeps working forever. | Needs a design decision (signed, expiring URLs on S3; or an authenticated download route) and changes in web and mobile. | **Fixed — W1.** Private by default, signed 15-minute links, public only by opt-in. |
| O3 | Medium (API part done in wave 3: httpOnly refresh cookie — W2; the web switch-over and the CSP belong to WEB-PLATFORM) | **Web tokens live in `localStorage` and the web app has no Content-Security-Policy.** Any script injection in the web app could steal a session. F3 closed the known injection path; a CSP would contain the next one. | A working CSP for Next.js needs nonces and testing against every page; `security/csp.conf` for nginx exists but is commented out. | Enable a nonce-based CSP (`script-src 'self' 'nonce-…'`, `connect-src` API + socket origin, `frame-ancestors 'none'`). |
| O4 | ~~Low~~ **fixed (wave 3)** | First-login endpoints tell whether an ID exists and awaits password setup (and show the masked phone); login answers `PASSWORD_SETUP_REQUIRED` and `ACCOUNT_LOCKED`. IDs are sequential by design. | This is the first-login flow the requirements ask for. It is rate-limited per IP and per account. | **Fixed — W6.** One answer for every ID; no phone digits; login no longer says `PASSWORD_SETUP_REQUIRED` / `ACCOUNT_LOCKED` for an ID alone. |
| O5 | ~~Low~~ **fixed (wave 3)** | A TOTP code can be replayed inside its 90-second window; change-password, 2FA-disable and backup-code regeneration have no per-account attempt counter (general rate limit only). | Small, needs a last-used-step column. | **Fixed — W4.** Last-used TOTP step stored; per-user attempt counters with a 15-minute pause. |
| O6 | ~~Low~~ **fixed (wave 3)** | Socket connections do not consult the logout blacklist (a logged-out token can still open a socket until it expires, at most 15 minutes). | `src/realtime` is outside this agent's files. | **Fixed — W3.** Blacklist checked at handshake and on `auth:refresh`; live sockets closed on logout / logout-all / password change / deactivation. |
| O7 | ~~Low~~ **fixed (wave 3)** | Lockout can be used to lock a known ID out for 15 minutes. | Standard trade-off; administration can unlock. | **Fixed — W5.** Accounts are never locked; only the guessing network is paused, with protected mode against distributed guessing. |
| O8 | ~~Low~~ **fixed (wave 3)** | Rows created before F5 may still hold a clear-text CNIC (reads cope with both forms). | Data migration. | **Fixed — W8.** `npm run backfill:cnic` (idempotent, tested). **Run it once on production** after taking a backup. |

### O1 in detail

| Package (current) | Severity | Fix | Note |
|---|---|---|---|
| `next` 14.2.35 (web) | critical | 16.5.3 (major) | DoS / request-handling advisories. Biggest item; needs a web regression pass. |
| `react-pdf` → `pdfjs-dist`, `canvas`, `tar` (web) | critical/high | `react-pdf` 11 (major) | `tar` is the second critical; only reached at install time. |
| `puppeteer` 22 (api) → `@puppeteer/browsers`, `extract-zip`, `basic-ftp`, `proxy-agent`, `chromium-bidi` … | high ×10 | **remove it** | Only `src/utils/pdf.ts` imports it and nothing imports that file (all PDFs use pdfkit). It also launches Chromium with `--no-sandbox`. `npm uninstall puppeteer -w @acadivo/api` and delete the file → ten highs gone. |
| `xlsx` 0.18.5 (api) | high | **Done:** removed | Replaced by `exceljs` 4.4 (import reads .xlsx, export writes .xlsx; formula-looking text still neutralised; legacy .xls is refused with a clear 400). `exceljs`'s own `uuid`/`unzipper` are pinned to fixed versions through root `overrides`. |
| `nodemailer` 6 (api) | high | **Done:** 11.0.1 | Sender passed as an address object; `FROM_NAME` cannot inject header text. |
| `zod` 3 (api) | high | **Done:** 4.6.7 (api + shared) | Zod 3 message wording kept (`src/utils/zodErrors.ts`) so the clients' translations still match; OpenAPI uses native `z.toJSONSchema`. |
| `csv-parse`, `node-cron` → `uuid`, `i18next`, `i18next-http-backend` | moderate | **Done (api):** `csv-parse` 7.0.3 (now the import CSV parser), `node-cron` 4.6.0 (no `uuid`) | `i18next` items are web. |

## 6. Notes for the other agents

- **WEB-ADMIN:** people lists now return `cnic: null` and `cnicMasked`. Show `cnicMasked` in tables; an edit form that
  needs the full number must load the single record (`GET /school-admin/{teachers|students|parents|staff}/:id`).
  Submitting an empty CNIC leaves the stored one unchanged.
- **WEB / MOBILE:** link fields (attachments, avatar, ad link/image, logo) must be plain `http(s)` URLs, i.e. what
  `/api/v1/upload` returns. Anything else is a 400.
- **MOBILE / WEB:** after `POST /auth/logout` the access token is dead immediately (`401 AUTH_TOKEN_REVOKED`).
- **DOCS / deployment:** production needs a real payment gateway before online fee payment works; until then the API
  answers `501 GATEWAY_NOT_CONFIGURED` and the apps should hide the "pay online" button on that code.
- **Everyone:** a new route needs a line in `tests/security/route-matrix.data.ts`.

---

## 7. Wave 3 — hardening (API-SEC, 2026-12-22)

Six of the eight open items are closed (O2, O4, O5, O6, O7, O8); O1 (dependencies) and the web half of O3 are being
done by the API-DEPS and WEB-PLATFORM agents in the same wave. Four further measures were added (W2, W7, W9, W10) and
three new findings turned up while doing the work (N1–N3, all fixed).

| After wave 3 | Found | Fixed | Open |
|---|---|---|---|
| Wave-2 findings | 25 | 23 | 2 (O1 dependencies → API-DEPS, O3 web storage + CSP → WEB-PLATFORM) |
| New in wave 3 | 3 | 3 | 0 |

Tests: 7 new suites in `packages/api/tests/security/` — **73 tests** (`auth-wave3` 18, `tenant-guard` 23,
`private-files` 10, `web-cookie` 10, `audit-coverage` 6, `sessions-realtime` 4, `cnic-backfill` 2); six older suites
were updated to the new behaviour. They run with the normal `npm test`: 66 suites / 635 tests, all passing, with the
tenant guard in throwing mode.

### What changed

| # | Closes | Change | Where | Tests |
|---|---|---|---|---|
| W1 | O2 | **Uploaded files are private by default.** The stored address `<API_URL>/uploads/<key>` opens nothing by itself. Every JSON response and every realtime / push payload has its private file links rewritten to `…?exp=<unix>&sig=<HMAC-SHA256(key, exp)>`, valid 15 minutes (`FILE_URL_TTL_SECONDS`; links are aligned to a 5-minute grid so browsers can cache). Links are only signed for viewers of the school that owns the file (key = `acadivo/<tenantId>/…`; platform staff: any; platform content `acadivo/platform/…`: everyone). Signatures are stripped from request bodies, so the database only holds the canonical address. The file route also accepts a Bearer token + same-school check (mobile). Only keys under `public/` (opt-in: `?visibility=public`, images only, SUPER_ADMIN / PRINCIPAL / ADMIN) are world-readable. **S3:** private objects get no ACL and `private, no-store`; the API link redirects to a 60-second SigV4-presigned GET (own implementation, verified against AWS's published test vector), or streams the object when only an IAM role is available. Cloudinary now only ever receives public assets. Existing files need no migration: their stored URLs are the canonical form and simply stop being public. | `utils/fileUrl.ts`, `modules/upload/file.routes.ts`, `modules/upload/upload.routes.ts`, `utils/upload.ts`, `services/storage/{index,s3Presign}.ts`, `app.ts`, `realtime/index.ts`, `services/push.service.ts` | `private-files`, `core/upload`, `services/storage` |
| W2 | O3 (API half) | **httpOnly refresh cookie for the web.** `acadivo_rt`; `HttpOnly; Secure` (production) `; SameSite=Lax; Path=/api/v1/auth; Max-Age=<refresh lifetime>`; set by login, 2FA verify, first-login set-password, change-password and refresh; cleared by logout, logout-all and a failed refresh. `POST /auth/refresh` takes the token from the body **or** the cookie (body wins). **CSRF defence chosen: custom header + Origin check** — a cookie-based refresh must carry `X-Requested-With: acadivo-web` *and* an `Origin` that is `WEB_URL` / in `CORS_ORIGINS`; otherwise `403 CSRF_CHECK_FAILED`. (A double-submit token was not used: the header + origin pair needs no second cookie readable by script and no server state, and it is enforced twice — by the CORS preflight and by the handler.) CORS: `credentials: true`, explicit origins only; a `*` entry is now ignored everywhere. Body tokens are unchanged for mobile. | `modules/auth/auth.cookies.ts`, `auth.controller.ts`, `app.ts`; documented in `packages/api/README.md` → "Web auth cookie" | `web-cookie` |
| W3 | O6 | **Sockets follow the session.** The logout blacklist is checked at the handshake and on `auth:refresh`. Logout closes the sockets opened with that access token (other devices stay); logout-all, password change / reset, admin reset and deactivation close every socket of the user (`session:revoked { reason }` is emitted first). The blacklist key now stores a SHA-256 of the token instead of the token. | `realtime/{auth,index,directory}.ts`, `auth/token.service.ts`, `auth.controller.ts`, `middleware/auth.ts` | `sessions-realtime` |
| W4 | O5 | **TOTP replay + attempt counters.** The last accepted 30-second step is stored (`User.twoFactorLastStep`) and only a strictly newer one is accepted — atomically, so parallel requests cannot both win; the code that confirms 2FA setup is spent too. Recovery codes are burned with a conditional update. Change-password, 2FA enable / disable / recovery-code regeneration share a per-user counter, the 2FA step of sign-in has its own: 5 wrong answers → `429 TOO_MANY_ATTEMPTS` for 15 minutes (audited, owner notified for the sign-in step). | `auth/2fa.service.ts`, `auth/attempts.service.ts`, `auth.service.ts` | `auth-wave3` › two-factor |
| W5 | O7 | **Lockout abuse.** An account is never locked by failed sign-ins any more. (1) Per ID + network: 5 free failures, then the *pair* waits 1 → 2 → 4 → 8 → 15 minutes per further failure. (2) Per ID across networks: 20 failures in an hour → "protected mode" for the rest of the hour: only networks with a successful sign-in to that account in the last 30 days are accepted; "Forgot password" (SMS code) always works and ends it; an administrator's unlock clears everything. (3) Per network across IDs: the existing rate limiter. 200 guesses from one network test 4 passwords. After 5 failures the owner gets one in-app notice per hour. Counters are keyed by the identifier as typed, so unknown IDs are throttled identically. Trade-off, accepted: during protected mode the real owner on a *new* network must use the SMS code. | `auth/attempts.service.ts`, `auth.service.ts` | `auth-wave3` › lockout abuse |
| W6 | O4 | **Uniform answers.** Login: unknown ID, wrong password and "no password yet" → the same `401 INVALID_CREDENTIALS` ("…First time here? Use First login / Set password"), throttled identically. `first-login/request-otp`: always `200` with the same text, `maskedPhone: null`, also during cooldown / hourly limit; an SMS goes out only for a real, pending account. Design choice: the masked phone is not shown at all before the code is verified (IDs are sequential, so even two digits per ID would be a harvestable list); both apps already have a "First login" entry on the login screen, so nobody depends on the old hint. | `auth.service.ts`, `auth.controller.ts` | `auth-wave3` › no account enumeration, `identity/auth.otp` |
| W7 | new | **Temporary passwords must be replaced.** `User.mustChangePassword` is set whenever somebody else chose the password (platform onboarding incl. generated temporary passwords, sub-admin creation, school-created teacher / student / staff / parent with a password, bulk import with a default password). Such a password never opens a session: login answers the existing `403 PASSWORD_SETUP_REQUIRED` (so current clients go to their set-password screen) with `error.details = { reason: "TEMPORARY_PASSWORD", setupToken, expiresInSeconds: 600 }`. The user finishes either with `POST /auth/first-login/set-password { identifier, setupToken, newPassword }` (no SMS needed — works before an SMS provider is connected) or with the unchanged SMS-code flow. Admin *resets* already put the account back into the SMS-code state and still do. | `auth.service.ts`, `token.service.ts`, `auth.validator.ts`, `super-admin/{schools,people}.service.ts`, `school-admin/people.service.ts`, `import/import.service.ts` | `auth-wave3` › temporary passwords |
| W8 | O8 | **CNIC backfill.** `npm run backfill:cnic [-- --dry-run] [-- --tenant=<id>]` encrypts clear-text CNIC / B-Form values and fills `cnicHash`; includes soft-deleted users; idempotent; leaves values it cannot decrypt untouched and reports them. | `scripts/backfill-cnic.ts` | `cnic-backfill` |
| W9 | new | **Tenant guard (defense in depth).** A per-request context (AsyncLocalStorage) records the authenticated user; a Prisma middleware inspects every `findMany` / `updateMany` / `deleteMany` on a model with a `tenantId` column. If the caller is not SUPER_ADMIN and the `where` neither names `tenantId` (at any depth, incl. relation filters) nor pins the rows by id / foreign-key equality or `in` list, it **throws in development and test** and **logs `TENANT_GUARD_VIOLATION` (once per query shape) in production** (`TENANT_GUARD=throw|log|off`). The whole suite — including the wave-2 sweeps of all 423 routes for every role — runs with the guard throwing and produces zero violations. Reviewed exceptions use `withoutTenantGuard()` (none needed so far). This is not row-level security; PostgreSQL RLS was deliberately **not** implemented (the owner is still deciding the database-isolation design). | `lib/requestContext.ts`, `lib/prisma.ts`, `middleware/auth.ts`, `app.ts` | `tenant-guard` |
| W10 | new | **Audit coverage.** Now recorded with actor, school, IP and user agent: sign-in success **and failure** (`LOGIN_FAILED`), `LOGIN_THROTTLED`, `ACCOUNT_PROTECTED_MODE`, `LOGIN_FAILURES_REPEATED`, `TEMP_PASSWORD_ACCEPTED`, logout / logout-all, `SESSION_REVOKED`, password set / changed / reset (self, SMS, e-mail, admin), `ACCOUNT_UNLOCKED`, 2FA enabled / disabled / recovery codes regenerated, `REAUTH_FAILED` / `REAUTH_PAUSED`, `2FA_LOGIN_PAUSED`, user (de)activation, exports, platform staff viewing a user profile, **searching users** (`USER_SEARCH` — filters only, never the search text) and **listing a school's accounts**, school status changes, platform permission / status changes. All audit helpers now fall back to the request context for IP and user agent, so no call site can omit them. `GET /super-admin/audit-logs` gained `event`, `entityId` and `ipAddress` filters (besides tenantId, userId, action, entityType, severity, from, to). | `auth/auth.audit.ts`, `services/audit.service.ts`, `super-admin/{platform.helpers,people.service,schools.service,super-admin.validator}.ts` | `audit-coverage` |

### New findings in wave 3 (all fixed)

| # | Sev. | Issue | Fix | Test |
|---|---|---|---|---|
| N1 | Low | **Login CSRF**, introduced by the cookie itself: a hostile page could post *its own* credentials to `/auth/login` from a victim's browser (the API parses form bodies) and plant a session cookie for the attacker's account. | The cookie is only issued when the request has no `Origin` (apps, servers) or an allowed one; the JSON body still carries the tokens. | `web-cookie` › login |
| N2 | Low | A recovery code could be spent twice by two simultaneous requests (read → compare → write). | Conditional update on the list that was read. | `auth-wave3` › recovery code |
| N3 | Low | The logout blacklist used the raw access token as the Redis key (tokens readable by anyone with Redis access until they expire). | Key is the token's SHA-256. | `sessions-realtime`, `middleware/auth` |

### Response / flow changes the apps must know

| Area | Before | Now | Who must act |
|---|---|---|---|
| Too many failed sign-ins | `423 ACCOUNT_LOCKED` | `429 TOO_MANY_ATTEMPTS`, `error.details.retryAfterSeconds` | Web / mobile: show the message (both already show `message`; the web OTP screen already maps 429). |
| Login for an ID without a password | `403 PASSWORD_SETUP_REQUIRED` | `401 INVALID_CREDENTIALS` (message points to "First login") | None required — the first-login entry on the login screen is the path. The automatic redirect no longer triggers for these accounts. |
| Login with a temporary password | session | `403 PASSWORD_SETUP_REQUIRED` + `details.setupToken` | Works with today's clients through the SMS-code screen. Better: pass `setupToken` instead of `code` to `first-login/set-password` and skip the SMS step. |
| `first-login/request-otp` | `maskedPhone: "0300*****12"`, `400 SETUP_NOT_AVAILABLE`, `429 OTP_COOLDOWN` | always `200`, `maskedPhone: null`, generic `message` | Web / mobile: show `data.message` instead of the phone hint (both handle `null`). |
| 2FA | a code could be reused within 90 s | each code works once; wait for the next code after using one | — |
| File URLs | permanent public URL | signed URL (`?exp&sig`), ~15 min; `POST /upload/*` adds `visibility`, `urlExpiresInSeconds` | Render what the API returns; send it back unchanged; do not cache URLs for long (mobile may use the unsigned URL + Bearer header). Logos / ad banners that should be public: upload with `?visibility=public`. |
| Refresh | body token | body token **or** `acadivo_rt` cookie (+ `X-Requested-With: acadivo-web`, allowed `Origin`) | WEB-PLATFORM. |
| CORS | `*` in `CORS_ORIGINS` allowed any origin (non-production) | `*` ignored; explicit origins (+ localhost outside production) | Deployment: list every web origin. |
| Sockets | survived logout | closed on logout / logout-all / password change / deactivation (`session:revoked`) | Clients reconnect with a fresh token as they already do on `auth:expired`. |

### Operational notes

- Schema: two additive columns on `User` — `mustChangePassword Boolean @default(false)`, `twoFactorLastStep Int?` (applied with `prisma db push`; the lead adds them to the formal migration).
- Run `npm run backfill:cnic -- --dry-run`, then `npm run backfill:cnic`, once per environment (same `ENCRYPTION_KEY` as the API).
- S3: keep the bucket private. `S3_UPLOAD_ACL=public-read` now applies to `uploads/public/*` only. Presigned delivery needs static keys; with an IAM role the API streams private files itself.
- New optional env: `FILE_URL_TTL_SECONDS`, `FILE_URL_SECRET`, `TENANT_GUARD` (`/.env.example`).
- Accounts that were given an administrator-chosen password **before** this wave are not flagged `mustChangePassword` (nothing in the data tells them apart); new ones are.
- Throttle counters live in Redis (in-process fallback on a single node): with several API nodes, Redis is required for them to be shared.
- Not done on purpose: PostgreSQL row-level security (owner's pending decision); a school-level audit-log screen for principals (the trail is complete, but only the platform can read it today).

