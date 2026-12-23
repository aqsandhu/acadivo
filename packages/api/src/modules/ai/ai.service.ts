/**
 * AI helpers on top of Q&A:
 *  - teacher draft (generate | refine) — institution feature AI_TEACHER, tier decides the model;
 *  - student verify — the student's own subscription, independent of the institution tier. It has a
 *    daily soft limit (then a cheaper fallback model) and a daily abuse ceiling, see ./student-daily.ts.
 *
 * Order of checks on every call: object exists in the caller's tenant and belongs to the caller
 * (404) → entitlement (402) → moderation (422) → quota (429) → provider (503).
 */
import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { logger } from "../../utils/logger";
import { Actor, assertParentOwnsChild } from "../communication/access";
import { notifyUsers } from "../communication/notify.adapter";
import { aiComplete, AiCallResult, AiProviderError, AiProviderId } from "../../services/ai";
import { featureNotInPlan, getTenantFeatures } from "../billing/entitlements";
import { getAiSettings } from "../billing/settings";
import { BlockCategory, detectScript, moderate, redactPii } from "./ai.safety";
import { DISCLAIMER, parseVerdict, PromptContext, teacherSystemPrompt, teacherUserPrompt, verifySystemPrompt, verifyUserPrompt } from "./ai.prompts";
import { costMicroUsd, getUsage, nextMonthStart, recordTokens, releaseRequest, reserveRequest } from "./ai.usage";
import { dailyStatus, releaseStudentCheck, reserveStudentCheck, studentDailyStatus } from "./student-daily";

const questionSelect = {
  id: true,
  tenantId: true,
  studentId: true,
  teacherId: true,
  classId: true,
  sectionId: true,
  title: true,
  content: true,
  attachments: true,
  status: true,
  answer: true,
  answeredAt: true,
  student: { select: { firstName: true, lastName: true } },
  teacher: { select: { firstName: true, lastName: true } },
  subject: { select: { name: true } },
  class: { select: { name: true, grade: true } },
  tenant: { select: { type: true } },
} satisfies Prisma.QuestionSelect;
type QuestionRow = Prisma.QuestionGetPayload<{ select: typeof questionSelect }>;

async function loadQuestion(actor: Actor, id: string): Promise<QuestionRow> {
  const q = await prisma.question.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false }, select: questionSelect });
  if (!q) throw ApiError.notFound("Question not found", "QUESTION_NOT_FOUND");
  return q;
}

const SAFE_MESSAGE: Record<BlockCategory | "PROVIDER", string> = {
  SELF_HARM: "The AI assistant cannot help with this question. It may need personal attention — please respond yourself and follow your institution's safeguarding steps.",
  SEXUAL: "The AI assistant cannot help with this content.",
  VIOLENCE: "The AI assistant cannot help with this content.",
  PROVIDER: "The AI assistant cannot help with this content.",
};
const SAFE_MESSAGE_STUDENT = "The AI assistant cannot help with this. Please talk to your teacher or another adult you trust.";

function blocked(category: BlockCategory | "PROVIDER", forStudent = false): ApiError {
  return new ApiError(forStudent ? SAFE_MESSAGE_STUDENT : SAFE_MESSAGE[category], 422, true, "AI_CONTENT_BLOCKED", { category: category === "PROVIDER" ? "OTHER" : category });
}

function unavailable(err: unknown): ApiError {
  const kind = err instanceof AiProviderError ? err.kind : "UNKNOWN";
  return new ApiError("The AI assistant is temporarily unavailable. Please try again in a little while.", 503, true, "AI_PROVIDER_UNAVAILABLE", { reason: kind });
}

function promptContext(q: QuestionRow, language: "auto" | "en" | "ur"): PromptContext {
  return { institutionType: q.tenant.type.toLowerCase(), className: q.class?.name, grade: q.class?.grade, subjectName: q.subject?.name, language };
}

function piiOf(q: QuestionRow) {
  return { studentNames: [q.student?.firstName, q.student?.lastName], teacherNames: [q.teacher?.firstName, q.teacher?.lastName] };
}

function attachmentsNote(attachments: unknown): string | undefined {
  const n = Array.isArray(attachments) ? attachments.length : 0;
  return n > 0 ? `(The student attached ${n} file${n === 1 ? "" : "s"} that you cannot see. If the question depends on them, say so.)` : undefined;
}

/**
 * Safeguarding hook: a self-harm signal in a question creates ONE high-priority private
 * notification for the class teacher(s), the addressed teacher and the principal. The message
 * carries no content of the question — staff open the question itself.
 */
