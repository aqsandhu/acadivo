# Cash office contract (roles CASHIER and SUPER_CASHIER)

Asked for by the owner on 2026-12-31. Two accounts of their own:

| Role | ID | Belongs to | Does |
|---|---|---|---|
| `CASHIER` | `CSH-LHR001-0001` | one school | that school's money: takes fees, gives receipts, sees dues, sends fee reminders, canteen top-ups, library fines, petty expenses and bank deposits, opens and closes the cash drawer each day |
| `SUPER_CASHIER` | `SC-0001` | the platform (SYSTEM tenant) | only the money for plans bought **from Acadivo**: schools' plans and students' AI plans. **Never** a school's own student fees, drawers, students' marks or anything else of a school |

Both are *narrow* roles (like DRIVER, ALUMNI): own area + notifications + profile. No messages, notices, offers, uploads.

## Separation of duties (international practice)

* A cashier takes and records money. A cashier cannot change what is owed: no fee structures, billing, discounts, waivers, due dates or deletions.
* Cash can only be taken while the cashier's drawer is **open** (409 `CASH_DRAWER_CLOSED`). Cash is always dated now. Other methods need a reference (`REFERENCE_REQUIRED`) and may carry an earlier date.
* A wrong receipt is never deleted. The cashier asks for a **reversal** with a reason; the principal / administration (for the super cashier: a super admin with `SUBSCRIPTIONS_MANAGE`) approves or rejects. Approving puts the amount back on the fee (or takes the plan period back) and, while that drawer is still open, takes the cash out of it.
* Closing: the cashier counts the cash; expected = opening float + in − out; a difference needs a note. The office then **confirms** what it received. A cashier never confirms their own drawer.
* Every step is in the audit log. Entries of a closed drawer never change.

All amounts are PKR numbers. Dates `YYYY-MM-DD` are Pakistan days, timestamps ISO. Envelope as everywhere: `{ success, data, message, meta? }`; lists use `meta: { page, limit, total, totalPages }`.

## /api/v1/cash

Letters: C = CASHIER, SC = SUPER_CASHIER, O = office (PRINCIPAL, ADMIN of the school), SA = SUPER_ADMIN with `SUBSCRIPTIONS_MANAGE` (accounts: `SUPER_ADMINS_MANAGE`).
The caller's own tenant decides whose cash it is: SA and SC only ever see the platform's drawers, never a school's.

### Drawer

`Session` = `{ id, number: "CD-LHR001-261231-01", status: "OPEN"|"CLOSED"|"CONFIRMED", cashier: {id, uniqueId, name}, openedAt, closedAt, openingFloat, cashIn, cashOut, expected, counted, difference, denominations: {"5000":2,…}|null, openingNote, closingNote, receivedAmount, confirmedAt, confirmedBy: {id,name}|null, confirmNote, bySource: [{ source, direction, amount, count }] }`
(`expected` is live while open; `counted`, `difference`, `receivedAmount` null until known. `difference` = counted − expected: negative = short.)

`Entry` = `{ id, sessionId, sessionNumber, createdAt, direction: "IN"|"OUT", source, amount, description, partyName, reference, voucherNumber, paymentId, cashier: {id,uniqueId,name} }`
`source`: IN `FEE`, `CANTEEN_TOPUP`, `LIBRARY_FINE`, `PLAN_PAYMENT`, `OTHER_INCOME`; OUT `EXPENSE`, `BANK_DEPOSIT`, `REFUND`, `REVERSAL`.

