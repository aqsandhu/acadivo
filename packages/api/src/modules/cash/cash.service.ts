// ═══════════════════════════════════════════════
// Cash office — drawers (open → take / pay out → count and close → confirmed by the office),
// the ledger, the day book and the cashier's home figures.
// ═══════════════════════════════════════════════

import { AuditAction, CashDirection, CashSessionStatus, CashSource, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { audit } from "../auth/auth.audit";
import { tpl } from "../../i18n/notificationTemplates";
import { pageMeta } from "../academic-common/access";
import { addDays, pkDateKey, schoolDayBounds, schoolDayStart, todayDateOnly } from "../academic-common/dates";
import { loadLogo, schoolInfo } from "../academic-common/branding";
import { renderCashClosingPdf } from "../academic-common/pdf";
import { brief, CashActor, isDrawerRole, isPlatformSide, money, nextNumber, num, officeUserIds, people, tell } from "./cash.types";
import { drawerBalance, lockOpenDrawer } from "./drawer";
import { dayRange } from "./day-range";
import { countExpiringSchools } from "./plans.service";
import { activeReversals } from "./reversal.lookup";

/** State Bank of Pakistan notes and coins in use. */
export const DENOMINATIONS = [5000, 1000, 500, 100, 75, 50, 20, 10, 5, 2, 1] as const;

type SessionRow = Prisma.CashSessionGetPayload<object>;

/** Cashiers see their own drawers; the office and the platform see every drawer of their tenant. */
const mine = (actor: CashActor) => (isDrawerRole(actor.role) ? { cashierId: actor.userId } : {});

// ═══════════════ Presenting ═══════════════

export async function presentSessions(rows: SessionRow[]) {
  if (!rows.length) return [];
  const [sums, names] = await Promise.all([
    prisma.cashEntry.groupBy({ by: ["sessionId", "source", "direction"], where: { sessionId: { in: rows.map((r) => r.id) } }, _sum: { amount: true }, _count: { _all: true } }),
    people(rows.flatMap((r) => [r.cashierId, r.confirmedBy])),
  ]);
  return rows.map((r) => {
    const bySource = sums
      .filter((s) => s.sessionId === r.id)
      .map((s) => ({ source: s.source, direction: s.direction, amount: num(s._sum.amount), count: s._count._all }))
      .sort((a, b) => a.direction.localeCompare(b.direction) || b.amount - a.amount);
    const total = (d: CashDirection) => money(bySource.filter((s) => s.direction === d).reduce((x, s) => x + s.amount, 0));
    const cashIn = total("IN");
    const cashOut = total("OUT");
    const openingFloat = num(r.openingFloat);
    const expected = r.expectedAmount == null ? money(openingFloat + cashIn - cashOut) : num(r.expectedAmount);
    const counted = r.countedAmount == null ? null : num(r.countedAmount);
    return {
      id: r.id,
      number: r.number,
      status: r.status,
      cashier: brief(names.get(r.cashierId)) ?? { id: r.cashierId, name: "", uniqueId: "" },
      openedAt: r.openedAt,
      closedAt: r.closedAt,
      openingFloat,
      cashIn,
      cashOut,
      expected,
      counted,
      difference: counted == null ? null : money(counted - expected),
      denominations: (r.denominations as Record<string, number> | null) ?? null,
      openingNote: r.openingNote,
      closingNote: r.closingNote,
      receivedAmount: r.receivedAmount == null ? null : num(r.receivedAmount),
      confirmedAt: r.confirmedAt,
      confirmedBy: brief(names.get(r.confirmedBy ?? "")),
      confirmNote: r.confirmNote,
      bySource,
    };
  });
}
export type SessionView = Awaited<ReturnType<typeof presentSessions>>[number];

type EntryRow = Prisma.CashEntryGetPayload<{ include: { session: { select: { number: true } } } }>;
const entryInclude = { session: { select: { number: true } } } as const;
const PAYMENT_SOURCES: CashSource[] = ["FEE", "CANTEEN_TOPUP", "LIBRARY_FINE", "PLAN_PAYMENT"];

async function presentEntries(rows: EntryRow[]) {
  const names = await people(rows.map((r) => r.cashierId));
  return rows.map((r) => ({
    id: r.id,
    sessionId: r.sessionId,
    sessionNumber: r.session.number,
    createdAt: r.createdAt,
    direction: r.direction,
    source: r.source,
    amount: num(r.amount),
    description: r.description,
    partyName: r.partyName,
    reference: r.reference,
    voucherNumber: r.voucherNumber,
    paymentId: PAYMENT_SOURCES.includes(r.source) ? r.sourceId : null,
    cashier: brief(names.get(r.cashierId)) ?? { id: r.cashierId, name: "", uniqueId: "" },
  }));
}

// ═══════════════ Drawer ═══════════════

export async function currentSession(actor: CashActor) {
  const [open, last] = await Promise.all([
    prisma.cashSession.findUnique({ where: { openKey: actor.userId } }),
    prisma.cashSession.findFirst({ where: { tenantId: actor.tenantId, cashierId: actor.userId, status: { not: "OPEN" } }, orderBy: { closedAt: "desc" } }),
  ]);
  const [views, entries] = await Promise.all([
    presentSessions([open, last].filter((x): x is SessionRow => !!x)),
    open ? prisma.cashEntry.findMany({ where: { sessionId: open.id }, include: entryInclude, orderBy: { createdAt: "desc" }, take: 20 }) : Promise.resolve([]),
  ]);
  return {
    session: views.find((v) => v.id === open?.id) ?? null,
    entries: await presentEntries(entries),
    lastClosed: views.find((v) => v.id === last?.id) ?? null,
  };
}

export async function openSession(actor: CashActor, input: { openingFloat: number; note?: string | null }) {
  const alreadyOpen = () => ApiError.conflict("Your cash drawer is already open", "CASH_DRAWER_ALREADY_OPEN");
  if (await prisma.cashSession.findUnique({ where: { openKey: actor.userId }, select: { id: true } })) throw alreadyOpen();
  let row: SessionRow;
  try {
    row = await prisma.$transaction(async (tx) =>
      tx.cashSession.create({
        data: {
          tenantId: actor.tenantId,
          number: await nextNumber(tx, "CD", actor.tenantId, 2),
          cashierId: actor.userId,
          openKey: actor.userId,
          openingFloat: money(input.openingFloat),
          openingNote: input.note ?? null,
        },
      })
    );
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") throw alreadyOpen(); // two clicks at once
    throw err;
  }
  await audit({ tenantId: actor.tenantId, userId: actor.userId, action: AuditAction.CREATE, entityType: "CashSession", entityId: row.id, event: "CASH_DRAWER_OPENED", severity: "MEDIUM", meta: { number: row.number, openingFloat: num(row.openingFloat) } });
  return (await presentSessions([row]))[0];
}

/** Amount of a note-by-note count. */
export function countNotes(d: Record<string, number>): number {
  return Object.entries(d).reduce((sum, [note, pieces]) => sum + Number(note) * pieces, 0);
}

export async function closeSession(actor: CashActor, input: { countedAmount?: number; denominations?: Record<string, number>; note?: string | null }) {
  const pieces = input.denominations ? Object.fromEntries(Object.entries(input.denominations).filter(([, n]) => n > 0)) : null;
  // A note-by-note count wins over a typed amount; an empty count form sent along with a typed amount is no count.
  const notes = pieces && (Object.keys(pieces).length > 0 || input.countedAmount === undefined) ? pieces : null;
  const counted = notes ? countNotes(notes) : money(input.countedAmount!);
  const row = await prisma.$transaction(async (tx) => {
    const session = await lockOpenDrawer(tx, actor.userId);
    const expected = await drawerBalance(tx, session.id, session.openingFloat);
    const difference = money(counted - expected);
    if (difference !== 0 && !input.note) {
      throw new ApiError("The counted cash does not match. Count again, or write a note that explains the difference.", 400, true, "DIFFERENCE_NOTE_REQUIRED", { expected, counted, difference });
    }
    return tx.cashSession.update({
      where: { id: session.id },
      data: { status: "CLOSED", openKey: null, closedAt: new Date(), expectedAmount: expected, countedAmount: counted, denominations: notes ?? Prisma.DbNull, closingNote: input.note ?? null },
    });
  });
  const view = (await presentSessions([row]))[0];
  await audit({
    tenantId: actor.tenantId, userId: actor.userId, action: AuditAction.UPDATE, entityType: "CashSession", entityId: row.id, event: "CASH_DRAWER_CLOSED",
    severity: view.difference ? "HIGH" : "MEDIUM", meta: { number: row.number, expected: view.expected, counted: view.counted, difference: view.difference },
  });
  await tell(actor, await officeUserIds(actor.tenantId, isPlatformSide(actor.role)), tpl("cash.drawerClosed", { cashier: view.cashier.name, number: view.number, counted: view.counted, difference: view.difference }), { kind: "cash-session", sessionId: view.id }, view.difference ? "HIGH" : "NORMAL");
  return view;
}

export async function confirmSession(actor: CashActor, id: string, input: { receivedAmount: number; note?: string | null }) {
  const s = await prisma.cashSession.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!s) throw ApiError.notFound("Cash drawer not found", "CASH_SESSION_NOT_FOUND");
  if (s.status === "OPEN") throw ApiError.conflict("This drawer is still open. The cashier has to count and close it first.", "NOT_CLOSED");
  if (s.status === "CONFIRMED") throw ApiError.conflict("This drawer is already confirmed", "ALREADY_CONFIRMED");
  if (s.cashierId === actor.userId) throw ApiError.forbidden("You cannot confirm your own drawer", "OWN_DRAWER");
  const received = money(input.receivedAmount);
  const counted = num(s.countedAmount);
  if (received !== counted && !input.note) {
    throw new ApiError("The received cash is not what the cashier counted. Write a note that explains the difference.", 400, true, "DIFFERENCE_NOTE_REQUIRED", { expected: counted, counted: received, difference: money(received - counted) });
  }
  const done = await prisma.cashSession.updateMany({
    where: { id, tenantId: actor.tenantId, status: "CLOSED" },
    data: { status: "CONFIRMED", receivedAmount: received, confirmedAt: new Date(), confirmedBy: actor.userId, confirmNote: input.note ?? null },
  });
  if (done.count !== 1) throw ApiError.conflict("This drawer is already confirmed", "ALREADY_CONFIRMED");
  await audit({ tenantId: actor.tenantId, userId: actor.userId, action: AuditAction.APPROVE, entityType: "CashSession", entityId: id, event: "CASH_DRAWER_CONFIRMED", severity: received === counted ? "MEDIUM" : "HIGH", meta: { number: s.number, counted, received } });
  await tell(actor, [s.cashierId], tpl("cash.drawerConfirmed", { number: s.number, received, difference: money(received - counted) }), { kind: "cash-session", sessionId: id });
  return getSession(actor, id);
}

