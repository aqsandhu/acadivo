/**
 * Feature entitlements. Normal use of Acadivo is free; only "premium" features need a paid
 * institution tier (FREE / BASIC / STANDARD / PREMIUM). Which features are premium, and which
 * tier includes them, is configurable by the super admin (see ./settings.ts).
 *
 * The exported signatures (`PremiumFeature`, `hasFeature`, `requireFeature`) are a contract used
 * by other modules — keep them stable.
 */
import type { Request, Response, NextFunction, RequestHandler } from "express";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { getAiSettings, Tier } from "./settings";

export type PremiumFeature = "AI_TEACHER" | "AI_STUDENT_VERIFY" | "SMS" | "ONLINE_CLASSES";

export interface TenantTier {
  /** Tier that applies right now (an expired or cancelled paid plan counts as FREE). */
  tier: Tier;
  /** Tier stored on the tenant (may be a paid tier that has lapsed). */
  storedTier: Tier;
  expired: boolean;
  renewsAt: Date | null;
  subscriptionStatus: string | null;
  cancelAtPeriodEnd: boolean;
}

const cache = new Map<string, { at: number; value: TenantTier }>();
const ttl = () => {
  const v = Number(process.env.ENTITLEMENTS_CACHE_MS);
  if (Number.isFinite(v) && v >= 0) return v;
  return process.env.NODE_ENV === "test" ? 0 : 30000;
};

/** Drop cached tiers (call after a subscription change). */
export function invalidateEntitlements(tenantId?: string): void {
  if (tenantId) cache.delete(tenantId);
  else cache.clear();
}

export async function getTenantTier(tenantId: string): Promise<TenantTier> {
  const hit = cache.get(tenantId);
  if (hit && Date.now() - hit.at < ttl()) return hit.value;
  const tenant = await prisma.tenant.findFirst({
    where: { id: tenantId },
    select: {
      subscriptionPlan: true,
      subscriptionExpiry: true,
      schoolSubscriptions: { where: { isDeleted: false }, orderBy: { createdAt: "desc" }, take: 1, select: { status: true, endDate: true, cancelAtPeriodEnd: true } },
    },
  });
  const storedTier = (tenant?.subscriptionPlan ?? "FREE") as Tier;
  const sub = tenant?.schoolSubscriptions[0];
  const renewsAt = sub?.endDate ?? tenant?.subscriptionExpiry ?? null;
  const expired = storedTier !== "FREE" && (!!(renewsAt && renewsAt.getTime() < Date.now()) || sub?.status === "EXPIRED" || sub?.status === "CANCELLED");
  const value: TenantTier = {
    tier: expired ? "FREE" : storedTier,
    storedTier,
    expired,
    renewsAt: storedTier === "FREE" ? null : renewsAt,
    subscriptionStatus: sub?.status ?? null,
    cancelAtPeriodEnd: sub?.cancelAtPeriodEnd ?? false,
  };
  if (cache.size > 5000) cache.clear();
  cache.set(tenantId, { at: Date.now(), value });
  return value;
}

/** Feature flags of a tenant for the four premium features. */
export async function getTenantFeatures(tenantId: string): Promise<{ tier: Tier; features: Record<PremiumFeature, boolean> }> {
  const [settings, t] = await Promise.all([getAiSettings(), getTenantTier(tenantId)]);
  const premium = new Set<string>(settings.premiumFeatures);
  const included = new Set<string>(t.tier === "FREE" ? [] : settings.tiers[t.tier].features);
  const inst = (f: PremiumFeature) => !premium.has(f) || included.has(f);
  return {
    tier: t.tier,
    features: {
      AI_TEACHER: settings.teacherAiEnabled && inst("AI_TEACHER"),
      // Student AI is the student's own subscription: it needs no institution tier, only the platform switch.
      AI_STUDENT_VERIFY: settings.student.enabled,
      SMS: inst("SMS"),
      ONLINE_CLASSES: inst("ONLINE_CLASSES"),
    },
  };
}

/** True when the tenant may use the feature right now. */
export async function hasFeature(tenantId: string, feature: PremiumFeature): Promise<boolean> {
  return (await getTenantFeatures(tenantId)).features[feature] === true;
}

/** Express guard: 402 FEATURE_NOT_IN_PLAN when the caller's tenant lacks the feature. */
export function requireFeature(feature: PremiumFeature): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const tenantId = req.user?.tenantId;
      if (tenantId && !(await hasFeature(tenantId, feature))) return next(featureNotInPlan(feature));
      next();
    } catch (e) {
      next(e);
    }
  };
}

export function featureNotInPlan(feature: PremiumFeature): ApiError {
  return new ApiError("This feature needs a paid Acadivo plan", 402, true, "FEATURE_NOT_IN_PLAN", { feature });
}
