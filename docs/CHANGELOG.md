# Changelog

All notable changes to the Acadivo platform will be documented in this file.

---

## [2.5.0] - 2026-12-31 — Every screen checked against the plan

- A new school is no longer stuck after onboarding: a "Set up your school" step list, the principal can add and edit teachers,
  students and parents, and there is a new **Office staff** page. New accounts see honest empty pages instead of "all done / 0%".
- Super admin: first steps on an empty platform, plan features in plain words, province follows the city, a person's school
  record (`GET /super-admin/users/:id/data`, permission USERS_DATA_VIEW, audited), an activity log without repeats.
- Tables never hide their buttons at laptop width; notices no longer cover a dialog's main button; the timetable shows only
  working days; the open tab is kept on reload; menus, titles and tiles use one name for one thing.
- Urdu: dates, ranges and counts that were drawn back to front read right to left, one way to write rupees, singular and plural,
  subjects, AI levels and notification titles in the reader's language.
- App: bottom bar per role with the same everyday pages as the website, audit log, all users, school details, office staff, fee structures and grading.
- Server: a blank `CRON_TIMEZONE` stopped every scheduled job and the first-owner set-up (reminders, alerts, auto-archive).

---

## [2.4.0] - 2026-12-31 — Cash office: cashier and super cashier

- New role **Cashier** (`CSH-…`) for each school, web and app: fees with receipts, canteen top-ups, library fines, expenses,
  bank deposits, cash drawer with daily count, day book.
- New role **Super cashier** (`SC-…`), appointed by the super admin: only the money for plans bought from Acadivo.
- **Cash office** page for the school office and for the super admin: confirm drawers, approve taking a receipt back, cashier accounts.
- Plan payments get receipt numbers (`ACD-…`) and a printable receipt; a reference is optional for cash.
- Two plan sales for one school or student at the same moment now give two periods.

---

## [2.3.1] - 2026-12-31 — Login name for the owner

- `OWNER_LOGIN_NAME` gives the platform owner a login name of their choice instead of `SA-0001`; it signs in in any
  letter case. Login IDs are now unique regardless of case in the database.
- Fixed: a super admin who reloaded a page outside `/super-admin` (profile, notifications) saw a nearly empty menu.
- Super admins reach two-step verification straight from the account menu.

---

## [2.3.0] - 2026-12-30 — System check, school holidays

- School holidays with dates (settings, web and app); every role sees the holiday's name on that day.
- The whole system is tested on every relevant push: Docker stack, production compose, Android emulator, iOS build.
- Fixed: nginx dropped the forwarded headers (the API refused every request in production), backup retention, unattended
  restore, monitoring (logs, dashboards, alerts), release signing, misplaced toasts, Urdu text direction, cut words on small phones.
- The app's `pubspec.lock` is committed.

---

## [2.2.0] - 2026-12-27 — New look, easier flows

- One design system for web and app (`docs/DESIGN_SYSTEM.md`); every screen of all eight roles redesigned, English and Urdu,
  light and dark, phone and desktop.
- Homes start with what is waiting for the person; attendance, marks, fees and reports take far fewer taps.
- Class, subject, fee and exam names in Urdu; the same rest-day message for every role.
- Fixed: dialogs closing by themselves after a form, sign-out spreading to another device, unequal student counts,
  blocked GPS for the driver's web console, password forms sent before the page was ready.

---

## [2.1.0] - 2026-12-23 — Pricing model, AI, Phase 2 modules, hardening

Status per requirement and test counts: [BUILD_LOG.md](./BUILD_LOG.md). Go-live steps: [GO_LIVE.md](./GO_LIVE.md).

### Pricing and AI
- Owner's pricing model: **normal use is free** for every institution and user (no student/teacher
  limits, only configurable abuse ceilings). Paid tiers BASIC (Rs 2,999), STANDARD (Rs 6,999) and PREMIUM
  (Rs 14,999) a month differ by AI model quality (Basic = DeepSeek-class, Standard/Premium = stronger models).
- Configurable premium features (default: teacher AI, SMS copies of notifications, online classes) with an
  entitlements helper (`402 FEATURE_NOT_IN_PLAN`).
- **Teacher AI**: generate a full answer or refine the teacher's own; the teacher always edits and sends;
  "AI-assisted" badge. **Student AI**: a separate student plan (default Rs 199 a month; since 2026-12-23 20 checks a day, then a simpler model — no monthly count; bought
  by the student or a parent) checks and explains the teacher's answer; "needs review" privately notifies
  the teacher. Safety moderation with urgent safeguarding notices; PII redaction in the AI audit log.