| Method + path | Who | Body / query | Answer |
|---|---|---|---|
| GET `/session/current` | C SC | | `{ session: Session\|null, entries: Entry[] (latest 20), lastClosed: Session\|null }` |
| POST `/session/open` | C SC | `{ openingFloat, note? }` | Session (201). 409 `CASH_DRAWER_ALREADY_OPEN` |
| POST `/session/close` | C SC | `{ countedAmount?, denominations?, note? }` one of the first two (denominations win; keys 5000 1000 500 100 75 50 20 10 5 2 1) | Session. 400 `DIFFERENCE_NOTE_REQUIRED` (details `{ expected, counted, difference }`) |
| GET `/sessions` | C SC (own) O SA (all) | `status, cashierId, from, to, page, limit` | Session[] + meta |
| GET `/sessions/:id` | same | | `Session & { entries: Entry[] }` |
| GET `/sessions/:id/report.pdf` | same | | closing slip PDF |
| POST `/sessions/:id/confirm` | O SA | `{ receivedAmount, note? }` note needed when it differs from counted (`DIFFERENCE_NOTE_REQUIRED`) | Session. 409 `NOT_CLOSED`, `ALREADY_CONFIRMED` |
| GET `/entries` | C SC (own) O SA (all) | `direction, source, cashierId, sessionId, from, to, page, limit` | Entry[] + meta `{ …, totalIn, totalOut }` |
| POST `/entries` | C SC | `{ source: "OTHER_INCOME"\|"EXPENSE"\|"BANK_DEPOSIT"\|"REFUND", amount, description, partyName?, reference? }` (reference needed for BANK_DEPOSIT) | Entry (201), with voucherNumber. 409 `NOT_ENOUGH_CASH`, `CASH_DRAWER_CLOSED` |
| GET `/daybook` | C SC O SA | `date` (default today) | `{ date, totals: { received, cash, nonCash, otherIncome, expenses, deposits, refunds, reversed }, byMethod: [{ method, amount, count }], bySource: [{ source, amount, count }], byReceiver: [{ userId, name, uniqueId, role, amount, count }] (`userId` null = paid online), sessions: Session[], receipts: Receipt[] (latest 200) }`. C/SC get only their own receipts and drawers |
| GET `/dashboard` | C SC | | `{ session, today: { received, cash, nonCash, count }, month: { received, count }, recent: Receipt[] (8), pendingReversals: number, unconfirmedSessions: number, dues?: { students, amount } (C), expiring?: { schools } (SC) }` |

`Receipt` = `{ id, source: "FEE"\|"CANTEEN_TOPUP"\|"LIBRARY_FINE"\|"PLAN_PAYMENT", receiptNumber, paidAt, amount, method, status, payer: { name, uniqueId }, detail, receivedBy: { id, name }\|null, reversal: { id, status }\|null }`

### Reversals

`Reversal` = `{ id, kind: "FEE"|"PLAN"|"CANTEEN" (a canteen top-up; 409 `TOPUP_SPENT` when the child already spent it), paymentId, receiptNumber, amount, method, paidAt, payer: { name, uniqueId }, detail, reason, status: "PENDING"|"APPROVED"|"REJECTED", requestedBy: {id,name}, createdAt, decidedBy: {id,name}|null, decidedAt, decisionNote, planRolledBack: boolean|null }`

| | | | |
|---|---|---|---|
| GET `/reversals` | C SC (own) O SA (all) | `status, page, limit` | Reversal[] + meta |
| POST `/reversals` | C SC (asks, own receipts only) O SA (done at once) | `{ paymentId, reason }` | Reversal (201). 409 `REVERSAL_EXISTS`, `ALREADY_REVERSED`; 400 `ONLINE_PAYMENT` (online payments are refunded at the gateway) |
| POST `/reversals/:id/approve` | O SA | `{ note? }` | Reversal |
| POST `/reversals/:id/reject` | O SA | `{ note }` | Reversal |

### Cashier accounts

`Cashier` = `{ id, uniqueId, firstName, lastName, name, phone, email, isActive, passwordSetupRequired, mustChangePassword, lastLoginAt, createdAt, openSession: { id, number, openedAt, expected }|null }`

| | | | |
|---|---|---|---|
| GET `/cashiers` | O SA* | | Cashier[] |
| POST `/cashiers` | O SA* | `{ firstName, lastName?, phone, email?, password? }` (email + password required for the super cashier). A password chosen here is temporary: the cashier must replace it at first sign-in | Cashier (201) |
| PATCH `/cashiers/:id` | O SA* | any of the above, `isActive` | Cashier. 409 `DRAWER_STILL_OPEN` when switching off a cashier whose drawer is open |

### School collections other than fees (C)