export async function listSessions(actor: CashActor, q: { status?: CashSessionStatus; cashierId?: string; from?: string; to?: string; page: number; limit: number }) {
  const where: Prisma.CashSessionWhereInput = {
    tenantId: actor.tenantId,
    ...(q.status ? { status: q.status } : {}),
    ...(q.cashierId ? { cashierId: q.cashierId } : {}),
    ...(q.from || q.to ? { openedAt: dayRange(q.from, q.to) } : {}),
    ...mine(actor),
  };
  const [rows, total] = await Promise.all([
    prisma.cashSession.findMany({ where, orderBy: { openedAt: "desc" }, skip: (q.page - 1) * q.limit, take: q.limit }),
    prisma.cashSession.count({ where }),
  ]);
  return { items: await presentSessions(rows), meta: pageMeta(q.page, q.limit, total) };
}

export async function getSession(actor: CashActor, id: string) {
  const row = await prisma.cashSession.findFirst({ where: { id, tenantId: actor.tenantId, ...mine(actor) } });
  if (!row) throw ApiError.notFound("Cash drawer not found", "CASH_SESSION_NOT_FOUND");
  const [[view], entries] = await Promise.all([presentSessions([row]), prisma.cashEntry.findMany({ where: { sessionId: id }, include: entryInclude, orderBy: { createdAt: "asc" } })]);
  return { ...view, entries: await presentEntries(entries) };
}

