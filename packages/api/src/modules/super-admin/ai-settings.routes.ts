/**
 * /api/v1/super-admin/ai — AI + billing settings and usage (permission SUBSCRIPTIONS_MANAGE).
 * Mounted from super-admin.routes.ts, so authentication, the SUPER_ADMIN role and
 * requireSuperAdminAccess already ran. Nothing here reads or returns an API key.
 */
import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { validate } from "../../middleware/validate";
import { requireSuperAdminPermission as need } from "../../middleware/superAdminPermissions";
import { ApiResponse } from "../../utils/ApiResponse";
import { aiMode, circuitState, providerStatus } from "../../services/ai";
import { invalidateEntitlements } from "../billing/entitlements";
import { aiSettingsSchema, getAiSettings, PAID_TIERS, updateAiSettings } from "../billing/settings";
import { monthKey } from "../ai/ai.usage";
import { NOT_PLATFORM, writeAudit } from "./platform.helpers";

const router = Router();
router.use(need("SUBSCRIPTIONS_MANAGE"));

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(next);
};

// Deep-partial of the settings shape; unknown keys are rejected so a typo never silently does nothing.
const tierPatch = aiSettingsSchema.shape.tiers.shape.BASIC.partial().strict();
const updateSchema = z
  .object({
    premiumFeatures: aiSettingsSchema.shape.premiumFeatures,
    teacherAiEnabled: aiSettingsSchema.shape.teacherAiEnabled,
    providersEnabled: aiSettingsSchema.shape.providersEnabled,
    tiers: z.object({ BASIC: tierPatch, STANDARD: tierPatch, PREMIUM: tierPatch }).partial().strict(),
    student: aiSettingsSchema.shape.student.partial().strict(),
    /** Alias of `student` (e.g. `studentAi.dailySoftLimit`); merged into it, `student` wins on a clash. */
    studentAi: aiSettingsSchema.shape.student.partial().strict(),
    maxOutputTokens: aiSettingsSchema.shape.maxOutputTokens,
    usdToPkr: aiSettingsSchema.shape.usdToPkr,
  })
  .partial()
  .strict();

const usageQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

async function present() {
  const settings = await getAiSettings();
  return {
    ...settings,
    mode: aiMode(),
    providers: providerStatus().map((p) => ({ ...p, enabled: settings.providersEnabled[p.id] !== false, circuit: circuitState(p.id) })),
    availableFeatures: aiSettingsSchema.shape.premiumFeatures.element.options,
    tiersOrder: ["FREE", ...PAID_TIERS],
  };
}

router.get("/settings", wrap(async (_req, res) => ApiResponse.success(res, await present())));

router.put(
  "/settings",
  validate(updateSchema),
  wrap(async (req, res) => {
    const { studentAi, ...body } = req.body as Record<string, any>;
    if (studentAi) body.student = { ...studentAi, ...(body.student ?? {}) };
    const { before, after } = await updateAiSettings(body, req.user?.userId);
    invalidateEntitlements();
    await writeAudit({ req, tenantId: req.user?.tenantId, action: "UPDATE", entityType: "AiSettings", entityId: "ai", oldValues: before, newValues: after, severity: "HIGH" });
    return ApiResponse.success(res, await present(), "AI settings saved");
  })
);

