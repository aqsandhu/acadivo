// ═══════════════════════════════════════════════
// Taking back a wrong receipt. A cashier asks with a reason; the office (school) or a super admin
// (platform) decides. An office's own correction is asked and approved in one step. The payment row
// stays, marked REVERSED; the fee is owed again (or the plan period goes back), and an open drawer
// gives the cash back.
// ═══════════════════════════════════════════════

import { AuditAction, PaymentReversalStatus, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { withoutTenantGuard } from "../../lib/requestContext";
import { ApiError } from "../../utils/ApiError";
import { audit } from "../auth/auth.audit";
import { tpl } from "../../i18n/notificationTemplates";
import { getParentsByStudent, pageMeta } from "../academic-common/access";
import { unapplyPayment } from "../fee/fee.service";
import { undoPlanPayment } from "./plan-undo";
import { invalidateEntitlements } from "../billing/entitlements";
import { brief, CashActor, isDrawerRole, isPlatformSide, num, officeUserIds, people, tell } from "./cash.types";
import { takeBackCash } from "./drawer";

type Row = Prisma.PaymentReversalGetPayload<object>;

async function present(rows: Row[]) {
  const ids = (kind: Row["kind"]) => rows.filter((r) => r.kind === kind).map((r) => r.paymentId);
  const [fees, plans, topups] = await Promise.all([
    prisma.feePayment.findMany({ where: { id: { in: ids("FEE") } }, include: { feeRecord: { select: { period: true, feeStructure: { select: { name: true } } } } } }),
    prisma.billingPayment.findMany({ where: { id: { in: ids("PLAN") } } }),
    prisma.canteenWalletTxn.findMany({ where: { id: { in: ids("CANTEEN") } } }),
  ]);
  const feeBy = new Map(fees.map((p) => [p.id, p]));
  const planBy = new Map(plans.map((p) => [p.id, p]));
  const topupBy = new Map(topups.map((p) => [p.id, p]));
  const [names, schools] = await Promise.all([
    people([...rows.flatMap((r) => [r.requestedBy, r.decidedBy]), ...fees.map((p) => p.studentId), ...plans.map((p) => p.studentId), ...topups.map((p) => p.studentId)]),
    prisma.tenant.findMany({ where: { id: { in: plans.map((p) => p.tenantId) }, isDeleted: {} }, select: { id: true, name: true, code: true } }),
  ]);
  const schoolBy = new Map(schools.map((s) => [s.id, s]));
  return rows.map((r) => {
    const fee = feeBy.get(r.paymentId);
    const plan = planBy.get(r.paymentId);
    const topup = topupBy.get(r.paymentId);
    const student = names.get(fee?.studentId ?? plan?.studentId ?? topup?.studentId ?? "");
    const school = plan ? schoolBy.get(plan.tenantId) : undefined;
    return {
      id: r.id,
      kind: r.kind,
      paymentId: r.paymentId,
      receiptNumber: fee?.receiptNumber ?? plan?.receiptNumber ?? "",
      amount: num(r.amount),
      method: fee?.method ?? plan?.method ?? topup?.method ?? "",
      paidAt: fee?.paidAt ?? plan?.paidAt ?? topup?.createdAt ?? r.createdAt,
      payer: { name: student?.name ?? school?.name ?? "", uniqueId: student?.uniqueId ?? school?.code ?? "" },
      detail: fee ? [fee.feeRecord.feeStructure.name, fee.feeRecord.period].filter(Boolean).join(" · ") : plan?.kind === "STUDENT_AI" ? "Student AI" : plan?.tier ?? "",
      reason: r.reason,
      status: r.status,
      requestedBy: brief(names.get(r.requestedBy)) ?? { id: r.requestedBy, name: "", uniqueId: "" },
      createdAt: r.createdAt,
      decidedBy: brief(names.get(r.decidedBy ?? "")),
      decidedAt: r.decidedAt,
      decisionNote: r.decisionNote,
      planRolledBack: r.planRolledBack,
    };
  });
}

/** Plan payments sit in the buying school's tenant: the platform's two roles may cross over for them. */
const presentRows = (actor: CashActor, rows: Row[]) => (isPlatformSide(actor.role) ? withoutTenantGuard(() => present(rows)) : present(rows));

export async function listReversals(actor: CashActor, q: { status?: PaymentReversalStatus; page: number; limit: number }) {
  const where: Prisma.PaymentReversalWhereInput = { tenantId: actor.tenantId, ...(q.status ? { status: q.status } : {}), ...(isDrawerRole(actor.role) ? { requestedBy: actor.userId } : {}) };
  const [rows, total] = await Promise.all([
    prisma.paymentReversal.findMany({ where, orderBy: [{ createdAt: "desc" }], skip: (q.page - 1) * q.limit, take: q.limit }),
    prisma.paymentReversal.count({ where }),
  ]);
  return { items: await presentRows(actor, rows), meta: pageMeta(q.page, q.limit, total) };
}

const notFound = () => ApiError.notFound("Receipt not found", "PAYMENT_NOT_FOUND");

/** The payment this person may take back (or ask to): own tenant, completed, not paid online. */
async function loadReversible(actor: CashActor, paymentId: string) {
  let p: { kind: Row["kind"]; status: string; amount: number; by: string | null; receiptNumber: string | null; online: boolean };
  if (isPlatformSide(actor.role)) {
    const row = await prisma.billingPayment.findUnique({ where: { id: paymentId } });
    if (!row) throw notFound();
    p = { kind: "PLAN", status: row.status, amount: num(row.amount), by: row.recordedBy, receiptNumber: row.receiptNumber, online: row.gateway !== "OFFLINE" };
  } else {
    const row = await prisma.feePayment.findFirst({ where: { id: paymentId, tenantId: actor.tenantId } });
    const topup = row ? null : await prisma.canteenWalletTxn.findFirst({ where: { id: paymentId, tenantId: actor.tenantId, type: "TOPUP" } });
    if (row) p = { kind: "FEE", status: row.status, amount: num(row.amount), by: row.receivedBy, receiptNumber: row.receiptNumber, online: !!row.gateway };
    else if (topup) p = { kind: "CANTEEN", status: topup.status, amount: num(topup.amount), by: topup.recordedBy, receiptNumber: null, online: !!topup.gateway };
    else throw notFound();
  }
  if (isDrawerRole(actor.role) && p.by !== actor.userId) throw ApiError.forbidden("You can only ask to take back a receipt you made yourself", "NOT_OWNER");
  if (p.status === "REVERSED") throw ApiError.conflict("This receipt was already taken back", "ALREADY_REVERSED");
  if (p.status !== "COMPLETED") throw notFound();
  if (p.online) throw ApiError.badRequest("This was paid online. It is refunded at the payment company, not here.", "ONLINE_PAYMENT");
  return p;
}

export async function requestReversal(actor: CashActor, input: { paymentId: string; reason: string }) {
  const payment = await loadReversible(actor, input.paymentId);
  let row: Row;
  try {
    row = await prisma.paymentReversal.create({
      data: { tenantId: actor.tenantId, kind: payment.kind, paymentId: input.paymentId, activeKey: input.paymentId, amount: payment.amount, reason: input.reason, requestedBy: actor.userId },
    });
  } catch (err) {
    if ((err as { code?: string }).code !== "P2002") throw err;
    // The cashier's request is waiting: the office deciding from the receipt itself approves that one.
    const waiting = await prisma.paymentReversal.findUnique({ where: { activeKey: input.paymentId } });
    if (waiting?.status === "PENDING" && !isDrawerRole(actor.role)) return approveReversal(actor, waiting.id, input.reason);
    throw ApiError.conflict("There is already a request for this receipt", "REVERSAL_EXISTS");
  }
  await audit({ tenantId: actor.tenantId, userId: actor.userId, action: AuditAction.CREATE, entityType: "PaymentReversal", entityId: row.id, event: "RECEIPT_REVERSAL_ASKED", severity: "HIGH", meta: { paymentId: row.paymentId, receiptNumber: payment.receiptNumber, amount: payment.amount, reason: input.reason } });
  if (!isDrawerRole(actor.role)) {
    try {
      return await approveReversal(actor, row.id, null);
    } catch (err) {
      // Asked and decided in one step: a failed decision leaves no half-open request behind.
      await prisma.paymentReversal.deleteMany({ where: { id: row.id, status: "PENDING" } });
      throw err;
    }
  }
  const [view] = await presentRows(actor, [row]);
  await tell(actor, await officeUserIds(actor.tenantId, isPlatformSide(actor.role)), tpl("cash.reversalAsked", { cashier: view.requestedBy.name, receipt: view.receiptNumber, amount: view.amount, reason: view.reason }), { kind: "cash-reversal", reversalId: row.id }, "HIGH");
  return view;
}

async function loadPending(actor: CashActor, id: string): Promise<Row> {
  const r = await prisma.paymentReversal.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!r) throw ApiError.notFound("Request not found", "REVERSAL_NOT_FOUND");
  if (r.status !== "PENDING") throw decided();
  return r;
}
const decided = () => ApiError.conflict("This request has already been decided", "ALREADY_DECIDED");

