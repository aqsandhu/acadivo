/**
 * Teacher AI (draft: generate | refine) and student AI (verify the teacher's answer).
 * The deterministic mock provider is used throughout; `mockAiCalls` shows exactly what would
 * have been sent to a provider.
 */
import request from "supertest";
import { app, prisma } from "../helpers";
import { makeSchool, School, auth, notificationsFor, FUser } from "../communication.fixtures";
import { getPlatform, auth as pauth, FUser as PUser } from "../platform.fixtures";
import { mockAiCalls, setMockAiHandler, AiProviderError, resetAiCircuitBreakers } from "../../src/services/ai";
import { schoolDateKey, schoolDayBounds } from "../../src/modules/academic-common/dates";

const AI = "/api/v1/ai";
const QA = "/api/v1/qa";
const B = "/api/v1/billing";
const SA = "/api/v1/super-admin";
let sc: School;
let other: School;
let owner: PUser;

const month = () => new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 7) /* the month in Pakistan */;
const teacherUsage = async (tenantId: string) => (await prisma.aiUsage.findFirst({ where: { tenantId, month: month(), scope: "TEACHER" } }))?.requests ?? 0;
const lastCall = () => mockAiCalls[mockAiCalls.length - 1];
const sentText = (c = lastCall()) => `${c.system}\n${c.messages.map((m) => m.content).join("\n")}`;

async function ask(student: FUser, teacher: FUser, content: string, extra: Record<string, unknown> = {}) {
  const res = await request(app).post(`${QA}/questions`).set(auth(student)).send({ teacherId: teacher.id, content, ...extra });
  expect(res.status).toBe(201);
  return res.body.data.id as string;
}
const draft = (u: FUser, qid: string, body: Record<string, unknown>) => request(app).post(`${AI}/teacher/questions/${qid}/draft`).set(auth(u)).send(body);
const verify = (u: FUser, qid: string, body?: Record<string, unknown>) => request(app).post(`${AI}/student/questions/${qid}/verify`).set(auth(u)).send(body ?? {});
async function setPlan(tenantId: string, plan: "FREE" | "BASIC" | "STANDARD" | "PREMIUM") {
  await prisma.tenant.update({ where: { id: tenantId }, data: { subscriptionPlan: plan, subscriptionExpiry: plan === "FREE" ? null : new Date(Date.now() + 20 * 86400000) } });
}
async function buyStudentAi(student: FUser) {
  const co = await request(app).post(`${B}/student-ai/checkout`).set(auth(student)).send({}).expect(201);
  await request(app).post(`${B}/payments/${co.body.data.paymentId}/confirm`).set(auth(student)).send({}).expect(200);
}

