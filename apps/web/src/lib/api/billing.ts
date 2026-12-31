/**
 * AI + billing (wave 4). Typed calls and response normalisers for
 * docs/AI_AND_BILLING_CONTRACT.md. Prices, quotas and model labels always come from the API
 * (super admin can change them) — nothing here hardcodes a price.
 */
import { ApiError, api } from "./client";
import { E } from "./endpoints";
import { asList, pickNum, pickStr } from "./normalize";
import type { Rec } from "./types";

export const TIERS = ["FREE", "BASIC", "STANDARD", "PREMIUM"] as const;
export type Tier = (typeof TIERS)[number];
export const PREMIUM_FEATURES = [
  "AI_TEACHER",
  "AI_STUDENT_VERIFY",
  "SMS",
  "ONLINE_CLASSES",
] as const;
export type PremiumFeature = (typeof PREMIUM_FEATURES)[number];

export function asTier(v: unknown): Tier {
  const s = String(v ?? "").toUpperCase();
  return (TIERS as readonly string[]).includes(s) ? (s as Tier) : "FREE";
}

export interface InstitutionPlan {
  tier: Tier;
  priceMonthly: number;
  currency: string;
  features: PremiumFeature[];
  ai: { modelLabel: string; monthlyRequests: number };
}

export interface Plans {
  institution: InstitutionPlan[];
  /** `enabled` false: the platform does not sell the student AI plan right now. */
  student: {
    priceMonthly: number;
    /** Checks a day on the plan's model (no monthly count); after that, a simpler model answers. */
    dailyLimit: number;
    /** Always true: reaching the daily limit never blocks, checks continue on a simpler model. */
    fallbackAfterLimit: boolean;
    currency: string;
    enabled: boolean;
  };
}

/** Today's Student AI checks (the count starts again at midnight Pakistan time). */
export interface StudentAiDaily {
  usedToday: number;
  dailyLimit: number;
  /** Today's daily limit is used up: checks continue on a simpler AI model. */
  onFallbackModel: boolean;
  resetsAt: string | null;
}

function pickDaily(r: Rec): StudentAiDaily {
  const usedToday = pickNum(r, "usedToday");
  const dailyLimit = pickNum(r, "dailyLimit");
  return {
    usedToday,
    dailyLimit,
    onFallbackModel: r.onFallbackModel === undefined ? dailyLimit > 0 && usedToday >= dailyLimit : Boolean(r.onFallbackModel),
    resetsAt: pickStr(r, "resetsAt") || null,
  };
}

function featureList(v: unknown): PremiumFeature[] {
  return asList<string>(v)
    .map((f) => String(f).toUpperCase())
    .filter((f): f is PremiumFeature => (PREMIUM_FEATURES as readonly string[]).includes(f));
}

export function normalizePlans(raw: unknown): Plans {
  const r = (raw ?? {}) as Rec;
  const institution = asList<Rec>(r.institution ?? r.plans ?? r)
    .map((p) => ({
      tier: asTier(p.tier),
      priceMonthly: pickNum(p, "priceMonthly", "price"),
      currency: pickStr(p, "currency") || "PKR",
      features: featureList(p.features),
      ai: {
        modelLabel: pickStr(p, "ai.modelLabel", "modelLabel"),
        monthlyRequests: pickNum(p, "ai.monthlyRequests", "monthlyRequests"),
      },
    }))
    .sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier));
  const s = (r.student ?? {}) as Rec;
  return {
    institution,
    student: {
      priceMonthly: pickNum(s, "priceMonthly", "price"),
      dailyLimit: pickNum(s, "dailyLimit", "dailySoftLimit"),
      fallbackAfterLimit: s.fallbackAfterLimit !== false,
      currency: pickStr(s, "currency") || "PKR",
      enabled: s.enabled !== false,
    },
  };
}

export interface StudentAiStatus extends StudentAiDaily {
  active: boolean;
  /** @deprecated max(0, dailyLimit - usedToday) — use usedToday / dailyLimit. */
  remaining: number;
  renewsAt: string | null;
  priceMonthly: number;
  /** false: the platform does not sell the student AI plan right now. */
  enabled: boolean;
}

export function normalizeStudentAi(raw: unknown): StudentAiStatus {
  const r = (raw ?? {}) as Rec;
  return {
    active: Boolean(r.active),
    ...pickDaily(r),
    remaining: pickNum(r, "remaining"),
    renewsAt: pickStr(r, "renewsAt", "endDate") || null,
    priceMonthly: pickNum(r, "priceMonthly", "price"),
    enabled: r.enabled !== false,
  };
}

export interface Entitlements {
  tier: Tier;
  features: Record<PremiumFeature, boolean>;
  studentAi?: StudentAiDaily & { active: boolean; remaining: number; renewsAt: string | null };
}

