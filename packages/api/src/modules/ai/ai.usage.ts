/** Monthly AI usage accounting per tenant (requests, tokens, estimated cost) and quota reservation. */
import { prisma } from "../../lib/prisma";

export type UsageScope = "TEACHER" | "STUDENT";

export function monthKey(d = new Date()): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** First instant of next month (UTC) — when institution quotas reset. */
export function nextMonthStart(d = new Date()): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
}

export async function getUsage(tenantId: string, scope: UsageScope, month = monthKey()) {
  const row = await prisma.aiUsage.findUnique({ where: { tenantId_month_scope: { tenantId, month, scope } } });
  return { requests: row?.requests ?? 0, inputTokens: row?.inputTokens ?? 0, outputTokens: row?.outputTokens ?? 0, costMicroUsd: Number(row?.costMicroUsd ?? 0) };
}

/**
 * Atomically take one request out of the tenant's monthly quota. Returns false when the quota is
 * used up. Call `release` when the AI call does not succeed, so only successes are counted.
 */
export async function reserveRequest(tenantId: string, scope: UsageScope, limit: number | null): Promise<boolean> {
  const month = monthKey();
  await prisma.aiUsage.upsert({ where: { tenantId_month_scope: { tenantId, month, scope } }, create: { tenantId, month, scope }, update: {} });
  const res = await prisma.aiUsage.updateMany({
    where: { tenantId, month, scope, ...(limit === null ? {} : { requests: { lt: limit } }) },
    data: { requests: { increment: 1 } },
  });
  return res.count === 1;
}

export async function releaseRequest(tenantId: string, scope: UsageScope): Promise<void> {
  await prisma.aiUsage.updateMany({ where: { tenantId, month: monthKey(), scope, requests: { gt: 0 } }, data: { requests: { decrement: 1 } } });
}

/** Tokens and cost are recorded for every provider call that returned (also retries of bad output). */
export async function recordTokens(tenantId: string, scope: UsageScope, inputTokens: number, outputTokens: number, costMicroUsd: number): Promise<void> {
  const month = monthKey();
  await prisma.aiUsage.upsert({
    where: { tenantId_month_scope: { tenantId, month, scope } },
    create: { tenantId, month, scope, inputTokens, outputTokens, costMicroUsd: BigInt(costMicroUsd) },
    update: { inputTokens: { increment: inputTokens }, outputTokens: { increment: outputTokens }, costMicroUsd: { increment: BigInt(costMicroUsd) } },
  });
}

/** Estimated cost in millionths of a US dollar. */
export function costMicroUsd(inputTokens: number, outputTokens: number, inputUsdPerMTok: number, outputUsdPerMTok: number): number {
  return Math.round(inputTokens * inputUsdPerMTok + outputTokens * outputUsdPerMTok);
}
