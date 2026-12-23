/**
 * Platform AI + billing settings (PlatformSetting key "ai"), editable by a super admin with
 * SUBSCRIPTIONS_MANAGE. NON-SECRET only: provider API keys live in the environment.
 *
 * Owner's model: normal use of Acadivo is free for every institution. Paid institution tiers
 * unlock the "premium" features below; tiers differ by AI model quality and monthly AI quota.
 */
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { AI_PROVIDER_IDS, AiProviderId } from "../../services/ai/types";

export const PREMIUM_FEATURES = ["AI_TEACHER", "AI_STUDENT_VERIFY", "SMS", "ONLINE_CLASSES"] as const;
export type PremiumFeatureKey = (typeof PREMIUM_FEATURES)[number];
/** Premium features an INSTITUTION tier can include (student AI is the student's own purchase). */
export const INSTITUTION_FEATURES = ["AI_TEACHER", "SMS", "ONLINE_CLASSES"] as const;

export const PAID_TIERS = ["BASIC", "STANDARD", "PREMIUM"] as const;
export type PaidTier = (typeof PAID_TIERS)[number];
export type Tier = "FREE" | PaidTier;

const providerId = z.enum(AI_PROVIDER_IDS as [AiProviderId, ...AiProviderId[]]);
const feature = z.enum(PREMIUM_FEATURES);
const modelId = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[\w.:\/@-]+$/, "Model id may contain letters, digits and . : / @ - _ only")
  .refine((v) => !v.includes("..") && !v.startsWith("/") && !v.includes("//"), "Model id may not contain '..' or empty path segments");
const price = z.coerce.number().min(0).max(1_000_000);

const modelConfig = z.object({
  provider: providerId,
  model: modelId,
  /** Neutral name shown to users ("Standard AI") — clients never show vendor model names. */
  label: z.string().trim().min(1).max(60),
  /** Cost estimate only (USD per million tokens); edit when the provider changes prices. */
  inputUsdPerMTok: price,
  outputUsdPerMTok: price,
});

const tierConfig = modelConfig.extend({
  monthlyRequests: z.coerce.number().int().min(0).max(10_000_000),
  /** Premium features this tier includes (subset of the premium list). */
  features: z.array(feature).max(PREMIUM_FEATURES.length),
});

export const aiSettingsSchema = z.object({
  /** Features that need a paid tier. A feature removed from this list becomes free for everyone. */
  premiumFeatures: z.array(feature).max(PREMIUM_FEATURES.length),
  /** Master switch for the teacher AI helper. */
  teacherAiEnabled: z.boolean(),
  /** Providers the platform allows (a tier pointing at a disabled provider is unavailable). */
  providersEnabled: z.object(Object.fromEntries(AI_PROVIDER_IDS.map((id) => [id, z.boolean().optional()])) as Record<AiProviderId, z.ZodOptional<z.ZodBoolean>>).strict(),
  tiers: z.object({ BASIC: tierConfig, STANDARD: tierConfig, PREMIUM: tierConfig }),
  student: modelConfig.extend({
    /** Platform-wide switch for the student AI subscription. */
    enabled: z.boolean(),
    priceMonthly: price,
    monthlyVerifications: z.coerce.number().int().min(1).max(100_000),
  }),
  /** Longest answer the AI may write (tokens). */
  maxOutputTokens: z.coerce.number().int().min(200).max(8000),
  /** For cost estimates in PKR. */
  usdToPkr: z.coerce.number().min(1).max(100_000),
});

export type AiSettings = z.infer<typeof aiSettingsSchema>;

/**
 * Defaults. Model ids and cost figures are starting points — a super admin edits them in
 * /super-admin/ai/settings (cost figures are only used for the usage estimate).
 */
