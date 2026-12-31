# Acadivo

**One platform for every school, college and university in Pakistan** — a multi-tenant school
management and communication system with one website and one mobile app (Android + iOS).
Each institute is its own private tenant; principals, administration, teachers, students,
parents, van drivers and alumni sign in with the ID their institute gives them and see their own
dashboard, in English or Urdu.

**Normal use is free** for every school, college and university, with no limit on students or teachers.
A paid plan (Basic Rs 2,999 · Standard Rs 6,999 · Premium Rs 14,999 a month) adds AI help for teachers,
SMS alerts and online classes; the plans differ by the quality of the AI model. Students can buy their own
small AI study-helper plan (default Rs 199 a month; 20 checks a day, then answers continue with a simpler AI
model — no monthly count). All prices and limits are editable by the super admin.

> Status (2026-12-23): rebuilt end to end, plus AI, billing and the Phase 2 modules — see
> [docs/BUILD_LOG.md](docs/BUILD_LOG.md) ([اردو](docs/BUILD_LOG.ur.md)) for the status of every requirement,
> and [docs/GO_LIVE.md](docs/GO_LIVE.md) ([اردو](docs/GO_LIVE.ur.md)) for the steps to production.

## Features by role

| Role | What they can do |
|---|---|
| **Super Admin** (platform owner) | Onboard schools/colleges/universities/institutes/academies, create their principal and administration accounts, plans (Free, Basic, Standard, Premium) and subscriptions, **AI & pricing** (provider and model per plan, monthly AI quotas, student AI plan price, which features are premium, AI usage and cost per school), activate / suspend / delete schools, platform analytics, system-wide notifications by in-app, push, SMS and email, advertisements targeted by role and area (shown only as a notification and on the Offers page), view any user's data, audit log, and **other super admins with only the permissions you give them**. |
| **Principal** | Notify or message teachers, students and parents individually, by class or the whole school; noticeboard; attendance and academic reports, fee defaulters, teacher activity, report requests; **timetable, exams, grading and fees pages**; **Plan & billing**; overview of online classes; PTM days; library, canteen, transport and alumni. |
| **Administration** | Create teacher, student and parent accounts (IDs generated automatically, the parent account is created with the student), bulk import, classes, sections, subjects, teacher assignments, timetable, exams and grading formula, fees (structures, discounts, installments, payments, receipts, reminders), notifications, noticeboard, reports and analytics, settings; **Plan & billing**; **PTM days**, **library** (catalogue, issue/return, fines, reservations), **canteen** (menu, orders, wallets), **transport** (drivers, vans, routes and stops on a map, live map, van attendance), **alumni** (move graduates, events, job moderation, mentorship approvals). |
| **Teacher** | Daily attendance, homework with files and deadlines, grading and feedback, subject marks (grades calculated automatically), answer student questions (optionally share with the class) — **with AI: write the whole answer or improve their own, always reviewed before sending**; progress reports and parent report requests (PDF), timetable, **live online classes with automatic attendance (Jitsi)**, **parent-meeting times and notes**, library (and the library desk / canteen counter if given the duty), message students and parents of their classes. |
| **Student** | Dashboard, ask teachers questions any time, **AI check & explanation of the teacher's answer (own plan)**, homework view and online submission, timetable, attendance history, results and marks, fees, **online classes**, **library**, **canteen orders**, **school van live location**, **alumni mentors and jobs**, notices and notifications. |
| **Parent** | One account per child-ID (brothers and sisters share it): attendance, homework status, results, timetable, fees with reminders and receipts, message teachers, request a progress report and download the PDF; automatic alert after 3 days' absence; **book parent-teacher meetings**, **the child's online classes**, **school van on a live map with "approaching" alerts**, **canteen orders, wallet and daily limit**, **library books**, **AI study helper for the child**. |
| **Van driver** (`DRV-…`) | Mobile app: my van, route and students; start the morning pickup / afternoon drop, share live location only during the trip, mark each child boarded / dropped / absent, report a delay, end the trip. |
| **Cashier** (`CSH-…`) | The school's cash desk on the web and in the app: take fees (cash, bank, JazzCash, EasyPaisa) with a printed receipt, unpaid fees and reminders, canteen top-ups, library fines, small expenses and bank deposits, open the drawer in the morning, count and close it in the evening. Cannot change what is owed; a wrong receipt is taken back only with the office's approval. |
| **Super cashier** (`SC-…`, appointed by the super admin) | Money for plans that schools and students buy from Acadivo: sales, receipts, plans about to end, own drawer. Never sees a school's own fees. |
| **Alumni** (`ALM-…`, former students) | Events and news with RSVP, directory with opt-in privacy, jobs and internships (posts reviewed by the institution), mentoring current students, own profile. |

