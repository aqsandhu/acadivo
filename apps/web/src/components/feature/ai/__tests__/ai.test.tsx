import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider } from "@/components/ui/toaster";
import { clearApiCache } from "@/lib/api/hooks";
import { clearPendingCheckout, pendingCheckout } from "@/lib/api/billing";
import { fail, ok, routeFetch, type Reply } from "@/test/fetchRouter";

const auth = {
  user: {
    id: "u1",
    role: "TEACHER",
    firstName: "T",
    lastName: "One",
    uniqueId: "TCH-X-1",
  } as Record<string, unknown>,
};
vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/here",
  useSearchParams: () => new URLSearchParams(),
}));

import { TeacherAiAssist } from "../TeacherAiAssist";
import { StudentAiCheck } from "../StudentAiCheck";
import { PlanBilling } from "../PlanBilling";
import { AiAssistedBadge, isAiAssisted } from "../AiNotice";
import { ComposeNotification } from "@/components/feature/ComposeNotification";

const ENT = (features: Partial<Record<string, boolean>>, studentAi?: unknown) =>
  ok({
    tier: "BASIC",
    features: {
      AI_TEACHER: true,
      AI_STUDENT_VERIFY: true,
      SMS: true,
      ONLINE_CLASSES: false,
      ...features,
    },
    ...(studentAi ? { studentAi } : {}),
  });

const wrap = (ui: React.ReactElement, locale: "en" | "ur" = "en") =>
  render(
    <I18nProvider initialLocale={locale}>
      <ToastProvider>{ui}</ToastProvider>
    </I18nProvider>
  );

function Answer({ onAi }: { onAi?: (v: boolean) => void }) {
  const [text, setText] = useState("");
  const [used, setUsed] = useState(false);
  return (
    <>
      <textarea aria-label="answer" value={text} onChange={(e) => setText(e.target.value)} />
      <span data-testid="used">{String(used)}</span>
      <TeacherAiAssist
        questionId="q1"
        value={text}
        onChange={setText}
        onAiUsed={(v) => {
          setUsed(v);
          onAi?.(v);
        }}
      />
    </>
  );
}