export async function approveReversal(actor: CashActor, id: string, note: string | null | undefined) {
  const r = await loadPending(actor, id);
  const result = await prisma.$transaction(async (tx) => {
    const claimed = await tx.paymentReversal.updateMany({ where: { id, tenantId: actor.tenantId, status: "PENDING" }, data: { status: "APPROVED", decidedBy: actor.userId, decidedAt: new Date(), decisionNote: note ?? null } });
    if (claimed.count !== 1) throw decided();
    const already = () => ApiError.conflict("This receipt was already taken back", "ALREADY_REVERSED");
    if (r.kind === "FEE") {
      const flipped = await tx.feePayment.updateMany({ where: { id: r.paymentId, tenantId: actor.tenantId, status: "COMPLETED" }, data: { status: "REVERSED" } });
      if (flipped.count !== 1) throw already();
      const payment = await tx.feePayment.findUniqueOrThrow({ where: { id: r.paymentId } });
      const record = await unapplyPayment(tx, payment, actor.userId);
      await takeBackCash(tx, { source: "FEE", sourceId: r.paymentId, reversalId: r.id, description: payment.receiptNumber ?? "" });
      return { payment: { receiptNumber: payment.receiptNumber, studentId: payment.studentId, feeRecordId: payment.feeRecordId }, topup: null, balance: num(record.balance), tenantId: null };
    }
    if (r.kind === "CANTEEN") {
      const flipped = await tx.canteenWalletTxn.updateMany({ where: { id: r.paymentId, tenantId: actor.tenantId, type: "TOPUP", status: "COMPLETED" }, data: { status: "REVERSED" } });
      if (flipped.count !== 1) throw already();
      const topup = await tx.canteenWalletTxn.findUniqueOrThrow({ where: { id: r.paymentId } });
      // Money the child has already spent cannot come out of the wallet again.
      const taken = await tx.canteenWallet.updateMany({ where: { id: topup.walletId, balance: { gte: topup.amount } }, data: { balance: { decrement: topup.amount } } });
      if (taken.count !== 1) throw ApiError.conflict("This top-up cannot be taken back: part of it is already spent", "TOPUP_SPENT");
      const wallet = await tx.canteenWallet.findUniqueOrThrow({ where: { id: topup.walletId } });
      await tx.canteenWalletTxn.create({ data: { tenantId: actor.tenantId, walletId: topup.walletId, studentId: topup.studentId, type: "ADJUSTMENT", amount: topup.amount.negated(), balanceAfter: wallet.balance, recordedBy: actor.userId, remarks: r.reason.slice(0, 190) } });
      await takeBackCash(tx, { source: "CANTEEN_TOPUP", sourceId: r.paymentId, reversalId: r.id, description: "Canteen top-up" });
      return { payment: null, topup: { studentId: topup.studentId }, balance: num(wallet.balance), tenantId: null };
    }
    const flipped = await tx.billingPayment.updateMany({ where: { id: r.paymentId, status: "COMPLETED" }, data: { status: "REVERSED" } });
    if (flipped.count !== 1) throw already();
    const payment = await tx.billingPayment.findUniqueOrThrow({ where: { id: r.paymentId } });
    const planRolledBack = await undoPlanPayment(tx, payment, actor.userId);
    await tx.paymentReversal.update({ where: { id }, data: { planRolledBack } });
    await takeBackCash(tx, { source: "PLAN_PAYMENT", sourceId: r.paymentId, reversalId: r.id, description: payment.receiptNumber ?? "" });
    return { payment: null, topup: null, balance: 0, tenantId: payment.tenantId };
  });
  if (result.tenantId) invalidateEntitlements(result.tenantId);
  const view = (await presentRows(actor, [await prisma.paymentReversal.findUniqueOrThrow({ where: { id } })]))[0];
  await audit({ tenantId: actor.tenantId, userId: actor.userId, action: AuditAction.APPROVE, entityType: "PaymentReversal", entityId: id, event: "RECEIPT_REVERSED", severity: "CRITICAL", meta: { paymentId: r.paymentId, receiptNumber: view.receiptNumber, amount: view.amount, reason: r.reason, planRolledBack: view.planRolledBack } });
  await tell(actor, [r.requestedBy], tpl("cash.reversalDecided", { receipt: view.receiptNumber, approved: true, note: note ?? null }), { kind: "cash-reversal", reversalId: id });
  if (result.payment) {
    // The family was told about the payment, so it is told that the receipt no longer counts.
    const { studentId, feeRecordId, receiptNumber } = result.payment;
    const parents = await getParentsByStudent(actor.tenantId, [studentId]);
    await tell(actor, [studentId, ...(parents.get(studentId) ?? [])], tpl("fee.paymentReversed", { receipt: receiptNumber, amount: view.amount, balance: result.balance }), { kind: "fee-record", feeRecordId, studentId });
  }
  if (result.topup) {
    const { studentId } = result.topup;
    const parents = await getParentsByStudent(actor.tenantId, [studentId]);
    await tell(actor, [studentId, ...(parents.get(studentId) ?? [])], tpl("canteen.topUpReversed", { amount: view.amount, balance: result.balance }), { kind: "canteen-wallet", studentId });
  }
  return view;
}

export async function rejectReversal(actor: CashActor, id: string, note: string) {
  const r = await loadPending(actor, id);
  const done = await prisma.paymentReversal.updateMany({ where: { id, tenantId: actor.tenantId, status: "PENDING" }, data: { status: "REJECTED", activeKey: null, decidedBy: actor.userId, decidedAt: new Date(), decisionNote: note } });
  if (done.count !== 1) throw decided();
  const view = (await presentRows(actor, [await prisma.paymentReversal.findUniqueOrThrow({ where: { id } })]))[0];
  await audit({ tenantId: actor.tenantId, userId: actor.userId, action: AuditAction.REJECT, entityType: "PaymentReversal", entityId: id, event: "RECEIPT_REVERSAL_REFUSED", severity: "MEDIUM", meta: { paymentId: r.paymentId, note } });
  await tell(actor, [r.requestedBy], tpl("cash.reversalDecided", { receipt: view.receiptNumber, approved: false, note }), { kind: "cash-reversal", reversalId: id });
  return view;
}