| | | | |
|---|---|---|---|
| GET `/wallets` | C | `search, page, limit` | `[{ studentId, name, uniqueId, className, sectionName, balance }]` |
| POST `/wallets/:studentId/topup` | C | `{ amount, method, reference?, remarks? }` | `{ transactionId, balance }` |
| GET `/fines` | C | `search, page, limit` | unpaid library fines `[{ loanId, borrower: { name, uniqueId, role }, book, fine, since }]` |
| POST `/fines/:loanId/pay` | C | `{}` (cash) | `{ loanId, amount }` |

### Fees (existing /api/v1/fee, now open to CASHIER)

GET `/structures`, `/student/:studentId`, `/defaulters`, `/summary`, `/discounts`, `/payments`, `/payments/:id`, `/payments/:id/receipt`, `/payments/:id/receipt.pdf`, `/records`, `/records/:id`, `/records/:id/installments`; POST `/records/:id/payments`, `/records/:id/remind`, `/reminders/send`. Everything else in /fee stays refused.
`GET /cash/students?search=` (C) finds a student at the counter: `[{ studentId, name, uniqueId, rollNumber, className, sectionName, balance, overdue }]` (max 20).

### Plans sold by Acadivo (SC, SA)

| | | | |
|---|---|---|---|
| GET `/plans/catalog` | SC SA | | `{ plans: [{ id, name, tier, priceMonthly, priceYearly }] (paid tiers), studentAi: { priceMonthly, enabled } }` |
| GET `/plans/schools` | SC SA | `q, filter: "all"\|"expiring"\|"expired"\|"paid"\|"free", page, limit` | `[{ schoolId, name, code, city, plan: { id, name, tier }, expiresAt, daysLeft, lastPayment: { amount, paidAt }\|null }]` |
| POST `/plans/school-payments` | SC SA | `{ schoolId, planId, billingCycle: "MONTHLY"\|"YEARLY", periods (1–12, yearly 1–3), payment: { method, amount, reference?, paidAt?, note? } }`; amount must equal price × periods (400 `AMOUNT_MISMATCH`, details `{ due }`) | `{ payment: PlanPayment, subscription: { planName, tier, endDate }, extended }`. 409 `PLAN_DOWNGRADE_NEEDS_ADMIN` while a dearer plan is still running, `DUPLICATE_PAYMENT_REFERENCE` |
| GET `/plans/students/lookup` | SC SA | `student` (STD-…) | `{ student: { id, uniqueId, name, className, sectionName, isCurrent }, school: { name, code }, plan: { active, periodEnd }\|null, priceMonthly, enabled }` |
| POST `/plans/student-payments` | SC SA | `{ student, months (1–12), payment }` | `{ payment: PlanPayment, periodEnd, extended }` |
| GET `/plans/payments` | SC SA | `q, kind: "INSTITUTION"\|"STUDENT_AI", method, status, schoolId, from, to, page, limit` | PlanPayment[] + meta `{ …, totalAmount }` |
| GET `/plans/payments/:id/receipt` · `/receipt.pdf` | SC SA | | receipt |
| GET `/plans/summary` | SC SA | `from, to` (default this month) | `{ from, to, total, count, byKind, byMethod, byTier (each [{ key, amount, count }]), byMonth: [{ month, amount }] (last 12), expiring: { in7: n, in30: n }, expired: n }` |

`PlanPayment` = `{ id, receiptNumber, kind, school: { id, name, code }, student: { uniqueId, name }|null, tier, planName, sold: { unit: "MONTH"|"YEAR", count }|null, period, amount, method, reference, note, status: "COMPLETED"|"PENDING"|"FAILED"|"REVERSED", gateway, paidAt, recordedBy: { id, name, uniqueId }|null, reversal: { id, status }|null }`
`method`: `CASH, BANK_TRANSFER, JAZZCASH, EASYPAISA, CHEQUE, OTHER`. (Fee methods keep their spelling: `CASH, BANK_TRANSFER, JAZZCASH, EASYPAYSA, CHEQUE, CARD`.)

Notifications: drawer closed → office (`data.kind = "cash-session"`, sessionId), drawer confirmed → cashier (same kind), reversal asked → office, decided → cashier (`data.kind = "cash-reversal"`, reversalId).
