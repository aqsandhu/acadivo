import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./client";
import {
  aiApi,
  aiProblemOf,
  billingApi,
  clearPendingCheckout,
  normalizeEntitlements,
  normalizePlans,
  normalizeSubscription,
  normalizeVerify,
  pendingCheckout,
  safeCheckoutUrl,
  startCheckout,
} from "./billing";
import { toBody, toForm, usageByTier, usageRows } from "./aiSettings";
import { fail, ok, routeFetch } from "@/test/fetchRouter";

// Shapes as the API returns them (packages/api/src/modules/billing/billing.service.ts).
const PLANS = {
  institution: [
    {
      tier: "PREMIUM",
      name: "Premium",
      priceMonthly: 14999,
      currency: "PKR",
      features: ["AI_TEACHER", "SMS", "ONLINE_CLASSES"],
      ai: { modelLabel: "Premium AI", monthlyRequests: 5000 },
    },
    {
      tier: "FREE",
      name: "Free",
      priceMonthly: 0,
      currency: "PKR",
      features: [],
      ai: { modelLabel: null, monthlyRequests: 0 },
    },
    {
      tier: "BASIC",
      name: "Basic",
      priceMonthly: 2999,
      currency: "PKR",
      features: ["AI_TEACHER", "BOGUS"],
      ai: { modelLabel: "Basic AI", monthlyRequests: 1000 },
    },
  ],
  student: { priceMonthly: 199, dailyLimit: 20, fallbackAfterLimit: true, currency: "PKR", enabled: true },
};

describe("normalizers", () => {
  it("orders plans by tier and keeps only known premium features", () => {
    const p = normalizePlans(PLANS);
    expect(p.institution.map((x) => x.tier)).toEqual(["FREE", "BASIC", "PREMIUM"]);
    expect(p.institution[1]).toMatchObject({
      priceMonthly: 2999,
      features: ["AI_TEACHER"],
      ai: { modelLabel: "Basic AI", monthlyRequests: 1000 },
    });
    expect(p.institution[0]!.ai.modelLabel).toBe("");
    expect(p.student).toEqual({
      priceMonthly: 199,
      dailyLimit: 20,
      fallbackAfterLimit: true,
      currency: "PKR",
      enabled: true,
    });
  });

  it("reads entitlements as a feature map (and tolerates a list)", () => {
    const e = normalizeEntitlements({
      tier: "BASIC",
      features: { AI_TEACHER: true, AI_STUDENT_VERIFY: false, SMS: true, ONLINE_CLASSES: false },
      studentAi: {
        active: true,
        usedToday: 13,
        dailyLimit: 20,
        onFallbackModel: false,
        resetsAt: "2027-01-02T19:00:00.000Z",
        remaining: 7,
        renewsAt: "2027-01-22",
      },
    });
    expect(e.tier).toBe("BASIC");
    expect(e.features).toEqual({
      AI_TEACHER: true,
      AI_STUDENT_VERIFY: false,
      SMS: true,
      ONLINE_CLASSES: false,
    });
    expect(e.studentAi).toEqual({
      active: true,
      usedToday: 13,
      dailyLimit: 20,
      onFallbackModel: false,
      resetsAt: "2027-01-02T19:00:00.000Z",
      remaining: 7,
      renewsAt: "2027-01-22",
    });
    // an older API without onFallbackModel: derived from the count
    expect(
      normalizeEntitlements({ tier: "FREE", features: {}, studentAi: { active: true, usedToday: 21, dailyLimit: 20 } })
        .studentAi
    ).toMatchObject({ usedToday: 21, dailyLimit: 20, onFallbackModel: true });
    expect(normalizeEntitlements({ tier: "weird", features: ["SMS"] })).toMatchObject({
      tier: "FREE",
      features: { SMS: true, AI_TEACHER: false },
    });
  });

  it("reads the subscription with aiUsage and the payments list", () => {
    const s = normalizeSubscription({
      tier: "STANDARD",
      status: "ACTIVE",
      renewsAt: "2027-01-22T00:00:00.000Z",
      cancelAtPeriodEnd: true,
      aiUsage: { requests: 120, limit: 1000, tokens: 5400, resetsAt: "2027-01-01T00:00:00.000Z" },
      history: [{ id: "s1" }],
      payments: [{ id: "p1", amount: 6999, status: "COMPLETED" }],
    });
    expect(s).toMatchObject({
      tier: "STANDARD",
      cancelAtPeriodEnd: true,
      usage: { requests: 120, limit: 1000, tokens: 5400, resetsAt: "2027-01-01T00:00:00.000Z" },
    });
    expect(s.history.map((h) => h.id)).toEqual(["p1"]);
  });

  it("never shows a harsh verdict: unknown values become 'teacher will review'", () => {
    expect(
      normalizeVerify({ verdict: "WRONG", explanation: "x", keyPoints: ["a", "", 3] })
    ).toMatchObject({ verdict: "NEEDS_REVIEW", keyPoints: ["a", "3"] });
    expect(normalizeVerify({ verdict: "CORRECT", remaining: 9 }).remaining).toBe(9);
    expect(
      normalizeVerify({ verdict: "CORRECT", usedToday: 22, dailyLimit: 20, onFallbackModel: true, cached: false })
    ).toMatchObject({ usedToday: 22, dailyLimit: 20, onFallbackModel: true, cached: false });
  });
});