export async function sessionPdf(actor: CashActor, id: string) {
  const s = await getSession(actor, id);
  const school = await schoolInfo(actor.tenantId);
  return { filename: `${s.number}.pdf`, buffer: await renderCashClosingPdf({ school: isPlatformSide(actor.role) ? { ...school, name: "Acadivo" } : school, session: s }, await loadLogo(school.logoUrl)) };
}

// ═══════════════ Ledger ═══════════════

export async function listEntries(actor: CashActor, q: { direction?: CashDirection; source?: CashSource; cashierId?: string; sessionId?: string; from?: string; to?: string; page: number; limit: number }) {
  const where: Prisma.CashEntryWhereInput = {
    tenantId: actor.tenantId,
    ...(q.direction ? { direction: q.direction } : {}),
    ...(q.source ? { source: q.source } : {}),
    ...(q.cashierId ? { cashierId: q.cashierId } : {}),
    ...(q.sessionId ? { sessionId: q.sessionId } : {}),
    ...(q.from || q.to ? { createdAt: dayRange(q.from, q.to) } : {}),
    ...mine(actor),
  };
  const [rows, total, sums] = await Promise.all([
    prisma.cashEntry.findMany({ where, include: entryInclude, orderBy: { createdAt: "desc" }, skip: (q.page - 1) * q.limit, take: q.limit }),
    prisma.cashEntry.count({ where }),
    prisma.cashEntry.groupBy({ by: ["direction"], where, _sum: { amount: true } }),
  ]);
  const of = (d: CashDirection) => num(sums.find((s) => s.direction === d)?._sum.amount);
  return { items: await presentEntries(rows), meta: { ...pageMeta(q.page, q.limit, total), totalIn: of("IN"), totalOut: of("OUT") } };
}