beforeEach(() => {
  clearApiCache();
  clearPendingCheckout();
  auth.user = { id: "u1", role: "TEACHER", firstName: "T", lastName: "One", uniqueId: "TCH-X-1" };
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Teacher AI helper", () => {
  const draft = (reply: Reply) =>
    routeFetch({
      "GET /billing/entitlements": ENT({}),
      "POST /ai/teacher/questions/q1/draft": reply,
    });

  it("puts the AI answer in the editable box, never sends it, and can undo", async () => {
    const { calls } = draft(
      ok({
        text: "Photosynthesis makes food from light.",
        mode: "generate",
        tier: "BASIC",
        modelLabel: "Basic AI",
        usage: { requestsUsed: 4, limit: 1000 },
      })
    );
    wrap(<Answer />);
    const improve = screen.getByRole("button", { name: /improve my answer with ai/i });
    expect(improve).toBeDisabled();
    expect(screen.getByText(/write a few lines first/i)).toBeInTheDocument();
    expect(screen.getByText(/ai can make mistakes/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /write full answer with ai/i }));
    await waitFor(() =>
      expect(screen.getByLabelText("answer")).toHaveValue("Photosynthesis makes food from light.")
    );
    expect(screen.getByTestId("used")).toHaveTextContent("true");
    expect(screen.getByText(/4 of 1000 AI requests/i)).toBeInTheDocument();
    // Only the draft call — nothing posted to /qa/.../answer.
    expect(calls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual([
      "/ai/teacher/questions/q1/draft",
    ]);

    fireEvent.click(screen.getByRole("button", { name: /undo ai text/i }));
    expect(screen.getByLabelText("answer")).toHaveValue("");
    expect(screen.getByTestId("used")).toHaveTextContent("false");
  });

  it("improves the teacher's own words (refine sends the draft)", async () => {
    const { calls } = draft(
      ok({
        text: "Clear version",
        mode: "refine",
        tier: "BASIC",
        modelLabel: "Basic AI",
        usage: { requestsUsed: 1, limit: 10 },
      })
    );
    wrap(<Answer />);
    fireEvent.change(screen.getByLabelText("answer"), { target: { value: "plants make food" } });
    fireEvent.click(screen.getByRole("button", { name: /improve my answer with ai/i }));
    await waitFor(() => expect(screen.getByLabelText("answer")).toHaveValue("Clear version"));
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({
      mode: "refine",
      draft: "plants make food",
    });
  });

  it("explains a plan the school does not have (teachers cannot buy)", async () => {
    routeFetch({ "GET /billing/entitlements": ENT({ AI_TEACHER: false }) });
    wrap(<Answer />);
    expect(await screen.findByTestId("ai-upsell")).toHaveTextContent(
      /ask your principal or administration/i
    );
    expect(screen.queryByRole("button", { name: /write full answer/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /see plans/i })).not.toBeInTheDocument();
  });

  it("shows a 402 from the server as the upsell card", async () => {
    draft(fail(402, "FEATURE_NOT_IN_PLAN", "This feature needs a paid Acadivo plan"));
    wrap(<Answer />);
    fireEvent.click(screen.getByRole("button", { name: /write full answer with ai/i }));
    expect(await screen.findByTestId("ai-upsell")).toBeInTheDocument();
  });

  it("tells when the monthly quota resets (429)", async () => {
    draft(fail(429, "AI_QUOTA_EXCEEDED", "Used up", { resetsAt: "2027-01-01T00:00:00.000Z" }));
    wrap(<Answer />);
    fireEvent.click(screen.getByRole("button", { name: /write full answer with ai/i }));
    expect(await screen.findByTestId("ai-problem-quota")).toHaveTextContent(
      /resets on 1 Jan 2027/i
    );
  });

  it("offers a retry when AI is busy (503) and explains blocked content (422)", async () => {
    let n = 0;
    draft(() =>
      ++n === 1 ? fail(503, "AI_PROVIDER_UNAVAILABLE") : fail(422, "AI_CONTENT_BLOCKED")
    );
    wrap(<Answer />);
    fireEvent.click(screen.getByRole("button", { name: /write full answer with ai/i }));
    const busy = await screen.findByTestId("ai-problem-unavailable");
    fireEvent.click(within(busy).getByRole("button", { name: /try again|retry/i }));
    expect(await screen.findByTestId("ai-problem-blocked")).toHaveTextContent(/rephrase/i);
  });

  it("speaks Urdu", async () => {
    draft(
      ok({
        text: "x",
        mode: "generate",
        tier: "BASIC",
        modelLabel: "",
        usage: { requestsUsed: 1, limit: 1 },
      })
    );
    wrap(<Answer />, "ur");
    expect(
      screen.getByRole("button", { name: "پورا جواب اے آئی سے لکھوائیں" })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "میرا جواب اے آئی سے بہتر کروائیں" })).toBeDisabled();
  });
});

describe("AI-assisted badge", () => {
  it("shows for answers stored with aiAssisted", () => {
    expect(isAiAssisted({ aiAssisted: true })).toBe(true);
    expect(isAiAssisted({ aiAssisted: false })).toBe(false);
    wrap(<AiAssistedBadge />);
    expect(screen.getByTestId("ai-assisted-badge")).toHaveTextContent("AI-assisted");
  });
});

