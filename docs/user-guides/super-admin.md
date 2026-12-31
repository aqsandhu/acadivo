# Super Admin guide (platform owner)

You run Acadivo for all institutes: onboard schools, plans, platform-wide messages, advertisements,
analytics, and your super-admin team.

## Log in

- **Your ID** is `SA-0001` (more super admins get `SA-0002`, …). The owner can have a login name of
  their own instead (`OWNER_LOGIN_NAME`, see DEPLOYMENT.md); capitals or small letters both work.
- First time: **"First time here? Set your password"** → ID → SMS code → new password. Please turn on
  **Two-step verification** (in the account menu, or in your profile under the password) — this account can see every school.

## Dashboard

Schools (active), users (active today / this month), messages and notifications today, plans ending in
30 days, users by role, schools by plan and status, newest schools.

## Onboard a school, college or university

1. **Schools & colleges** → **Onboard a school**.
2. Institute name, type (school / college / university / institute / academy), city, province, address, phone, email,
   contact person. **Code**: leave empty and tap **Suggest** to create one from the city (e.g. `LHR001`);
   it becomes part of every ID in that school.
3. Plan (start most schools on **Free** — normal use is free), billing (monthly / yearly), free trial days.
   The student / teacher numbers are only a safety ceiling against abuse, not a sales limit.
4. **First account (principal or administration)**: name and phone. Leave the password empty — they
   get an SMS code to set it. Their ID (`PRN-LHR001-0001` / `ADM-LHR001-0001`) is shown after saving.
5. Open a school to see **Usage** (students, teachers, storage, SMS this month), its **Subscription**
   (**Change plan**), and **Principal & administration accounts** (**Add account**).

## Activate, suspend, delete

On a school: **Activate**, **Deactivate**, **Suspend** (users cannot log in; give a reason — it is sent to
the school) or **Delete school** (all its users lose access). Deleted schools can be **Restore**d from
**Show deleted**.

## Plans and subscriptions

The pricing model: **normal use is free** for every institution and user. Schools pay only for AI and
premium features, and the paid plans differ by the quality of the AI model.

**Plans & billing** (app: **Plans & subscriptions**) → **Plans**: Free, Basic, Standard and Premium —
monthly and yearly price (Rs; defaults 0 / 2,999 / 6,999 / 14,999 a month), storage, SMS per month,
the feature lines shown to schools, and the safety ceilings for students and teachers.
**Subscriptions** lists every school's plan with start/end; schools are warned 7, 3 and 1 day before
expiry, and ended plans expire automatically (**Expire overdue plans** runs it now).

Schools buy a plan themselves on their **Plan & billing** page. Until an online payment gateway
(JazzCash / EasyPaisa) is connected, a school's **Go to payment** fails with "Online payment is not set up on this server yet":
take the payment by bank transfer and set the plan on the school → **Subscription** → **Change plan**.

## Super cashiers and cash

- Menu → **Super cashiers and cash** → **Super cashiers** → add one: name, mobile, email and a temporary password.
  The ID looks like `SC-0001`. It needs the *Manage super admins* permission.
- A super cashier takes the payments for plans that schools and students buy **from Acadivo**, at the plan's price.
  They never see a school's own fees, students' records or a school's cash.
- Confirm their closed drawers, and approve or reject their take-back requests. Approving takes the plan period back,
  unless something newer was bought on top.

## AI & pricing

**AI & pricing** (permission: manage subscriptions) has two tabs.

**Settings**

1. The top line says **Test mode** (AI answers are simulated, nothing is charged) or **Live** (real AI
   providers). This is switched on the server (`AI_PROVIDER_MODE`), not on this page.
2. **AI providers**: DeepSeek, OpenAI, Anthropic, OpenRouter, Groq, Gemini or a custom one. Each shows
   **Ready**, **No API key on the server** or **Paused after errors**. Switch a provider off to stop all
   calls to it. API keys are never typed here — they live only in the server's settings
   (`AI_PROVIDER_DEEPSEEK_API_KEY`, `AI_PROVIDER_ANTHROPIC_API_KEY`, …).
3. **AI model for each plan** (Basic, Standard, Premium): **Provider**, **Model**, **Name shown to
   schools** (e.g. "Standard AI"), **Requests a month** per school, and what is **Included in this plan**.
   Default: Basic = DeepSeek (cheap), Standard = a better model, Premium = the most capable model.
4. **Teacher AI helper is on** — the main switch for teachers' "write / improve with AI".
5. **Student AI plan**: **Student AI plan is on sale**, **Price a month (Rs)** (default 199),
   **Checks a day on the main model** (default 20 — there is no monthly count), **Safety cap a day**
   (default 200; only past this is a student paused until midnight), the main model, and the
   **Fallback model after the daily limit** (default DeepSeek, the cheapest). After the daily limit checks
   continue on the fallback model; the day starts again at midnight Pakistan time.
6. **Premium features**: tick what needs a paid plan — AI help for teachers, SMS alerts, online classes.
   Everything not ticked is free for every school.
7. **Limits and cost estimate**: longest AI answer, provider prices per million tokens and **1 US dollar
   in rupees**, used for the cost estimate. → **Save**.

**Usage by school**: choose a **Month** → total AI requests and **Estimated AI cost this month**, a split
**By plan**, active student plans, and a table per school (teacher AI, student checks, tokens, estimated
cost). Use it to see whether a plan's price covers its AI cost.

## System-wide broadcast (notification, SMS, email)

1. **Broadcast** → title and message, category.
2. **Send by**: in-app (always), **Push to phones**, **SMS**, **Email**.
3. **Who receives it**: leave empty for everyone, or limit by cities, provinces, institute types, roles,
   or specific schools. Optionally **Also post on each school's noticeboard**.
4. **Check audience** ("N users in M schools") → **Send broadcast** → confirm. **Sent broadcasts** keeps
   the history.

## Advertisements

1. **Advertisements** → **New advertisement**: title, advertiser, media (image upload, video link or
   text only), website link and button text.
2. **Schedule**: start and end date, priority.
3. **Targeting**: roles (students, parents, teachers, principals, administration), provinces, cities,
   institute types, specific schools — leave a group empty to include everyone in it. The audience
   estimate shows how many users will receive it.
4. **Publish and notify now** (or **Save as draft**, or set a future start date — it is published and
   notified automatically then).
5. Users get a notification; tapping it opens their **Offers** page with all current ads. Ads never
   appear on daily work pages.
6. On an ad: **Performance** (views, clicks, click rate, reached), **Pause** / **Resume**, **Notify again**,
   **Archive**. Ads end automatically after the end date.

## All users' data

**All users** → search by name, ID, phone or email; filter by role or school code → open a profile to see
the person's details and linked accounts (e.g. a parent's children).

## Super admin team and permissions

1. **Super admin team** → **Add super admin**: name, phone, email.
2. Tick only the **Permissions** they need — they can only do what is ticked:
   manage schools · manage subscriptions · view analytics · send announcements · manage advertisements ·
   view all users' data · manage super admins · view audit log.
3. **Edit permissions** or **Disable access** at any time. The owner account always has everything;
   platform settings are owner-only.

## Analytics and audit log

- **Platform analytics**: new schools and users over time, active users (today / week / month),
  messages and notifications, logins, schools by city, province and type.
- **Audit log**: who did what and when, filter by action and severity.