export function normalizeEntitlements(raw: unknown): Entitlements {
  const r = (raw ?? {}) as Rec;
  const f = (r.features ?? {}) as Rec;
  const features = Object.fromEntries(
    PREMIUM_FEATURES.map((k) => [
      k,
      Array.isArray(r.features) ? (r.features as string[]).includes(k) : Boolean(f[k]),
    ])
  ) as Record<PremiumFeature, boolean>;
  const sa = r.studentAi as Rec | undefined;
  return {
    tier: asTier(r.tier),
    features,
    studentAi: sa
      ? {
          active: Boolean(sa.active),
          ...pickDaily(sa),
          remaining: pickNum(sa, "remaining"),
          renewsAt: pickStr(sa, "renewsAt") || null,
        }
      : undefined,
  };
}

export interface SubscriptionInfo {
  tier: Tier;
  status: string;
  renewsAt: string | null;
  cancelAtPeriodEnd: boolean;
  usage: { requests: number; limit: number; tokens: number; resetsAt: string | null };
  /** Plan payments (newest first). */
  history: Rec[];
}

export function normalizeSubscription(raw: unknown): SubscriptionInfo {
  const r = (raw ?? {}) as Rec;
  const sub = (r.subscription && typeof r.subscription === "object" ? r.subscription : r) as Rec;
  return {
    tier: asTier(sub.tier ?? r.tier ?? pickStr(sub, "plan.tier")),
    status: pickStr(sub, "status") || pickStr(r, "status") || "ACTIVE",
    renewsAt: pickStr(sub, "renewsAt", "endDate") || pickStr(r, "renewsAt") || null,
    cancelAtPeriodEnd: Boolean(
      sub.cancelAtPeriodEnd ??
      r.cancelAtPeriodEnd ??
      sub.cancelled ??
      String(sub.status ?? r.status).toUpperCase() === "CANCELLED"
    ),
    usage: {
      requests: pickNum(r, "usage.requests", "aiUsage.requests", "usage.requestsUsed"),
      limit: pickNum(r, "usage.limit", "aiUsage.limit"),
      tokens: pickNum(r, "usage.tokens", "aiUsage.tokens"),
      resetsAt: pickStr(r, "aiUsage.resetsAt", "usage.resetsAt") || null,
    },
    history: asList<Rec>(Array.isArray(r.payments) ? r.payments : r.history),
  };
}

export interface Checkout {
  paymentId: string;
  checkoutUrl: string;
}

export type DraftMode = "generate" | "refine";

export interface DraftResult {
  text: string;
  mode: DraftMode;
  tier: Tier;
  modelLabel: string;
  usage: { requestsUsed: number; limit: number };
}

export type Verdict = "CORRECT" | "PARTIALLY_CORRECT" | "NEEDS_REVIEW";

export interface VerifyResult extends StudentAiDaily {
  verdict: Verdict;
  explanation: string;
  keyPoints: string[];
  disclaimer: string;
  /** @deprecated max(0, dailyLimit - usedToday). */
  remaining: number;
  /** Answered from an earlier check of the same answer (used no check). */
  cached: boolean;
  createdAt?: string;
}

export function normalizeVerify(raw: unknown): VerifyResult {
  const r = (raw ?? {}) as Rec;
  const v = String(r.verdict ?? "").toUpperCase();
  return {
    verdict: v === "CORRECT" || v === "PARTIALLY_CORRECT" ? v : "NEEDS_REVIEW",
    explanation: pickStr(r, "explanation"),
    keyPoints: asList<unknown>(r.keyPoints).map(String).filter(Boolean),
    disclaimer: pickStr(r, "disclaimer"),
    ...pickDaily(r),
    remaining: pickNum(r, "remaining"),
    cached: Boolean(r.cached),
    createdAt: pickStr(r, "createdAt") || undefined,
  };
}

// ── Calls ────────────────────────────────────────────────────────────────

export const billingApi = {
  plans: async () => normalizePlans((await api.get<unknown>(E.billing.plans)).data),
  entitlements: async () =>
    normalizeEntitlements((await api.get<unknown>(E.billing.entitlements)).data),
  subscription: async () =>
    normalizeSubscription((await api.get<unknown>(E.billing.subscription)).data),
  checkout: async (tier: Tier) => (await api.post<Checkout>(E.billing.checkout, { tier })).data,
  cancel: async () => (await api.post<unknown>(E.billing.cancel, {})).data,
  confirmPayment: async (paymentId: string, success: boolean) =>
    (await api.post<Rec>(E.billing.confirm(paymentId), { success })).data,
  studentAi: async (studentId?: string) =>
    normalizeStudentAi((await api.get<unknown>(E.billing.studentAi, { studentId })).data),
  studentAiCheckout: async (studentId?: string) =>
    (await api.post<Checkout>(E.billing.studentAiCheckout, studentId ? { studentId } : {})).data,
};

