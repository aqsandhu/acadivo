# AI + billing contract (wave 4) — shared by AI-CORE (API) and AI-CLIENTS (web + mobile)

Owner's decisions (2026-12-22, his words summarised):
- Normal use of Acadivo is FREE for every school, college and university and every user. A fee applies only to AI features and "premium" features.
- Institution tiers (monthly, PKR, already approved): FREE 0, BASIC 2,999, STANDARD 6,999, PREMIUM 14,999. Tiers differ by AI model quality: BASIC = cheap models (DeepSeek-class), STANDARD = better models, PREMIUM = the most expensive top models.
- Institution subscription pays for TEACHER AI: when a student asks a question, the teacher can (a) have AI write the whole answer, or (b) write their own and have AI refine it. Teacher always reviews/edits before sending.
- Separate, cheaper STUDENT AI subscription: after the teacher answers, the student can have AI verify the teacher's answer and explain it further. Proposed default price Rs 199/month with 100 verifications (owner not yet confirmed — must be editable by super admin).
- Premium features (proposed default, owner not yet confirmed — must be editable by super admin): AI_TEACHER, AI_STUDENT_VERIFY, SMS, ONLINE_CLASSES. Everything else free, with no student/teacher count limits on FREE (keep a high abuse ceiling configurable).

## Entitlements helper (packages/api/src/modules/billing/entitlements.ts)
`hasFeature(tenantId, feature)` and `requireFeature(feature)` (402 `FEATURE_NOT_IN_PLAN`). Features: AI_TEACHER, AI_STUDENT_VERIFY, SMS, ONLINE_CLASSES. Other modules import these; signatures are stable.

## Endpoints (base /api/v1)
Billing (`/billing`):
- `GET /billing/plans` (any logged-in): `{ institution: [{tier, priceMonthly, currency:"PKR", features[], ai:{modelLabel, monthlyRequests}}], student: {priceMonthly, monthlyVerifications} }`.
- `GET /billing/entitlements` (any logged-in): `{ tier, features: {AI_TEACHER:bool, AI_STUDENT_VERIFY:bool, SMS:bool, ONLINE_CLASSES:bool}, studentAi?: {active, remaining, renewsAt} }`.
- `GET /billing/subscription` (PRINCIPAL, ADMIN): current tier, status, renewsAt, AI usage this month `{requests, limit, tokens}`, history.
- `POST /billing/subscription/checkout` (PRINCIPAL, ADMIN) `{tier}` → `{ paymentId, checkoutUrl }` through the payment gateway interface (mock in dev; web has `/payments/mock/[ref]`). `POST /billing/payments/:paymentId/confirm` (mock only, payer only) activates. Downgrade to FREE: `POST /billing/subscription/cancel` (ends at period end).
- `GET /billing/student-ai?studentId=` (STUDENT self, PARENT for own child): `{active, remaining, renewsAt, priceMonthly}`.
- `POST /billing/student-ai/checkout` (STUDENT, PARENT) `{studentId?}` → `{ paymentId, checkoutUrl }`; confirm as above.
AI (`/ai`):
- `POST /ai/teacher/questions/:questionId/draft` (TEACHER the question is addressed to) `{ mode: "generate"|"refine", draft?: string (required for refine), language?: "auto"|"en"|"ur" }` → `{ text, mode, tier, modelLabel, usage:{requestsUsed, limit} }`. Does NOT send anything. The teacher then answers with the existing `POST /qa/questions/:id/answer` adding `aiAssisted: true` (stored, shown as a small "AI-assisted" badge).
- `POST /ai/student/questions/:questionId/verify` (STUDENT who asked, question answered) → `{ verdict: "CORRECT"|"PARTIALLY_CORRECT"|"NEEDS_REVIEW", explanation, keyPoints: string[], disclaimer, remaining }`. NEEDS_REVIEW sends the teacher a private notification (data.kind = "AI_REVIEW_SUGGESTED"); the student is never told the teacher is "wrong" in harsh words.
- `GET /ai/student/questions/:questionId/verifications` (STUDENT who asked; PARENT of that student; the teacher) → history.
Errors: 402 `FEATURE_NOT_IN_PLAN` (institution not on a paid tier), 402 `STUDENT_AI_NOT_SUBSCRIBED`, 429 `AI_QUOTA_EXCEEDED` (details.resetsAt), 503 `AI_PROVIDER_UNAVAILABLE`, 422 `AI_CONTENT_BLOCKED` (moderation).
Super admin (`/super-admin/ai`, permission SUBSCRIPTIONS_MANAGE): `GET/PUT /super-admin/ai/settings` (providers enabled, tier → provider+model, monthly request quotas per tier, student plan price + quota, premium feature list), `GET /super-admin/ai/usage` (per school, per tier, cost estimate).