export function defaultAiSettings(): AiSettings {
  return {
    premiumFeatures: [...PREMIUM_FEATURES],
    teacherAiEnabled: true,
    providersEnabled: { MOCK: true, DEEPSEEK: true, OPENAI: true, OPENROUTER: true, GROQ: true, CUSTOM: true, ANTHROPIC: true, GEMINI: true },
    tiers: {
      BASIC: { provider: "DEEPSEEK", model: "deepseek-chat", label: "Basic AI", inputUsdPerMTok: 0.3, outputUsdPerMTok: 1.2, monthlyRequests: 1000, features: [...INSTITUTION_FEATURES] },
      STANDARD: { provider: "ANTHROPIC", model: "claude-sonnet-5-6", label: "Standard AI", inputUsdPerMTok: 2, outputUsdPerMTok: 10, monthlyRequests: 1000, features: [...INSTITUTION_FEATURES] },
      PREMIUM: { provider: "ANTHROPIC", model: "claude-opus-5-6", label: "Premium AI", inputUsdPerMTok: 4, outputUsdPerMTok: 20, monthlyRequests: 1000, features: [...INSTITUTION_FEATURES] },
    },
    student: { enabled: true, priceMonthly: 199, monthlyVerifications: 100, provider: "DEEPSEEK", model: "deepseek-chat", label: "Student AI", inputUsdPerMTok: 0.3, outputUsdPerMTok: 1.2 },
    maxOutputTokens: 1500,
    usdToPkr: 280,
  };
}

const KEY = "ai";
let cache: { at: number; value: AiSettings } | null = null;
const ttl = () => {
  const v = Number(process.env.ENTITLEMENTS_CACHE_MS);
  if (Number.isFinite(v) && v >= 0) return v;
  return process.env.NODE_ENV === "test" ? 0 : 30000;
};

function merge(stored: unknown): AiSettings {
  const d = defaultAiSettings();
  if (!stored || typeof stored !== "object") return d;
  const s = stored as Record<string, any>;
  const candidate = {
    ...d,
    ...s,
    providersEnabled: { ...d.providersEnabled, ...(s.providersEnabled ?? {}) },
    tiers: {
      BASIC: { ...d.tiers.BASIC, ...(s.tiers?.BASIC ?? {}) },
      STANDARD: { ...d.tiers.STANDARD, ...(s.tiers?.STANDARD ?? {}) },
      PREMIUM: { ...d.tiers.PREMIUM, ...(s.tiers?.PREMIUM ?? {}) },
    },
    student: { ...d.student, ...(s.student ?? {}) },
  };
  const parsed = aiSettingsSchema.safeParse(candidate);
  return parsed.success ? parsed.data : d; // a corrupt row never takes the platform down
}

export async function getAiSettings(): Promise<AiSettings> {
  if (cache && Date.now() - cache.at < ttl()) return cache.value;
  const row = await prisma.platformSetting.findUnique({ where: { key: KEY } });
  const value = merge(row?.value);
  cache = { at: Date.now(), value };
  return value;
}

/** Deep-partial update: only the fields sent are changed. Returns { before, after }. */
export async function updateAiSettings(patch: unknown, updatedBy?: string): Promise<{ before: AiSettings; after: AiSettings }> {
  cache = null;
  const before = await getAiSettings();
  const p = (patch ?? {}) as Record<string, any>;
  const next = {
    ...before,
    ...p,
    providersEnabled: { ...before.providersEnabled, ...(p.providersEnabled ?? {}) },
    tiers: {
      BASIC: { ...before.tiers.BASIC, ...(p.tiers?.BASIC ?? {}) },
      STANDARD: { ...before.tiers.STANDARD, ...(p.tiers?.STANDARD ?? {}) },
      PREMIUM: { ...before.tiers.PREMIUM, ...(p.tiers?.PREMIUM ?? {}) },
    },
    student: { ...before.student, ...(p.student ?? {}) },
  };
  const after = aiSettingsSchema.parse(next);
  // Tier features must be premium features an institution can hold.
  for (const t of PAID_TIERS) after.tiers[t].features = after.tiers[t].features.filter((f) => (INSTITUTION_FEATURES as readonly string[]).includes(f));
  const value = JSON.parse(JSON.stringify(after)) as Prisma.InputJsonValue;
  await prisma.platformSetting.upsert({ where: { key: KEY }, create: { key: KEY, value, updatedBy }, update: { value, updatedBy } });
  cache = null;
  return { before, after };
}

export function resetAiSettingsCache(): void {
  cache = null;
}
