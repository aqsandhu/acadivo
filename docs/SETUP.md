# Local development setup

## Requirements

- Node.js 20+ and npm 10+ (npm workspaces; no pnpm/yarn needed)
- PostgreSQL 15 or 16
- Redis 7 — optional (the API falls back to an in-memory store on one instance)
- Flutter 3.24+ for the mobile app
- Optional: Docker, to run Postgres and Redis: `docker compose -f docker/docker-compose.yml up -d postgres redis`

## Steps

```bash
git clone https://github.com/aqsandhu/acadivo.git && cd acadivo
PUPPETEER_SKIP_DOWNLOAD=1 npm install

cd packages/api
cp ../../.env.example .env
#   edit .env: DATABASE_URL=postgresql://postgres@localhost:5432/acadivo?schema=public
#              JWT_ACCESS_SECRET / JWT_REFRESH_SECRET / JWT_RESET_SECRET = any different long random strings
#              REDIS_URL=redis://localhost:6379 (or leave empty)
createdb acadivo
npx prisma migrate deploy && npx prisma generate
npm run db:seed          # demo data (wipes the database) — all passwords Acadivo@123
npm run dev              # API + realtime on http://localhost:5000, Swagger UI on /api/docs

# new terminal
cd apps/web && npm run dev                      # http://localhost:3000

# mobile (Android emulator)
cd apps/mobile && flutter pub get && flutter run --dart-define=API_BASE_URL=http://10.0.2.2:5000/api/v1
```

Log in with `SA-0001`, `PRN-LHR001-0001`, `ADM-LHR001-0001`, `TCH-LHR001-0001`, `STD-LHR001-0001` or
`PRT-LHR001-0001` and the password `Acadivo@123` (full list in the root README).

SMS codes, emails and push messages are printed in the API console while the providers are `mock`
(the default), so first-login and password-reset flows can be tested without accounts.

## Tests

```bash
createdb acadivo_test                     # once; TEST_DATABASE_URL must end in _test
cd packages/api && npm test               # all suites (the test DB is emptied per suite)
npx jest -c tests/jest.config.js tests/docs/openapi.test.ts    # one file (no reset)
npm run typecheck
cd apps/web && npm test && npx playwright test
cd apps/mobile && flutter analyze && flutter test
```

## Useful commands (packages/api)

| Command | Does |
|---|---|
| `npm run db:push` | sync `schema.prisma` to the dev DB without a migration (prototyping) |
| `npx prisma migrate dev --name x` | create a migration |
| `npm run job -- <name>` | run a cron job now (e.g. `absence-alerts`, `fee-reminders`, `database-backup`) |
| `npm run docs:openapi` | regenerate `docs/openapi.yaml` after changing routes or validators |
| `npx prisma studio` | browse the database |

## Troubleshooting

| Problem | Fix |
|---|---|
| API exits with "Invalid environment variables" | the message lists the missing variable — usually a `JWT_*` secret or `DATABASE_URL` |
| "Cannot reach the database" | Postgres not running or wrong `DATABASE_URL` |
| `/api/v1/health` shows `redis: disabled` | fine for development; set `REDIS_URL` to use Redis |
| Web shows network errors | API not on `http://localhost:5000`, or set `NEXT_PUBLIC_API_URL` |
| Android emulator cannot reach the API | use `10.0.2.2` instead of `localhost`; a real phone needs your computer's LAN IP |
| `npm install` downloads Chromium | use `PUPPETEER_SKIP_DOWNLOAD=1` (PDFs are made with PDFKit) |