export const aiApi = {
  draft: async (
    questionId: string,
    mode: DraftMode,
    draft?: string,
    language: "auto" | "en" | "ur" = "auto"
  ) => {
    const { data } = await api.post<Rec>(
      E.ai.teacherDraft(questionId),
      { mode, ...(mode === "refine" ? { draft: draft?.trim() } : {}), language },
      { timeoutMs: 90_000 }
    );
    const d = (data ?? {}) as Rec;
    return {
      text: pickStr(d, "text"),
      mode: (d.mode === "refine" ? "refine" : "generate") as DraftMode,
      tier: asTier(d.tier),
      modelLabel: pickStr(d, "modelLabel"),
      usage: { requestsUsed: pickNum(d, "usage.requestsUsed"), limit: pickNum(d, "usage.limit") },
    } satisfies DraftResult;
  },
  /** language: the app language when it is Urdu (explain in Urdu script); otherwise "auto" (the question's own language). */
  verify: async (questionId: string, language: "auto" | "en" | "ur" = "auto") =>
    normalizeVerify(
      (await api.post<unknown>(E.ai.studentVerify(questionId), language === "auto" ? {} : { language }, { timeoutMs: 90_000 })).data
    ),
  verifications: async (questionId: string) =>
    asList<Rec>(
      (await api.get<unknown>(E.ai.studentVerifications(questionId))).data,
      "verifications"
    ).map(normalizeVerify),
};

// ── Errors ───────────────────────────────────────────────────────────────

export type AiProblem =
  | { kind: "notInPlan" }
  | { kind: "studentNotSubscribed" }
  | { kind: "quota"; resetsAt: string | null }
  /** Student AI: today's safety cap is used up (the soft daily limit never blocks). */
  | { kind: "dailyCap"; resetsAt: string | null }
  | { kind: "tooFast" }
  /** `notSetUp`: no AI provider is switched on for this server at all, so trying again will not help. */
  | { kind: "unavailable"; notSetUp?: boolean }
  | { kind: "blocked" }
  | { kind: "other"; message: string };

/** Turn an API error from an AI / billing call into something the UI can explain simply. */
export function aiProblemOf(err: unknown): AiProblem {
  if (!(err instanceof ApiError))
    return { kind: "other", message: String((err as Error)?.message ?? err) };
  switch (err.code) {
    case "FEATURE_NOT_IN_PLAN":
      return { kind: "notInPlan" };
    case "STUDENT_AI_NOT_SUBSCRIBED":
      return { kind: "studentNotSubscribed" };
    case "AI_QUOTA_EXCEEDED": {
      const d = (err.details ?? {}) as Rec;
      const resetsAt = pickStr(d, "resetsAt") || null;
      // The student plan's 429 carries `dailyLimit`: its daily safety cap, not a monthly quota.
      return d.dailyLimit !== undefined ? { kind: "dailyCap", resetsAt } : { kind: "quota", resetsAt };
    }
    case "AI_RATE_LIMITED":
    case "RATE_LIMITED":
    case "RATE_LIMIT_EXCEEDED":
      return { kind: "tooFast" };
    case "AI_PROVIDER_UNAVAILABLE":
      return pickStr((err.details ?? {}) as Rec, "reason") === "NOT_CONFIGURED" ? { kind: "unavailable", notSetUp: true } : { kind: "unavailable" };
    case "AI_CONTENT_BLOCKED":
      return { kind: "blocked" };
  }
  if (err.status === 402) return { kind: "notInPlan" };
  if (err.status === 429)
    return { kind: "quota", resetsAt: pickStr((err.details ?? {}) as Rec, "resetsAt") || null };
  if (err.status === 503) return { kind: "unavailable" };
  if (err.status === 422) return { kind: "blocked" };
  return { kind: "other", message: err.message };
}

// ── Checkout hand-off ────────────────────────────────────────────────────

/** Remembers what a pending checkout is for, so the mock checkout page confirms it on the right API. */
const PENDING_KEY = "acadivo.billing.pending";

export interface PendingCheckout {
  paymentId: string;
  kind: "institution" | "studentAi";
  returnTo: string;
}

export function rememberCheckout(p: PendingCheckout) {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(p));
  } catch {
    /* private mode */
  }
}

export function pendingCheckout(paymentId?: string): PendingCheckout | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as PendingCheckout;
    return !paymentId || p.paymentId === paymentId ? p : null;
  } catch {
    return null;
  }
}

export function clearPendingCheckout() {
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    /* ignore */
  }
}

/** Only follow checkout links to http(s) addresses (the gateway's page or our own mock page). */
export function safeCheckoutUrl(url: string): string | null {
  try {
    const u = new URL(
      url,
      typeof window !== "undefined" ? window.location.origin : "http://localhost"
    );
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Start a checkout and send the browser to the payment page. */
export async function startCheckout(
  c: Checkout,
  kind: PendingCheckout["kind"],
  returnTo: string
): Promise<boolean> {
  const url = safeCheckoutUrl(c.checkoutUrl);
  if (!url) return false;
  rememberCheckout({ paymentId: String(c.paymentId), kind, returnTo });
  window.location.assign(url);
  return true;
}
