# Acadivo database

PostgreSQL 16 (15+ works) accessed through **Prisma 5**. The schema is
`packages/api/prisma/schema.prisma`; migrations are in `packages/api/prisma/migrations`
(baseline `20261222000000_init`). Demo data: `packages/api/prisma/seed.ts`.

```bash
cd packages/api
npx prisma migrate deploy      # apply migrations (production / CI)
npx prisma migrate dev         # create a new migration after editing schema.prisma (development)
npx prisma generate            # regenerate the client
npm run db:seed                # demo data — WIPES the database first (refused in production)
npx prisma studio              # browse data
```

## Conventions

- Primary keys: `id String @default(uuid())`. Role profiles (`Principal`, `SchoolAdmin`, `Teacher`,
  `Student`, `Parent`, `SuperAdminProfile`) use `userId` as their key (one-to-one with `User`).
- **Soft delete** on almost every table: `isDeleted`, `deletedAt`; queries filter `isDeleted: false`.
- **Audit columns**: `createdAt`, `updatedAt`, `createdBy`, `updatedBy`.
- Money is `Decimal` (PKR); serialised to JSON as strings.
- Calendar dates (attendance day, due dates) are stored as UTC midnight of the Pakistan date.
- Sensitive fields are encrypted in the application before they are stored (AES-256-GCM,
  `ENCRYPTION_KEY`): CNIC/B-Form (`User.cnic`, searchable through the keyed hash `cnicHash`) and 2FA
  secrets. Passwords are bcrypt hashes; OTP codes and refresh tokens are stored only as hashes.

## Tenant isolation

One database, shared schema, **row-level tenancy**: every table holding school data has a required
`tenantId` column (foreign key to `Tenant`) and indexes that start with it.

1. The access token carries the user's tenant; `authMiddleware` re-reads it from the database.
2. `tenantGuard()` rejects any request that names a different tenant (header `x-tenant-id`,
   `:tenantId`, `tenantId` in query/body).
3. Every service query includes `tenantId: req.user.tenantId`; ownership checks then narrow it
   (student → self, parent → `StudentParent` links, teacher → `TeacherSubject` / class-teacher /
   `ClassSchedule`).
4. Background jobs run per school inside `runWithTenant(tenantId, fn)` (`src/lib/prisma.ts`), which
   adds the tenant filter automatically to queries on tenant tables.
5. Unique constraints are per school where they should be (`[rollNumber, tenantId]`,
   `[code, tenantId]` for subjects, `[email, tenantId]`, …), so two schools can reuse the same values.

Super admins belong to an internal `SYSTEM` tenant (code `SYSTEM`) and may query across tenants.
Platform-level tables without a tenant: `PlatformPlan`, `Advertisement` (targets tenants through
`targetTenantIds`), `IdCounter`, `RefreshToken`, `OtpCode`, `SuperAdminProfile`.

> The owner's brief asked for "each school's data in a separate tenant". Row-level tenancy gives
> that separation with one database to operate and back up. If a customer ever needs a physically
> separate database, the same code can run as a dedicated deployment for that school.

## Models

### Platform and identity

| Model | Purpose / key fields |
|---|---|
| `Tenant` | A school, college or university: `name`, `code` (e.g. `LHR001`, used in IDs), `type` (SCHOOL/COLLEGE/UNIVERSITY), `city`, `province`, `status` (ACTIVE/SUSPENDED/PENDING/INACTIVE), `subscriptionPlan`, `subscriptionExpiry`, quotas (`maxStudents`, `maxTeachers`, `maxStorageMb`, `smsQuotaMonthly`) and usage counters. |
| `User` | Every account. `uniqueId` (login ID, unique), `role` (SUPER_ADMIN, PRINCIPAL, ADMIN, TEACHER, STUDENT, PARENT), `tenantId`, names, `phone`, `email`, `passwordHash`, `passwordSetupRequired` (true until first-login OTP), lockout (`loginAttempts`, `lockUntil`), 2FA fields, preferences (`language`, `darkMode`, `soundEnabled`). |
| `Principal`, `SchoolAdmin`, `Teacher`, `Student`, `Parent` | Role profiles. `Student`: `rollNumber`, `admissionNumber`, `classId`, `sectionId`, `status`. `Teacher`: `employeeId`, class-teacher assignment, `status`. `SchoolAdmin.permissions` (JSON). |
| `SuperAdminProfile` | `isOwner` and granular `permissions[]` for super-admin sub-accounts. |
| `StudentParent` | Links a student to one or more parents (`relation`, `isPrimary`). Siblings share a parent. |
| `IdCounter` | Per-school, per-role counters behind `ROLE-SCHOOLCODE-NNNN` IDs. |
| `RefreshToken` | Hashed rotating refresh tokens grouped in families (reuse detection), device info. |
| `OtpCode` | Hashed SMS codes / email tokens for first login and password reset (expiry, attempts). |
| `LoginHistory`, `AuditLog` | Sign-ins (success/failure, IP, device) and the audit trail of changes. |
| `PlatformPlan`, `SchoolSubscription` | Subscription plans (FREE/BASIC/STANDARD/PREMIUM with prices and limits) and each school's subscription periods. |
| `Setting` | Per-school key/value settings (`[tenantId, key]` unique). |

### Academic structure

