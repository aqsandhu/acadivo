# Go-live checklist (for the owner)

The steps from buying a domain to the first school using Acadivo, in order. Technical details for
your developer are in [DEPLOYMENT.md](./DEPLOYMENT.md) and [MOBILE.md](./MOBILE.md).
Urdu: [GO_LIVE.ur.md](./GO_LIVE.ur.md).

**Golden rules**
- Keys and passwords go **only** into the server's `.env` file and your password manager — never into
  GitHub (the repository is public), WhatsApp or email.
- **Never run the demo seed (`npm run db:seed`) on the live server.** It deletes everything and creates
  demo accounts that all share one public password. (On a production server it refuses to run anyway.)

## 0. Free start (optional): try it before paying for a server

Acadivo can first go online **for free**, on one address like `https://acadivo.onrender.com`:
[Render](https://render.com) runs the website and the API together, [Supabase](https://supabase.com)
keeps the database and the files. Steps for the developer:
[DEPLOYMENT.md → Render + Supabase (free start)](./DEPLOYMENT.md#render--supabase-free-start).

What you should know before putting real school data there:

- **It sleeps.** After 15 minutes without a visitor the site is switched off; the next visitor waits
  about a minute. Reminders and other scheduled jobs do not run while it sleeps.
- **No automatic backups.** Supabase's free plan keeps no backup of the database. Until you pay for
  backups (or the developer takes them by hand), a mistake can lose everything.
- **A project nobody uses for about a week is paused** by Supabase; it must be restored by hand in
  the Supabase dashboard.
- **It is small**: fine for showing it to a school and for a first few users, slow for a busy school.
- **No SMS, AI or online payment yet** — those need the accounts in section 2. Until SMS is
  connected, only you (the owner) can sign in for the first time.
- **Your owner account:** the developer shows you one long one-time password on Render's
  *Environment* page (`OWNER_INITIAL_PASSWORD`). Sign in on the website with `SA-0001` and it, choose
  your own password when asked, and have the developer delete that value afterwards.
- **Your own domain can be added later** (e.g. `acadivo.pk`) without rebuilding anything: the
  developer adds it in Render and changes two settings.

When a school starts using it every day, move to a paid plan (Render instance that never sleeps +
Supabase with backups) or to your own server (section 1).

## 1. Domain and server (day 1)

1. Buy a domain, e.g. `acadivo.pk` (PKNIC or a reseller) or `acadivo.com`.
2. Rent a server: 2 vCPU / 4 GB RAM, Ubuntu 22.04+ (DigitalOcean, AWS Lightsail, Hetzner). A managed
   PostgreSQL database is safer if the budget allows.
3. In the domain's DNS, point `acadivo.pk` and `www.acadivo.pk` to the server's IP (A records).
   Keep the website and the API on **the same domain** (the default setup: the API lives at
   `https://acadivo.pk/api/v1`). Separate domains break staying signed in on the website.

## 2. Accounts to open and where their keys go

| Account | Needed for | Must have before launch? | Settings (in the server `.env`) |
|---|---|---|---|
| **SMS gateway** — Jazz, Zong or Telenor business SMS (or Twilio) + approved sender name | first-login codes, password reset, alerts | **Yes** — without it nobody can set a password | `SMS_PROVIDER`, `JAZZ_API_ENDPOINT` / `JAZZ_API_KEY` / `JAZZ_API_SECRET` (or `ZONG_*`, `TELENOR_*`, `TWILIO_*`), `SMS_SENDER_ID` |
| **Firebase** (Google account) | push notifications on phones | Yes (for the apps) | `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `PUSH_PROVIDER=fcm`; app files `google-services.json`, `GoogleService-Info.plist` |
| **Email** — SendGrid, or SMTP (Google Workspace, Mailgun, SES) | password-reset links, email broadcasts | Recommended | `EMAIL_PROVIDER`, `SENDGRID_API_KEY` or `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASS`, `FROM_EMAIL`, `FROM_NAME` |
| **Google Play Console** (one-time fee) + **Apple Developer** (yearly) | publishing the apps | Yes (for the apps) | app signing key (keep safe!), bundle id |
| **AI keys** — DeepSeek (Basic), Anthropic (Standard/Premium), or OpenAI/OpenRouter | teacher AI and student AI checks | Only when you sell AI plans | `AI_PROVIDER_MODE=live`, `AI_PROVIDER_DEEPSEEK_API_KEY`, `AI_PROVIDER_ANTHROPIC_API_KEY`, … |
| **Object storage** — DigitalOcean Spaces, AWS S3 or Cloudflare R2 (private bucket) | homework files, photos, PDFs | Recommended (required with 2+ servers) | `STORAGE_DRIVER=s3`, `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` |
| **Video server** — own Jitsi or a hosted Jitsi | online classes, online PTMs | For selling online classes (`meet.jit.si` works for trying) | `JITSI_DOMAIN`, `NEXT_PUBLIC_JITSI_DOMAIN`, optional `JITSI_APP_ID` / `JITSI_APP_SECRET` |
| **JazzCash / EasyPaisa merchant** | online fee, canteen and plan payments | No — until it is connected, payments are taken at the office / by bank transfer | to be added (`PAYMENT_GATEWAY`); never set `ALLOW_MOCK_PAYMENTS=true` on the live server |
| **Uptime monitor** (UptimeRobot / Better Stack, free) | an alert when the site is down | Yes | checks `https://acadivo.pk/api/v1/health/live` |

Map tiles for the school-van map come free from OpenStreetMap; only very heavy use needs your own tile
server (`NEXT_PUBLIC_MAP_TILE_URL`, app `MAP_TILE_URL`).

## 3. Secrets (your developer makes them, you keep a copy)

`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_RESET_SECRET` (three different values, `openssl rand -base64 48`),
`ENCRYPTION_KEY` (`openssl rand -hex 32` — **if it is lost or changed, encrypted CNIC numbers can never be
read again**), `POSTGRES_PASSWORD`, `METRICS_TOKEN`, `GRAFANA_ADMIN_PASSWORD`. Save all of them in a
password manager (e.g. Bitwarden, 1Password).

## 4. Install on the server (developer, 1–2 hours)

Follow [DEPLOYMENT.md → Production on one server](./DEPLOYMENT.md#production-on-one-server-docker):
`.env` with `NODE_ENV=production`, `WEB_URL=https://acadivo.pk`, `API_URL=https://acadivo.pk`,
`NEXT_PUBLIC_API_URL=https://acadivo.pk/api/v1`, `DOMAIN=acadivo.pk`; `docker compose … up -d --build`; the
free SSL certificate with `scripts/certbot-init.sh`. The database tables are created automatically.

Check: the website opens with a padlock, and `https://acadivo.pk/api/v1/health/live` answers `ok`.

## 5. Your owner account (once)

1. The developer runs the owner command once with **your** name and mobile number
   (`bootstrap-owner`, see [DEPLOYMENT.md → First super admin](./DEPLOYMENT.md#first-super-admin-production)).
   Not the seed. If the SMS account is not ready yet, the command prints a **one-time temporary password**
   instead — the developer gives it to you in person or by phone, never by WhatsApp or email.
2. Open the website → **"First time here? Set your password"** → `SA-0001` → SMS code → a strong password.
   (With a temporary password: sign in with `SA-0001` and it; the website asks for your own password at once.)
3. **Profile → Two-step verification** → on. This account can see every school.
4. **Super admin team** → add helpers with only the permissions they need.

## 6. Set prices and AI (30 minutes)

1. **Plans & billing → Plans**: check Free / Basic / Standard / Premium prices (default Rs 0 / 2,999 /
   6,999 / 14,999 a month).
2. **AI & pricing**: the top line must say **Live** (if it says Test mode, ask the developer to set
   `AI_PROVIDER_MODE=live` and the keys). Every provider you use shows **Ready**. Choose the model and
   monthly requests per plan, the **Student AI plan** price, daily limit, safety cap and fallback model (default Rs 199 a month, 20
   checks a day then the cheaper fallback model, cap 200 a day), and the
   **Premium features**.
3. Try it: on a test school, let a teacher press **Write full answer with AI** once.

## 7. Backups and monitoring (before the first school)

1. `BACKUP_DIR` is set (the database is dumped every night at 02:00).
2. A copy goes **off the server** every day (to Spaces/S3 in another region).
3. Once a month the developer restores a backup on a spare database to prove it works.
4. The uptime monitor sends you an SMS/email when the site is down.
5. Look at **AI & pricing → Usage by school** every month: the AI cost must stay below what schools pay.

## 8. Mobile apps (1–2 weeks with store review)

1. Build with your API address (`--dart-define=API_BASE_URL=https://acadivo.pk/api/v1`) and the Firebase files.
2. Publish a **privacy policy** page (children's data, phone numbers, push notifications, and van drivers'
   location during trips only) and use its link in both stores.
3. Google Play: Data safety form, **Location permissions** and **Foreground service (location)**
   declarations with a short video of a driver starting a trip. Apple: review notes explaining driver-only
   location and a demo driver login.
4. Test on a cheap Android phone first (internal testing / TestFlight), then publish.

## 9. The first school

1. **Schools & colleges → Onboard a school**: name, type, city, plan (start on **Free**), the principal's
   or office's name and **mobile number**.
2. They get an SMS; their ID (e.g. `PRN-LHR001-0001`, `ADM-LHR001-0001`) is shown to you — tell them.
3. The office follows the [Administration guide](./user-guides/administration.md): classes → subjects →
   teachers → students (parents are created with them) → timetable → exams → fees.
4. Start with a few teachers and parents for one week, then the whole school. Share the
   [user guides](./user-guides/README.md) (English and Urdu) on the school's WhatsApp groups.
5. When the school wants AI or online classes: it chooses a plan on **Plan & billing**. Until online
   payment is connected, take a bank transfer (or JazzCash / EasyPaisa) and set the plan yourself:
   school → **Subscription** → **Change plan**, and type the transfer's **reference / receipt number** in
   the payment box — it is saved with the plan, shown to the school and checked so one receipt is not used
   twice. A family that wants the **Student AI plan** the same way: **Plans & billing → Student AI** →
   the student's ID (e.g. `STD-LHR001-0001`) → months + the receipt number. The student and parent get a
   notification. (Endpoints: [AI_AND_BILLING_CONTRACT.md → Manual grants](./AI_AND_BILLING_CONTRACT.md#manual-grants-sales-before-a-payment-gateway-exists--w6-ops).)

## 10. After launch

- Updates: the developer pulls the new version and runs the same `docker compose … up -d --build`
  (database changes apply automatically). Update in the evening, never during school hours.
- A **demo server** for sales and training is a separate server with its own database — only there may
  the demo seed be used (see [DEPLOYMENT.md → Demo / staging server](./DEPLOYMENT.md#demo--staging-server)).