Everyone: realtime chat with seen/unseen receipts, notification history, push notifications, Urdu
(right-to-left) and English, dark mode, password reset by SMS or email, optional two-factor login.

## Tech stack

| Layer | Technology |
|---|---|
| API | Node.js 20+, Express 4, TypeScript (strict), Prisma 5, Zod, JWT, Socket.io (embedded), node-cron, PDFKit |
| Database | PostgreSQL 15/16 (row-level multi-tenancy), Redis 7 (optional; needed for several API servers) |
| Website | Next.js 16 (App Router), React 19, Tailwind CSS, Radix UI, socket.io-client, Leaflet maps |
| Mobile | Flutter 3.24+ (Riverpod, go_router, dio, Hive offline cache, Firebase Cloud Messaging, geolocator, flutter_map) |
| Providers | FCM push, SMS (Jazz / Zong / Telenor / Twilio), email (SMTP / SendGrid), files on disk or S3-compatible storage, AI (DeepSeek, Anthropic, OpenAI, OpenRouter, Groq, Gemini), Jitsi video, OpenStreetMap tiles, payment gateway (JazzCash / EasyPaisa to come) — each behind an interface with a mock / free default |
| Ops | Docker, docker-compose, nginx + Let's Encrypt, Prometheus/Grafana, Terraform/K8s starters |

## Quick start (local)

Requirements: Node.js 20+, PostgreSQL 15/16, optionally Redis 7. Flutter 3.24+ for the app.

```bash
git clone https://github.com/aqsandhu/acadivo.git && cd acadivo
PUPPETEER_SKIP_DOWNLOAD=1 npm install

# 1. API
cd packages/api
cp ../../.env.example .env      # set DATABASE_URL and JWT_ACCESS_SECRET / JWT_REFRESH_SECRET / JWT_RESET_SECRET
createdb acadivo                # or use docker: docker compose -f ../../docker/docker-compose.yml up -d postgres redis
npx prisma migrate deploy && npx prisma generate
npm run db:seed                 # demo data — wipes the database first
npm run dev                     # http://localhost:5000   API docs: http://localhost:5000/api/docs

# 2. Website (new terminal)
cd apps/web
npm run dev                     # http://localhost:3000   (NEXT_PUBLIC_API_URL defaults to http://localhost:5000/api/v1)

# 3. Mobile (optional)
cd apps/mobile && flutter pub get
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:5000/api/v1
```

Without SMS/email/push/AI/payment accounts everything still works in development: messages and OTP
codes are printed in the API's console, AI answers come from a built-in mock and payments use a simulated
checkout page (mock providers). In production the mock AI and mock payments are switched off.

## Demo logins

Password for every demo account: **`Acadivo@123`** (demo data only; `SEED_PASSWORD` changes it).

| Role | Allama Iqbal Public School, Lahore (`LHR001`) | Quaid-e-Azam Science College, Karachi (`KHI001`) |
|---|---|---|
| Super Admin | `SA-0001` (platform) | |
| Principal | `PRN-LHR001-0001` | `PRN-KHI001-0001` |
| Administration | `ADM-LHR001-0001` | `ADM-KHI001-0001` |
| Teacher | `TCH-LHR001-0001` … `TCH-LHR001-0006` | `TCH-KHI001-0001` … `TCH-KHI001-0006` |
| Student | `STD-LHR001-0001` … `STD-LHR001-0030` | `STD-KHI001-0001` … `STD-KHI001-0020` |
| Parent | `PRT-LHR001-0001` (parent of `STD-LHR001-0001`), … | `PRT-KHI001-0001`, … |
| Van driver | `DRV-LHR001-0001` | `DRV-KHI001-0001` |
| Cashier | `CSH-LHR001-0001` | `CSH-KHI001-0001` |
| Super cashier | `SC-0001` (platform) | |
| Alumni | `ALM-LHR001-0031` … `ALM-LHR001-0033` | `ALM-KHI001-0021` … `ALM-KHI001-0023` |

