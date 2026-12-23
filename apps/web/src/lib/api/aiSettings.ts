/**
 * Super admin AI settings: API record <-> editable form (GET/PUT /super-admin/ai/settings),
 * and the usage report (GET /super-admin/ai/usage). PUT is a strict deep-partial on the API:
 * only the fields below are sent (the abuse limits and per-minute guard are read-only here).
 */
import { asList, pickNum, pickStr } from "./normalize";
import type { Rec } from "./types";
import { PREMIUM_FEATURES, type PremiumFeature } from "./billing";

export const PAID = ["BASIC", "STANDARD", "PREMIUM"] as const;
export type Paid = (typeof PAID)[number];
/** Premium features an institution plan can hold (the student AI plan is the student's own purchase). */
export const INSTITUTION_FEATURES: PremiumFeature[] = ["AI_TEACHER", "SMS", "ONLINE_CLASSES"];

export interface ModelCfg {
  provider: string;
  model: string;
  label: string;
  inputUsdPerMTok: string;
  outputUsdPerMTok: string;
}
export interface TierCfg extends ModelCfg {
  monthlyRequests: string;
  features: PremiumFeature[];
}
export interface ProviderInfo {
  id: string;
  label: string;
  /** API key (and base URL) present on the server. */
  configured: boolean;
  /** Circuit breaker tripped after repeated failures. */
  open: boolean;
}
export interface AiSettingsForm {
  /** "mock" (no real AI calls) or "live" — read-only, set by the server's environment. */
  mode: string;
  providers: ProviderInfo[];
  premiumFeatures: PremiumFeature[];
  teacherAiEnabled: boolean;
  providersEnabled: Record<string, boolean>;
  tiers: Record<Paid, TierCfg>;
  /**
   * Student plan: no monthly count. `dailySoftLimit` checks a day (Pakistan day) on the main model,
   * then checks continue on the fallback model; `dailyHardCap` is the safety ceiling (then 429).
   */
  student: ModelCfg & {
    enabled: boolean;
    priceMonthly: string;
    dailySoftLimit: string;
    dailyHardCap: string;
    fallbackProvider: string;
    fallbackModel: string;
  };
  maxOutputTokens: string;
  usdToPkr: string;
  /** Read-only. */
  perUserPerMinute: string;
  limits: { maxStudents: string; maxTeachers: string };
}

const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));
const features = (v: unknown) =>
  asList<string>(v).filter((f): f is PremiumFeature =>
    (PREMIUM_FEATURES as readonly string[]).includes(f)
  );

function modelOf(r: Rec | undefined): ModelCfg {
  return {
    provider: str(r?.provider),
    model: str(r?.model),
    label: str(r?.label ?? r?.modelLabel),
    inputUsdPerMTok: str(r?.inputUsdPerMTok),
    outputUsdPerMTok: str(r?.outputUsdPerMTok),
  };
}

/** API settings (GET /super-admin/ai/settings) → editable form strings. */
export function toForm(raw: unknown): AiSettingsForm {
  const d = (raw ?? {}) as Rec;
  const s = (d.settings && typeof d.settings === "object" ? d.settings : d) as Rec;
  const tiers = (s.tiers ?? {}) as Rec;
  const st = (s.student ?? {}) as Rec;
  const enabled = Object.fromEntries(
    Object.entries((s.providersEnabled ?? {}) as Rec).map(([k, v]) => [k, Boolean(v)])
  );
  const listed = asList<Rec>(d.providers).map((p) => ({
    id: pickStr(p, "id"),
    label: pickStr(p, "label", "id"),
    configured: Boolean(p.configured),
    open: p.circuit === "open",
  }));
  const providers: ProviderInfo[] = listed.length
    ? listed.filter((p) => p.id)
    : Object.keys(enabled).map((id) => ({ id, label: id, configured: true, open: false }));
  for (const p of providers) if (!(p.id in enabled)) enabled[p.id] = true;
  return {
    mode: str(d.mode),
    providers,
    premiumFeatures: features(s.premiumFeatures),
    teacherAiEnabled: s.teacherAiEnabled !== false,
    providersEnabled: enabled,
    tiers: Object.fromEntries(
      PAID.map((tier) => {
        const r = (tiers[tier] ?? {}) as Rec;
        return [
          tier,
          {
            ...modelOf(r),
            monthlyRequests: str(r.monthlyRequests),
            features: features(r.features),
          },
        ];
      })
    ) as Record<Paid, TierCfg>,
    student: {
      ...modelOf(st),
      enabled: st.enabled !== false,
      priceMonthly: str(st.priceMonthly),
      dailySoftLimit: str(st.dailySoftLimit),
      dailyHardCap: str(st.dailyHardCap),
      fallbackProvider: str(st.fallbackProvider),
      fallbackModel: str(st.fallbackModel),
    },
    maxOutputTokens: str(s.maxOutputTokens),
    usdToPkr: str(s.usdToPkr),
    perUserPerMinute: str(s.perUserPerMinute),
    limits: {
      maxStudents: str((s.limits as Rec | undefined)?.maxStudents),
      maxTeachers: str((s.limits as Rec | undefined)?.maxTeachers),
    },
  };
}