describe("aiProblemOf", () => {
  it("maps each contract error to a plain-language kind", () => {
    expect(aiProblemOf(new ApiError("x", 402, "FEATURE_NOT_IN_PLAN"))).toEqual({
      kind: "notInPlan",
    });
    expect(aiProblemOf(new ApiError("x", 402, "STUDENT_AI_NOT_SUBSCRIBED"))).toEqual({
      kind: "studentNotSubscribed",
    });
    expect(
      aiProblemOf(new ApiError("x", 429, "AI_QUOTA_EXCEEDED", { resetsAt: "2027-01-01" }))
    ).toEqual({ kind: "quota", resetsAt: "2027-01-01" });
    // the student plan's 429 is its daily safety cap (details carry dailyLimit), not a monthly quota
    expect(
      aiProblemOf(
        new ApiError("x", 429, "AI_QUOTA_EXCEEDED", { resetsAt: "2027-01-01T19:00:00Z", limit: 200, dailyLimit: 20 })
      )
    ).toEqual({ kind: "dailyCap", resetsAt: "2027-01-01T19:00:00Z" });
    expect(aiProblemOf(new ApiError("x", 429, "AI_RATE_LIMITED"))).toEqual({ kind: "tooFast" });
    expect(aiProblemOf(new ApiError("x", 503, "AI_PROVIDER_UNAVAILABLE"))).toEqual({
      kind: "unavailable",
    });
    // no AI key on the server at all: say "not switched on", not "busy"
    expect(aiProblemOf(new ApiError("x", 503, "AI_PROVIDER_UNAVAILABLE", { reason: "NOT_CONFIGURED" }))).toEqual({
      kind: "unavailable",
      notSetUp: true,
    });
    expect(aiProblemOf(new ApiError("x", 422, "AI_CONTENT_BLOCKED"))).toEqual({ kind: "blocked" });
    expect(aiProblemOf(new ApiError("Boom", 500, "ERROR"))).toEqual({
      kind: "other",
      message: "Boom",
    });
  });
});