## Implementation notes (AI-CORE, API as built)

Everything above is implemented as written. Additions and the few places where the API is more specific:

- **`GET /billing/plans`**: every institution entry also has `name`; FREE is `{ features: [], ai: { modelLabel: null, monthlyRequests: 0 } }` (so `ai` is never missing, `modelLabel` can be `null`). `features[]` of a paid tier lists only what the institution gets: `AI_TEACHER`, `SMS`, `ONLINE_CLASSES` (never `AI_STUDENT_VERIFY` — that is the student's own purchase). `student` also has `currency` and `enabled`.
- **`GET /billing/entitlements`**: `features.AI_STUDENT_VERIFY` = "student AI is available on this platform" (super-admin switch), independent of the institution tier. `studentAi` is present only when the caller is a STUDENT. A paid tier that has expired counts as `FREE`.
- **`GET /billing/subscription`**: `{ tier, status: "FREE"|"ACTIVE"|"TRIAL"|"EXPIRED", renewsAt, cancelAtPeriodEnd, aiUsage: { requests, limit, tokens, resetsAt }, history: [{ id, tier, planName, status, startDate, endDate, amountPaid, paymentMethod, cancelAtPeriodEnd, createdAt }], payments: [{ id, tier, amount, currency, status, paidAt, createdAt }] }`.
- **Checkout** (`POST /billing/subscription/checkout`, `POST /billing/student-ai/checkout`) answers **201** with `{ paymentId, checkoutUrl, amount, currency, expiresAt, gateway, isMock }`. On a production server without a real gateway: **501 `GATEWAY_NOT_CONFIGURED`**.
- **`POST /billing/payments/:paymentId/confirm`** body `{ success?: boolean }` (default true; `false` simulates a failed payment) → `{ paymentId, status: "COMPLETED"|"FAILED", alreadyConfirmed, kind?, tier?, renewsAt? }`. Payer only (403 `NOT_YOUR_PAYMENT`); confirming twice is safe; a FAILED payment answers 409 `PAYMENT_NOT_PENDING` afterwards.
- **`POST /billing/subscription/cancel`** → `{ tier, cancelAtPeriodEnd: true, endsAt }`; 400 `NO_PAID_PLAN` on FREE.
- **`GET /billing/student-ai`** → `{ studentId, active, remaining, renewsAt, priceMonthly, monthlyVerifications, enabled }`. `studentId` is the student's **user id**; a PARENT must send it (400 `STUDENT_ID_REQUIRED`), 403 `NOT_YOUR_CHILD` for someone else's child. Buying again while active extends the period by a month and keeps unused verifications.
- **`POST /ai/teacher/questions/:questionId/draft`**: errors in this order — 404 `QUESTION_NOT_FOUND` (also for a teacher the question was not addressed to), 400 `QUESTION_CLOSED`, 402, 422, 429, 503. `usage.requestsUsed` counts the institution's successful AI drafts this calendar month (UTC); `details.resetsAt` on 429 is the first day of next month.
- **`POST /ai/student/questions/:questionId/verify`** body `{ language?: "auto"|"en"|"ur" }` → the contract shape plus `id`, `createdAt`, `cached`. Asking again while the teacher's answer is unchanged returns the stored result (`cached: true`) and uses no verification. 400 `NOT_ANSWERED` before the teacher answers. 402 `FEATURE_NOT_IN_PLAN` when the super admin has switched student AI off.
- **`GET /ai/student/questions/:questionId/verifications`** → `[{ id, verdict, explanation, keyPoints, disclaimer, createdAt }]`, newest first.
- **422 `AI_CONTENT_BLOCKED`**: `error.details.category` is `SELF_HARM | SEXUAL | VIOLENCE | OTHER`; `message` is safe to show as is. Self-harm additionally creates a private URGENT notification (`data.kind = "AI_SAFEGUARDING"`, `data.questionId`) for the addressed teacher, the class teacher and the principal.
- **429 `AI_RATE_LIMITED`** (extra): more than `AI_RATE_LIMIT_PER_MINUTE` (default 10) AI calls by one user in a minute.
- **503 `AI_PROVIDER_UNAVAILABLE`**: `error.details.reason` is a short code (`TIMEOUT`, `HTTP`, `CIRCUIT_OPEN`, `NOT_CONFIGURED`, `BAD_OUTPUT` …). Nothing is charged to any quota.
- **Q&A**: `POST /qa/questions/:id/answer` accepts `aiAssisted?: boolean` (default false, overwritten on every re-answer); every question object carries `aiAssisted`.
- **`GET/PUT /super-admin/ai/settings`**: `{ premiumFeatures[], teacherAiEnabled, providersEnabled: {DEEPSEEK: bool, …}, tiers: { BASIC|STANDARD|PREMIUM: { provider, model, label, monthlyRequests, features[], inputUsdPerMTok, outputUsdPerMTok } }, student: { enabled, priceMonthly, monthlyVerifications, provider, model, label, inputUsdPerMTok, outputUsdPerMTok }, maxOutputTokens, usdToPkr }` plus read-only `mode: "mock"|"live"`, `providers: [{ id, label, configured, enabled, keyEnv, circuit }]`, `availableFeatures`, `tiersOrder`. PUT is a deep-partial update (send only what changes); unknown keys → 400. Provider ids: `MOCK, DEEPSEEK, OPENAI, OPENROUTER, GROQ, CUSTOM, ANTHROPIC, GEMINI`. API keys are never accepted or returned — `keyEnv` only names the environment variable. Tier **prices** stay in the existing plan editor (`/super-admin/plans`).
- **`GET /super-admin/ai/usage?month=YYYY-MM&page&limit`** → `{ month, totals: { schools, requests, tokens, costUsd, costPkr, activeStudentPlans }, byTier: { [tier]: { schools, requests, tokens, costUsd, costPkr } }, schools: [{ tenantId, name, code, city, type, tier, teacher: { requests, limit, tokens }, student: { requests, tokens }, costUsd, costPkr }], note }` with `meta` paging.
- **Institution types**: `SCHOOL | COLLEGE | UNIVERSITY | INSTITUTE | ACADEMY`.
- **SMS**: a tenant without the `SMS` feature silently gets no SMS copies of notifications (in-app and push still go). Login / password / first-login codes and account-creation texts are never gated.

## Manual grants (sales before a payment gateway exists) — W6-OPS

Until JazzCash / EasyPaisa are connected, institutions and families pay by bank transfer, JazzCash /
EasyPaisa account transfer, cash or cheque, and a super admin with **SUBSCRIPTIONS_MANAGE** switches the
plan on by hand. Every grant is audit-logged (severity HIGH) and notifies the people concerned.
A recorded payment is a `BillingPayment` row with `gateway: "OFFLINE"`, `status: "COMPLETED"`, so it shows
in the school's own `GET /billing/subscription` → `payments[]` like an online one.

**Payment object** (optional on every grant; leave it out for a free / complimentary grant):
```
payment?: {
  method: "BANK_TRANSFER" | "JAZZCASH" | "EASYPAISA" | "CASH" | "CHEQUE" | "OTHER",
  reference: string,          // 2–100 chars: bank transaction id, JazzCash/EasyPaisa TID, receipt or cheque no.
  amount: number,             // PKR, >= 0
  paidAt?: ISO date,          // default now; never in the future
  note?: string               // <= 500 chars
}
```
The same `method + reference` can be recorded only once: a second use answers **409
`DUPLICATE_PAYMENT_REFERENCE`** (`error.details.paymentId`) unless the request sends `allowDuplicateReference: true`
(e.g. one bank transfer paying for two siblings).

### Institution plan (existing endpoint, extended)
`POST /super-admin/schools/:id/subscription` — body as before (`plan` or `planId`, `billingCycle`,
`durationMonths`, `startDate`, `endDate`, `status`, `amountPaid`, `paymentMethod`, `autoRenew`, `force`) plus:
- `extend?: boolean` (default false) — when the school already has the **same tier** running, the new period
  starts where the current one ends (days already paid are kept). Ignored for a different tier.
- `payment?` (above) and `allowDuplicateReference?: boolean`. When `payment` is given, `amountPaid` defaults to
  `payment.amount` and `paymentMethod` to `payment.method`.
- `note?: string` (<= 500, stored in the audit log).
→ **201** `{ change: "UPGRADE"|"DOWNGRADE"|"RENEWAL", subscription: {…, paymentReference}, warnings: string[], extended: boolean, payment: PaymentRecord | null }`.
The school's own `GET /billing/subscription` → `payments[]` now also carries `gateway`, `method`, `reference`.
`PATCH /super-admin/subscriptions/:id` also accepts `paymentReference` (to correct a typo). Every SchoolSubscription
row carries `paymentReference` (null when none).
Notifies the school's principal(s) and administration (as before).

### Student AI plan (new)
- `GET /super-admin/student-ai?q&tenantId&status&page&limit` — list Student AI subscriptions.
  `q` matches the student ID (`STD-…`), name or school; `status`: `ACTIVE | EXPIRED | CANCELLED`
  (ACTIVE = status ACTIVE and not past `periodEnd`). Items:
  `{ id, studentId (user id), student: { id, uniqueId, firstName, lastName }, school: { id, name, code }, status, active, periodStart, periodEnd, quota, used, remaining, purchasedBy, updatedAt }`, `meta` paging.
- `GET /super-admin/student-ai/lookup?student=STD-LHR001-0001` — the student (by student ID or user id) and
  their current plan, for the grant form: `{ student: { id, uniqueId, firstName, lastName, className, sectionName, isCurrent }, school: { id, name, code }, parents: [{ id, uniqueId, firstName, lastName }], subscription: Item | null, plan: { priceMonthly, monthlyVerifications, enabled } }`.
  404 `STUDENT_NOT_FOUND`.
- `POST /super-admin/student-ai/grants` body
  `{ student: string (STD-… student ID or user id), months?: 1–24 (default 1), verifications?: 1–100000 (default months × the plan's monthly verifications), payment?, allowDuplicateReference?, note? }`
  → **201** `{ subscription: Item, payment: PaymentRecord | null, extended: boolean, warnings: string[] }`.
  A plan still running is **extended** (period end + months, unused verifications kept, new ones added);
  otherwise a new period starts now. Only a current student can get it (400 `STUDENT_NOT_ACTIVE`).
  When Student AI is switched off in AI settings the grant is still saved with a warning.
  Notifies the student and their linked parents (`data.kind = "STUDENT_AI_ACTIVE"`).
- `POST /super-admin/student-ai/:studentId/revoke` body `{ reason: string (3–500) }` — ends the plan now
  (status `CANCELLED`); 404 `SUBSCRIPTION_NOT_FOUND`. Audit-logged; the student is notified. Payments are not
  refunded by this (refunds are handled outside Acadivo).

### Payments ledger (new)
- `GET /super-admin/payments?kind=INSTITUTION|STUDENT_AI&gateway=OFFLINE|mock&method&tenantId&q&from&to&page&limit`
  → PaymentRecord[] newest first with `meta`. `q` matches the reference or the school name/code.
  **PaymentRecord** = `{ id, kind, tenantId, school: {id, name, code}, studentId, student: {id, uniqueId, firstName, lastName} | null, tier, amount, currency, status, gateway, method, reference, note, paidAt, recordedBy: {id, uniqueId, firstName, lastName} | null, createdAt }`.

All four are under `authMiddleware + SUPER_ADMIN + SUBSCRIPTIONS_MANAGE` and listed in the security route matrix.
