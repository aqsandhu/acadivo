# Acadivo build contract (shared by every agent working on the build)

Owner's requirements: /mnt/project-files/acadivo/requirements.md (verbatim). Gap analysis: /mnt/project-files/acadivo/gap-analysis.md.
Goal: a production-ready, polished ("masterpiece") multi-tenant school/college platform for Pakistan. Everything must really work end to end.

## Repo rules
- Monorepo: packages/api (Express+Prisma+Postgres), packages/socket, packages/shared, apps/web (Next.js), apps/mobile (Flutter).
- Work ONLY inside the files/dirs your brief says you own. If you must touch another area, make the smallest possible additive change and say so in your final report.
- Do NOT run git commit / checkout / stash / reset / clean / push. The lead commits. Never delete existing code without a reason in your report.
- Repo is PUBLIC: never write secrets. Real values only in gitignored .env files; document new vars in /.env.example.
- Do not sign up for any external service or spend money. External providers (SMS, email, FCM push, S3/Cloudinary, JazzCash/EasyPaisa) sit behind an interface with a working "mock/console" implementation chosen by env var.

## Local environment (already running)
- Postgres 16 on localhost:5432, user `postgres`, no password. DBs: `acadivo` (dev), `acadivo_test` (tests). Redis on localhost:6379.
- packages/api/.env exists (gitignored) with DATABASE_URL, JWT_* secrets.
- Schema changes: additive, careful edits to packages/api/prisma/schema.prisma are allowed for any agent that needs them (keep edits small, re-read the file just before editing because others edit it too). Apply with `cd packages/api && npx prisma db push --skip-generate --accept-data-loss && npx prisma generate`. The lead creates the formal migration later.
- Flutter SDK: /home/user/flutter/bin (add to PATH). Node 22.
- Others are building at the same time: tsc / test output will show other people's errors. Filter to your files.

## API contract
- Base path `/api/v1`. Mounts (packages/api/src/index.ts): /auth, /teacher, /student, /parent, /principal, /school-admin, /super-admin, /fee, /result, /report, /communication, /advertisement, /upload, /qa, /exams, /homework, /timetable, /attendance, /marks, /health, /export, /import, /notifications (new, owned by CORE), /users/me (CORE).
- Roles (Prisma enum UserRole): SUPER_ADMIN, PRINCIPAL, ADMIN (= school/college administration), TEACHER, STUDENT, PARENT. Clients must use these exact strings.
- Auth: `authMiddleware` sets `req.user = { id, userId, role, tenantId, uniqueId }` (id === userId). Use `authorize(...roles)` from middleware/auth on EVERY router/route. Every query on tenant data MUST filter by `tenantId: req.user.tenantId` (SUPER_ADMIN may cross tenants). Ownership checks for student/parent/teacher resources are mandatory (a parent sees only own children, a student only self, a teacher only assigned classes).
- Validation: `validate(schema, source?)` from middleware/validate accepts Zod (preferred for new code), Joi or express-validator arrays. Invalid input → 400 with details.
- Responses: `ApiResponse.success(res, data, message?, status?, meta?)` from utils/ApiResponse → `{ success, message, data, meta? }`. Errors: throw `ApiError` (utils/ApiError) → `{ success:false, message, error:{ code, details? } }`. List endpoints return `data: items[]` and `meta: { page, limit, total, totalPages }`.
- Login response: `{ success, data: { user: {id, uniqueId, role, tenantId, firstName, lastName, ...}, tokens: { accessToken, refreshToken } } }`.
- IDs: `ROLE-SCHOOLCODE-NNNN` e.g. `STD-LHR001-0123`, `TCH-LHR001-0045`, `PRN-` principal, `ADM-` administration, `PRT-` parent. A parent's ID = their child's student ID with `STD` replaced by `PRT` (one parent account per child-ID; siblings may link to an existing parent by phone). Super admin: `SA-0001`.
- Notifications: one service `services/notification.service.ts` → saves Notification row (history), emits realtime via `realtime` module, sends push via push provider (FCM behind interface), optional SMS/email. Device tokens: POST /api/v1/notifications/device-token.
- Realtime: Socket.io embedded in the API (src/realtime/). Canonical event names live in packages/shared (src/constants/socketEvents.ts): `message:new`, `message:read`, `notification:new`, `typing`, `presence`. Web and mobile use these exact names.
- Ads never appear on daily-work pages; only as a notification + an "Ads/Offers" page.

## Quality bar
- TypeScript strict-clean (`npx tsc --noEmit` zero errors in your files), tests for every endpoint you touch (jest + supertest against `acadivo_test`), web `next build` passes, `flutter analyze` zero errors.
- UI: clean, modern, accessible, fast on slow internet, Urdu (RTL) + English, dark mode.