describe("API calls", () => {
  beforeEach(() => clearPendingCheckout());
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks for a teacher draft (refine sends the draft; generate does not)", async () => {
    const { calls } = routeFetch({
      "POST /ai/teacher/questions/q-1/draft": ok({
        text: "Better answer",
        mode: "refine",
        tier: "BASIC",
        modelLabel: "Basic AI",
        usage: { requestsUsed: 3, limit: 1000 },
      }),
    });
    const r = await aiApi.draft("q-1", "refine", " my words ");
    expect(r).toEqual({
      text: "Better answer",
      mode: "refine",
      tier: "BASIC",
      modelLabel: "Basic AI",
      usage: { requestsUsed: 3, limit: 1000 },
    });
    expect(calls[0]!.body).toEqual({ mode: "refine", draft: "my words", language: "auto" });
    await aiApi.draft("q-1", "generate", "ignored").catch(() => undefined);
    expect(calls[1]!.body).toEqual({ mode: "generate", language: "auto" });
  });

  it("verifies a teacher's answer and reads the history", async () => {
    routeFetch({
      "POST /ai/student/questions/q-2/verify": ok({
        verdict: "PARTIALLY_CORRECT",
        explanation: "E",
        keyPoints: ["k"],
        disclaimer: "D",
        remaining: 4,
      }),
      "GET /ai/student/questions/q-2/verifications": ok([
        {
          verdict: "CORRECT",
          explanation: "old",
          keyPoints: [],
          disclaimer: "D",
          createdAt: "2026-12-01",
        },
      ]),
    });
    expect(await aiApi.verify("q-2")).toMatchObject({ verdict: "PARTIALLY_CORRECT", remaining: 4 });
    expect((await aiApi.verifications("q-2"))[0]).toMatchObject({
      verdict: "CORRECT",
      createdAt: "2026-12-01",
    });
  });

  it("surfaces 402 as an ApiError with the contract code", async () => {
    routeFetch({
      "POST /ai/student/questions/q-3/verify": fail(
        402,
        "STUDENT_AI_NOT_SUBSCRIBED",
        "You need the Student AI plan"
      ),
    });
    const err = await aiApi.verify("q-3").catch((e: unknown) => e);
    expect(aiProblemOf(err)).toEqual({ kind: "studentNotSubscribed" });
  });

  it("starts checkouts with the right bodies", async () => {
    const { calls } = routeFetch({
      "POST /billing/subscription/checkout": ok({
        paymentId: "p1",
        checkoutUrl: "http://localhost:3000/payments/mock/M?ref=p1",
      }),
      "POST /billing/student-ai/checkout": ok({
        paymentId: "p2",
        checkoutUrl: "http://localhost:3000/payments/mock/N?ref=p2",
      }),
      "POST /billing/payments/p1/confirm": ok({ status: "COMPLETED" }),
      "GET /billing/student-ai": ok({
        active: false,
        remaining: 0,
        renewsAt: null,
        priceMonthly: 199,
        usedToday: 0,
        dailyLimit: 20,
        onFallbackModel: false,
        resetsAt: "2027-01-01T19:00:00.000Z",
        fallbackAfterLimit: true,
        enabled: true,
      }),
    });
    expect(await billingApi.checkout("STANDARD")).toEqual({
      paymentId: "p1",
      checkoutUrl: "http://localhost:3000/payments/mock/M?ref=p1",
    });
    expect(calls[0]!.body).toEqual({ tier: "STANDARD" });
    await billingApi.studentAiCheckout("child-9");
    expect(calls[1]!.body).toEqual({ studentId: "child-9" });
    await billingApi.studentAiCheckout();
    expect(calls[2]!.body).toEqual({});
    await billingApi.confirmPayment("p1", true);
    expect(calls[3]!.body).toEqual({ success: true });
    expect(await billingApi.studentAi("child-9")).toMatchObject({
      active: false,
      priceMonthly: 199,
      usedToday: 0,
      dailyLimit: 20,
      resetsAt: "2027-01-01T19:00:00.000Z",
    });
    expect(calls[4]!.query.get("studentId")).toBe("child-9");
  });
});

describe("checkout hand-off", () => {
  afterEach(() => clearPendingCheckout());

  it("only follows http(s) links", () => {
    expect(safeCheckoutUrl("javascript:alert(1)")).toBeNull();
    expect(safeCheckoutUrl("https://pay.example/x")).toBe("https://pay.example/x");
  });

  it("remembers what the payment is for, then leaves for the payment page", async () => {
    const assign = vi.fn();
    const orig = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...orig, origin: "http://localhost:3000", assign },
    });
    try {
      expect(
        await startCheckout(
          { paymentId: "p9", checkoutUrl: "http://localhost:3000/payments/mock/X?ref=p9" },
          "studentAi",
          "/parent/ai"
        )
      ).toBe(true);
      expect(assign).toHaveBeenCalledWith("http://localhost:3000/payments/mock/X?ref=p9");
      expect(pendingCheckout("p9")).toEqual({
        paymentId: "p9",
        kind: "studentAi",
        returnTo: "/parent/ai",
      });
      expect(pendingCheckout("other")).toBeNull();
      expect(
        await startCheckout(
          { paymentId: "p0", checkoutUrl: "javascript:void(0)" },
          "institution",
          "/"
        )
      ).toBe(false);
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: orig });
    }
  });
});

