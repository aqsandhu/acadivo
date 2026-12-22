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
  15 minutes; refresh tokens stored hashed, rotated, reuse kills the session family, concurrent rotation is single-winner;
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
  HTTP is redirected or refused and HTTPS responses carry a one-year HSTS; no cookies, so no CSRF surface.
- **Mobile.** Tokens in `flutter_secure_storage`; cleartext traffic and backups disabled in the manifest.

## 5. Open items

| # | Sev. | Issue | Why it is not fixed here | Recommended action |
|---|---|---|---|---|
| O1 | **High** | **Vulnerable dependencies.** `npm audit --omit=dev`: 24 at the repo root (2 critical, 17 high, 5 moderate); 18 in `packages/api` (1 critical, 14 high, 3 moderate). | Every available fix is a **major** version jump (no safe in-range upgrade exists), and `package.json` / the lockfile are shared with agents building in parallel. | See the table below. Do it as one dedicated step with a full build + test run. |
| O2 | Medium | **Uploaded files are readable by anyone who has the URL** (no login). Names carry 96 random bits, so they cannot be guessed, but a forwarded link to a homework submission or chat attachment keeps working forever. | Needs a design decision (signed, expiring URLs on S3; or an authenticated download route) and changes in web and mobile. | Serve private categories through an authenticated route or short-lived signed URLs; keep only logos, avatars and ad banners public. |
| O3 | Medium | **Web tokens live in `localStorage` and the web app has no Content-Security-Policy.** Any script injection in the web app could steal a session. F3 closed the known injection path; a CSP would contain the next one. | A working CSP for Next.js needs nonces and testing against every page; `security/csp.conf` for nginx exists but is commented out. | Enable a nonce-based CSP (`script-src 'self' 'nonce-…'`, `connect-src` API + socket origin, `frame-ancestors 'none'`). |
| O4 | Low | First-login endpoints tell whether an ID exists and awaits password setup (and show the masked phone); login answers `PASSWORD_SETUP_REQUIRED` and `ACCOUNT_LOCKED`. IDs are sequential by design. | This is the first-login flow the requirements ask for. It is rate-limited per IP and per account. | Accept, or move the hint behind the OTP step. |
| O5 | Low | A TOTP code can be replayed inside its 90-second window; change-password, 2FA-disable and backup-code regeneration have no per-account attempt counter (general rate limit only). | Small, needs a last-used-step column. | Store the last accepted TOTP step; count failures on these three endpoints like login. |
| O6 | Low | Socket connections do not consult the logout blacklist (a logged-out token can still open a socket until it expires, at most 15 minutes). | `src/realtime` is outside this agent's files. | Check `tokenBlacklistKey` in `realtime/auth.ts`. |
| O7 | Low | Lockout can be used to lock a known ID out for 15 minutes. | Standard trade-off; administration can unlock. | Accept. |
| O8 | Low | Rows created before F5 may still hold a clear-text CNIC (reads cope with both forms). | Data migration. | One-off script: for every `cnic NOT LIKE 'enc:v1:%'`, write `protectCnic(cnic)`. |

### O1 in detail

| Package (current) | Severity | Fix | Note |
|---|---|---|---|
| `next` 14.2.35 (web) | critical | 16.5.3 (major) | DoS / request-handling advisories. Biggest item; needs a web regression pass. |
| `react-pdf` → `pdfjs-dist`, `canvas`, `tar` (web) | critical/high | `react-pdf` 11 (major) | `tar` is the second critical; only reached at install time. |
| `puppeteer` 22 (api) → `@puppeteer/browsers`, `extract-zip`, `basic-ftp`, `proxy-agent`, `chromium-bidi` … | high ×10 | **remove it** | Only `src/utils/pdf.ts` imports it and nothing imports that file (all PDFs use pdfkit). It also launches Chromium with `--no-sandbox`. `npm uninstall puppeteer -w @acadivo/api` and delete the file → ten highs gone. |
| `xlsx` 0.18.5 (api) | high | none on npm | Prototype pollution + ReDoS when parsing a hostile sheet. Reached only by `/import/*` (administration, size-limited). Replace with `exceljs`, or the patched SheetJS build. |
| `nodemailer` 6 (api) | high | 10.x (major) | Address-parsing and SMTP-injection advisories. Recipients are stored, validated e-mail addresses, which limits exposure. |
| `zod` 3 (api) | high | 4.x (major) | Memory exhaustion on oversized collections; mitigated by the 1 MB body limit and array caps in the schemas. |
| `csv-parse`, `node-cron` → `uuid`, `i18next`, `i18next-http-backend` | moderate | majors | Low exposure. |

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