| Model | Purpose |
|---|---|
| `Class`, `Section` | Classes (e.g. "Class 8", "First Year Pre-Medical") per academic year, each with sections. |
| `Subject` | School subjects (`code` unique per school). |
| `TeacherSubject` | Which teacher teaches which subject to which class/section in which year. |
| `ClassSchedule` | Timetable periods: class, section, subject, teacher, `dayOfWeek` (0 = Sunday), `periodNumber`, times, room. Unique per class/section/day/period/year. |

### Daily work

| Model | Purpose |
|---|---|
| `Attendance` | One row per student per day (and period when used): PRESENT, ABSENT, LATE, LEAVE, HALF_DAY, EXCUSED; who marked it. |
| `AttendanceAlert` | Raised after 3 consecutive absent school days (`ATTENDANCE_ABSENCE_ALERT_DAYS`); parent notified. |
| `AttendanceMonthlySummary` | Per student per month counts and percentage (cron + on demand). |
| `Homework`, `HomeworkSubmission` | Assignments with attachments and deadline; submissions with `isLate`, marks, feedback, grading teacher. |
| `Exam`, `Mark` | Exams per class/subject; marks per student with percentage and grade from the grading scheme. |
| `GradingScheme` | The school's grading formula: grade bands (JSON), pass percentage, pass-in-every-subject rule. |
| `Result`, `ResultDetail` | Compiled term results (totals, grade, GPA, rank, status, remarks, published flag) and per-subject lines. |
| `ReportRequest` | Parent's progress-report request (or teacher-initiated report): status, teacher remarks, behaviour rating, report data, generated PDF. |
| `Question` | Student → teacher Q&A; `isSharedWithClass` when the teacher allows the class to see it. |

### Communication

| Model | Purpose |
|---|---|
| `Conversation`, `ConversationMember` | Direct, group, class or school conversations; per-member unread count and last read time. |
| `Message`, `MessageReadReceipt` | Messages (text/attachments, reply-to) and per-reader seen receipts. |
| `Notification` | Every notification delivered to a user (history + read state + deep-link `data`). |
| `NotificationPreference` | Per user per category: push / email / SMS / in-app / sound switches, quiet hours. |
| `UserPreference` | Other per-user key/value preferences. |
| `DeviceToken` | FCM tokens per device (platform, app version, last seen). |
| `BroadcastLog` | Record of each broadcast (sender, audience, channels, recipient/SMS/email counts). |
| `Announcement` | Noticeboard: category (GENERAL/EXAM/HOLIDAY/EVENT), priority, audience (roles, class, section), pinned, archived, expiry. |

### Fees

| Model | Purpose |
|---|---|
| `FeeStructure` | Fee heads per class/year: type (TUITION, ADMISSION, EXAM, …), amount, frequency (MONTHLY, QUARTERLY, SEMESTERLY, YEARLY, ONE_TIME), due day, late fee per day. |
| `FeeRecord` | A student's bill for a period: amount, discount, fine, final amount, paid, balance, status (PAID/UNPAID/PARTIAL/WAIVED/OVERDUE), due date, receipt number. |
| `Installment` | A fee record split into instalments (qist). |
| `FeeDiscount` | Per-student discounts (amount or percentage, reason/category, validity) — including sibling discounts. |
| `FeePayment` | Each payment (cash, bank, JazzCash, EasyPaisa, card): amount, method, gateway reference, receipt, who received it. |

### Advertising

| Model | Purpose |
|---|---|
| `Advertisement` | Ad content (image/video/text, link, call-to-action), targeting (roles, provinces, cities, school types, specific schools), schedule, status, counters. |
| `AdImpression` | View/click events per user for statistics. |

## Enums

Defined at the top of `schema.prisma`: `UserRole`, `TenantType`, `TenantStatus`, `SubscriptionPlan`,
`AttendanceStatus`, `HomeworkStatus`, `HomeworkSubmissionStatus`, `ExamType`, `ExamStatus`, `ResultTerm`,
`ResultStatus`, `ReportRequestStatus`, `ReportRequestType`, `QuestionStatus`, `ConversationType`,
`MessageType`, `NotificationType`, `NotificationPriority`, `NotificationCategory`, `AnnouncementCategory`,
`AnnouncementPriority`, `AnnouncementTargetAudience`, `FeeType`, `FeeFrequency`, `FeeStatus`,
`PaymentMethod`, `AdTargetAudience`, `AdStatus`, `AdPlacement`, `AdImpressionType`, `OtpPurpose`,
`OtpChannel`, `AuditAction`, `AuditSeverity`, … The OpenAPI component schemas use the same values.

## Backups and restore

- The API's `database-backup` job runs `pg_dump --format=custom` at 02:00 (Asia/Karachi) into
  `BACKUP_DIR` and keeps `BACKUP_RETENTION_DAYS` days (needs `pg_dump` on the server/container).
  Copy that directory off the server (S3, another region) — a backup on the same disk is not a backup.
- Managed Postgres (AWS RDS, DigitalOcean) should also have automated snapshots / point-in-time recovery on.
- Restore: `pg_restore --clean --no-owner --dbname "$DATABASE_URL" acadivo_YYYY-MM-DDTHH-MM-SS.dump`, then
  `npx prisma migrate deploy`.

See [DEPLOYMENT.md](./DEPLOYMENT.md#backups) for the full checklist.