export type ManualSource = "OTHER_INCOME" | "EXPENSE" | "BANK_DEPOSIT" | "REFUND";

/** Petty expense, bank deposit, refund handed out, or other cash income, with a voucher number. */
export async function addEntry(actor: CashActor, input: { source: ManualSource; amount: number; description: string; partyName?: string | null; reference?: string | null }) {
  if (input.source === "BANK_DEPOSIT" && !input.reference) throw ApiError.badRequest("Write the number of the bank deposit slip", "REFERENCE_REQUIRED");
  const amount = money(input.amount);
  const row = await prisma.$transaction(async (tx) => {
    // The counter row before the drawer: the same order as a fee payment (receipt number, then drawer).
    const voucherNumber = await nextNumber(tx, "CV", actor.tenantId, 4);
    const session = await lockOpenDrawer(tx, actor.userId);
    const direction: CashDirection = input.source === "OTHER_INCOME" ? "IN" : "OUT";
    if (direction === "OUT") {
      const inDrawer = await drawerBalance(tx, session.id, session.openingFloat);
      if (amount > inDrawer) throw new ApiError("There is not that much cash in the drawer", 409, true, "NOT_ENOUGH_CASH", { inDrawer });
    }
    return tx.cashEntry.create({
      data: { tenantId: actor.tenantId, sessionId: session.id, cashierId: actor.userId, direction, source: input.source, amount, description: input.description, partyName: input.partyName ?? null, reference: input.reference ?? null, voucherNumber },
      include: entryInclude,
    });
  });
  await audit({ tenantId: actor.tenantId, userId: actor.userId, action: AuditAction.CREATE, entityType: "CashEntry", entityId: row.id, event: "CASH_ENTRY_ADDED", severity: "MEDIUM", meta: { source: input.source, amount, voucherNumber: row.voucherNumber } });
  return (await presentEntries([row]))[0];
}

// ═══════════════ Receipts of a day ═══════════════

export interface Receipt {
  id: string;
  source: "FEE" | "CANTEEN_TOPUP" | "LIBRARY_FINE" | "PLAN_PAYMENT";
  receiptNumber: string | null;
  paidAt: Date;
  amount: number;
  method: string;
  status: string;
  payer: { name: string; uniqueId: string };
  detail: string;
  receivedBy: { id: string; name: string } | null;
  reversal: { id: string; status: string } | null;
}

