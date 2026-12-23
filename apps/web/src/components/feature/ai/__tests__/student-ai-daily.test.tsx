/**
 * Student AI daily limit (owner, 2026-12-23): no monthly count anywhere. The plan card shows
 * "X of 20 today — after that answers continue with a simpler AI model" (English + Urdu), and the
 * super admin edits the daily limit, safety cap and fallback model on the AI settings page.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider } from "@/components/ui/toaster";
import { clearApiCache } from "@/lib/api/hooks";
import { ok, routeFetch } from "@/test/fetchRouter";

const auth = {
  user: { id: "s1", role: "STUDENT", firstName: "S", lastName: "One", uniqueId: "STD-X-1" } as Record<string, unknown>,
};
vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/here",
  useSearchParams: () => new URLSearchParams(),
}));

import { StudentAiPlanCard } from "../StudentAiPlan";
import AiPricingPage from "@/app/(app)/super-admin/ai/page";

const wrap = (ui: React.ReactElement, locale: "en" | "ur" = "en") =>
  render(
    <I18nProvider initialLocale={locale}>
      <ToastProvider>{ui}</ToastProvider>
    </I18nProvider>
  );

const status = (over: Record<string, unknown> = {}) =>
  ok({
    studentId: "s1",
    active: true,
    renewsAt: "2027-01-20T00:00:00.000Z",
    priceMonthly: 199,
    usedToday: 3,
    dailyLimit: 20,
    onFallbackModel: false,
    resetsAt: "2026-12-23T19:00:00.000Z",
    fallbackAfterLimit: true,
    remaining: 17,
    enabled: true,
    ...over,
  });
const plans = ok({ institution: [], student: { priceMonthly: 199, dailyLimit: 20, fallbackAfterLimit: true, currency: "PKR", enabled: true } });

beforeEach(() => {
  clearApiCache();
  auth.user = { id: "s1", role: "STUDENT", firstName: "S", lastName: "One", uniqueId: "STD-X-1" };
});

describe("student AI plan card: today, not this month", () => {
  it("shows X of 20 today and that a simpler model takes over after that", async () => {
    routeFetch({ "GET /billing/student-ai": status(), "GET /billing/plans": plans });
    wrap(<StudentAiPlanCard />);
    const line = await screen.findByTestId("student-ai-today");
    expect(line).toHaveTextContent("3 of 20 today — after that answers continue with a simpler AI model");
    expect(screen.getByTestId("student-ai-active")).not.toHaveTextContent(/month|left/i);
  });

  it("after the limit it says the simpler model answers until midnight", async () => {
    routeFetch({ "GET /billing/student-ai": status({ usedToday: 24, onFallbackModel: true, remaining: 0 }), "GET /billing/plans": plans });
    wrap(<StudentAiPlanCard />);
    expect(await screen.findByTestId("student-ai-today")).toHaveTextContent(
      "24 checks today — answers now come from a simpler AI model until midnight"
    );
  });

  it("speaks natural Urdu", async () => {
    routeFetch({ "GET /billing/student-ai": status(), "GET /billing/plans": plans });
    wrap(<StudentAiPlanCard />, "ur");
    const line = await screen.findByTestId("student-ai-today");
    expect(line.textContent).toMatch(/آج .* میں سے .* — اس کے بعد جواب ایک سادہ اے آئی ماڈل سے ملتے رہیں گے/);
    expect(line.textContent).not.toMatch(/ماہ/);
  });

  it("the plan on sale lists the daily checks, not a monthly count", async () => {
    auth.user = { id: "p1", role: "PARENT", firstName: "P", lastName: "Two", uniqueId: "PRT-X-1" };
    routeFetch({ "GET /billing/student-ai": status({ active: false, usedToday: 0, remaining: 0, renewsAt: null }), "GET /billing/plans": plans });
    wrap(<StudentAiPlanCard studentId="s1" childName="Ali" />);
    const card = await screen.findByTestId("student-ai-plan");
    expect(card).toHaveTextContent("20 AI checks a day — after that answers continue with a simpler AI model");
    expect(card).not.toHaveTextContent(/every month/i);
  });
});

describe("super admin: daily limit, safety cap and fallback model", () => {
  const SETTINGS = {
    premiumFeatures: ["AI_TEACHER", "AI_STUDENT_VERIFY", "SMS", "ONLINE_CLASSES"],
    teacherAiEnabled: true,
    providersEnabled: { MOCK: true, DEEPSEEK: true, GROQ: true },
    tiers: Object.fromEntries(
      ["BASIC", "STANDARD", "PREMIUM"].map((t) => [
        t,
        { provider: "DEEPSEEK", model: "deepseek-chat", label: `${t} AI`, monthlyRequests: 1000, features: ["AI_TEACHER"], inputUsdPerMTok: 0.3, outputUsdPerMTok: 1.2 },
      ])
    ),
    student: {
      enabled: true,
      priceMonthly: 199,
      provider: "DEEPSEEK",
      model: "deepseek-chat",
      label: "Student AI",
      inputUsdPerMTok: 0.3,
      outputUsdPerMTok: 1.2,
      dailySoftLimit: 20,
      dailyHardCap: 200,
      fallbackProvider: "DEEPSEEK",
      fallbackModel: "deepseek-chat",
      fallbackInputUsdPerMTok: 0.3,
      fallbackOutputUsdPerMTok: 1.2,
    },
    maxOutputTokens: 1500,
    usdToPkr: 280,
    mode: "mock",
    providers: [
      { id: "MOCK", label: "Test (mock)", configured: true, enabled: true, circuit: "closed" },
      { id: "DEEPSEEK", label: "DeepSeek", configured: true, enabled: true, circuit: "closed" },
      { id: "GROQ", label: "Groq", configured: true, enabled: true, circuit: "closed" },
    ],
  };

  it("edits the fields, refuses a cap below the limit, and saves them", async () => {
    auth.user = { id: "sa1", role: "SUPER_ADMIN", firstName: "S", lastName: "A", uniqueId: "SA-0001" };
    const { calls } = routeFetch({
      "GET /super-admin/ai/settings": ok(SETTINGS),
      "PUT /super-admin/ai/settings": ok(SETTINGS),
      "GET /super-admin/ai/usage": ok({ schools: [], byTier: {}, totals: {} }),
    });
    wrap(<AiPricingPage />);
    const soft = (await screen.findByTestId("student-daily-limit")) as HTMLInputElement;
    const cap = screen.getByTestId("student-hard-cap") as HTMLInputElement;
    expect(soft.value).toBe("20");
    expect(cap.value).toBe("200");
    expect(screen.getByText(/checks continue on the fallback model/i)).toBeInTheDocument();
    expect(screen.queryByText(/checks a month/i)).toBeNull();

    fireEvent.change(soft, { target: { value: "250" } });
    expect(await screen.findByText(/safety cap must be at least the daily limit/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.some((c) => c.method === "PUT")).toBe(false);

    fireEvent.change(soft, { target: { value: "25" } });
    fireEvent.change(cap, { target: { value: "150" } });
    fireEvent.change(screen.getByTestId("student-fallback-provider"), { target: { value: "GROQ" } });
    fireEvent.change(screen.getByTestId("student-fallback-model"), { target: { value: "llama-small-1" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const put = calls.find((c) => c.method === "PUT")!;
    expect((put.body as { student: Record<string, unknown> }).student).toMatchObject({
      dailySoftLimit: 25,
      dailyHardCap: 150,
      fallbackProvider: "GROQ",
      fallbackModel: "llama-small-1",
      priceMonthly: 199,
    });
    expect((put.body as { student: Record<string, unknown> }).student).not.toHaveProperty("monthlyVerifications");
  });
});