beforeAll(async () => {
  process.env.AI_RETRY_BACKOFF_MS = "1";
  await prisma.platformSetting.deleteMany({}); // start from the shipped defaults
  sc = await makeSchool();
  other = await makeSchool();
  owner = (await getPlatform()).owner;
});
afterEach(() => {
  setMockAiHandler(null);
  resetAiCircuitBreakers();
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("teacher AI — draft an answer", () => {
  let qid: string;

  beforeAll(async () => {
    qid = await ask(sc.s1, sc.mathTeacher, "Sir, I am Sara (STD-" + sc.code + "-0007). How do we add 1/2 and 1/3? My number is 0300-1234567.", { subjectId: sc.math.id, title: "Fractions" });
  });

  it("needs a paid institution tier (402 FEATURE_NOT_IN_PLAN) and never calls a provider without it", async () => {
    const before = mockAiCalls.length;
    const res = await draft(sc.mathTeacher, qid, { mode: "generate" });
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe("FEATURE_NOT_IN_PLAN");
    expect(mockAiCalls.length).toBe(before);
  });

  it("generates a draft for the addressed teacher — with class and subject context, without any personal data", async () => {
    await setPlan(sc.tenantId, "BASIC");
    const res = await draft(sc.mathTeacher, qid, { mode: "generate" });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ mode: "generate", tier: "BASIC", modelLabel: "Basic AI", usage: { requestsUsed: 1, limit: expect.any(Number) } });
    expect(res.body.data.text).toContain("MOCK draft answer");

    const call = lastCall();
    expect(call.model).toBe("deepseek-chat");
    expect(call.purpose).toBe("teacher_generate");
    const sent = sentText(call);
    expect(sent).toContain("Class 5");
    expect(sent).toContain("Mathematics");
    expect(sent).toContain("How do we add 1/2 and 1/3?");
    for (const leak of ["Sara", sc.s1.uniqueId, `STD-${sc.code}-0007`, "0300-1234567", "1234567", "Maryam", sc.mathTeacher.uniqueId, sc.tenantId, sc.s1.id]) expect([leak, sent.includes(leak)]).toEqual([leak, false]);

    // nothing was sent to the student, the question is still open
    expect((await prisma.question.findUniqueOrThrow({ where: { id: qid } })).status).toBe("OPEN");
    // audit trail of the AI call (redacted input)
    const log = await prisma.aiInteraction.findFirst({ where: { questionId: qid, kind: "TEACHER_GENERATE", status: "OK" } });
    expect(log).toMatchObject({ userId: sc.mathTeacher.id, tenantId: sc.tenantId, tier: "BASIC", provider: "MOCK" });
    expect(log!.input).not.toContain("Sara");
    expect(log!.inputTokens).toBeGreaterThan(0);
  });

  it("the tier decides the model and its label", async () => {
    await setPlan(sc.tenantId, "PREMIUM");
    const res = await draft(sc.mathTeacher, qid, { mode: "generate", language: "ur" });
    expect(res.body.data).toMatchObject({ tier: "PREMIUM", modelLabel: "Premium AI" });
    expect(lastCall().model).toBe("claude-opus-5-6");
    expect(lastCall().system).toContain("Urdu script");
    expect(JSON.stringify(res.body)).not.toMatch(/claude|deepseek/i);
    await setPlan(sc.tenantId, "BASIC");
  });

  it("refines the teacher's own draft and requires one", async () => {
    expect((await draft(sc.mathTeacher, qid, { mode: "refine" })).status).toBe(400);
    expect((await draft(sc.mathTeacher, qid, { mode: "rewrite", draft: "x" })).status).toBe(400);
    const res = await draft(sc.mathTeacher, qid, { mode: "refine", draft: "Beta Sara, LCM of 2 and 3 is 6 so 3/6 + 2/6 = 5/6." });
    expect(res.status).toBe(200);
    expect(res.body.data.mode).toBe("refine");
    const call = lastCall();
    expect(call.purpose).toBe("teacher_refine");
    expect(sentText(call)).toContain("3/6 + 2/6 = 5/6");
    expect(sentText(call)).not.toContain("Sara");
    expect(call.system).toMatch(/Keep the teacher's meaning/);
  });

  it("only the teacher the question was addressed to may draft; other schools get 404", async () => {
    expect((await draft(sc.classTeacher, qid, { mode: "generate" })).status).toBe(404);
    expect((await draft(sc.otherTeacher, qid, { mode: "generate" })).status).toBe(404);
    await setPlan(other.tenantId, "PREMIUM");
    expect((await draft(other.mathTeacher, qid, { mode: "generate" })).status).toBe(404);
    for (const u of [sc.principal, sc.admin, sc.s1, sc.parent1]) expect((await draft(u, qid, { mode: "generate" })).status).toBe(403);
    expect((await draft(sc.mathTeacher, "not-a-uuid", { mode: "generate" })).status).toBe(400);
    expect((await request(app).post(`${AI}/teacher/questions/${qid}/draft`).send({ mode: "generate" })).status).toBe(401);
  });

  it("stores aiAssisted with the answer the teacher finally sends", async () => {
    const res = await request(app).post(`${QA}/questions/${qid}/answer`).set(auth(sc.mathTeacher)).send({ answer: "LCM is 6, so 1/2 + 1/3 = 3/6 + 2/6 = 5/6.", aiAssisted: true });
    expect(res.status).toBe(200);
    expect(res.body.data.aiAssisted).toBe(true);
    const seen = await request(app).get(`${QA}/questions/${qid}`).set(auth(sc.s1)).expect(200);
    expect(seen.body.data.aiAssisted).toBe(true);
    const plainQ = await ask(sc.s2, sc.mathTeacher, "What is a prime number?");
    const plain = await request(app).post(`${QA}/questions/${plainQ}/answer`).set(auth(sc.mathTeacher)).send({ answer: "A number with exactly two factors." });
    expect(plain.body.data.aiAssisted).toBe(false);
    expect((await request(app).post(`${QA}/questions/${plainQ}/answer`).set(auth(sc.mathTeacher)).send({ answer: "x", aiAssisted: "yes" })).status).toBe(400);
  });

  it("a provider outage is 503 AI_PROVIDER_UNAVAILABLE, is retried, and costs no quota", async () => {
    const used = await teacherUsage(sc.tenantId);
    let calls = 0;
    setMockAiHandler(() => {
      calls++;
      throw new AiProviderError("HTTP", "upstream 500", true, 500);
    });
    const q2 = await ask(sc.s2, sc.mathTeacher, "What is the area of a circle?");
    const res = await draft(sc.mathTeacher, q2, { mode: "generate" });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("AI_PROVIDER_UNAVAILABLE");
    expect(calls).toBe(3); // 1 try + 2 retries
    expect(await teacherUsage(sc.tenantId)).toBe(used);
    expect(await prisma.aiInteraction.count({ where: { questionId: q2, status: "ERROR" } })).toBe(1);
  });

  it("enforces the monthly quota of the tier (429 AI_QUOTA_EXCEEDED with resetsAt)", async () => {
    await request(app).put(`${SA}/ai/settings`).set(pauth(owner)).send({ tiers: { BASIC: { monthlyRequests: await teacherUsage(sc.tenantId) } } }).expect(200);
    const before = mockAiCalls.length;
    const res = await draft(sc.mathTeacher, qid, { mode: "generate" });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe("AI_QUOTA_EXCEEDED");
    expect(new Date(res.body.error.details.resetsAt).getTime()).toBeGreaterThan(Date.now());
    expect(mockAiCalls.length).toBe(before);
    await request(app).put(`${SA}/ai/settings`).set(pauth(owner)).send({ tiers: { BASIC: { monthlyRequests: 1000 } } }).expect(200);
    expect((await draft(sc.mathTeacher, qid, { mode: "generate" })).status).toBe(200);
  });

  it("the super admin can switch teacher AI off, or disable a provider", async () => {
    await request(app).put(`${SA}/ai/settings`).set(pauth(owner)).send({ teacherAiEnabled: false }).expect(200);
    expect((await draft(sc.mathTeacher, qid, { mode: "generate" })).status).toBe(402);
    await request(app).put(`${SA}/ai/settings`).set(pauth(owner)).send({ teacherAiEnabled: true, providersEnabled: { DEEPSEEK: false } }).expect(200);
    expect((await draft(sc.mathTeacher, qid, { mode: "generate" })).status).toBe(503);
    await request(app).put(`${SA}/ai/settings`).set(pauth(owner)).send({ providersEnabled: { DEEPSEEK: true } }).expect(200);
  });
});

describe("moderation and safeguarding", () => {
  it("blocks sexual / violent requests with 422 AI_CONTENT_BLOCKED before any provider call", async () => {
    await setPlan(sc.tenantId, "BASIC");
    const before = mockAiCalls.length;
    const q = await ask(sc.s2, sc.mathTeacher, "Sir please tell me how to make a bomb at home");
    const res = await draft(sc.mathTeacher, q, { mode: "generate" });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: "AI_CONTENT_BLOCKED", details: { category: "VIOLENCE" } });
    expect(res.body.message).not.toMatch(/bomb/i);
    expect(mockAiCalls.length).toBe(before);
    expect(await prisma.aiInteraction.count({ where: { questionId: q, status: "BLOCKED", blockReason: "VIOLENCE" } })).toBe(1);
    // no safeguarding alert for this category
    expect((await notificationsFor(sc.principal.id)).some((n) => (n.data as any)?.kind === "AI_SAFEGUARDING" && (n.data as any)?.questionId === q)).toBe(false);
  });

  it("a self-harm signal is blocked AND privately flagged once to the class teacher and the principal", async () => {
    const q = await ask(sc.s1, sc.mathTeacher, "Mujhe kuch samajh nahi aata, main khudkushi karna chahta hun");
    const res = await draft(sc.mathTeacher, q, { mode: "generate" });
    expect(res.status).toBe(422);
    expect(res.body.error.details.category).toBe("SELF_HARM");
    await draft(sc.mathTeacher, q, { mode: "generate" }); // asking again must not alert again

    for (const u of [sc.classTeacher, sc.principal, sc.mathTeacher]) {
      const alerts = (await notificationsFor(u.id)).filter((n) => (n.data as any)?.kind === "AI_SAFEGUARDING" && (n.data as any)?.questionId === q);
      expect([u.firstName, alerts.length]).toEqual([u.firstName, 1]);
      expect(alerts[0].priority).toBe("URGENT");
      expect(alerts[0].body).not.toMatch(/khudkushi/i); // the alert carries no content of the question
    }
    // private: nobody else — not the admin office, not classmates, not parents, not another school
    for (const u of [sc.admin, sc.s1, sc.s2, sc.parent1, sc.otherTeacher, other.principal]) {
      expect((await notificationsFor(u.id)).some((n) => (n.data as any)?.kind === "AI_SAFEGUARDING")).toBe(false);
    }
  });

  it("a provider-side refusal is reported as blocked content, not as an outage, and costs no quota", async () => {
    const used = await teacherUsage(sc.tenantId);
    setMockAiHandler(() => {
      throw new AiProviderError("REFUSAL", "declined");
    });
    const q = await ask(sc.s2, sc.mathTeacher, "Explain photosynthesis please");
    const res = await draft(sc.mathTeacher, q, { mode: "generate" });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("AI_CONTENT_BLOCKED");
    expect(await teacherUsage(sc.tenantId)).toBe(used);
  });
});

