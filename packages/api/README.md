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

## Adding an endpoint

1. Route in `src/modules/<module>/<module>.routes.ts` with `authorize(...roles)` and `validate(zodSchema, source)`.
2. Service queries filtered by `tenantId` + ownership check; respond with `ApiResponse.success`.
3. Test in `tests/` (jest + supertest).
4. `npm run docs:openapi` — `tests/docs/openapi.test.ts` fails until the spec lists the new route with
   the same roles. Response schemas for new resources go in `scripts/openapi/components.ts`.

## Tests

`npm test` runs every suite in band. On a full run the test database is emptied before each suite;
when you run selected files (`npx jest -c tests/jest.config.js tests/core/health.test.ts`) the reset
is skipped so people sharing one test database do not wipe each other's data
(`TEST_DB_RESET=on|off` forces either). Helpers: `tests/helpers` — `createTenant`, `createUser(role)`,
`loginAs(role)`.