- AI providers DeepSeek, Anthropic, OpenAI, OpenRouter, Groq, Gemini and any OpenAI-compatible endpoint
  (keys only in env, `AI_PROVIDER_*`), timeouts, retries, circuit breaker, per-user rate limit, monthly
  quotas, cost estimate. Mock mode for development; refused in production unless `ALLOW_MOCK_AI=true`.
- Super admin → **AI & pricing** (provider/model/quota per tier, student plan, premium list, usage and cost
  per school); principal/administration → **Plan & billing** (compare, checkout, cancel, AI usage); parent →
  **AI study helper**.

### Phase 2 modules
- **Online classes** (premium): scheduling with weekly series, Jitsi rooms (optional JWT) or external links,
  join windows, automatic attendance, recordings, reminders, staff overview.
- **Parent-teacher meetings** (free): school PTM days with generated slots, teachers' own slots, race-safe
  booking, reschedule/cancel cut-off, online meetings, teacher notes, reminders, reports.
- **Library**: catalogue with copies and barcodes, CSV/XLSX import, issue/return/renew, fines (optionally to
  fees), reservations, reminders, reports, librarian duty for teachers.
- **Canteen**: bilingual menu, per-day menus, pre-orders with cutoff, per-student wallet (office top-up,
  online top-up through the gateway, parent daily limit), order states and refunds, reports, canteen-manager duty.
- **Transport** with the new **DRIVER** role (`DRV-…`): vehicles, routes with stops on a map, student
  assignment, driver app trips with live GPS (foreground service, offline batching), boarded/dropped marks,
  delay reports, "approaching" alerts, live fleet map, van attendance, 30-day track retention, stale-trip close.
- **Alumni network** with the new **ALUMNI** role (`ALM-…`, same number, old ID still signs in): opt-in
  directory, events/news with RSVP and comments, moderated jobs/internships, mentorship with school approval.
- Migration `20261223130000_phase2_ai_billing`.

### Platform and security
- Principal gets the timetable, exams, grading and fees pages (web and mobile).
- Web session: access token in memory, refresh token in the API's HttpOnly `acadivo_rt` cookie with CSRF
  checks (website and API must be same-site); strict nonce CSP incl. Jitsi and map-tile hosts.
- Private uploads with signed links (`FILE_URL_TTL_SECONDS`), S3-compatible storage (`STORAGE_DRIVER=s3`),
  public assets only for logos/ads. Throttling instead of account lockout; temporary passwords must be
  changed at first sign-in; tenant guard (`TENANT_GUARD`); production refuses unsafe configuration and the
  mock payment gateway (`ALLOW_MOCK_PAYMENTS`). Library upgrades with 0 known vulnerabilities (Next.js 16,
  React 19). Details: [SECURITY_REVIEW.md](./SECURITY_REVIEW.md).

### Docs
- User guides updated for every role (English + Urdu) and new guides for **van drivers** and **alumni**.
- New owner checklist **GO_LIVE.md / GO_LIVE.ur.md**; DEPLOYMENT (all new env vars, same-site cookie rule,
  first owner account without the seed, monitoring), ARCHITECTURE, API, DATABASE, MOBILE (driver location,
  store declarations) and README updated.

---

## [2.0.0] - 2026-12-22 — Rebuild to a working, end-to-end platform

The April 2026 code did not run (API crashed on start with 571 type errors, the website did not
build, the Flutter app had 347 compile errors, web and mobile called API paths that did not exist).
This release rebuilds it so every part works end to end. Status per requirement: [BUILD_LOG.md](./BUILD_LOG.md).

### API (packages/api)
- Express app split from the server (`src/app.ts` / `src/index.ts`), strict TypeScript, env validated at start-up.
- One response/error envelope, one `validate()` (Zod) with per-field errors, role guard on every router
  plus mount-level guards, tenant guard and per-query `tenantId` filters, ownership checks
  (student = self, parent = own children, teacher = assigned classes).
- Identity: login by ID (`ROLE-SCHOOLCODE-NNNN`, `SA-0001`), first-login password setup by SMS OTP,
  parent ID = child's ID with `PRT`, sibling linking, rotating refresh tokens with reuse detection,
  lockout, optional TOTP 2FA, password reset by SMS code or email link, field encryption for CNIC.
- Super admin: school onboarding, plans and subscriptions, suspend/delete/restore, platform analytics,
  users directory, broadcasts (in-app, push, SMS, email), advertisements with targeting and Offers feed,
  **sub-admins with granular permissions**, audit log.
