// The cashier's counter: find a student, canteen top-ups and library fines. (Fees themselves go
// through the fee module, which is open to the cashier for collecting.)

import { AuditAction, PaymentMethod, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { audit } from "../auth/auth.audit";
import { fullName, pageMeta } from "../academic-common/access";
import { todayDateOnly } from "../academic-common/dates";
import { studentSearchWhere } from "../fee/fee.service";
import { recordTopUp } from "../canteen/canteen.service";
import { CashActor, money, num } from "./cash.types";
import { assertDrawerOpen, takeCash } from "./drawer";

const who = { select: { firstName: true, lastName: true, uniqueId: true } } as const;

export async function findStudents(actor: CashActor, search: string) {
  const students = await prisma.student.findMany({
    where: { tenantId: actor.tenantId, isDeleted: false, ...(studentSearchWhere(search) ?? {}) },
    select: { userId: true, rollNumber: true, user: who, class: { select: { name: true } }, section: { select: { name: true } } },
    orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }],
    take: 20,
  });
  const open = { tenantId: actor.tenantId, isDeleted: false, studentId: { in: students.map((s) => s.userId) }, status: { notIn: ["PAID" as const, "WAIVED" as const] }, balance: { gt: 0 } };
  const [owed, late] = await Promise.all([
    prisma.feeRecord.groupBy({ by: ["studentId"], where: open, _sum: { balance: true } }),
    prisma.feeRecord.groupBy({ by: ["studentId"], where: { ...open, dueDate: { lt: todayDateOnly() } }, _sum: { balance: true } }),
  ]);
  const of = (rows: typeof owed, id: string) => num(rows.find((r) => r.studentId === id)?._sum.balance);
  return students.map((s) => ({
    studentId: s.userId, name: fullName(s.user), uniqueId: s.user.uniqueId, rollNumber: s.rollNumber, className: s.class.name, sectionName: s.section.name,
    balance: of(owed, s.userId), overdue: of(late, s.userId),
  }));
}

export async function listWallets(actor: CashActor, q: { search?: string; page: number; limit: number }) {
  const where: Prisma.StudentWhereInput = { tenantId: actor.tenantId, isDeleted: false, status: "ACTIVE", ...(studentSearchWhere(q.search) ?? {}) };
  const [students, total] = await Promise.all([
    prisma.student.findMany({ where, select: { userId: true, user: who, class: { select: { name: true } }, section: { select: { name: true } } }, orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }], skip: (q.page - 1) * q.limit, take: q.limit }),
    prisma.student.count({ where }),
  ]);
  const wallets = new Map((await prisma.canteenWallet.findMany({ where: { tenantId: actor.tenantId, studentId: { in: students.map((s) => s.userId) } }, select: { studentId: true, balance: true } })).map((w) => [w.studentId, num(w.balance)]));
  return {
    items: students.map((s) => ({ studentId: s.userId, name: fullName(s.user), uniqueId: s.user.uniqueId, className: s.class.name, sectionName: s.section.name, balance: wallets.get(s.userId) ?? 0 })),
    meta: pageMeta(q.page, q.limit, total),
  };
}

export async function topUp(actor: CashActor, studentId: string, input: { amount: number; method: PaymentMethod; reference?: string | null; remarks?: string | null }) {
  if (input.method === "CASH") await assertDrawerOpen(actor);
  else if (!input.reference) throw ApiError.badRequest("Write the transaction or slip number of this payment", "REFERENCE_REQUIRED");
  const student = await prisma.student.findFirst({ where: { userId: studentId, tenantId: actor.tenantId, isDeleted: false }, select: { user: who } });
  if (!student) throw ApiError.notFound("Student not found", "STUDENT_NOT_FOUND");
  const txn = await recordTopUp({ tenantId: actor.tenantId, userId: actor.userId }, studentId, input, (tx, t) =>
    input.method === "CASH" ? takeCash(tx, actor, { source: "CANTEEN_TOPUP", sourceId: t.id, amount: money(input.amount), description: student.user.uniqueId, partyName: fullName(student.user) }) : Promise.resolve()
  );
  return { transactionId: txn.id, balance: num(txn.balanceAfter) };
}

export async function listFines(actor: CashActor, q: { search?: string; page: number; limit: number }) {
  const words = (q.search ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 4);
  // Borrowers are students, teachers or staff: find them by name or ID first.
  const borrowers = words.length
    ? (await prisma.user.findMany({
        where: { tenantId: actor.tenantId, AND: words.map((w) => ({ OR: [{ firstName: { contains: w, mode: "insensitive" as const } }, { lastName: { contains: w, mode: "insensitive" as const } }, { uniqueId: { contains: w, mode: "insensitive" as const } }] })) },
        select: { id: true },
        take: 500,
      })).map((u) => u.id)
    : null;
  const where: Prisma.LibraryLoanWhereInput = { tenantId: actor.tenantId, fineStatus: "UNPAID", fineAmount: { gt: 0 }, ...(borrowers ? { borrowerId: { in: borrowers } } : {}) };
  const [rows, total] = await Promise.all([
    prisma.libraryLoan.findMany({ where, include: { book: { select: { title: true } } }, orderBy: { returnedAt: "desc" }, skip: (q.page - 1) * q.limit, take: q.limit }),
    prisma.libraryLoan.count({ where }),
  ]);
  const users = new Map((await prisma.user.findMany({ where: { tenantId: actor.tenantId, id: { in: rows.map((r) => r.borrowerId) }, isDeleted: {} }, select: { id: true, firstName: true, lastName: true, uniqueId: true, role: true } })).map((u) => [u.id, u]));
  return {
    items: rows.map((r) => {
      const u = users.get(r.borrowerId);
      return { loanId: r.id, borrower: { name: fullName(u), uniqueId: u?.uniqueId ?? "", role: r.borrowerRole }, book: r.book.title, fine: num(r.fineAmount), since: r.returnedAt ?? r.dueDate };
    }),
    meta: pageMeta(q.page, q.limit, total),
  };
}

export async function payFine(actor: CashActor, loanId: string) {
  await assertDrawerOpen(actor);
  const loan = await prisma.libraryLoan.findFirst({ where: { id: loanId, tenantId: actor.tenantId }, include: { book: { select: { title: true } } } });
  if (!loan) throw ApiError.notFound("Loan not found", "LOAN_NOT_FOUND");
  const borrower = await prisma.user.findFirst({ where: { id: loan.borrowerId, tenantId: actor.tenantId, isDeleted: {} }, select: { firstName: true, lastName: true, uniqueId: true } });
  const amount = num(loan.fineAmount);
  await prisma.$transaction(async (tx) => {
    const paid = await tx.libraryLoan.updateMany({ where: { id: loanId, tenantId: actor.tenantId, fineStatus: "UNPAID", fineAmount: { gt: 0 } }, data: { fineStatus: "PAID", fineSettledAt: new Date(), fineSettledBy: actor.userId } });
    if (paid.count !== 1) throw ApiError.conflict("There is no unpaid fine on this loan", "NO_UNPAID_FINE");
    await takeCash(tx, actor, { source: "LIBRARY_FINE", sourceId: loanId, amount, description: loan.book.title, partyName: fullName(borrower) });
  });
  await audit({ tenantId: actor.tenantId, userId: actor.userId, action: AuditAction.UPDATE, entityType: "LibraryLoan", entityId: loanId, event: "LIBRARY_FINE_PAID", severity: "MEDIUM", meta: { amount } });
  return { loanId, amount };
}