/** Everything received in a period by everyone, or by one person (`by`). */
async function receipts(actor: CashActor, range: Prisma.DateTimeFilter, by?: string, take = 1000): Promise<Receipt[]> {
  const t = actor.tenantId;
  const out: Array<Omit<Receipt, "payer" | "receivedBy" | "reversal"> & { payerId: string | null; payerName?: string; payerCode?: string; by: string | null }> = [];
  if (isPlatformSide(actor.role)) {
    const rows = await prisma.billingPayment.findMany({ where: { status: { in: ["COMPLETED", "REVERSED"] }, paidAt: range, ...(by ? { recordedBy: by } : {}) }, orderBy: { paidAt: "desc" }, take });
    const schools = new Map((await prisma.tenant.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.tenantId))] }, isDeleted: {} }, select: { id: true, name: true, code: true } })).map((s) => [s.id, s]));
    for (const r of rows) {
      const school = schools.get(r.tenantId);
      out.push({
        id: r.id, source: "PLAN_PAYMENT", receiptNumber: r.receiptNumber, paidAt: r.paidAt ?? r.createdAt, amount: num(r.amount), method: r.method ?? "ONLINE", status: r.status,
        detail: r.kind === "STUDENT_AI" ? "Student AI" : r.tier ?? "", payerId: r.studentId, payerName: r.studentId ? undefined : school?.name, payerCode: r.studentId ? undefined : school?.code, by: r.recordedBy,
      });
    }
  } else {
    const [fees, topups, fines] = await Promise.all([
      prisma.feePayment.findMany({ where: { tenantId: t, status: { in: ["COMPLETED", "REVERSED"] }, paidAt: range, ...(by ? { receivedBy: by } : {}) }, include: { feeRecord: { select: { period: true, feeStructure: { select: { name: true } } } } }, orderBy: { paidAt: "desc" }, take }),
      prisma.canteenWalletTxn.findMany({ where: { tenantId: t, type: "TOPUP", status: { in: ["COMPLETED", "REVERSED"] }, createdAt: range, ...(by ? { recordedBy: by } : {}) }, orderBy: { createdAt: "desc" }, take }),
      prisma.libraryLoan.findMany({ where: { tenantId: t, fineStatus: "PAID", fineSettledAt: range, ...(by ? { fineSettledBy: by } : {}) }, include: { book: { select: { title: true } } }, orderBy: { fineSettledAt: "desc" }, take }),
    ]);
    for (const p of fees) out.push({ id: p.id, source: "FEE", receiptNumber: p.receiptNumber, paidAt: p.paidAt ?? p.createdAt, amount: num(p.amount), method: p.method, status: p.status, detail: [p.feeRecord.feeStructure.name, p.feeRecord.period].filter(Boolean).join(" · "), payerId: p.studentId, by: p.receivedBy });
    for (const w of topups) out.push({ id: w.id, source: "CANTEEN_TOPUP", receiptNumber: null, paidAt: w.createdAt, amount: num(w.amount), method: w.method ?? "ONLINE", status: w.status, detail: "", payerId: w.studentId, by: w.recordedBy });
    for (const l of fines) out.push({ id: l.id, source: "LIBRARY_FINE", receiptNumber: null, paidAt: l.fineSettledAt!, amount: num(l.fineAmount), method: "CASH", status: "COMPLETED", detail: l.book.title, payerId: l.borrowerId, by: l.fineSettledBy });
  }
  const [names, reversals] = await Promise.all([people(out.flatMap((r) => [r.payerId, r.by])), activeReversals(out.map((r) => r.id))]);
  return out
    .sort((a, b) => b.paidAt.getTime() - a.paidAt.getTime())
    .map(({ payerId, payerName, payerCode, by: who, ...r }) => {
      const p = payerId ? names.get(payerId) : undefined;
      const receiver = who ? names.get(who) : undefined;
      return { ...r, payer: { name: p?.name ?? payerName ?? "", uniqueId: p?.uniqueId ?? payerCode ?? "" }, receivedBy: receiver ? { id: receiver.id, name: receiver.name } : null, reversal: reversals.get(r.id) ?? null };
    });
}

const sum = (rows: Array<{ amount: number }>) => money(rows.reduce((s, r) => s + r.amount, 0));

function groupBy<T extends { amount: number }>(rows: T[], key: (r: T) => string): Array<{ key: string; amount: number; count: number }> {
  const m = new Map<string, { amount: number; count: number }>();
  for (const r of rows) {
    const g = m.get(key(r)) ?? { amount: 0, count: 0 };
    g.amount = money(g.amount + r.amount);
    g.count++;
    m.set(key(r), g);
  }
  return [...m.entries()].map(([k, v]) => ({ key: k, ...v })).sort((a, b) => b.amount - a.amount);
}

