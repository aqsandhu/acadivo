/**
 * Cash office rows for the security suites' seeded school: a cashier, a counted and closed
 * drawer with one entry, and a waiting request to take back the school's cash receipt.
 */
import { prisma } from "../communication.fixtures";
import type { School } from "../communication.fixtures";

export async function seedCashOffice(sc: School, marker: string, paymentId: string): Promise<Record<string, string>> {
  const { tenantId } = sc;
  const tag = marker.slice(-8);
  const uniqueId = `CSH-${sc.code}-${tag.slice(0, 4)}`;
  const cashier = await prisma.user.create({
    data: { uniqueId, email: `${uniqueId.toLowerCase()}@test.pk`, passwordHash: "x", role: "CASHIER", tenantId, firstName: "Kashif", lastName: "Khan", phone: "03001234567", isActive: true, address: `${marker} house` },
  });
  const session = await prisma.cashSession.create({
    data: { tenantId, number: `CD-${sc.code}-${tag}-01`, cashierId: cashier.id, openKey: null, status: "CLOSED", openingFloat: 100, openingNote: `${marker} float`, closedAt: new Date(), expectedAmount: 400, countedAmount: 400, closingNote: `${marker} closing` },
  });
  await prisma.cashEntry.create({ data: { tenantId, sessionId: session.id, cashierId: cashier.id, direction: "IN", source: "OTHER_INCOME", amount: 300, description: `${marker} entry`, voucherNumber: `CV-${sc.code}-${tag}-0001` } });
  const reversal = await prisma.paymentReversal.create({ data: { tenantId, kind: "FEE", paymentId, activeKey: paymentId, amount: 2000, reason: `${marker} reversal`, requestedBy: cashier.id } });
  return { cashier: cashier.id, cashSession: session.id, cashReversal: reversal.id };
}

/** Tables to include in the "school B is untouched" snapshot. */
export const CASH_TABLES = ["CashSession", "CashEntry", "PaymentReversal"];
