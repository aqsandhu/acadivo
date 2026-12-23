/**
 * Student AI daily limit (owner's decision, 2026-12-23): no monthly check count. Up to the daily soft
 * limit (default 20) a check runs on the plan's model; after it the check CONTINUES on the cheaper
 * fallback model (recorded per check); only the daily hard cap answers 429. The day is the Pakistan
 * calendar day (SCHOOL_TIMEZONE), so the count starts again at midnight PKT.
 */
import request from "supertest";
import { app, prisma } from "../helpers";
import { makeSchool, School, auth, FUser } from "../communication.fixtures";
import { getPlatform, auth as pauth, FUser as PUser } from "../platform.fixtures";
import { mockAiCalls, setMockAiHandler, AiProviderError, resetAiCircuitBreakers } from "../../src/services/ai";
import { releaseStudentCheck, reserveStudentCheck, studentAiDay } from "../../src/modules/ai/student-daily";
import { schoolDateKey } from "../../src/modules/academic-common/dates";
import { defaultAiSettings } from "../../src/modules/billing/settings";

const AI = "/api/v1/ai";
const QA = "/api/v1/qa";
const B = "/api/v1/billing";
const SA = "/api/v1/super-admin";
let sc: School;
let owner: PUser;

const lastCall = () => mockAiCalls[mockAiCalls.length - 1];
const verify = (u: FUser, qid: string) => request(app).post(`${AI}/student/questions/${qid}/verify`).set(auth(u)).send({});
const settings = (body: object) => request(app).put(`${SA}/ai/settings`).set(pauth(owner)).send(body);
async function answered(student: FUser, n: number) {
  const q = await request(app).post(`${QA}/questions`).set(auth(student)).send({ teacherId: sc.mathTeacher.id, content: `Daily limit question ${n}: what is ${n} + ${n}?`, subjectId: sc.math.id }).expect(201);
  await request(app).post(`${QA}/questions/${q.body.data.id}/answer`).set(auth(sc.mathTeacher)).send({ answer: `${n} + ${n} = ${2 * n}` }).expect(200);
  return q.body.data.id as string;
}
async function buyStudentAi(student: FUser) {
  const co = await request(app).post(`${B}/student-ai/checkout`).set(auth(student)).send({}).expect(201);
  await request(app).post(`${B}/payments/${co.body.data.paymentId}/confirm`).set(auth(student)).send({}).expect(200);
}

beforeAll(async () => {
  process.env.AI_RETRY_BACKOFF_MS = "1";
  await prisma.platformSetting.deleteMany({});
  sc = await makeSchool();
  owner = (await getPlatform()).owner;
});
afterEach(() => {
  setMockAiHandler(null);
  resetAiCircuitBreakers();
});
afterAll(async () => {
  await prisma.platformSetting.deleteMany({});
  await prisma.$disconnect();
});