describe("Student: check & explain with AI", () => {
  beforeEach(() => {
    auth.user = { id: "s1", role: "STUDENT", firstName: "S", lastName: "One", uniqueId: "STD-X-1" };
  });

  it("shows the verdict, explanation, key points and today's checks (no monthly count)", async () => {
    routeFetch({
      "GET /billing/entitlements": ENT({}, { active: true, usedToday: 10, dailyLimit: 20, remaining: 10, renewsAt: "2027-01-20" }),
      "POST /ai/student/questions/q9/verify": ok({
        verdict: "PARTIALLY_CORRECT",
        explanation: "Mostly right, one step missing.",
        keyPoints: ["Light energy", "Chlorophyll"],
        disclaimer: "AI can be wrong.",
        usedToday: 11,
        dailyLimit: 20,
        onFallbackModel: false,
        resetsAt: "2027-01-01T19:00:00.000Z",
        remaining: 9,
      }),
    });
    wrap(<StudentAiCheck questionId="q9" />);
    fireEvent.click(await screen.findByRole("button", { name: /check & explain with ai/i }));
    const card = await screen.findByTestId("ai-verify-card");
    expect(within(card).getByTestId("verdict-PARTIALLY_CORRECT")).toHaveTextContent(
      "Partly correct"
    );
    expect(card).toHaveTextContent("Mostly right, one step missing.");
    expect(card).toHaveTextContent("Chlorophyll");
    expect(within(card).getByTestId("ai-daily-usage")).toHaveTextContent(
      "11 of 20 today — after that answers continue with a simpler AI model"
    );
    expect(card).not.toHaveTextContent(/month/i);
    expect(within(card).queryByTestId("ai-fallback-badge")).toBeNull();
    expect(card).toHaveTextContent("AI can be wrong.");
  });

  it("asks the teacher gently when AI is unsure (NEEDS_REVIEW)", async () => {
    routeFetch({
      "GET /billing/entitlements": ENT({}, { active: true, usedToday: 3, dailyLimit: 20, renewsAt: null }),
      "POST /ai/student/questions/q9/verify": ok({
        verdict: "NEEDS_REVIEW",
        explanation: "Let us look again.",
        keyPoints: [],
        disclaimer: "",
        usedToday: 4,
        dailyLimit: 20,
      }),
    });
    wrap(<StudentAiCheck questionId="q9" />);
    fireEvent.click(await screen.findByRole("button", { name: /check & explain with ai/i }));
    expect(await screen.findByTestId("verdict-NEEDS_REVIEW")).toHaveTextContent(
      "Teacher will review"
    );
    expect(screen.getByText(/asked your teacher to have another look/i)).toBeInTheDocument();
    expect(screen.queryByText(/wrong/i)).not.toBeInTheDocument();
  });

  it("after the daily limit the check is not blocked: a simpler model answers and the card says so", async () => {
    routeFetch({
      "GET /billing/entitlements": ENT({}, { active: true, usedToday: 20, dailyLimit: 20, onFallbackModel: true }),
      "POST /ai/student/questions/q9/verify": ok({
        verdict: "CORRECT",
        explanation: "Yes, that is right.",
        keyPoints: ["Step one"],
        disclaimer: "AI can be wrong.",
        usedToday: 21,
        dailyLimit: 20,
        onFallbackModel: true,
        remaining: 0,
      }),
    });
    wrap(<StudentAiCheck questionId="q9" />);
    fireEvent.click(await screen.findByRole("button", { name: /check & explain with ai/i }));
    const card = await screen.findByTestId("ai-verify-card");
    expect(within(card).getByTestId("ai-fallback-badge")).toHaveTextContent("Simpler AI model");
    expect(within(card).getByTestId("ai-daily-usage")).toHaveTextContent(
      "21 checks today — today's 20 are used, so answers now come from a simpler AI model until midnight"
    );
  });

  it("the daily safety cap (429 with dailyLimit) says when checks start again", async () => {
    routeFetch({
      "GET /billing/entitlements": ENT({}, { active: true, usedToday: 200, dailyLimit: 20 }),
      "POST /ai/student/questions/q9/verify": fail(429, "AI_QUOTA_EXCEEDED", "Used up", {
        resetsAt: "2027-01-01T19:00:00.000Z",
        limit: 200,
        dailyLimit: 20,
      }),
    });
    wrap(<StudentAiCheck questionId="q9" />);
    fireEvent.click(await screen.findByRole("button", { name: /check & explain with ai/i }));
    expect(await screen.findByTestId("ai-problem-dailyCap")).toHaveTextContent(
      /used today's AI checks.*after midnight/i
    );
  });

  it("offers the student plan (price from the API) when not subscribed, and starts checkout", async () => {
    const assign = vi.fn();
    const orig = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...orig, origin: "http://localhost:3000", assign },
    });
    try {
      const { calls } = routeFetch({
        "GET /billing/entitlements": ENT({}, { active: false, remaining: 0, renewsAt: null }),
        "GET /billing/student-ai": ok({
          active: false,
          remaining: 0,
          renewsAt: null,
          priceMonthly: 249,
          usedToday: 0,
          dailyLimit: 25,
          fallbackAfterLimit: true,
          enabled: true,
        }),
        "GET /billing/plans": ok({
          institution: [],
          student: { priceMonthly: 249, dailyLimit: 25, fallbackAfterLimit: true, currency: "PKR", enabled: true },
        }),
        "POST /billing/student-ai/checkout": ok({
          paymentId: "pay-1",
          checkoutUrl: "http://localhost:3000/payments/mock/M1?ref=pay-1",
        }),
      });
      wrap(<StudentAiCheck questionId="q9" />);
      fireEvent.click(await screen.findByRole("button", { name: /check & explain with ai/i }));
      const plan = await screen.findByTestId("student-ai-plan");
      expect(within(plan).getByTestId("student-ai-price")).toHaveTextContent("Rs 249 / month");
      expect(plan).toHaveTextContent(
        "25 AI checks a day — after that answers continue with a simpler AI model"
      );
      expect(plan).not.toHaveTextContent(/every month|a month\b.*checks/i);
      expect(calls.some((c) => c.path.endsWith("/verify"))).toBe(false);
      fireEvent.click(within(plan).getByRole("button", { name: /subscribe/i }));
      await waitFor(() =>
        expect(assign).toHaveBeenCalledWith("http://localhost:3000/payments/mock/M1?ref=pay-1")
      );
      expect(pendingCheckout("pay-1")).toMatchObject({ kind: "studentAi", returnTo: "/here" });
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: orig });
    }
  });

  it("stays hidden when the school's plan has no student AI", async () => {
    const { calls } = routeFetch({
      "GET /billing/entitlements": ENT({ AI_STUDENT_VERIFY: false }),
    });
    const { container } = wrap(<StudentAiCheck questionId="q9" />);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await waitFor(() =>
      expect(container.querySelector("[data-testid=student-ai-check]")).toBeNull()
    );
    expect(screen.queryByRole("button", { name: /check & explain/i })).not.toBeInTheDocument();
  });
});