const n = (v: string) => (v.trim() === "" ? undefined : Number(v));
const model = (m: ModelCfg) => ({
  provider: m.provider || undefined,
  model: m.model.trim() || undefined,
  label: m.label.trim() || undefined,
  inputUsdPerMTok: n(m.inputUsdPerMTok),
  outputUsdPerMTok: n(m.outputUsdPerMTok),
});
const strip = <T extends Rec>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

/** Form → PUT body: only fields the API accepts; numbers as numbers; empty fields left out so the server keeps them. */
export function toBody(f: AiSettingsForm) {
  return {
    premiumFeatures: f.premiumFeatures,
    teacherAiEnabled: f.teacherAiEnabled,
    providersEnabled: f.providersEnabled,
    tiers: Object.fromEntries(
      PAID.map((tier) => [
        tier,
        strip({
          ...model(f.tiers[tier]),
          monthlyRequests: n(f.tiers[tier].monthlyRequests),
          features: f.tiers[tier].features,
        }),
      ])
    ),
    student: strip({
      ...model(f.student),
      enabled: f.student.enabled,
      priceMonthly: n(f.student.priceMonthly),
      dailySoftLimit: n(f.student.dailySoftLimit),
      dailyHardCap: n(f.student.dailyHardCap),
      fallbackProvider: f.student.fallbackProvider || undefined,
      fallbackModel: f.student.fallbackModel.trim() || undefined,
    }),
    ...strip({ maxOutputTokens: n(f.maxOutputTokens), usdToPkr: n(f.usdToPkr) }),
  };
}

export interface UsageRow {
  key: string;
  name: string;
  code: string;
  tier: string;
  teacherRequests: number;
  teacherLimit: number;
  studentRequests: number;
  /** Student checks this month that ran on the cheaper fallback model (daily limit reached). */
  studentFallbackChecks: number;
  requests: number;
  tokens: number;
  costPkr: number;
  costUsd: number;
}

/** Rows from GET /super-admin/ai/usage (`schools[]` with teacher/student split). */
export function usageRows(raw: unknown): UsageRow[] {
  return asList<Rec>(raw, "schools", "tenants", "bySchool").map((r) => {
    const teacherRequests = pickNum(r, "teacher.requests");
    const studentRequests = pickNum(r, "student.requests");
    return {
      key: pickStr(r, "tenantId", "tenant.id", "id", "code") || JSON.stringify(r),
      name: pickStr(r, "name", "tenant.name", "tenantName"),
      code: pickStr(r, "code", "tenant.code"),
      tier: pickStr(r, "tier") || "FREE",
      teacherRequests,
      teacherLimit: pickNum(r, "teacher.limit"),
      studentRequests,
      studentFallbackChecks: pickNum(r, "student.fallbackChecks"),
      requests: teacherRequests + studentRequests || pickNum(r, "requests"),
      tokens: pickNum(r, "teacher.tokens") + pickNum(r, "student.tokens") || pickNum(r, "tokens"),
      costPkr: pickNum(r, "costPkr"),
      costUsd: pickNum(r, "costUsd"),
    };
  });
}

/** `byTier` comes as `{ BASIC: {schools, requests, ...} }`. */
export function usageByTier(
  raw: unknown
): Array<{ tier: string; schools: number; requests: number; costPkr: number }> {
  const b = ((raw ?? {}) as Rec).byTier;
  if (Array.isArray(b))
    return b.map((x: Rec) => ({
      tier: pickStr(x, "tier"),
      schools: pickNum(x, "schools"),
      requests: pickNum(x, "requests"),
      costPkr: pickNum(x, "costPkr"),
    }));
  if (!b || typeof b !== "object") return [];
  return Object.entries(b as Rec).map(([tier, x]) => ({
    tier,
    schools: pickNum(x as Rec, "schools"),
    requests: pickNum(x as Rec, "requests"),
    costPkr: pickNum(x as Rec, "costPkr"),
  }));
}