describe("defaults and settings", () => {
  it("ships 20 checks a day, a 200 hard cap and the cheapest model as fallback", () => {
    expect(defaultAiSettings().student).toMatchObject({ priceMonthly: 199, dailySoftLimit: 20, dailyHardCap: 200, fallbackProvider: "DEEPSEEK", fallbackModel: "deepseek-chat" });
    expect(defaultAiSettings().student).not.toHaveProperty("monthlyVerifications");
  });

  it("the super admin changes the daily limit, hard cap and fallback model (also via the studentAi alias); invalid values are 400", async () => {
    for (const body of [
      { student: { dailySoftLimit: 0 } },
      { student: { dailySoftLimit: 10_001 } },
      { student: { dailySoftLimit: 2.5 } },
      { student: { dailyHardCap: 0 } },
      { student: { dailySoftLimit: 30, dailyHardCap: 29 } },
      { student: { fallbackProvider: "NOPE" } },
      { student: { fallbackModel: "bad model; rm -rf" } },
      { student: { fallbackModel: "../etc/passwd" } },
      { student: { monthlyVerifications: 100 } },
      { studentAi: { dailyHardCap: -1 } },
      { studentAi: { unknown: 1 } },
    ]) {
      const res = await settings(body);
      expect([JSON.stringify(body), res.status]).toEqual([JSON.stringify(body), 400]);
    }
    const ok = await settings({ studentAi: { dailySoftLimit: 25, dailyHardCap: 120, fallbackProvider: "GROQ", fallbackModel: "llama-small-1" } }).expect(200);
    expect(ok.body.data.student).toMatchObject({ dailySoftLimit: 25, dailyHardCap: 120, fallbackProvider: "GROQ", fallbackModel: "llama-small-1", priceMonthly: 199 });
    const plans = await request(app).get(`${B}/plans`).set(auth(sc.s1)).expect(200);
    expect(plans.body.data.student).toMatchObject({ priceMonthly: 199, dailyLimit: 25, fallbackAfterLimit: true });
    const audit = await prisma.auditLog.findFirst({ where: { entityType: "AiSettings" }, orderBy: { createdAt: "desc" } });
    expect((audit?.newValues as any).student.dailySoftLimit).toBe(25);
    // A soft limit above the current hard cap needs the cap raised in the same change.
    expect((await settings({ student: { dailySoftLimit: 121 } })).status).toBe(400);
    await settings({ student: { dailySoftLimit: 20, dailyHardCap: 200, fallbackProvider: "DEEPSEEK", fallbackModel: "deepseek-chat" } }).expect(200);
  });
});

describe("the Pakistan day", () => {
  it("a day ends at midnight Asia/Karachi (19:00 UTC)", () => {
    expect(studentAiDay(new Date("2026-12-22T18:59:59.999Z"))).toEqual({ day: "2026-12-22", resetsAt: new Date("2026-12-22T19:00:00.000Z") });
    expect(studentAiDay(new Date("2026-12-22T19:00:00.000Z"))).toEqual({ day: "2026-12-23", resetsAt: new Date("2026-12-23T19:00:00.000Z") });
    // still 22 Dec in UTC, already 23 Dec in Pakistan
    expect(studentAiDay(new Date("2026-12-22T22:30:00.000Z")).day).toBe("2026-12-23");
  });

  it("the count starts again at midnight: soft limit → fallback before midnight, the plan's model again after it", async () => {
    const st = sc.s4.id;
    const limits = { dailySoftLimit: 2, dailyHardCap: 3 };
    const before = new Date("2031-03-10T18:59:30.000Z"); // 23:59:30 PKT
    const after = new Date("2031-03-10T19:00:00.000Z"); //  00:00:00 PKT next day
    const r1 = await reserveStudentCheck(sc.tenantId, st, limits, before);
    const r2 = await reserveStudentCheck(sc.tenantId, st, limits, before);
    const r3 = await reserveStudentCheck(sc.tenantId, st, limits, before);
    const r4 = await reserveStudentCheck(sc.tenantId, st, limits, before);
    expect([r1, r2, r3].map((r) => r.ok && [r.n, r.fallback])).toEqual([[1, false], [2, false], [3, true]]);
    expect(r4).toMatchObject({ ok: false, day: "2031-03-10", resetsAt: after });
    const next = await reserveStudentCheck(sc.tenantId, st, limits, after);
    expect(next).toMatchObject({ ok: true, n: 1, fallback: false, day: "2031-03-11" });
    const rows = await prisma.studentAiDailyUsage.findMany({ where: { studentId: st, day: { in: ["2031-03-10", "2031-03-11"] } }, orderBy: { day: "asc" } });
    expect(rows.map((r) => [r.day, r.checks, r.fallbackChecks, r.tenantId])).toEqual([
      ["2031-03-10", 3, 1, sc.tenantId],
      ["2031-03-11", 1, 0, sc.tenantId],
    ]);
    // a released check gives the place back (fallback counter too)
    if (r3.ok) await releaseStudentCheck(st, r3);
    expect(await prisma.studentAiDailyUsage.findUniqueOrThrow({ where: { studentId_day: { studentId: st, day: "2031-03-10" } } })).toMatchObject({ checks: 2, fallbackChecks: 0 });
  });

  it("the counter is exact under concurrency: 40 parallel checks, soft 5, cap 25 → 25 pass, 5 primary + 20 fallback", async () => {
    const st = sc.s5.id;
    const at = new Date("2031-04-01T08:00:00.000Z");
    const res = await Promise.all(Array.from({ length: 40 }, () => reserveStudentCheck(sc.tenantId, st, { dailySoftLimit: 5, dailyHardCap: 25 }, at)));
    const ok = res.filter((r): r is Extract<typeof r, { ok: true }> => r.ok);
    expect(ok).toHaveLength(25);
    expect(new Set(ok.map((r) => r.n)).size).toBe(25); // every position given out exactly once
    expect(ok.filter((r) => r.fallback)).toHaveLength(20);
    const row = await prisma.studentAiDailyUsage.findUniqueOrThrow({ where: { studentId_day: { studentId: st, day: "2031-04-01" } } });
    expect(row).toMatchObject({ checks: 25, fallbackChecks: 20 });
  });
});