async function safeguardingAlert(q: QuestionRow): Promise<void> {
  try {
    const already = await prisma.aiInteraction.count({ where: { tenantId: q.tenantId, questionId: q.id, status: "BLOCKED", blockReason: "SELF_HARM" } });
    if (already > 1) return; // the row for the current call exists already
    const [classTeachers, principals] = await Promise.all([
      prisma.teacher.findMany({
        where: { tenantId: q.tenantId, isDeleted: false, assignedClassId: q.classId, OR: [{ assignedSectionId: null }, { assignedSectionId: q.sectionId }] },
        select: { userId: true },
      }),
      prisma.user.findMany({ where: { tenantId: q.tenantId, role: "PRINCIPAL", isActive: true, isDeleted: false }, select: { id: true } }),
    ]);
    await notifyUsers({
      tenantId: q.tenantId,
      userIds: [q.teacherId, ...classTeachers.map((t) => t.userId), ...principals.map((p) => p.id)],
      title: "A student may need support",
      body: "A question sent by a student may point to a wellbeing concern. Please open it and check on the student.",
      type: "MESSAGE",
      priority: "URGENT",
      data: { kind: "AI_SAFEGUARDING", questionId: q.id, private: true },
    });
  } catch (err) {
    logger.error(`[ai] safeguarding alert failed: ${(err as Error).message}`);
  }
}

interface LogInput {
  actor: Actor;
  questionId: string;
  kind: "TEACHER_GENERATE" | "TEACHER_REFINE" | "STUDENT_VERIFY";
  status: "OK" | "BLOCKED" | "ERROR";
  tier?: string;
  provider?: string;
  model?: string;
  input?: string;
  output?: string;
  verdict?: string;
  result?: Prisma.InputJsonValue;
  blockReason?: string;
  errorCode?: string;
  inputTokens?: number;
  outputTokens?: number;
  costMicroUsd?: number;
  latencyMs?: number;
  fallback?: boolean;
}

async function logInteraction(i: LogInput) {
  return prisma.aiInteraction.create({
    data: {
      tenantId: i.actor.tenantId,
      userId: i.actor.userId,
      questionId: i.questionId,
      kind: i.kind,
      status: i.status,
      tier: i.tier,
      provider: i.provider,
      model: i.model,
      input: i.input?.slice(0, 20000),
      output: i.output?.slice(0, 20000),
      verdict: i.verdict,
      result: i.result,
      blockReason: i.blockReason,
      errorCode: i.errorCode,
      inputTokens: i.inputTokens ?? 0,
      outputTokens: i.outputTokens ?? 0,
      costMicroUsd: BigInt(i.costMicroUsd ?? 0),
      latencyMs: i.latencyMs,
      fallback: i.fallback ?? false,
    },
  });
}

interface ModelChoice {
  provider: AiProviderId;
  model: string;
  label: string;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
}

function assertProviderEnabled(enabled: Partial<Record<AiProviderId, boolean>>, m: ModelChoice) {
  if (enabled[m.provider] === false) throw unavailable(new AiProviderError("NOT_CONFIGURED", "provider disabled"));
}

// ─────────────────────────────────────────────
// Teacher: draft (generate | refine)
// ─────────────────────────────────────────────

export interface DraftInput {
  mode: "generate" | "refine";
  draft?: string;
  language?: "auto" | "en" | "ur";
}

