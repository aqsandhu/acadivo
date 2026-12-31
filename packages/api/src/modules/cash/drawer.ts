// The cash drawer's ledger. Cash that a cashier takes anywhere (fee, canteen top-up, library fine,
// plan) is written here inside the same transaction as the payment itself, so the drawer and the
// receipts can never disagree. The session row is locked first: nothing slips into a drawer while
// it is being closed. Lock order everywhere: the payment's own rows first, the drawer last.

import { CashSource } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { CashActor, isDrawerRole, money, num, Tx } from "./cash.types";

const drawerClosed = () => ApiError.conflict("Your cash drawer is closed. Open it before you take or pay out cash.", "CASH_DRAWER_CLOSED");

/** Early, friendly check before any work is done (the locked check in the transaction decides). */
export async function assertDrawerOpen(actor: CashActor): Promise<void> {
  if (!isDrawerRole(actor.role)) return;
  const open = await prisma.cashSession.findUnique({ where: { openKey: actor.userId }, select: { id: true } });
  if (!open) throw drawerClosed();
}

/** Lock and return the caller's open drawer. */
export async function lockOpenDrawer(tx: Tx, cashierId: string): Promise<{ id: string; tenantId: string; openingFloat: number }> {
  const rows = await tx.$queryRaw<Array<{ id: string; tenantId: string; openingFloat: unknown }>>`
    SELECT "id", "tenantId", "openingFloat" FROM "CashSession" WHERE "openKey" = ${cashierId} FOR UPDATE`;
  if (!rows.length) throw drawerClosed();
  return { id: rows[0].id, tenantId: rows[0].tenantId, openingFloat: Number(rows[0].openingFloat) };
}

/** Cash that should be in the drawer now: float + in − out. */
export async function drawerBalance(tx: Tx, sessionId: string, openingFloat: number): Promise<number> {
  const sums = await tx.cashEntry.groupBy({ by: ["direction"], where: { sessionId }, _sum: { amount: true } });
  const of = (d: "IN" | "OUT") => num(sums.find((s) => s.direction === d)?._sum.amount);
  return money(openingFloat + of("IN") - of("OUT"));
}

/**
 * Put received cash into the cashier's open drawer. Does nothing for people without a drawer
 * (principal, administration, super admin): their cash is on the receipt under their own name.
 */
export async function takeCash(
  tx: Tx,
  actor: CashActor,
  e: { source: CashSource; sourceId: string; amount: number; description: string; partyName?: string | null; reference?: string | null }
): Promise<void> {
  if (!isDrawerRole(actor.role)) return;
  const session = await lockOpenDrawer(tx, actor.userId);
  await tx.cashEntry.create({
    data: {
      tenantId: session.tenantId,
      sessionId: session.id,
      cashierId: actor.userId,
      direction: "IN",
      source: e.source,
      sourceId: e.sourceId,
      amount: e.amount,
      description: e.description.slice(0, 300),
      partyName: e.partyName ?? null,
      reference: e.reference ?? null,
    },
  });
}

/**
 * A receipt was taken back: while the drawer that took the cash is still open, the cash comes out
 * of it again. Once closed, that drawer's count is history and stays as it was (cash given back
 * later is written as a refund by the cashier). Returns whether an open drawer was corrected.
 */
export async function takeBackCash(tx: Tx, p: { source: CashSource; sourceId: string; reversalId: string; description: string }): Promise<boolean> {
  const original = await tx.cashEntry.findUnique({ where: { source_sourceId: { source: p.source, sourceId: p.sourceId } } });
  if (!original) return false;
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "CashSession" WHERE "id" = ${original.sessionId} AND "openKey" IS NOT NULL FOR UPDATE`;
  if (!rows.length) return false;
  await tx.cashEntry.create({
    data: {
      tenantId: original.tenantId,
      sessionId: original.sessionId,
      cashierId: original.cashierId,
      direction: "OUT",
      source: "REVERSAL",
      sourceId: p.reversalId,
      amount: original.amount,
      description: p.description.slice(0, 300),
      partyName: original.partyName,
      reference: original.reference,
    },
  });
  return true;
}