describe("verify over HTTP", () => {
  let qids: string[];

  beforeAll(async () => {
    await buyStudentAi(sc.s1);
    qids = [];
    for (let i = 1; i <= 6; i++) qids.push(await answered(sc.s1, i));
  });

  it("after the soft limit the check continues on the fallback model, which is recorded per check", async () => {
    await settings({ student: { dailySoftLimit: 2, dailyHardCap: 4, model: "student-main-1", fallbackProvider: "GROQ", fallbackModel: "cheap-mini-1", fallbackInputUsdPerMTok: 0.05, fallbackOutputUsdPerMTok: 0.1 } }).expect(200);

    const a = await verify(sc.s1, qids[0]);
    expect(a.status).toBe(200);
    expect(a.body.data).toMatchObject({ usedToday: 1, dailyLimit: 2, onFallbackModel: false, remaining: 1, cached: false });
    expect(lastCall().model).toBe("student-main-1");

    const b = await verify(sc.s1, qids[1]);
    expect(b.body.data).toMatchObject({ usedToday: 2, dailyLimit: 2, onFallbackModel: false, remaining: 0 });

    const c = await verify(sc.s1, qids[2]);
    expect(c.status).toBe(200); // NOT blocked
    expect(c.body.data).toMatchObject({ verdict: expect.any(String), usedToday: 3, dailyLimit: 2, onFallbackModel: true, remaining: 0, cached: false });
    expect(lastCall().model).toBe("cheap-mini-1");
    expect(new Date(c.body.data.resetsAt).toISOString()).toBe(studentAiDay().resetsAt.toISOString());

    const rows = await prisma.aiInteraction.findMany({ where: { userId: sc.s1.id, kind: "STUDENT_VERIFY", status: "OK" }, orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => [r.model, r.fallback])).toEqual([
      ["student-main-1", false],
      ["student-main-1", false],
      ["cheap-mini-1", true],
    ]);

    // asking again about the same answer is free and says which model answered then
    const again = await verify(sc.s1, qids[2]);
    expect(again.body.data).toMatchObject({ cached: true, usedToday: 3, onFallbackModel: true });

    // status everywhere: plan card, entitlements, super-admin list
    const st = await request(app).get(`${B}/student-ai`).set(auth(sc.s1)).expect(200);
    expect(st.body.data).toMatchObject({ active: true, usedToday: 3, dailyLimit: 2, onFallbackModel: true, remaining: 0, fallbackAfterLimit: true });
    expect(st.body.data).not.toHaveProperty("monthlyVerifications");
    const ent = await request(app).get(`${B}/entitlements`).set(auth(sc.s1)).expect(200);
    expect(ent.body.data.studentAi).toMatchObject({ active: true, usedToday: 3, dailyLimit: 2, onFallbackModel: true });
    const parentView = await request(app).get(`${B}/student-ai`).query({ studentId: sc.s1.id }).set(auth(sc.parent1)).expect(200);
    expect(parentView.body.data).toMatchObject({ usedToday: 3, onFallbackModel: true });
    const list = await request(app).get(`${SA}/student-ai`).query({ q: sc.s1.uniqueId }).set(pauth(owner)).expect(200);
    expect(list.body.data[0]).toMatchObject({ studentId: sc.s1.id, usedToday: 3, dailyLimit: 2, onFallbackModel: true });

    // monthly usage report splits the checks by model
    const usage = await request(app).get(`${SA}/ai/usage`).set(pauth(owner)).expect(200);
    const school = usage.body.data.schools.find((s: any) => s.tenantId === sc.tenantId);
    expect(school.student).toMatchObject({ requests: 3, checks: expect.any(Number), fallbackChecks: 1 });
    expect(usage.body.data.totals.studentFallbackChecks).toBeGreaterThanOrEqual(1);
  });

  it("a failed or unavailable fallback call gives the check back", async () => {
    setMockAiHandler(() => {
      throw new AiProviderError("HTTP", "upstream 500", true, 500);
    });
    const res = await verify(sc.s1, qids[3]);
    expect(res.status).toBe(503);
    setMockAiHandler(null);
    expect((await request(app).get(`${B}/student-ai`).set(auth(sc.s1))).body.data.usedToday).toBe(3);

    // fallback provider switched off by the super admin → 503 without using a check
    await settings({ providersEnabled: { GROQ: false } }).expect(200);
    const off = await verify(sc.s1, qids[3]);
    expect([off.status, off.body.error.code]).toEqual([503, "AI_PROVIDER_UNAVAILABLE"]);
    expect((await request(app).get(`${B}/student-ai`).set(auth(sc.s1))).body.data.usedToday).toBe(3);
    await settings({ providersEnabled: { GROQ: true } }).expect(200);
    expect(await prisma.studentAiDailyUsage.findUniqueOrThrow({ where: { studentId_day: { studentId: sc.s1.id, day: schoolDateKey() } } })).toMatchObject({ checks: 3, fallbackChecks: 1 });
  });

  it("only the hard cap blocks: 429 AI_QUOTA_EXCEEDED with the next midnight, no provider call", async () => {
    const ok = await verify(sc.s1, qids[3]);
    expect(ok.body.data).toMatchObject({ usedToday: 4, onFallbackModel: true });
    const calls = mockAiCalls.length;
    const res = await verify(sc.s1, qids[4]);
    expect(res.status).toBe(429);
    expect(res.body.error).toMatchObject({ code: "AI_QUOTA_EXCEEDED", details: { resetsAt: studentAiDay().resetsAt.toISOString(), limit: 4, dailyLimit: 2 } });
    expect(mockAiCalls.length).toBe(calls);
    // raising the cap lets the student go on (still on the fallback model)
    await settings({ student: { dailyHardCap: 10 } }).expect(200);
    const more = await verify(sc.s1, qids[4]);
    expect(more.body.data).toMatchObject({ usedToday: 5, onFallbackModel: true });
  });

  it("yesterday's checks do not count today", async () => {
    await buyStudentAi(sc.s2);
    const yesterday = schoolDateKey(new Date(Date.now() - 86400000));
    await prisma.studentAiDailyUsage.create({ data: { tenantId: sc.tenantId, studentId: sc.s2.id, day: yesterday, checks: 10, fallbackChecks: 8 } });
    const q = await request(app).post(`${QA}/questions`).set(auth(sc.s2)).send({ teacherId: sc.mathTeacher.id, content: "What is 7 × 8?", subjectId: sc.math.id }).expect(201);
    await request(app).post(`${QA}/questions/${q.body.data.id}/answer`).set(auth(sc.mathTeacher)).send({ answer: "56" }).expect(200);
    const res = await verify(sc.s2, q.body.data.id);
    expect(res.body.data).toMatchObject({ usedToday: 1, onFallbackModel: false });
    await settings({ student: { dailySoftLimit: 20, dailyHardCap: 200, model: "deepseek-chat", fallbackProvider: "DEEPSEEK", fallbackModel: "deepseek-chat" } }).expect(200);
  });
});