**ID format**: `ROLE-SCHOOLCODE-NNNN` — `PRN` principal, `ADM` administration, `TCH` teacher, `STD`
student, `PRT` parent, `DRV` van driver, `CSH` cashier, `ALM` alumni; the platform's own are `SA` and `SC`. A parent's ID is the child's student ID with `PRT`
instead of `STD`; siblings share one parent account, so a few `PRT` numbers do not exist. An alumnus keeps
the student number (`STD-LHR001-0031` → `ALM-LHR001-0031`). `PRT-LHR001-0003` shows a 3-day absence alert.

**Plans**: `LHR001` is on **Standard** (teacher AI, SMS copies, online classes — three upcoming live classes),
`KHI001` is on **Free** (everything for daily work; AI and online classes answer "not in your plan").
`STD-LHR001-0001` has the **Student AI** plan (3 of 20 checks used today). In development AI answers come from
the built-in mock. Super admin → payments shows the two offline payments (bank transfer, JazzCash).

**Phase 2 demo data** in both institutes: the van driver's vehicle, route, four stops and six riders
(`STD-…-0001` … `0006`, parents see the van), library books with loans (one overdue) and a hold, canteen
items with the next school day's menu, wallets and orders (`PRT-…-0001`, `PRT-…-0002`), a parent-teacher
meeting day on the coming Saturday with one booked slot (`PRT-…-0001`), and the alumni network (reunion
event, job post, mentorship request from `STD-…-0001`). The seed prints every demo ID when it finishes.

**Never run the seed on a production server** — it deletes all data and creates accounts with a known
password (with `NODE_ENV=production` it refuses unless `--force-demo` is given, for a demo server). The
production owner account is created with `npm run bootstrap:owner` as described in
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#first-super-admin-production).

## Repository layout

```
packages/api        Express + Prisma API, realtime, cron jobs (see packages/api/README.md)
packages/shared     shared types and socket event names
packages/socket     optional extra realtime node (Redis)
apps/web            Next.js website
apps/mobile         Flutter app (Android + iOS)
docker/             Dockerfiles, compose files, nginx
infrastructure/     Terraform + Kubernetes starters
monitoring/         Prometheus / Grafana
docs/               documentation, openapi.yaml, user guides
```

## Documentation

| Document | For |
|---|---|
| [docs/BUILD_LOG.md](docs/BUILD_LOG.md) · [Urdu](docs/BUILD_LOG.ur.md) | requirement status, what the owner needs to provide |
| [docs/user-guides/](docs/user-guides/README.md) | step-by-step guides per role, English and Urdu |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | how the system fits together (diagram) |
| [docs/API.md](docs/API.md) · [docs/openapi.yaml](docs/openapi.yaml) | REST API (Swagger UI at `/api/docs`) |
| [docs/DATABASE.md](docs/DATABASE.md) | data model and tenant isolation |
| [docs/GO_LIVE.md](docs/GO_LIVE.md) · [Urdu](docs/GO_LIVE.ur.md) | owner's ordered checklist from domain to the first school |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | environment variables, Docker, first owner account, HTTPS, backups, monitoring, scaling |
| [docs/AI_AND_BILLING_CONTRACT.md](docs/AI_AND_BILLING_CONTRACT.md) | pricing model, AI and billing endpoints |
| [docs/MOBILE.md](docs/MOBILE.md) | app builds, Firebase, signing, store release |
| [docs/CHANGELOG.md](docs/CHANGELOG.md) | changes |

## Tests

```bash
cd packages/api && npm test          # Jest + Supertest against the acadivo_test database
cd apps/web && npm test              # Vitest; e2e: npx playwright test (apps/web/e2e)
cd apps/mobile && flutter analyze && flutter test
```

## License

Proprietary — all rights reserved.