describe("super admin AI settings form", () => {
  const GET = {
    premiumFeatures: ["AI_TEACHER", "AI_STUDENT_VERIFY", "SMS", "ONLINE_CLASSES"],
    teacherAiEnabled: true,
    providersEnabled: { MOCK: true, DEEPSEEK: true, ANTHROPIC: false },
    tiers: {
      BASIC: {
        provider: "DEEPSEEK",
        model: "deepseek-chat",
        label: "Basic AI",
        inputUsdPerMTok: 0.3,
        outputUsdPerMTok: 1.2,
        monthlyRequests: 1000,
        features: ["AI_TEACHER", "SMS"],
      },
      STANDARD: {
        provider: "ANTHROPIC",
        model: "m2",
        label: "Standard AI",
        inputUsdPerMTok: 2,
        outputUsdPerMTok: 10,
        monthlyRequests: 1000,
        features: ["AI_TEACHER"],
      },
      PREMIUM: {
        provider: "ANTHROPIC",
        model: "m3",
        label: "Premium AI",
        inputUsdPerMTok: 4,
        outputUsdPerMTok: 20,
        monthlyRequests: 1000,
        features: [],
      },
    },
    student: {
      enabled: true,
      priceMonthly: 199,
      dailySoftLimit: 20,
      dailyHardCap: 200,
      fallbackProvider: "DEEPSEEK",
      fallbackModel: "deepseek-chat",
      fallbackInputUsdPerMTok: 0.3,
      fallbackOutputUsdPerMTok: 1.2,
      provider: "DEEPSEEK",
      model: "deepseek-chat",
      label: "Student AI",
      inputUsdPerMTok: 0.3,
      outputUsdPerMTok: 1.2,
    },
    maxOutputTokens: 1500,
    perUserPerMinute: 10,
    limits: { maxStudents: 100000, maxTeachers: 10000 },
    usdToPkr: 280,
    mode: "mock",
    providers: [
      {
        id: "MOCK",
        label: "Test (mock)",
        configured: true,
        keyEnv: null,
        enabled: true,
        circuit: "closed",
      },
      {
        id: "DEEPSEEK",
        label: "DeepSeek",
        configured: false,
        keyEnv: "DEEPSEEK_API_KEY",
        enabled: true,
        circuit: "open",
      },
    ],
  };

  it("round-trips into a body the strict PUT accepts", () => {
    const f = toForm(GET);
    expect(f.mode).toBe("mock");
    expect(f.providers).toEqual([
      { id: "MOCK", label: "Test (mock)", configured: true, open: false },
      { id: "DEEPSEEK", label: "DeepSeek", configured: false, open: true },
    ]);
    f.tiers.BASIC.monthlyRequests = "2500";
    f.student.priceMonthly = "249";
    const body = toBody(f);
    // Only keys the API's update schema allows (perUserPerMinute / limits / mode / providers are read-only).
    expect(Object.keys(body).sort()).toEqual([
      "maxOutputTokens",
      "premiumFeatures",
      "providersEnabled",
      "student",
      "teacherAiEnabled",
      "tiers",
      "usdToPkr",
    ]);
    expect(body.tiers.BASIC).toMatchObject({
      provider: "DEEPSEEK",
      model: "deepseek-chat",
      label: "Basic AI",
      monthlyRequests: 2500,
      inputUsdPerMTok: 0.3,
      features: ["AI_TEACHER", "SMS"],
    });
    expect(body.student).toMatchObject({
      priceMonthly: 249,
      dailySoftLimit: 20,
      dailyHardCap: 200,
      fallbackProvider: "DEEPSEEK",
      fallbackModel: "deepseek-chat",
      enabled: true,
    });
    expect(body.student).not.toHaveProperty("monthlyVerifications");
    // read-only cost fields of the fallback model are not sent
    expect(body.student).not.toHaveProperty("fallbackInputUsdPerMTok");
    expect(body.maxOutputTokens).toBe(1500);
  });

  it("reads the usage report's per-school split and tier map", () => {
    const raw = {
      totals: { requests: 15 },
      byTier: { BASIC: { schools: 1, requests: 15, tokens: 900, costUsd: 0.01, costPkr: 3 } },
      schools: [
        {
          tenantId: "t1",
          name: "City School",
          code: "LHR001",
          tier: "BASIC",
          teacher: { requests: 10, limit: 1000, tokens: 600 },
          student: { requests: 5, tokens: 300, checks: 5, fallbackChecks: 2 },
          costUsd: 0.01,
          costPkr: 3,
        },
      ],
    };
    expect(usageRows(raw)[0]).toMatchObject({
      key: "t1",
      name: "City School",
      requests: 15,
      tokens: 900,
      teacherLimit: 1000,
      studentFallbackChecks: 2,
      costPkr: 3,
    });
    expect(usageByTier(raw)).toEqual([{ tier: "BASIC", schools: 1, requests: 15, costPkr: 3 }]);
  });
});
