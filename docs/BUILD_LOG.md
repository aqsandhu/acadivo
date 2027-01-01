# Acadivo build log

Owner's requirements: `/mnt/project-files/acadivo/requirements.md` (16 sections).
Urdu summary: [BUILD_LOG.ur.md](./BUILD_LOG.ur.md).

**Status key** — **DONE**: in the code end to end (API route + web page and/or mobile screen) ·
**PARTIAL**: works, with the gap named · **PHASE-2**: the owner's own Phase-2 list, not built yet ·
**OWNER**: built and working with a mock; goes live once the owner opens the external account
(see [Needs the owner](#needs-the-owner)).

Checked on 2026-12-22 by reading the code: the API route list (`docs/openapi.yaml`, generated from
the running router), the web pages under `apps/web/src/app/(app)` and the mobile feature tiles in
`apps/mobile/lib/features/shell/features.dart`.

## Status by requirement section

| # | Section | Status | Where it lives |
|---|---|---|---|
| 1 | Core concept — one platform, tenant per institute, one website + one app, role detected at login, no cross-school data | **DONE** | Row-level tenancy (`tenantId` on every table, `tenantGuard`, per-query filters) — [DATABASE.md](./DATABASE.md#tenant-isolation); login returns role → web `src/proxy.ts` / mobile router send each role to its own home |
| 2A | Super Admin — register schools, subscriptions, activate/deactivate, analytics (schools, users, activity, location), system announcements | **DONE** | API `/super-admin/schools*`, `/plans`, `/subscriptions`, `/analytics`, `/dashboard`, `/announcements`; web `/super-admin/*` (schools, subscriptions, analytics, broadcast); mobile Schools, System announcement, Platform analytics |
| 2A | Ads section — upload any ad, target students/parents/teachers/principals/administration/all and by area, ad notification, tap opens a separate page with all ads, no ads on work pages | **DONE** | API `/super-admin/advertisements*` (targeting by role, province, city, school type, school; publish → notification), `/advertisement/feed`, click/view stats; web `/super-admin/ads`, `/offers`; mobile Advertisements (admin), Offers screen; ad notifications deep-link to Offers |
| 2B | Principal — notify / message teachers, students, parents individually or collectively | **DONE** | API `/principal/notifications` (+ preview, sent history), `/principal/messages`, `/messages/bulk`; web `/principal/send`, `/messages`; mobile Send notification, Messages |
| 2C | Administration — create/manage accounts with **auto-generated IDs**; parent ID = student ID with `PRT`; parent sets password with OTP to the phone on record | **DONE** | API `/school-admin/students|teachers|parents|staff`, `utils/idGenerator.ts` (`parentIdFromStudentId`), `/auth/first-login/request-otp` + `/set-password`; bulk import `/import/*`; web `/admin/students|teachers|parents`, `/set-password` |
| 2C | Administration — notify individuals/groups, classes, sections, timetable, noticeboard, reports & analytics, teacher activity, fee/dues notices, other admin work | **DONE** | API `/school-admin/notifications`, `/classes`, `/sections`, `/subjects`, `/assignments`, `/announcements`, `/reports/*`, `/fee-notices`, `/settings`, `/timetable`, `/exams`, `/result/grading-schemes`, `/export/*`; web `/admin/*` (send, analytics, teacher-activity, classes, subjects, timetable, attendance, exams, grading, fees, settings) |
| 2D | Teacher — message/notify own class students and their parents, answer questions, daily attendance, homework, progress report to parent, answer report requests, timetable, receive principal/admin messages | **DONE** | API `/teacher/*`, `/teacher/notify`, `/attendance/mark`, `/homework`, `/qa/questions/{id}/answer`, `/report/progress`, `/report/requests/{id}/complete`; web `/teacher/*`; mobile Mark attendance, Homework, Student questions, Report requests, Send notification, Enter marks, Timetable |
| 2E | Student — dashboard, ask teacher any time, notifications, timetable, attendance, homework view + submit, progress report, results/marks | **DONE** | API `/student/*`, `/qa/questions`, `/homework/{id}/submit`, `/notifications`; web `/student/*`; mobile student tiles |
| 2F | Parent — request report, message teacher, child's attendance, homework status, notifications, marks/results, fee reminders | **DONE** | API `/parent/children/{studentId}/*`, `/parent/children/{studentId}/report-requests`, `/communication/*`; web `/parent/*`; mobile parent tiles with child switcher (siblings) |
| 3 | ID system — `ROLE-SCHOOLCODE-NNNN`, same login on web and app, role-based dashboard, password reset by email or SMS, optional 2FA | **DONE** | `utils/idGenerator.ts`, `/auth/login`, `/auth/forgot-password` + `/reset-password` (SMS code or email link), `/auth/2fa/*`; web `/login`, `/forgot-password`, `/reset-password`, profile → 2FA |
| 4A | Notifications — principal → teachers/students (individual, class, whole school)/parents; teacher → own class students/parents; push + web; history saved | **DONE** (push live = **OWNER**) | `services/notification.service.ts` (history + realtime + FCM + SMS/email), `/notifications` history; FCM needs the owner's Firebase project |
| 4B | Messaging — principal↔teacher, teacher↔student Q&A (shareable with class when the teacher allows), teacher↔parent, parent → teacher, history saved, seen/unseen receipts | **DONE** | API `/communication/conversations|messages` (+ `read`, unread count), realtime `message:new` / `message:read`, `/qa/questions/{id}/share`, `/qa/class-feed`; web `/messages`, `/student/questions`, `/teacher/questions`; mobile Chat, Class Q&A |
| 4C | Report system — parent requests with one button → teacher notified → teacher fills grades/attendance/behaviour/comments → PDF → parent notified → download | **DONE** | API `/parent/children/{studentId}/report-requests`, `/report/requests/{id}/prefill|complete|reject|pdf`; web `/parent/reports`, `/teacher/reports`; mobile Reports / Report requests |
| 5 | Attendance — Present/Absent/Late daily, student & parent history, principal school report, monthly summary auto, 3-consecutive-day absence alert to parent | **DONE** | API `/attendance/*` (class-sheet, mark, me, student, report, monthly-summary, alerts); cron `absence-alerts` 18:30 and monthly summary; web `/teacher/attendance`, `/student|parent/attendance`, `/admin/attendance`, principal reports |
| 6 | Homework — post with text/file/deadline, online submission, teacher marks + feedback, parent sees submitted or not, late flag | **DONE** | API `/homework*`, `/upload/*`, `HomeworkSubmission.isLate`; web `/teacher/homework`, `/teacher/homework/[id]`, `/student/homework`, `/parent/homework`; mobile Homework |
| 7 | Timetable — principal/admin builds it, teacher and student see theirs, change → notification | **DONE** | API `/timetable*` (clash check, `TIMETABLE_CHANGE` notification) for PRINCIPAL and ADMIN; web `/principal/timetable` + `/admin/timetable` (shared builder, whole-school view); mobile editor for principal and administration |
| 8 | Fees — structure (monthly/quarterly/annual, discounts, installments), status paid/unpaid/partial, due-date auto reminder, received payments visible to student & parent, defaulters list for principal | **DONE** (online payment = **OWNER**) | API `/fee/*` (structures, records, generate, installments, discounts incl. sibling, payments, receipts PDF, defaulters, reminders, pay-online), cron `fee-reminders`; web `/principal/fees`, `/admin/fees`, `/student/fees`, `/parent/fees`; mobile fee screens for principal, administration, student, parent |
| 9 | Results — subject-wise marks, automatic grades from the administration's grading formula, student/parent see results, principal school-wide academic report | **DONE** | API `/marks*`, `/result/grading-schemes*`, `/result/compile|publish`, `/result/{id}/card.pdf`, `/principal/reports/academic`; web `/teacher/marks`, `/admin/grading`, `/admin/exams`, `/student|parent/results`; mobile Enter marks, Results |
| 10 | Noticeboard — school-wide announcements (exam/holiday/event), principal posts to all, pin important, archive | **DONE** | API `/principal/notices*`, `/school-admin/announcements*` (pin, archive, expiry), cron `notices-archive`; web `/notices`; mobile Noticeboard |
| 11 | Mobile app — same login, role dashboards, push, offline cache, Urdu + English, dark mode, notification sound settings, light on slow internet / old phones | **DONE** (push live = **OWNER**; store release = **OWNER**) | `apps/mobile` — see [MOBILE.md](./MOBILE.md). Release needs the owner's signing key, Firebase files, Google Play / Apple accounts |
| 12 | Website — simple UI, responsive, Urdu/English toggle, fast on slow internet, HTTPS, modern browsers | **DONE** (HTTPS live = **OWNER**) | `apps/web` (Next.js, Tailwind, RTL, dark mode, Playwright e2e in `apps/web/e2e`); HTTPS comes with the domain + certificate at deployment |
| 13 | Super Admin panel — super-admin sub-accounts with chosen permissions, onboard school (name, city, type), school admin account, plans Free/Basic/Standard/Premium, monitor activity, platform stats, suspend/delete school, system-wide email/SMS/notification, ads, access to all users' data | **DONE** | API `/super-admin/admins*` + `requireSuperAdminPermission` (8 permissions), `/schools` (+ `/accounts`, `/status`, delete/restore), `/plans`, `/subscriptions`, `/analytics`, `/announcements` (channels IN_APP/PUSH/SMS/EMAIL), `/users`, `/audit-logs`; web `/super-admin/team`, `/users`, `/audit`, … |
| 14 | Security & privacy — separate tenant data, RBAC, JWT, encryption at rest and in transit, automated backups, security standards | **DONE** (host encryption/TLS = **OWNER** at deployment) | One shared database with strict per-school isolation (owner-approved 2026-12-22): `tenantId` filters + a Prisma tenant-guard that refuses unscoped queries; RBAC on every route with an automated route-matrix gate; JWT (HS256 pinned) + rotating refresh tokens in an httpOnly cookie for the web; progressive login throttling; TOTP 2FA with replay protection; AES-256-GCM field encryption (CNIC, 2FA); private uploads with signed URLs; strict CSP; audit log; daily `pg_dump`; 0 known dependency vulnerabilities. Reviews: `docs/SECURITY_REVIEW.md` |
| 15 | Tech stack — Next.js, Flutter, Node/Express, PostgreSQL, Socket.io, FCM, S3/Cloudinary, AWS/DigitalOcean, Jazz/Zong/Telenor/Twilio SMS, SendGrid/Mailgun | **DONE** (accounts = **OWNER**) | Next.js 16 + React 19, Flutter, Express + Prisma, PostgreSQL 16, Socket.io (embedded, Redis-scalable). Providers behind interfaces with mock defaults: FCM, SMS (Jazz/Zong/Telenor/Twilio), email (SMTP/SendGrid), storage (local / S3-compatible / Cloudinary), AI (DeepSeek / Anthropic / OpenAI-compatible / Gemini) |
| 16 | Phase 2 — live classes, AI Q&A, parent-teacher meeting booking, library, transport GPS, canteen, alumni | **DONE** (owner asked to build now, 2026-12-22) | API `/live-classes` (Jitsi rooms, premium), `/ai/*` + `/billing/*`, `/ptm`, `/library`, `/canteen`, `/transport` (new DRIVER role, live GPS over Socket.io, Leaflet/OpenStreetMap maps), `/alumni` (new ALUMNI role); web and mobile screens for every role |

## Log

### 2026-12-22 — wave 1: rebuild to production shape

Starting point (gap analysis, same day): nothing ran end to end — the API crashed on start
(571 type errors, 0 tests ran), the website had JSX syntax errors and did not build, the Flutter app
had 347 compile errors, web and mobile called wrong API paths, push was never delivered, principal and
school-admin routes had no role guard, super-admin permissions, ad delivery, report PDFs and the parent
ID rule were missing. Roughly 40% of the plan was written.

Rebuilt in wave 1 (parallel agents, one area each):

- **API core** — app/server split, env validation, one response and error format, Zod validation,
  `authorize()` on every router, tenant guard, audit trail, rate limits tuned for Pakistani mobile
  networks, health and metrics endpoints, baseline Prisma migration, realistic seed (two institutes).
- **Identity** — login by ID, first-login SMS OTP, parent `PRT` IDs and sibling linking, rotating
  refresh tokens, lockout, TOTP 2FA, reset by SMS/email, CNIC encryption.
- **Platform** — schools, plans, subscriptions with expiry jobs, analytics, broadcasts with SMS/email,
  ads with targeting + Offers feed + stats, super-admin sub-accounts with 8 granular permissions.
- **School** — accounts with auto IDs, classes/sections/subjects/assignments, noticeboard, broadcasts,
  reports, settings, import/export.
- **Academics** — attendance + alerts + monthly summaries, homework + uploads + late flag, exams,
  marks with grading schemes, results + report cards, timetable with clash detection and change notices.
- **Communication** — conversations and messages with read receipts, Q&A with class sharing,
  parent report requests → teacher report → PDF.
- **Fees** — structures, monthly records, installments, discounts, payments and receipts, defaulters,
  reminders, online-payment flow through a mock JazzCash/EasyPaisa gateway.
- **Notifications + realtime** — one notification service (history, realtime, FCM, SMS, email),
  device tokens, preferences with per-category sound, Socket.io embedded with Redis scaling.
- **Website** — every role area and shared pages rebuilt in Next.js 14, Urdu/English, dark mode, e2e tests.
- **Mobile** — Flutter app rebuilt: role homes, offline cache/queue, FCM, Urdu/English, dark mode.

### 2026-12-22 — wave 2 (merged to main, fdf1746)

Security review (25 findings, 17 fixed in this wave), every page and flow checked against a running
API, mobile write flows verified live, unified noticeboard, Pakistan school time everywhere, S3 storage,
Docker/compose/nginx/k8s/terraform and CI, OpenAPI spec with drift test, user guides in English and Urdu.

### 2026-12-22 — wave 3 (merged to main, 20f866d)

Next.js 16 + React 19, zod 4, nodemailer 11, exceljs (replaces xlsx): **0 known vulnerabilities**.
Web session moved to an httpOnly refresh cookie with strict CSP; private uploads with signed URLs; TOTP
replay protection; throttling instead of lockout; forced change of temporary passwords; tenant-guard.
Principal timetable, fees, exams and grading pages on web and mobile.

### 2026-12-22/23 — wave 4: pricing model, AI, Phase 2

- **Pricing (owner's decision):** normal use is free for every school, college and university. Fees
  only for premium features. Institution tiers (PKR/month): FREE 0, BASIC 2,999 (cheap AI models,
  DeepSeek-class), STANDARD 6,999 (better models), PREMIUM 14,999 (top models). Premium features by
  default: teacher AI, SMS, online video classes (editable by super admin; awaiting owner confirmation).
- **Teacher AI:** on a student's question the teacher can have AI write the whole answer or refine their
  own; the teacher always reviews before sending; "AI-assisted" badge.
- **Student AI (separate, cheaper subscription):** the student can have AI check and explain the
  teacher's answer; if AI thinks the answer needs review, the teacher gets a private notice. Default
  Rs 199/month (editable). 2026-12-23 owner decision: no monthly count — 20 checks a day, then a simpler
  fallback model (super admin can change both).
- **Phase 2 built:** live classes, parent-teacher meeting booking, library, canteen with wallet,
  van GPS tracking with a DRIVER role, alumni network with an ALUMNI role.
- Checks: API 77 suites / 824 tests, web 124 tests + production build, mobile analyze clean + all tests,
  shared 83, socket 6. Migration `20261223130000_phase2_ai_billing`.

### 2026-12-23 — Student AI daily limit (owner decision)
- No monthly check count for the Student AI plan (price stays Rs 199/month). 20 checks a day on the plan's
  model; after that checks **continue** on a cheaper fallback model (default DeepSeek). The day is the
  Pakistan day (resets at midnight PKT). A daily safety cap (default 200) is the only block (429).
- Super admin → AI & pricing: daily limit, safety cap and fallback model (web + app). Every check records
  which model served it; the usage report shows checks on the fallback model.
- Migration `20261223200000_student_ai_daily_limit` (new `StudentAiDailyUsage`, `AiInteraction.fallback`).

### 2026-12-26/27 — Ease and beauty: redesign of web and app
- Two reviews first (is it easy? is it beautiful?), then one design system, [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md): a school
  skyline whose sky follows the hour, a scene for each role, one colour and icon per area of school life, "Waiting for
  you" first on every home, Lexend/Figtree/Noto Nastaliq Urdu, a pine-and-marigold theme that is easy on the eyes, dark mode.
- Every screen of the eight roles on web and app was reworked. Examples: marking attendance 6 taps → 2, entering
  marks 9 → 1 before typing, asking for a report 5 → 2, a cash fee 4 → 3 with the receipt.
- Class, subject, fee and exam names show in Urdu in Urdu mode (display only); rest days are told the same way to every role
  (weekly rest days from the school's setting; dated holidays are not covered yet).
- Independent scores, same yardstick (before → after, out of 10): web ease 6 → 8.5, beauty 6 → 8.5; app ease 6 → 8.5,
  beauty 5.5 → 8.
- Bugs found and fixed on the way: a dialog opened right after a form closed by itself; two sign-ins of one account in the same
  second shared one access token, so logging out on one device signed the other out; active students were counted
  differently on different pages; the driver's GPS was blocked on the web by our own Permissions-Policy; a password could
  reach the address bar when a form was sent before the page was ready.
- Tests: API 1,025, web 367 + 88 staff-flow + 102 live, end-to-end in a real browser 54 (72 skipped by design: screenshot captures, desktop-only flows on the phone project, one flow that reads the SMS log), app 248 (374 skipped: they need a live API), shared 83, socket 6: 0 failed.
- Not checked: a real phone (the app was judged in a browser build), real map tiles, SMS, push, full Docker build.

### 2026-12-30 — The tests that were left, and what they found
- **374 app tests** that were skipped before: 32 against a live API (all passed at once) and 342 picture tests (4 looked for
  outdated words, fixed). All 400+ pictures were then looked at one by one. `apps/mobile/tool/make_gallery_fixtures.mjs`
  records their data from a running API.
- **System check** workflow (`.github/workflows/system-check.yml`, `scripts/ci/`), on relevant pushes and every Monday:
  the Docker stack with the browser tests, real map tiles, restart, backup and restore; the production compose file with
  nginx, TLS, two API replicas, first owner and monitoring; the real app on Android 14 and Android 8 emulators, where all eight roles open
  all 97 features, attendance is marked, a notification reaches the phone's tray, GPS reaches the server and the parent
  sees the van on real tiles; the shrunk release build; an iOS build without signing.
- **Launch blocker found and fixed:** a `proxy_set_header` in each nginx location dropped `X-Forwarded-Proto`, so in
  production the API would have answered every request with `403 HTTPS_REQUIRED`.
- **Monitoring had never run:** Loki refused its config, Grafana had no dashboards, Prometheus was turned away by the HTTPS
  rule and every alert asked for metrics nobody exported. Dashboards, alerts, logs and a website probe now work and are checked.
- **Found on the phones:** on Android 8 Google's location service answered "off" while GPS was on, so the driver's van was never
  shared (the app now goes on with Android's own GPS); "Plan & billing" broke while its plan list was still loading.
- Also fixed: `backup.sh` deleted weekly and monthly copies after 7 days; `restore.sh --force` still waited for a key; the
  documented `pg_restore` command failed on Prisma's `?schema=public`; the release workflow used a Flutter version the
  app cannot build with and ignored the upload key; toasts floated in mid-page on 17 screens; reversed or untranslated
  Urdu texts; cut words on small phones with large text; doubled plan names; browser-language form messages.
- **School holidays with dates** (Eid, Pakistan Day, winter break): managed in school settings (admin, principal; web and app),
  shown by name to every role, skipped by "next school day". Migration `20261230120000_school_holidays`.
- Tests: API 1,071, web 399 + 88 staff-flow + 102 live, browser 80, app 296 + the 374 above, shared 83, socket 6.
- Not checked: a phone in the hand, real SMS (needs the gateway account), push while the app is closed (needs Firebase).

## 2026-12-31 — Cash office: CASHIER and SUPER_CASHIER

- Contract [CASH_OFFICE_CONTRACT.md](./CASH_OFFICE_CONTRACT.md); migration `20261231130000_cash_office`; API module `modules/cash`,
  collecting side of `/fee` opened to the cashier; web `/cashier`, `/super-cashier`, cash office pages for principal, administration
  and super admin; the same in the app.
- Checked: API tests in `tests/cash` with exact sums, races and access limits; every flow in a real browser and through the
  app's screens against the running API; an independent review of money and access.
- Fixed on the way: a school lost its earlier paid plan when a renewal's receipt was taken back; two sales at once gave one
  period; a cashier with an open drawer could be switched off; a lost connection could record a payment twice from the app.
- Not checked: a phone in the hand, a real printer. Until an SMS gateway is connected, give a new cashier a temporary password.

## 2026-12-31 — Every screen checked against the plan

All screens of every role, website and app, were compared with the 16 plan sections and `docs/DESIGN_SYSTEM.md`, on demo data and
as the first customer of an empty platform. What was wrong and is fixed is listed in the changelog under 2.5.0; the worst were a
new school that could not add its own teachers, table buttons cut off on laptops, "all done" on empty accounts, and scheduled
jobs that never ran when `CRON_TIMEZONE` was blank.

- Tests on the final code: API 1,171, website 570 (plus 88 + 102 against the running API), browser walks 54, app 410.
- Not checked: a phone in the hand, real SMS and push, a running video room, a moving van on a real map. Keyboard-only use and
  tablet width were only sampled.
- Left to the owner, because the plan does not say: may a teacher post notices to the noticeboard, and which platform-wide
  settings the super admin should have beyond the present ones.

## 2027-01-01 — Every feature operated on a dummy school

Every feature of every role was operated as a user, on a production-like copy (render-start.sh, real
build): about 1,000 rows on the web, 317 in the app (real screens, headless, and on Android emulators
in `system-check.yml`). Faults were fixed and operated again.

- Fees: late fee per day, discounts on earlier bills, no second bill for the same month, paisa kept.
- People: principal can add people; without an SMS company a temporary password is issued and must be
  changed at first sign-in; sign-in messages name the real wait.
- Daily work: parent told at once about an absence; decimals in marks; pass rate; Urdu in report PDFs.
- Timed jobs (fee reminders 08:00, library 07:30, absence 18:30, monthly attendance summary, plan
  expiry) were run by moving the server clock on a copy of the database.
- App feature tests: `apps/mobile/integration_test/features_*_test.dart`.
- Still waiting for outside accounts: real AI, SMS, online payments, push with the app closed.

## Needs the owner

Everything below already works in the code with a **mock** (messages are printed in the server log,
payments are simulated). Each item goes live when the owner opens the account and puts its keys in the
server's `.env` (never in the repository).

| Account / item | Why | Fills these settings |
|---|---|---|
| **Firebase project** (Google account) — FCM | Push notifications on phones | API: `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `PUSH_PROVIDER=fcm`. App: `google-services.json` (Android), `GoogleService-Info.plist` (iOS) + APNs key uploaded to Firebase |
| **SMS gateway** — one of Jazz, Zong, Telenor business SMS, or Twilio (+ approved sender ID/mask from PTA/operator) | First-login OTP, password reset, absence/fee alerts, SMS broadcasts | `SMS_PROVIDER` = `jazz` / `zong` / `telenor` / `twilio`; Jazz: `JAZZ_API_ENDPOINT`, `JAZZ_API_KEY`, `JAZZ_API_SECRET`; Zong: `ZONG_API_ENDPOINT`, `ZONG_API_KEY`; Telenor: `TELENOR_API_ENDPOINT`, `TELENOR_API_KEY`; Twilio: `TWILIO_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`; `SMS_SENDER_ID` |
| **Email provider** — SendGrid, or Mailgun/SES/Google Workspace over SMTP, with a verified sending domain | Password-reset links, email broadcasts | `EMAIL_PROVIDER=sendgrid` + `SENDGRID_API_KEY`, or `EMAIL_PROVIDER=smtp` + `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`; `FROM_EMAIL`, `FROM_NAME` |
| **File storage** — S3-compatible (AWS S3, DigitalOcean Spaces, R2) or Cloudinary | Homework files, photos, ad images when running more than one server | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (without them: local disk `UPLOAD_DIR`, fine for one server with backups) |
| **Hosting** — DigitalOcean or AWS (server or Kubernetes), managed PostgreSQL + Redis recommended | Run the API, website, database | `DATABASE_URL`, `REDIS_URL`, `API_URL`, `WEB_URL`, `NEXT_PUBLIC_API_URL`, `TRUST_PROXY=true`, `BACKUP_DIR` (+ off-site copy), secrets: `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_RESET_SECRET`, `ENCRYPTION_KEY`, `METRICS_TOKEN` |
| **JazzCash merchant account** | Online fee payment by JazzCash | `PAYMENT_GATEWAY` + the JazzCash merchant ID, password and integrity salt (adapter to be added behind the existing gateway interface when the account exists) |
| **EasyPaisa merchant account** | Online fee payment by EasyPaisa | `PAYMENT_GATEWAY` + EasyPaisa store ID and hash key (same) |
| **AI provider API keys** — DeepSeek (Basic), Anthropic (Standard/Premium; or OpenAI/OpenRouter) | Teacher AI answers and student AI checks | `AI_PROVIDER_MODE=live`, `AI_PROVIDER_DEEPSEEK_API_KEY`, `AI_PROVIDER_ANTHROPIC_API_KEY` (or `AI_PROVIDER_OPENAI_API_KEY`); models per tier are chosen in Super admin → AI & pricing |
| **Video server for live classes** — own Jitsi server (recommended) or hosted Jitsi | Public meet.jit.si may ask the first person to sign in | `JITSI_DOMAIN`, `NEXT_PUBLIC_JITSI_DOMAIN`, optional `JITSI_APP_ID` / `JITSI_APP_SECRET` |
| **Domain + SSL** | Website and API on HTTPS (e.g. `acadivo.pk`, `api.acadivo.pk`) | DNS records; `CERTBOT_DOMAIN`, `CERTBOT_EMAIL` (Let's Encrypt, free) or the cloud load balancer's certificate; `WEB_URL`, `API_URL`, `CORS_ORIGINS` |
| **Google Play developer account** (one-time fee) | Publish the Android app | Upload key (`key.properties`, keystore — keep safe), app built with `--dart-define=API_BASE_URL=https://api.<domain>/api/v1` |
| **Apple Developer Program** (yearly fee) | Publish the iOS app, APNs push | Bundle id, signing team in Xcode, APNs key for Firebase |
| **Owner decisions** | — | First production super-admin account and password (change the seed's), school onboarding, plan prices (`/super-admin/plans`), privacy policy URL for the stores |