router.get(
  "/usage",
  validate(usageQuery, "query"),
  wrap(async (req, res) => {
    const q = req.query as unknown as z.infer<typeof usageQuery>;
    const month = q.month ?? monthKey();
    const page = Number(q.page) || 1;
    const limit = Number(q.limit) || 50;
    const settings = await getAiSettings();
    const rows = await prisma.aiUsage.findMany({ where: { month, tenantId: { not: "" } }, orderBy: [{ costMicroUsd: "desc" }, { requests: "desc" }] });
    const tenantIds = [...new Set(rows.map((r) => r.tenantId))];
    const tenants = await prisma.tenant.findMany({ where: { id: { in: tenantIds }, ...NOT_PLATFORM }, select: { id: true, name: true, code: true, city: true, type: true, subscriptionPlan: true } });
    const tenantById = new Map(tenants.map((t) => [t.id, t]));

    const usd = (micro: number) => Math.round(micro / 10000) / 100;
    const pkr = (micro: number) => Math.round((micro / 1_000_000) * settings.usdToPkr);
    const empty = () => ({ requests: 0, inputTokens: 0, outputTokens: 0, costMicroUsd: 0 });

    const bySchool = new Map<string, { teacher: ReturnType<typeof empty>; student: ReturnType<typeof empty> }>();
    for (const r of rows) {
      if (!tenantById.has(r.tenantId)) continue;
      const e = bySchool.get(r.tenantId) ?? { teacher: empty(), student: empty() };
      const slot = r.scope === "STUDENT" ? e.student : e.teacher;
      slot.requests += r.requests;
      slot.inputTokens += r.inputTokens;
      slot.outputTokens += r.outputTokens;
      slot.costMicroUsd += Number(r.costMicroUsd);
      bySchool.set(r.tenantId, e);
    }

    const schools = [...bySchool.entries()].map(([tenantId, u]) => {
      const t = tenantById.get(tenantId)!;
      const tier = t.subscriptionPlan;
      const limitReq = tier === "FREE" ? 0 : settings.tiers[tier].monthlyRequests;
      const cost = u.teacher.costMicroUsd + u.student.costMicroUsd;
      return {
        tenantId,
        name: t.name,
        code: t.code,
        city: t.city,
        type: t.type,
        tier,
        teacher: { requests: u.teacher.requests, limit: limitReq, tokens: u.teacher.inputTokens + u.teacher.outputTokens },
        student: { requests: u.student.requests, tokens: u.student.inputTokens + u.student.outputTokens } as { requests: number; tokens: number; checks?: number; fallbackChecks?: number },
        costUsd: usd(cost),
        costPkr: pkr(cost),
      };
    });
    schools.sort((a, b) => b.costUsd - a.costUsd || b.teacher.requests - a.teacher.requests);

    const byTier: Record<string, { schools: number; requests: number; tokens: number; costUsd: number; costPkr: number }> = {};
    let total = 0;
    for (const s of schools) {
      const b = (byTier[s.tier] ??= { schools: 0, requests: 0, tokens: 0, costUsd: 0, costPkr: 0 });
      b.schools += 1;
      b.requests += s.teacher.requests + s.student.requests;
      b.tokens += s.teacher.tokens + s.student.tokens;
      b.costUsd = Math.round((b.costUsd + s.costUsd) * 100) / 100;
      b.costPkr += s.costPkr;
      total += s.costUsd;
    }
    const activeStudentPlans = await prisma.studentAiSubscription.count({ where: { status: "ACTIVE", periodEnd: { gt: new Date() } } });
    // Student checks of the month by model: the plan's model vs the cheaper fallback (daily soft limit reached).
    const daily = await prisma.studentAiDailyUsage.groupBy({ by: ["tenantId"], where: { day: { startsWith: `${month}-` } }, _sum: { checks: true, fallbackChecks: true } });
    const dailyByTenant = new Map(daily.map((d) => [d.tenantId, { checks: d._sum.checks ?? 0, fallbackChecks: d._sum.fallbackChecks ?? 0 }]));
    for (const s of schools) {
      const d = dailyByTenant.get(s.tenantId) ?? { checks: 0, fallbackChecks: 0 };
      Object.assign(s.student, { checks: d.checks, fallbackChecks: d.fallbackChecks });
    }

    return ApiResponse.success(
      res,
      {
        month,
        totals: {
          schools: schools.length,
          requests: schools.reduce((n, s) => n + s.teacher.requests + s.student.requests, 0),
          tokens: schools.reduce((n, s) => n + s.teacher.tokens + s.student.tokens, 0),
          costUsd: Math.round(total * 100) / 100,
          costPkr: schools.reduce((n, s) => n + s.costPkr, 0),
          activeStudentPlans,
          studentChecks: daily.reduce((n, d) => n + (d._sum.checks ?? 0), 0),
          studentFallbackChecks: daily.reduce((n, d) => n + (d._sum.fallbackChecks ?? 0), 0),
        },
        byTier,
        schools: schools.slice((page - 1) * limit, page * limit),
        note: "Cost is an estimate from token counts and the per-model prices in the settings.",
      },
      "Success",
      200,
      { page, limit, total: schools.length, totalPages: Math.max(1, Math.ceil(schools.length / limit)) }
    );
  })
);

export default router;