- Principal and administration: accounts with auto IDs, classes/sections/subjects/assignments,
  timetable with clash check, noticeboard (pin, archive, expiry), individual/group/class/school
  notifications and messages, reports (attendance, performance, engagement, teacher activity), fee notices.
- Teaching: attendance (+ monthly summary, 3-day absence alert), homework with files, late flag and
  grading, marks with automatic grades from the school's grading scheme, results and report cards (PDF),
  Q&A with "share with class", parent report requests → teacher report → PDF.
- Fees: structures, monthly records, installments, discounts (incl. sibling), cash/online payments,
  receipts (PDF), defaulters, automatic reminders; JazzCash/EasyPaisa behind a payment-gateway interface (mock until merchant accounts).
- Notifications: one service → history + realtime + FCM push + optional SMS/email; device tokens; per-category preferences and sound.
- Realtime: Socket.io embedded in the API, Redis adapter for multiple instances, presence, read receipts.
- Cron jobs (Asia/Karachi) with locks; daily `pg_dump` backups.
- Prisma baseline migration `20261222000000_init`; realistic demo seed (two institutes).
- **OpenAPI 3.1 spec generated from the code** (`docs/openapi.yaml`, `npm run docs:openapi`), Swagger UI at
  `/api/docs` outside production, and a test that fails when the spec drifts from the routes.

### Website (apps/web)
- Next.js 14 rebuilt: one area per role (super admin, principal, administration, teacher, student, parent)
  plus shared messages, noticeboard, notifications, offers and profile; first-login and reset flows.
- English/Urdu (RTL) toggle, dark mode, responsive layout, all API paths in one file.

### Mobile (apps/mobile)
- Flutter app rebuilt: role-based home, offline cache + write queue, FCM push with per-category sound,
  Urdu + English, dark mode, secure token storage, Offers page for ads.

### Docs
- Rewritten: README, ARCHITECTURE, API, DATABASE, DEPLOYMENT, MOBILE; new BUILD_LOG (English + Urdu);
  user guides per role in English and Urdu (`docs/user-guides/`). Removed the old `docs/USER_GUIDES/`
  and `docs/MOBILE_SETUP.md`, which described screens and flows that did not exist.

---

## [1.0.0] - Initial Release (April 2026, did not run end to end)

### Platform Foundation

- Multi-tenant SaaS architecture with shared database and `tenantId` row-level isolation
- Turborepo monorepo structure for scalable development
- Docker Compose development and production configurations
- GitHub Actions CI/CD pipeline setup

### Authentication & Authorization
- JWT-based authentication with access and refresh tokens
- Role-based access control (RBAC) with 6 user roles
- Two-factor authentication (2FA) via TOTP and SMS OTP
- Account lockout after failed login attempts
- Password reset via secure token links
- Login history tracking with IP and device info

### User Management
- Super Admin: Platform-wide management
- Principal: School overview and oversight
- School Admin: Day-to-day user and academic management
- Teacher: Classroom management and grading
- Student: Self-service academic portal
- Parent: Child progress monitoring and fee payment

### School/College Management
- Tenant provisioning with subscription plans (FREE, BASIC, STANDARD, PREMIUM)
- School profile management with logo upload
- User bulk import via Excel
- Class, section, and subject management
- Teacher-subject-class-section assignment
- Weekly timetable builder with conflict detection

### Attendance System
- Daily and period-wise attendance marking
- Bulk attendance entry with present/absent/late/leave/half-day status
- Attendance summary and analytics
- Low attendance alerts (< 75%)
- Monthly attendance reports

### Homework Management
- Homework creation with title, description, attachments, and due date
- Student submission with text and file uploads
- Teacher grading with marks and feedback
- Submission status tracking (pending, submitted, late, graded)
- Automatic notifications to students

### Marks & Results
- Subject-wise marks entry with exam type classification
- Automatic grade calculation based on school grading scheme
- Customizable grading schemes per school
- Term-wise result compilation
- Result card generation with PDF download
- Rank calculation within class/section

### Fee Management
- Fee structure creation (tuition, admission, exam, lab, sports, library, transport)
- Multiple frequencies: monthly, quarterly, yearly, one-time
- Automatic fee record generation for all students
- Late fee calculation
- Payment recording (cash, bank transfer, JazzCash, EasyPaisa)
- Online payment integration with JazzCash/EasyPaisa
- PDF receipt generation
- Overdue fee tracking and automated reminders