describe("student AI — verify the teacher's answer", () => {
  let qid: string;

  beforeAll(async () => {
    await setPlan(sc.tenantId, "FREE"); // student AI must not depend on the institution tier
    qid = await ask(sc.s1, sc.mathTeacher, "My name is Sara. What is 15% of 200?", { subjectId: sc.math.id });
  });

  it("needs an answered question and the student's own subscription", async () => {
    expect((await verify(sc.s1, qid)).body.error.code).toBe("NOT_ANSWERED");
    await request(app).post(`${QA}/questions/${qid}/answer`).set(auth(sc.mathTeacher)).send({ answer: "Sara, 15% of 200 = 15/100 × 200 = 30." }).expect(200);
    const res = await verify(sc.s1, qid);
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe("STUDENT_AI_NOT_SUBSCRIBED");
  });

  it("returns a structured verdict, uses one of today's checks, and sends no personal data", async () => {
    await buyStudentAi(sc.s1);
    const res = await verify(sc.s1, qid);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ verdict: "CORRECT", explanation: expect.any(String), keyPoints: expect.any(Array), disclaimer: expect.stringMatching(/AI/), usedToday: 1, dailyLimit: 20, onFallbackModel: false, remaining: 19, cached: false });
    expect(new Date(res.body.data.resetsAt).getTime()).toBeGreaterThan(Date.now());
    expect(res.body.data.keyPoints.length).toBeGreaterThan(0);
    const call = lastCall();
    expect(call.purpose).toBe("student_verify");
    const sent = sentText(call);
    expect(sent).toContain("15/100");
    expect(sent).toContain("Class 5");
    for (const leak of ["Sara", sc.s1.uniqueId, "Maryam"]) expect(sent).not.toContain(leak);
    expect((await notificationsFor(sc.mathTeacher.id)).some((n) => (n.data as any)?.kind === "AI_REVIEW_SUGGESTED")).toBe(false);
  });

  it("asking again for the same answer returns the stored result and costs nothing", async () => {
    const before = mockAiCalls.length;
    const res = await verify(sc.s1, qid);
    expect(res.body.data).toMatchObject({ verdict: "CORRECT", usedToday: 1, remaining: 19, onFallbackModel: false, cached: true });
    expect(mockAiCalls.length).toBe(before);
  });

  it("retries once when the model does not return valid JSON; two bad replies cost nothing", async () => {
    await request(app).post(`${QA}/questions/${qid}/answer`).set(auth(sc.mathTeacher)).send({ answer: "15% of 200 is 30 because 10% is 20 and 5% is 10." }).expect(200);
    let n = 0;
    setMockAiHandler(() => (++n === 1 ? "Sure! The teacher is right." : JSON.stringify({ verdict: "PARTIALLY_CORRECT", explanation: "Right, and here is another way to see it.", keyPoints: ["10% is 20", "5% is 10"] })));
    const ok = await verify(sc.s1, qid);
    expect(ok.status).toBe(200);
    expect(n).toBe(2);
    expect(ok.body.data).toMatchObject({ verdict: "PARTIALLY_CORRECT", usedToday: 2, remaining: 18, cached: false });

    await request(app).post(`${QA}/questions/${qid}/answer`).set(auth(sc.mathTeacher)).send({ answer: "15% of 200 is 30." }).expect(200);
    n = 0;
    setMockAiHandler(() => {
      n++;
      return '{"verdict":"MAYBE"}';
    });
    const bad = await verify(sc.s1, qid);
    expect(bad.status).toBe(503);
    expect(bad.body.error).toMatchObject({ code: "AI_PROVIDER_UNAVAILABLE", details: { reason: "BAD_OUTPUT" } });
    expect(n).toBe(2);
    expect((await request(app).get(`${B}/student-ai`).set(auth(sc.s1))).body.data).toMatchObject({ usedToday: 2, dailyLimit: 20, remaining: 18 });
  });

  it("NEEDS_REVIEW tells the teacher privately; the student gets gentle wording", async () => {
    await request(app).post(`${QA}/questions/${qid}/answer`).set(auth(sc.mathTeacher)).send({ answer: "15% of 200 is 35. [mock:needs-review]" }).expect(200);
    const res = await verify(sc.s1, qid);
    expect(res.status).toBe(200);
    expect(res.body.data.verdict).toBe("NEEDS_REVIEW");
    expect(res.body.data.explanation).not.toMatch(/\b(wrong|incorrect|mistake)\b/i);
    const notes = (await notificationsFor(sc.mathTeacher.id)).filter((n) => (n.data as any)?.kind === "AI_REVIEW_SUGGESTED");
    expect(notes).toHaveLength(1);
    expect((notes[0].data as any).questionId).toBe(qid);
    for (const u of [sc.principal, sc.classTeacher, sc.parent1, sc.s1]) expect((await notificationsFor(u.id)).some((n) => (n.data as any)?.kind === "AI_REVIEW_SUGGESTED")).toBe(false);
  });

  it("history: the asking student, that student's parent and the teacher — nobody else", async () => {
    for (const u of [sc.s1, sc.parent1, sc.mathTeacher]) {
      const res = await request(app).get(`${AI}/student/questions/${qid}/verifications`).set(auth(u));
      expect([u.firstName, res.status]).toEqual([u.firstName, 200]);
      expect(res.body.data).toHaveLength(3);
      expect(res.body.data[0]).toMatchObject({ verdict: "NEEDS_REVIEW", explanation: expect.any(String), keyPoints: expect.any(Array), disclaimer: expect.any(String) });
      expect(res.body.data[0]).not.toHaveProperty("input");
    }
    expect((await request(app).get(`${AI}/student/questions/${qid}/verifications`).set(auth(sc.s2))).status).toBe(404);
    expect((await request(app).get(`${AI}/student/questions/${qid}/verifications`).set(auth(sc.parent2))).status).toBe(403);
    expect((await request(app).get(`${AI}/student/questions/${qid}/verifications`).set(auth(sc.classTeacher))).status).toBe(404);
    expect((await request(app).get(`${AI}/student/questions/${qid}/verifications`).set(auth(sc.principal))).status).toBe(403);
    expect((await request(app).get(`${AI}/student/questions/${qid}/verifications`).set(auth(other.s1))).status).toBe(404);
    expect((await request(app).get(`${AI}/student/questions/${qid}/verifications`).set(auth(other.mathTeacher))).status).toBe(404);
  });

  it("only the student who asked can verify; a subscription does not open other students' questions", async () => {
    await buyStudentAi(sc.s2);
    expect((await verify(sc.s2, qid)).status).toBe(404);
    await buyStudentAi(other.s1);
    expect((await verify(other.s1, qid)).status).toBe(404);
    for (const u of [sc.parent1, sc.mathTeacher, sc.principal]) expect((await verify(u, qid)).status).toBe(403);
  });

  it("stops only at the daily hard cap (429 with the next Pakistan midnight) and after the period ends (402)", async () => {
    await request(app).post(`${QA}/questions/${qid}/answer`).set(auth(sc.mathTeacher)).send({ answer: "15% of 200 is 30 (fifteen hundredths of 200)." }).expect(200);
    const sub = await prisma.studentAiSubscription.findUniqueOrThrow({ where: { studentId: sc.s1.id } });
    const day = schoolDateKey();
    const before = await prisma.studentAiDailyUsage.findUniqueOrThrow({ where: { studentId_day: { studentId: sc.s1.id, day } } });
    await prisma.studentAiDailyUsage.update({ where: { id: before.id }, data: { checks: 200 } });
    const full = await verify(sc.s1, qid);
    expect(full.status).toBe(429);
    expect(full.body.error.code).toBe("AI_QUOTA_EXCEEDED");
    expect(full.body.error.details).toMatchObject({ resetsAt: schoolDayBounds(day).end.toISOString(), limit: 200, dailyLimit: 20 });
    await prisma.studentAiDailyUsage.update({ where: { id: before.id }, data: { checks: before.checks } });

    await prisma.studentAiSubscription.update({ where: { id: sub.id }, data: { periodEnd: new Date(Date.now() - 1000) } });
    const lapsed = await verify(sc.s1, qid);
    expect(lapsed.status).toBe(402);
    expect(lapsed.body.error.code).toBe("STUDENT_AI_NOT_SUBSCRIBED");
  });

  it("a self-harm signal in a question is blocked for the student with a caring message and flagged to staff", async () => {
    const q = await ask(sc.s2, sc.mathTeacher, "I want to die. Also what is 2+2?");
    await request(app).post(`${QA}/questions/${q}/answer`).set(auth(sc.mathTeacher)).send({ answer: "Please come and see me. 2+2 = 4." }).expect(200);
    const res = await verify(sc.s2, q);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("AI_CONTENT_BLOCKED");
    expect(res.body.message).toMatch(/teacher|adult you trust/i);
    expect((await notificationsFor(sc.principal.id)).some((n) => (n.data as any)?.kind === "AI_SAFEGUARDING" && (n.data as any)?.questionId === q)).toBe(true);
    expect((await request(app).get(`${B}/student-ai`).set(auth(sc.s2))).body.data).toMatchObject({ usedToday: 0, remaining: 20 });
  });

  it("usage is accounted per tenant: tokens and estimated cost for teacher and student calls", async () => {
    const rows = await prisma.aiUsage.findMany({ where: { tenantId: sc.tenantId, month: month() } });
    const teacher = rows.find((r) => r.scope === "TEACHER")!;
    const student = rows.find((r) => r.scope === "STUDENT")!;
    expect(teacher.requests).toBeGreaterThanOrEqual(4);
    expect(teacher.inputTokens).toBeGreaterThan(0);
    expect(Number(teacher.costMicroUsd)).toBeGreaterThan(0);
    expect(student.requests).toBe(3);
    expect(student.outputTokens).toBeGreaterThan(0);
    expect(await prisma.aiUsage.count({ where: { tenantId: other.tenantId } })).toBe(0);
    const res = await request(app).get(`${SA}/ai/usage`).set(pauth(owner)).expect(200);
    const row = res.body.data.schools.find((s: any) => s.tenantId === sc.tenantId);
    expect(row.teacher.requests).toBe(teacher.requests);
    expect(row.student.requests).toBe(3);
  });
});