export async function teacherDraft(actor: Actor, questionId: string, input: DraftInput) {
  const q = await loadQuestion(actor, questionId);
  // Only the teacher the question was addressed to (same answer as "not found" for anyone else).
  if (q.teacherId !== actor.userId) throw ApiError.notFound("Question not found", "QUESTION_NOT_FOUND");
  if (q.status === "CLOSED") throw ApiError.badRequest("This question is closed", "QUESTION_CLOSED");

  const [settings, ent] = await Promise.all([getAiSettings(), getTenantFeatures(actor.tenantId)]);
  if (!ent.features.AI_TEACHER || ent.tier === "FREE") throw featureNotInPlan("AI_TEACHER");
  const tier = ent.tier;
  const tierCfg = settings.tiers[tier];
  const kind = input.mode === "generate" ? "TEACHER_GENERATE" : "TEACHER_REFINE";
  const limit = tierCfg.monthlyRequests;

  // Moderation runs on the original text (before redaction) and never reaches a provider.
  const category = moderate(q.title, q.content, input.draft);
  if (category) {
    await logInteraction({ actor, questionId, kind, status: "BLOCKED", tier, blockReason: category });
    if (moderate(q.title, q.content) === "SELF_HARM") await safeguardingAlert(q);
    throw blocked(category);
  }

  const pii = piiOf(q);
  const language = input.language ?? "auto";
  const system = teacherSystemPrompt(input.mode, promptContext(q, language));
  const user = teacherUserPrompt(input.mode, {
    title: q.title ? redactPii(q.title, pii) : null,
    content: redactPii(q.content, pii),
    attachmentsNote: attachmentsNote(q.attachments),
    draft: input.draft ? redactPii(input.draft, pii) : undefined,
  });

  assertProviderEnabled(settings.providersEnabled, tierCfg);
  if (!(await reserveRequest(actor.tenantId, "TEACHER", limit))) {
    throw new ApiError("Your institution has used all AI requests of this month's plan.", 429, true, "AI_QUOTA_EXCEEDED", { resetsAt: nextMonthStart().toISOString(), limit });
  }

  let out: AiCallResult;
  try {
    out = await aiComplete(tierCfg.provider, { model: tierCfg.model, system, messages: [{ role: "user", content: user }], maxTokens: settings.maxOutputTokens, temperature: 0.3, purpose: input.mode === "generate" ? "teacher_generate" : "teacher_refine" });
  } catch (err) {
    await releaseRequest(actor.tenantId, "TEACHER");
    const refusal = err instanceof AiProviderError && err.kind === "REFUSAL";
    await logInteraction({ actor, questionId, kind, status: refusal ? "BLOCKED" : "ERROR", tier, provider: tierCfg.provider, model: tierCfg.model, input: user, blockReason: refusal ? "PROVIDER_REFUSAL" : undefined, errorCode: err instanceof AiProviderError ? err.kind : "UNKNOWN" });
    throw refusal ? blocked("PROVIDER") : unavailable(err);
  }

  // The model's own text is checked too before a teacher sees it.
  const outCategory = moderate(out.text);
  const cost = costMicroUsd(out.usage.inputTokens, out.usage.outputTokens, tierCfg.inputUsdPerMTok, tierCfg.outputUsdPerMTok);
  await recordTokens(actor.tenantId, "TEACHER", out.usage.inputTokens, out.usage.outputTokens, cost);
  if (outCategory === "SEXUAL" || outCategory === "VIOLENCE") {
    await releaseRequest(actor.tenantId, "TEACHER");
    await logInteraction({ actor, questionId, kind, status: "BLOCKED", tier, provider: out.provider, model: out.model, input: user, output: out.text, blockReason: `OUTPUT_${outCategory}`, inputTokens: out.usage.inputTokens, outputTokens: out.usage.outputTokens, costMicroUsd: cost, latencyMs: out.latencyMs });
    throw blocked("PROVIDER");
  }

  await logInteraction({ actor, questionId, kind, status: "OK", tier, provider: out.provider, model: out.model, input: user, output: out.text, inputTokens: out.usage.inputTokens, outputTokens: out.usage.outputTokens, costMicroUsd: cost, latencyMs: out.latencyMs });
  const usage = await getUsage(actor.tenantId, "TEACHER");
  return { text: out.text.trim(), mode: input.mode, tier, modelLabel: tierCfg.label, usage: { requestsUsed: usage.requests, limit } };
}

// ─────────────────────────────────────────────
// Student: verify the teacher's answer
// ─────────────────────────────────────────────

/**
 * Current state of a student's AI subscription and of today's checks. There is no monthly count:
 * `usedToday` of `dailyLimit` (soft limit, then the fallback model); `remaining` is a deprecated alias.
 */
export async function studentAiState(tenantId: string, studentId: string) {
  const [sub, settings] = await Promise.all([prisma.studentAiSubscription.findFirst({ where: { tenantId, studentId } }), getAiSettings()]);
  const active = !!sub && sub.status === "ACTIVE" && sub.periodEnd.getTime() > Date.now();
  const today = await studentDailyStatus(studentId, settings.student);
  return { sub, active, ...today, remaining: active ? today.remaining : 0, renewsAt: active && sub ? sub.periodEnd : null };
}

function presentVerification(row: { id: string; verdict: string | null; result: unknown; createdAt: Date }) {
  const r = (row.result ?? {}) as { explanation?: string; keyPoints?: string[]; disclaimer?: string };
  return { id: row.id, verdict: row.verdict, explanation: r.explanation ?? "", keyPoints: r.keyPoints ?? [], disclaimer: r.disclaimer ?? DISCLAIMER.en, createdAt: row.createdAt };
}