### Communication
- Real-time messaging between all user roles
- Message types: text, image, file, voice
- Read receipts and typing indicators
- School announcements with priority levels
- Targeted announcements (all, teachers, students, parents, specific classes)
- Pinned announcements
- Notification center with categorized alerts
- Push notifications via Firebase Cloud Messaging
- SMS alerts via Twilio, JazzCash, and Zong APIs

### Q&A Forum
- Students and parents can ask questions
- Teachers can answer questions
- Subject-based categorization
- Upvoting system for helpful answers
- Question and answer history

### Report System
- Progress reports, attendance reports, behavior reports, comprehensive reports
- Parent report requests to teachers
- Report generation with PDF download
- Teacher approval workflow for report requests

### Advertisement System
- Super Admin managed advertisements
- Targeting by audience, city, and school type
- Impression and click tracking
- Priority-based ad serving
- Active/pending/expired status management

### Mobile Application
- Flutter 3.x cross-platform app (Android + iOS)
- Role-based screens for all 6 user types
- Offline support with sync queue
- Urdu and English language support
- Push notification handling
- File upload and download

### Web Application
- Next.js 14 with App Router
- React 18 with TypeScript
- Tailwind CSS styling
- Role-based route protection
- Real-time Socket.io integration
- Urdu and English i18n
- Responsive design for all devices

### Security
- Password hashing with bcrypt (cost factor 12)
- HTTPS enforcement with TLS 1.3
- Rate limiting (IP and user-based)
- Helmet.js security headers
- CORS configuration
- Input validation with Zod
- SQL injection prevention via Prisma ORM
- XSS protection with Content Security Policy
- CSRF token validation
- Comprehensive audit logging

### Database
- PostgreSQL 15 with Prisma 5 ORM
- 33 models with complete relationships
- Soft delete support
- Indexed queries for performance
- Connection pooling
- Migration system

### Infrastructure
- Docker and Docker Compose configurations
- Nginx reverse proxy with SSL
- Redis for caching, sessions, and Socket.io pub/sub
- Cloudinary for file storage
- Firebase for push notifications
- Winston logging with rotation
- Health check endpoints

---

## Known Issues

### Critical
- None identified at this time

### Medium Priority
1. **Offline sync conflicts**: When multiple edits are made offline, the sync queue may occasionally apply updates in incorrect order
2. **SMS delivery in remote areas**: JazzCash/Zong SMS delivery may be delayed in areas with poor cellular coverage
3. **Large file uploads**: Files > 15MB may timeout on slow connections

### Low Priority
1. **Urdu text alignment**: Some Urdu text may not align perfectly right-to-left in PDF exports
2. **Notification grouping**: Push notifications are not yet grouped by type on iOS
3. **Search performance**: Search across large student lists (>5000) may take 2-3 seconds

---

## Future Roadmap

### Phase 2 - Enhanced Features (Q2 2025)

- **Transport Management**: Bus routes, stops, student transport assignments
- **Library Management**: Book catalog, issue/return tracking, fines
- **Inventory Management**: School assets, equipment tracking
- **Canteen Management**: Digital menu, prepaid cards, sales tracking
- **Online Exams**: Digital quiz creation with timer and auto-grading
- **Parent-Teacher Meetings**: Schedule and manage PTM slots
- **Certificate Generation**: Auto-generate character certificates, bonafide certificates
- **Admission Management**: Online admission forms, merit lists, waiting lists
- **Staff Payroll**: Teacher and staff salary management
- **Multi-branch Support**: Manage multiple campuses under one tenant

### Phase 3 - AI & Analytics (Q3 2025)

- **AI-Powered Insights**: Predict student performance based on attendance and marks trends
- **Automated Reporting**: AI-generated monthly progress summaries
- **Smart Timetable**: AI-optimized timetable based on teacher preferences and workload
- **Chatbot Assistant**: 24/7 chatbot for student and parent queries
- **Voice Commands**: Urdu and English voice commands for mobile app
- **Anomaly Detection**: Automatic flagging of unusual patterns (fee fraud, attendance manipulation)

### Phase 4 - Ecosystem (Q4 2025)

- **Parent Community**: Forum for parents to connect and share
- **Teacher Marketplace**: Share lesson plans, worksheets, and resources
- **Integration with Government Systems**: PEC, FBISE result integration
- **White-label Solution**: Custom branding for large school chains
- **API Marketplace**: Third-party integrations for textbooks, uniforms, supplies

---

## Version History

| Version | Date | Description |
|---------|------|-------------|
| 1.0.0 | 2024 | Initial release with all core features |

---

For upcoming features and to request new functionality, please contact the Acadivo team at support@acadivo.com.pk.
