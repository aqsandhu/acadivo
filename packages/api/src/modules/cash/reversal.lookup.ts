import { prisma } from "../../lib/prisma";

/** paymentId → its reversal: the running / approved one, otherwise the latest refusal. */
export async function activeReversals(paymentIds: string[]): Promise<Map<string, { id: string; status: string }>> {
  if (!paymentIds.length) return new Map();
  const rows = await prisma.paymentReversal.findMany({ where: { paymentId: { in: paymentIds } }, select: { id: true, paymentId: true, status: true }, orderBy: { createdAt: "asc" } });
  return new Map(rows.map((r) => [r.paymentId, { id: r.id, status: r.status }]));
}