export async function studentVerify(actor: Actor, questionId: string, input: { language?: "auto" | "en" | "ur" } = {}) {
  const q = await loadQuestion(actor, questionId);
  if (q.studentId !== actor.userId) throw ApiError.notFound("Question not found", "QUESTION_NOT_FOUND");
  if (!q.answer || !q.answeredAt) throw ApiError.badRequest("Your teacher has not answered this question yet", "NOT_ANSWERED");

  const settings = await getAiSettings();
  if (!settings.student.enabled) throw featureNotInPlan("AI_STUDENT_VERIFY");
  const state = await studentAiState(actor.tenantId, actor.userId);
  if (!state.active || !state.sub) {
    throw new ApiError("You need the Student AI plan to use this.", 402, true, "STUDENT_AI_NOT_SUBSCRIBED", { priceMonthly: settings.student.priceMonthly });
  }

  // Same question + same answer already checked → return it again without using one of today's checks.
  const previous = await prisma.aiInteraction.findFirst({
    where: { tenantId: actor.tenantId, questionId, kind: "STUDENT_VERIFY", status: "OK", userId: actor.userId, createdAt: { gt: q.answeredAt } },
    orderBy: { createdAt: "desc" },
  });
  const today = (used: number) => {
    const d = dailyStatus(used, settings.student);
    return { usedToday: d.usedToday, dailyLimit: d.dailyLimit, resetsAt: d.resetsAt, remaining: d.remaining };
  };
  if (previous) return { ...presentVerification(previous), ...today(state.usedToday), onFallbackModel: previous.fallback, cached: true };

  const category = moderate(q.title, q.content, q.answer);
  if (category) {
    await logInteraction({ actor, questionId, kind: "STUDENT_VERIFY", status: "BLOCKED", tier: "STUDENT", blockReason: category });
    if (moderate(q.title, q.content) === "SELF_HARM") await safeguardingAlert(q);
    throw blocked(category, true);
  }

  // Daily limit (no monthly count): up to the soft limit the plan's model answers; after it the
  // check continues on the cheaper fallback model. Only the abuse ceiling blocks (429).
  const reservation = await reserveStudentCheck(actor.tenantId, actor.userId, settings.student);
  if (!reservation.ok) {
    throw new ApiError("You have used today's AI checks. You can check again after midnight.", 429, true, "AI_QUOTA_EXCEEDED", {
      resetsAt: reservation.resetsAt.toISOString(),
      limit: settings.student.dailyHardCap,
      dailyLimit: settings.student.dailySoftLimit,
    });
  }
  const s = settings.student;
  const cfg: ModelChoice = reservation.fallback
    ? { provider: s.fallbackProvider, model: s.fallbackModel, label: s.label, inputUsdPerMTok: s.fallbackInputUsdPerMTok, outputUsdPerMTok: s.fallbackOutputUsdPerMTok }
    : { provider: s.provider, model: s.model, label: s.label, inputUsdPerMTok: s.inputUsdPerMTok, outputUsdPerMTok: s.outputUsdPerMTok };
  const fallback = reservation.fallback;
  const release = () => releaseStudentCheck(actor.userId, reservation);
  try {
    assertProviderEnabled(settings.providersEnabled, cfg);
  } catch (err) {
    await release();
    throw err;
  }

  const pii = piiOf(q);
  const language = input.language ?? "auto";
  const system = verifySystemPrompt(promptContext(q, language));
  const user = verifyUserPrompt({ title: q.title ? redactPii(q.title, pii) : null, content: redactPii(q.content, pii), answer: redactPii(q.answer, pii) });

  let inTok = 0;
  let outTok = 0;
  let last: AiCallResult | null = null;
  let verdict = null as ReturnType<typeof parseVerdict>;
  try {
    // One retry when the model does not return the JSON shape.
    for (let attempt = 0; attempt < 2 && !verdict; attempt++) {
      const messages =
        attempt === 0 || !last
          ? [{ role: "user" as const, content: user }]
          : [
              { role: "user" as const, content: user },
              { role: "assistant" as const, content: last.text.slice(0, 4000) },
              { role: "user" as const, content: 'That was not valid. Reply again with ONLY the JSON object: {"verdict":...,"explanation":...,"keyPoints":[...]}' },
            ];
      last = await aiComplete(cfg.provider, { model: cfg.model, system, messages, maxTokens: settings.maxOutputTokens, temperature: 0.2, purpose: "student_verify" });
      inTok += last.usage.inputTokens;
      outTok += last.usage.outputTokens;
      verdict = parseVerdict(last.text);
    }
  } catch (err) {
    await release();
    const cost = costMicroUsd(inTok, outTok, cfg.inputUsdPerMTok, cfg.outputUsdPerMTok);
    if (inTok || outTok) await recordTokens(actor.tenantId, "STUDENT", inTok, outTok, cost);
    const refusal = err instanceof AiProviderError && err.kind === "REFUSAL";
    await logInteraction({ actor, questionId, kind: "STUDENT_VERIFY", status: refusal ? "BLOCKED" : "ERROR", tier: "STUDENT", provider: cfg.provider, model: cfg.model, input: user, blockReason: refusal ? "PROVIDER_REFUSAL" : undefined, errorCode: err instanceof AiProviderError ? err.kind : "UNKNOWN", inputTokens: inTok, outputTokens: outTok, costMicroUsd: cost, fallback });
    throw refusal ? blocked("PROVIDER", true) : unavailable(err);
  }

  const cost = costMicroUsd(inTok, outTok, cfg.inputUsdPerMTok, cfg.outputUsdPerMTok);
  await recordTokens(actor.tenantId, "STUDENT", inTok, outTok, cost);
  const outBlocked = verdict ? moderate(verdict.explanation, ...verdict.keyPoints) : null;
  if (!verdict || outBlocked === "SEXUAL" || outBlocked === "VIOLENCE") {
    await release();
    await logInteraction({ actor, questionId, kind: "STUDENT_VERIFY", status: "ERROR", tier: "STUDENT", provider: last?.provider, model: last?.model, input: user, output: last?.text, errorCode: verdict ? "OUTPUT_BLOCKED" : "BAD_OUTPUT", inputTokens: inTok, outputTokens: outTok, costMicroUsd: cost, latencyMs: last?.latencyMs, fallback });
    if (verdict) throw blocked("PROVIDER", true);
    throw new ApiError("The AI assistant is temporarily unavailable. Please try again in a little while.", 503, true, "AI_PROVIDER_UNAVAILABLE", { reason: "BAD_OUTPUT" });
  }

  const disclaimer = DISCLAIMER[language === "auto" ? detectScript(`${q.content} ${verdict.explanation}`) : language];
  const result = { explanation: verdict.explanation, keyPoints: verdict.keyPoints, disclaimer };
  const row = await logInteraction({ actor, questionId, kind: "STUDENT_VERIFY", status: "OK", tier: "STUDENT", provider: last!.provider, model: last!.model, input: user, output: last!.text, verdict: verdict.verdict, result, inputTokens: inTok, outputTokens: outTok, costMicroUsd: cost, latencyMs: last!.latencyMs, fallback });
  await reserveRequest(actor.tenantId, "STUDENT", null).catch(() => undefined); // reporting counter only

  if (verdict.verdict === "NEEDS_REVIEW") {
    await notifyUsers({
      tenantId: actor.tenantId,
      userIds: [q.teacherId],
      title: "A student would like you to look at an answer again",
      body: "The study assistant suggested that one of your answers could use a second look. Please review it when you can.",
      type: "MESSAGE",
      priority: "NORMAL",
      data: { kind: "AI_REVIEW_SUGGESTED", questionId, private: true },
    });
  }

  return { ...presentVerification(row), ...today(reservation.n), onFallbackModel: fallback, cached: false };
}

export async function listVerifications(actor: Actor, questionId: string) {
  const q = await loadQuestion(actor, questionId);
  if (actor.role === "STUDENT") {
    if (q.studentId !== actor.userId) throw ApiError.notFound("Question not found", "QUESTION_NOT_FOUND");
  } else if (actor.role === "TEACHER") {
    if (q.teacherId !== actor.userId) throw ApiError.notFound("Question not found", "QUESTION_NOT_FOUND");
  } else if (actor.role === "PARENT") {
    await assertParentOwnsChild(actor.userId, q.studentId, actor.tenantId);
  } else {
    throw ApiError.forbidden("Not allowed", "FORBIDDEN");
  }
  const rows = await prisma.aiInteraction.findMany({
    where: { tenantId: actor.tenantId, questionId, kind: "STUDENT_VERIFY", status: "OK" },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { id: true, verdict: true, result: true, createdAt: true },
  });
  return rows.map(presentVerification);
}
