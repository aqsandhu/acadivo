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
| 1 | Core concept — one platform, tenant per institute, one website + one app, role detected at login, no cross-school data | **DONE** | Row-level tenancy (`tenantId` on every table, `tenantGuard`, per-query filters) — [DATABASE.md](./DATABASE.md#tenant-isolation); login returns role → web `src/middleware.ts` / mobile router send each role to its own home |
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
| 7 | Timetable — principal/admin builds it, teacher and student see theirs, change → notification | **PARTIAL** | API `/timetable*` (clash check, `TIMETABLE_CHANGE` notification) allows PRINCIPAL and ADMIN; web editor `/admin/timetable` and mobile editor for administration. Gap: the principal's web area has no timetable page (the principal can only do it through the API today) |
| 8 | Fees — structure (monthly/quarterly/annual, discounts, installments), status paid/unpaid/partial, due-date auto reminder, received payments visible to student & parent, defaulters list for principal | **DONE** (online payment = **OWNER**) | API `/fee/*` (structures, records, generate, installments, discounts incl. sibling, payments, receipts PDF, defaulters, reminders, pay-online), cron `fee-reminders`; web `/admin/fees`, `/student/fees`, `/parent/fees`, principal reports → Fees; mobile Fee collection, Fees, Fee defaulters. Gap: principal's web area shows defaulters but fee structures are edited from the administration area |
| 9 | Results — subject-wise marks, automatic grades from the administration's grading formula, student/parent see results, principal school-wide academic report | **DONE** | API `/marks*`, `/result/grading-schemes*`, `/result/compile|publish`, `/result/{id}/card.pdf`, `/principal/reports/academic`; web `/teacher/marks`, `/admin/grading`, `/admin/exams`, `/student|parent/results`; mobile Enter marks, Results |
| 10 | Noticeboard — school-wide announcements (exam/holiday/event), principal posts to all, pin important, archive | **DONE** | API `/principal/notices*`, `/school-admin/announcements*` (pin, archive, expiry), cron `notices-archive`; web `/notices`; mobile Noticeboard |
| 11 | Mobile app — same login, role dashboards, push, offline cache, Urdu + English, dark mode, notification sound settings, light on slow internet / old phones | **DONE** (push live = **OWNER**; store release = **OWNER**) | `apps/mobile` — see [MOBILE.md](./MOBILE.md). Release needs the owner's signing key, Firebase files, Google Play / Apple accounts |
| 12 | Website — simple UI, responsive, Urdu/English toggle, fast on slow internet, HTTPS, modern browsers | **DONE** (HTTPS live = **OWNER**) | `apps/web` (Next.js, Tailwind, RTL, dark mode, Playwright e2e in `apps/web/e2e`); HTTPS comes with the domain + certificate at deployment |
| 13 | Super Admin panel — super-admin sub-accounts with chosen permissions, onboard school (name, city, type), school admin account, plans Free/Basic/Standard/Premium, monitor activity, platform stats, suspend/delete school, system-wide email/SMS/notification, ads, access to all users' data | **DONE** | API `/super-admin/admins*` + `requireSuperAdminPermission` (8 permissions), `/schools` (+ `/accounts`, `/status`, delete/restore), `/plans`, `/subscriptions`, `/analytics`, `/announcements` (channels IN_APP/PUSH/SMS/EMAIL), `/users`, `/audit-logs`; web `/super-admin/team`, `/users`, `/audit`, … |
| 14 | Security & privacy — separate tenant data, RBAC, JWT, encryption at rest and in transit, automated backups, security standards | **PARTIAL** | Done: tenant isolation (row-level, not one database per school — see DATABASE.md), RBAC on every route, JWT + rotating refresh tokens, lockout, rate limits, 2FA, AES-256-GCM field encryption (CNIC, 2FA secrets), audit log, daily `pg_dump`. Needs deployment: TLS certificate, disk/database encryption on the host, off-site backup copy (`BACKUP_DIR`). Independent review: `docs/SECURITY_REVIEW.md` |
| 15 | Tech stack — Next.js, Flutter, Node/Express, PostgreSQL, Socket.io, FCM, S3/Cloudinary, AWS/DigitalOcean, Jazz/Zong/Telenor/Twilio SMS, SendGrid/Mailgun | **DONE** (accounts = **OWNER**) | All in place behind provider interfaces with mock defaults. Storage: Cloudinary or local disk (S3 adapter not written yet). Email: SMTP (Mailgun works over SMTP) or SendGrid |
| 16 | Future features — live classes, AI Q&A, parent-teacher meeting booking, library, transport GPS, canteen, alumni | **PHASE-2** | Not started, as agreed (Phase 2) |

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

### 2026-12-22 — wave 2 (in progress)

Fixing and polishing in parallel: security review, API/web/mobile polish, deployment files, and this
documentation (OpenAPI spec generated from the code with a drift test, Swagger UI at `/api/docs`,
rewritten docs, user guides per role in English and Urdu).

## Needs the owner

Everything below already works in the code with a **mock** (messages are printed in the server log,
payments are simulated). Each item goes live when the owner opens the account and puts its keys in the
server's `.env` (never in the repository).

| Account / item | Why | Fills these settings |
|---|---|---|
| **Firebase project** (Google account) — FCM | Push notifications on phones | API: `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `PUSH_PROVIDER=fcm`. App: `google-services.json` (Android), `GoogleService-Info.plist` (iOS) + APNs key uploaded to Firebase |
| **SMS gateway** — one of Jazz, Zong, Telenor business SMS, or Twilio (+ approved sender ID/mask from PTA/operator) | First-login OTP, password reset, absence/fee alerts, SMS broadcasts | `SMS_PROVIDER` = `jazz` / `zong` / `telenor` / `twilio`; Jazz: `JAZZ_API_ENDPOINT`, `JAZZ_API_KEY`, `JAZZ_API_SECRET`; Zong: `ZONG_API_ENDPOINT`, `ZONG_API_KEY`; Telenor: `TELENOR_API_ENDPOINT`, `TELENOR_API_KEY`; Twilio: `TWILIO_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`; `SMS_SENDER_ID` |
| **Email provider** — SendGrid, or Mailgun/SES/Google Workspace over SMTP, with a verified sending domain | Password-reset links, email broadcasts | `EMAIL_PROVIDER=sendgrid` + `SENDGRID_API_KEY`, or `EMAIL_PROVIDER=smtp` + `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`; `FROM_EMAIL`, `FROM_NAME` |
| **File storage** — Cloudinary (S3 adapter not written yet) | Homework files, photos, ad images when running more than one server | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (without them: local disk `UPLOAD_DIR`, fine for one server with backups) |
| **Hosting** — DigitalOcean or AWS (server or Kubernetes), managed PostgreSQL + Redis recommended | Run the API, website, database | `DATABASE_URL`, `REDIS_URL`, `API_URL`, `WEB_URL`, `NEXT_PUBLIC_API_URL`, `TRUST_PROXY=true`, `BACKUP_DIR` (+ off-site copy), secrets: `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_RESET_SECRET`, `ENCRYPTION_KEY`, `METRICS_TOKEN` |
| **JazzCash merchant account** | Online fee payment by JazzCash | `PAYMENT_GATEWAY` + the JazzCash merchant ID, password and integrity salt (adapter to be added behind the existing gateway interface when the account exists) |
| **EasyPaisa merchant account** | Online fee payment by EasyPaisa | `PAYMENT_GATEWAY` + EasyPaisa store ID and hash key (same) |
| **Domain + SSL** | Website and API on HTTPS (e.g. `acadivo.pk`, `api.acadivo.pk`) | DNS records; `CERTBOT_DOMAIN`, `CERTBOT_EMAIL` (Let's Encrypt, free) or the cloud load balancer's certificate; `WEB_URL`, `API_URL`, `CORS_ORIGINS` |
| **Google Play developer account** (one-time fee) | Publish the Android app | Upload key (`key.properties`, keystore — keep safe), app built with `--dart-define=API_BASE_URL=https://api.<domain>/api/v1` |
| **Apple Developer Program** (yearly fee) | Publish the iOS app, APNs push | Bundle id, signing team in Xcode, APNs key for Firebase |
| **Owner decisions** | — | First production super-admin account and password (change the seed's), school onboarding, plan prices (`/super-admin/plans`), privacy policy URL for the stores |