export async function daybook(actor: CashActor, date: string = pkDateKey()) {
  const { start, end } = schoolDayBounds(date);
  const range = { gte: start, lt: end };
  const own = isDrawerRole(actor.role) ? actor.userId : undefined;
  const [all, entries, sessions] = await Promise.all([
    receipts(actor, range, own, 20_000),
    prisma.cashEntry.groupBy({ by: ["source"], where: { tenantId: actor.tenantId, createdAt: range, ...mine(actor) }, _sum: { amount: true } }),
    prisma.cashSession.findMany({ where: { tenantId: actor.tenantId, ...mine(actor), OR: [{ openedAt: range }, { closedAt: range }] }, orderBy: { openedAt: "desc" } }),
  ]);
  const good = all.filter((r) => r.status === "COMPLETED");
  const names = await people(good.map((r) => r.receivedBy?.id));
  const out = (s: CashSource) => num(entries.find((e) => e.source === s)?._sum.amount);
  const cash = sum(good.filter((r) => r.method === "CASH"));
  const received = sum(good);
  return {
    date,
    totals: { received, cash, nonCash: money(received - cash), otherIncome: out("OTHER_INCOME"), expenses: out("EXPENSE"), deposits: out("BANK_DEPOSIT"), refunds: out("REFUND"), reversed: sum(all.filter((r) => r.status === "REVERSED")) },
    byMethod: groupBy(good, (r) => r.method).map(({ key, ...g }) => ({ method: key, ...g })),
    bySource: groupBy(good, (r) => r.source).map(({ key, ...g }) => ({ source: key, ...g })),
    byReceiver: groupBy(good, (r) => r.receivedBy?.id ?? "").map(({ key, ...g }) => {
      const p = names.get(key);
      return { userId: key || null, name: p?.name ?? "", uniqueId: p?.uniqueId ?? "", role: p?.role ?? "", ...g };
    }),
    sessions: await presentSessions(sessions),
    receipts: all.slice(0, 200),
  };
}

// ═══════════════ The cashier's home ═══════════════

/** What this cashier has received since an instant (totals only, summed by the database). */
async function receivedSince(actor: CashActor, since: Date): Promise<{ received: number; count: number }> {
  const t = { tenantId: actor.tenantId };
  const sums = isPlatformSide(actor.role)
    ? [await prisma.billingPayment.aggregate({ where: { status: "COMPLETED", recordedBy: actor.userId, paidAt: { gte: since } }, _sum: { amount: true }, _count: { _all: true } }).then((a) => [num(a._sum.amount), a._count._all])]
    : await Promise.all([
        prisma.feePayment.aggregate({ where: { ...t, status: "COMPLETED", receivedBy: actor.userId, paidAt: { gte: since } }, _sum: { amount: true }, _count: { _all: true } }).then((a) => [num(a._sum.amount), a._count._all]),
        prisma.canteenWalletTxn.aggregate({ where: { ...t, type: "TOPUP", status: "COMPLETED", recordedBy: actor.userId, createdAt: { gte: since } }, _sum: { amount: true }, _count: { _all: true } }).then((a) => [num(a._sum.amount), a._count._all]),
        prisma.libraryLoan.aggregate({ where: { ...t, fineStatus: "PAID", fineSettledBy: actor.userId, fineSettledAt: { gte: since } }, _sum: { fineAmount: true }, _count: { _all: true } }).then((a) => [num(a._sum.fineAmount), a._count._all]),
      ]);
  return { received: money(sums.reduce((s, [amount]) => s + amount, 0)), count: sums.reduce((s, [, n]) => s + n, 0) };
}

export async function dashboard(actor: CashActor) {
  const today = schoolDayBounds();
  const monthStart = schoolDayStart(`${pkDateKey().slice(0, 7)}-01`);
  const platform = isPlatformSide(actor.role);
  const [current, todays, latest, month, pendingReversals, unconfirmedSessions, due, expiring] = await Promise.all([
    currentSession(actor),
    receipts(actor, { gte: today.start, lt: today.end }, actor.userId),
    receipts(actor, { gte: addDays(today.start, -60) }, actor.userId, 8),
    receivedSince(actor, monthStart),
    prisma.paymentReversal.count({ where: { tenantId: actor.tenantId, requestedBy: actor.userId, status: "PENDING" } }),
    prisma.cashSession.count({ where: { tenantId: actor.tenantId, cashierId: actor.userId, status: "CLOSED" } }),
    platform ? null : prisma.feeRecord.groupBy({ by: ["studentId"], where: { tenantId: actor.tenantId, isDeleted: false, status: { notIn: ["PAID", "WAIVED"] }, balance: { gt: 0 }, dueDate: { lt: todayDateOnly() } }, _sum: { balance: true } }),
    platform ? countExpiringSchools(30) : null,
  ]);
  const day = todays.filter((r) => r.status === "COMPLETED");
  const cash = sum(day.filter((r) => r.method === "CASH"));
  const received = sum(day);
  return {
    session: current.session,
    today: { received, cash, nonCash: money(received - cash), count: day.length },
    month,
    recent: latest.slice(0, 8),
    pendingReversals,
    unconfirmedSessions,
    ...(due ? { dues: { students: due.length, amount: money(due.reduce((s, d) => s + num(d._sum.balance), 0)) } } : {}),
    ...(expiring !== null ? { expiring: { schools: expiring } } : {}),
  };
}