describe("Plan & billing (principal / administration)", () => {
  beforeEach(() => {
    auth.user = {
      id: "p1",
      role: "PRINCIPAL",
      firstName: "P",
      lastName: "One",
      uniqueId: "PRN-X-1",
    };
  });

  const PLANS = {
    institution: [
      {
        tier: "FREE",
        priceMonthly: 0,
        currency: "PKR",
        features: [],
        ai: { modelLabel: null, monthlyRequests: 0 },
      },
      {
        tier: "BASIC",
        priceMonthly: 3111,
        currency: "PKR",
        features: ["AI_TEACHER"],
        ai: { modelLabel: "Basic AI", monthlyRequests: 800 },
      },
      {
        tier: "STANDARD",
        priceMonthly: 7222,
        currency: "PKR",
        features: ["AI_TEACHER", "SMS"],
        ai: { modelLabel: "Standard AI", monthlyRequests: 1500 },
      },
      {
        tier: "PREMIUM",
        priceMonthly: 15333,
        currency: "PKR",
        features: ["AI_TEACHER", "SMS", "ONLINE_CLASSES"],
        ai: { modelLabel: "Premium AI", monthlyRequests: 4000 },
      },
    ],
    student: { priceMonthly: 199, dailyLimit: 20, fallbackAfterLimit: true, currency: "PKR", enabled: true },
  };

  it("shows free use first, the current plan, AI usage and API prices", async () => {
    routeFetch({
      "GET /billing/subscription": ok({
        tier: "BASIC",
        status: "ACTIVE",
        renewsAt: "2027-01-22T00:00:00.000Z",
        cancelAtPeriodEnd: false,
        aiUsage: { requests: 200, limit: 800, tokens: 9000, resetsAt: "2027-01-01T00:00:00.000Z" },
        history: [],
        payments: [
          { id: "bp1", tier: "BASIC", amount: 3111, status: "COMPLETED", createdAt: "2026-12-22" },
          { id: "bp2", tier: "BASIC", amount: 3111, status: "REVERSED", createdAt: "2026-12-23" },
        ],
      }),
      "GET /billing/plans": ok(PLANS),
    });
    wrap(<PlanBilling />);
    expect(screen.getByTestId("free-banner")).toHaveTextContent("Normal use of Acadivo is free");
    expect(await screen.findByTestId("current-tier")).toHaveTextContent("Basic");
    expect(await screen.findByTestId("ai-usage-text")).toHaveTextContent("200 of 800 requests");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "200");
    const premium = await screen.findByTestId("plan-PREMIUM");
    expect(premium).toHaveTextContent("Rs 15,333");
    expect(premium).toHaveTextContent("Premium AI");
    expect(screen.getByTestId("plan-BASIC")).toHaveTextContent("Your plan");
    expect(screen.getAllByText("Paid").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Taken back").length).toBeGreaterThan(0);
  });

  it("upgrades through the checkout page after a confirmation", async () => {
    const assign = vi.fn();
    const orig = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...orig, origin: "http://localhost:3000", assign },
    });
    try {
      const { calls } = routeFetch({
        "GET /billing/subscription": ok({
          tier: "FREE",
          status: "FREE",
          renewsAt: null,
          aiUsage: { requests: 0, limit: 0, tokens: 0 },
          history: [],
          payments: [],
        }),
        "GET /billing/plans": ok(PLANS),
        "POST /billing/subscription/checkout": ok({
          paymentId: "bp2",
          checkoutUrl: "http://localhost:3000/payments/mock/MM?ref=bp2",
        }),
      });
      wrap(<PlanBilling />);
      expect(await screen.findByText("AI is not part of the Free plan.")).toBeInTheDocument();
      fireEvent.click(await screen.findByRole("button", { name: /choose standard/i }));
      fireEvent.click(await screen.findByRole("button", { name: /go to payment/i }));
      await waitFor(() =>
        expect(assign).toHaveBeenCalledWith("http://localhost:3000/payments/mock/MM?ref=bp2")
      );
      expect(calls.find((c) => c.path === "/billing/subscription/checkout")!.body).toEqual({
        tier: "STANDARD",
      });
      expect(pendingCheckout("bp2")).toMatchObject({ kind: "institution" });
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: orig });
    }
  });

  it("cancels back to Free after a confirmation", async () => {
    const { calls } = routeFetch({
      "GET /billing/subscription": ok({
        tier: "PREMIUM",
        status: "ACTIVE",
        renewsAt: "2027-01-22",
        cancelAtPeriodEnd: false,
        aiUsage: { requests: 1, limit: 4000, tokens: 10 },
        payments: [],
      }),
      "GET /billing/plans": ok(PLANS),
      "POST /billing/subscription/cancel": ok({
        tier: "PREMIUM",
        cancelAtPeriodEnd: true,
        endsAt: "2027-01-22",
      }),
    });
    wrap(<PlanBilling />);
    fireEvent.click(await screen.findByRole("button", { name: /cancel plan/i }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /cancel plan/i }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === "POST" && c.path === "/billing/subscription/cancel")
      ).toBe(true)
    );
  });
});

describe("Premium features follow the plan", () => {
  beforeEach(() => {
    auth.user = {
      id: "p1",
      role: "PRINCIPAL",
      firstName: "P",
      lastName: "One",
      uniqueId: "PRN-X-1",
    };
  });

  it("SMS in 'Send notification' needs a paid plan (app notifications stay free)", async () => {
    routeFetch({ "GET /billing/entitlements": ENT({ SMS: false }) });
    wrap(<ComposeNotification />);
    expect(await screen.findByTestId("sms-needs-plan")).toHaveTextContent(/SMS needs a paid plan/);
    expect(screen.getByRole("checkbox", { name: /sms/i })).toBeDisabled();
    expect(screen.getByRole("link", { name: /see plans/i })).toHaveAttribute(
      "href",
      "/principal/billing"
    );
  });

  it("SMS stays available on a plan that includes it", async () => {
    routeFetch({ "GET /billing/entitlements": ENT({ SMS: true }) });
    wrap(<ComposeNotification />);
    await waitFor(() => expect(screen.getByRole("checkbox", { name: /sms/i })).toBeEnabled());
    expect(screen.queryByTestId("sms-needs-plan")).not.toBeInTheDocument();
  });
});
