/**
 * Wave 6: how the web app explains the API's newer error codes (security review section 8).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider } from "@/components/ui/toaster";
import { ApiError, api } from "@/lib/api/client";
import { clearApiCache } from "@/lib/api/hooks";
import { knownErrorMessage, retryAfterSeconds, waitText } from "@/lib/api/errors";
import { clearPendingCheckout, rememberCheckout } from "@/lib/api/billing";
import { fail, ok, routeFetch } from "@/test/fetchRouter";

const auth = {
  user: { id: "u1", role: "PRINCIPAL", firstName: "P", lastName: "One", uniqueId: "PRN-X-1" } as Record<string, unknown>,
  login: vi.fn(),
  verifyTwoFactor: vi.fn(),
  status: "anonymous",
  signInWith: vi.fn(),
};
vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => auth }));
const search = { value: new URLSearchParams() };
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/here",
  useSearchParams: () => search.value,
  useParams: () => ({ ref: "MOCK-REF-1" }),
}));

import { LoginForm } from "@/app/login/LoginForm";
import MockCheckout from "@/app/(app)/payments/mock/[ref]/page";
import { StudentAiPlanCard } from "@/components/feature/ai/StudentAiPlan";
import { CanteenFamily } from "@/components/feature/canteen/CanteenFamily";
import { OtpPasswordFlow } from "@/components/auth/OtpPasswordFlow";
import { TodayCards } from "@/components/feature/dashboard/TodayCards";
import { rememberPasswordSetup } from "@/lib/auth/passwordSetup";

const wrap = (ui: React.ReactElement, locale: "en" | "ur" = "en") =>
  render(
    <I18nProvider initialLocale={locale}>
      <ToastProvider>{ui}</ToastProvider>
    </I18nProvider>
  );

beforeEach(() => {
  clearApiCache();
  clearPendingCheckout();
  search.value = new URLSearchParams();
  auth.login.mockReset();
  auth.user = { id: "u1", role: "PRINCIPAL", firstName: "P", lastName: "One", uniqueId: "PRN-X-1" };
  document.documentElement.lang = "en";
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.lang = "en";
});

describe("error code texts", () => {
  it("reads retryAfterSeconds and writes waits in both languages", () => {
    expect(retryAfterSeconds({ retryAfterSeconds: 179.2 })).toBe(180);
    expect(retryAfterSeconds({})).toBeNull();
    expect(waitText(45, "en")).toBe("45 seconds");
    expect(waitText(180, "en")).toBe("3 minutes");
    expect(waitText(60, "ur")).toBe("1 منٹ");
  });

  it("TOO_MANY_ATTEMPTS tells how long to wait", () => {
    expect(knownErrorMessage("TOO_MANY_ATTEMPTS", { retryAfterSeconds: 300 }, "en")).toMatch(/try again in 5 minutes/);
    expect(knownErrorMessage("TOO_MANY_ATTEMPTS", { retryAfterSeconds: 300 }, "ur")).toMatch(/5 منٹ/);
    expect(knownErrorMessage("TOO_MANY_ATTEMPTS", undefined, "en")).toMatch(/few minutes/);
  });

  it("known codes get friendly text; IMPORT_TOO_LARGE keeps the API's English detail; unknown codes keep the API message", () => {
    expect(knownErrorMessage("PAYMENT_EXPIRED", undefined, "ur")).toMatch(/دوبارہ شروع/);
    expect(knownErrorMessage("WRITE_RATE_LIMITED", undefined, "en")).toMatch(/wait a few minutes/);
    expect(knownErrorMessage("IMPORT_TOO_LARGE", undefined, "en")).toBeUndefined();
    expect(knownErrorMessage("IMPORT_TOO_LARGE", undefined, "ur")).toMatch(/1,000/);
    expect(knownErrorMessage("SOMETHING_ELSE", undefined, "en")).toBeUndefined();
  });

  it("the client puts the friendly text on ApiError in the page's language", async () => {
    routeFetch({
      "POST /library/loans": fail(429, "WRITE_RATE_LIMITED", "Too many changes", { limit: 300, windowSeconds: 900 }),
      "POST /import/students": fail(400, "IMPORT_TOO_LARGE", "Too many rows (1500). Import at most 1000 rows at a time."),
    });
    await expect(api.post("/library/loans", {})).rejects.toMatchObject({ status: 429, code: "WRITE_RATE_LIMITED", message: expect.stringMatching(/a lot of changes/) });
    await expect(api.post("/import/students", {})).rejects.toMatchObject({ code: "IMPORT_TOO_LARGE", message: "Too many rows (1500). Import at most 1000 rows at a time." });
    document.documentElement.lang = "ur";
    await expect(api.post("/library/loans", {})).rejects.toMatchObject({ message: expect.stringMatching(/تبدیلیاں/) });
  });
});

describe("login", () => {
  const fill = (id: string, pw: string) => {
    fireEvent.change(screen.getByLabelText(/ID/i, { selector: "input" }), { target: { value: id } });
    fireEvent.change(screen.getByLabelText(/password/i, { selector: "input" }), { target: { value: pw } });
    fireEvent.submit(screen.getByRole("button", { name: /log in/i }).closest("form")!);
  };

  it("401 INVALID_CREDENTIALS points to First login with the ID filled in", async () => {
    auth.login.mockRejectedValue(new ApiError("Invalid ID or password", 401, "INVALID_CREDENTIALS"));
    wrap(<LoginForm />);
    fill("prt-lhr001-0123", "whatever1");
    const hint = await screen.findByTestId("first-login-hint");
    const link = within(hint).getByRole("link", { name: /first login/i });
    expect(link).toHaveAttribute("href", "/set-password?id=PRT-LHR001-0123");
  });

  it("429 TOO_MANY_ATTEMPTS shows the wait time", async () => {
    auth.login.mockRejectedValue(new ApiError(knownErrorMessage("TOO_MANY_ATTEMPTS", { retryAfterSeconds: 120 }, "en")!, 429, "TOO_MANY_ATTEMPTS", { retryAfterSeconds: 120 }));
    wrap(<LoginForm />);
    fill("STD-LHR001-0001", "wrong-pass1");
    expect(await screen.findByText(/try again in 2 minutes/i)).toBeInTheDocument();
    expect(screen.queryByTestId("first-login-hint")).toBeNull();
  });
});

describe("billing", () => {
  it("409 PAYMENT_EXPIRED on the checkout page offers to start the payment again", async () => {
    search.value = new URLSearchParams("ref=pay1&kind=billing");
    rememberCheckout({ paymentId: "pay1", kind: "institution", returnTo: "/principal/billing" });
    routeFetch({ "POST /billing/payments/pay1/confirm": fail(409, "PAYMENT_EXPIRED", "This checkout has expired.") });
    wrap(<MockCheckout />);
    fireEvent.click(await screen.findByRole("button", { name: /mark as paid/i }));
    const box = await screen.findByTestId("checkout-expired");
    expect(within(box).getByText(/expired/i)).toBeInTheDocument();
    expect(within(box).getByRole("link", { name: /start the payment again/i })).toHaveAttribute("href", "/principal/billing");
  });

  it("400 STUDENT_NOT_ACTIVE hides the buy button and explains", async () => {
    auth.user = { id: "p1", role: "PARENT", firstName: "P", lastName: "Two", uniqueId: "PRT-X-1" };
    routeFetch({
      "GET /billing/student-ai": ok({ active: false, remaining: 0, priceMonthly: 199, usedToday: 0, dailyLimit: 20, fallbackAfterLimit: true, enabled: true }),
      "GET /billing/plans": ok({}),
      "POST /billing/student-ai/checkout": fail(400, "STUDENT_NOT_ACTIVE", "The Student AI plan is only for current students"),
    });
    wrap(<StudentAiPlanCard studentId="s9" childName="Ali" />);
    fireEvent.click(await screen.findByRole("button", { name: /ali/i }));
    expect(await screen.findByText(/only for current students/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /ali/i })).toBeNull();
  });
});

describe("canteen", () => {
  it("409 on a family cancel (kitchen started) shows the message and refreshes the order", async () => {
    auth.user = { id: "p1", role: "PARENT", firstName: "P", lastName: "Two", uniqueId: "PRT-X-1" };
    let status = "PLACED";
    const { calls } = routeFetch({
      "GET /canteen/settings": ok({ allowStudentOrders: true, onlineTopupAvailable: false }),
      "GET /canteen/wallets/s9": ok({ balance: 500, dailyLimit: null, todaySpent: 0, lowBalance: false, recent: [] }),
      "GET /canteen/menu": ok({ date: "2026-12-23", items: [] }),
      "GET /canteen/orders": () => ok([{ id: "o1", orderNumber: "CO-1", forDate: "2026-12-23", status, total: 180, items: [], student: { name: "Ali" } }], { page: 1, limit: 50, total: 1, totalPages: 1 }),
      "POST /canteen/orders/o1/cancel": () => {
        status = "PREPARING";
        return fail(409, "CONFLICT", "The kitchen has already started this order");
      },
    });
    wrap(<CanteenFamily studentId="s9" studentName="Ali" />);
    fireEvent.click(await screen.findByRole("tab", { name: /my orders/i }));
    fireEvent.click(await screen.findByRole("button", { name: /cancel order/i }));
    const dialog = await screen.findByRole("dialog");
    // The dialog's own buttons say "Keep order" / "Cancel order" (never two "Cancel"s).
    expect(within(dialog).getByRole("button", { name: /keep order/i })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /cancel order/i }));
    expect(await screen.findByText(/kitchen has already started/i)).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.method === "GET" && c.path === "/canteen/orders").length).toBeGreaterThan(1));
    expect(await screen.findByText(/preparing/i)).toBeInTheDocument();
  });
});

describe("first login", () => {
  const SETUP_MSG = "If this ID is waiting for its first password, a 6-digit code has been sent to the mobile number registered with the school.";

  it("shows the API's message (no masked phone any more) after asking for a code", async () => {
    routeFetch({ "POST /auth/first-login/request-otp": ok({ message: SETUP_MSG, maskedPhone: null, otpLength: 6, resendAfterSeconds: 60 }) });
    wrap(<OtpPasswordFlow mode="setup" />);
    fireEvent.change(screen.getByLabelText(/your id/i, { selector: "input" }), { target: { value: "prt-lhr001-0001" } });
    fireEvent.click(screen.getByRole("button", { name: /send code/i }));
    expect(await screen.findByText(SETUP_MSG)).toBeInTheDocument();
  });

  it("Urdu readers get the same notice in Urdu", async () => {
    routeFetch({ "POST /auth/first-login/request-otp": ok({ message: SETUP_MSG, maskedPhone: null }) });
    wrap(<OtpPasswordFlow mode="setup" />, "ur");
    fireEvent.change(screen.getByLabelText(/آئی ڈی/, { selector: "input" }), { target: { value: "PRT-LHR001-0001" } });
    fireEvent.click(screen.getByRole("button", { name: /کوڈ بھیجیں/ }));
    expect(await screen.findByText(/ادارے کے پاس درج موبائل نمبر/)).toBeInTheDocument();
  });

  it("a server without an SMS company: no 'code has been sent', but the truth and the way out", async () => {
    routeFetch({ "POST /auth/first-login/request-otp": ok({ message: "x", maskedPhone: null, smsAvailable: false }) });
    wrap(<OtpPasswordFlow mode="setup" />);
    fireEvent.change(screen.getByLabelText(/your id/i, { selector: "input" }), { target: { value: "tch-lhr001-0008" } });
    fireEvent.click(screen.getByRole("button", { name: /send code/i }));
    expect(await screen.findByText(/cannot send SMS codes yet/i)).toBeInTheDocument();
    expect(screen.getByText(/ask your school office/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/code from sms/i, { selector: "input" })).toBeNull();
    expect(screen.queryByText(SETUP_MSG)).toBeNull();
  });

  it("forgot password without SMS but with email points to the emailed link", async () => {
    routeFetch({ "POST /auth/forgot-password": ok({ message: "x", smsAvailable: false, emailAvailable: true }) });
    wrap(<OtpPasswordFlow mode="reset" />, "ur");
    fireEvent.change(screen.getByLabelText(/آئی ڈی/, { selector: "input" }), { target: { value: "TCH-LHR001-0007" } });
    fireEvent.click(screen.getByRole("button", { name: /کوڈ بھیجیں/ }));
    expect(await screen.findByText(/لنک بھیج دیا گیا ہے/)).toBeInTheDocument();
  });

  it("a temporary-password login goes straight to choosing a password with the setupToken (no SMS)", async () => {
    rememberPasswordSetup("TCH-LHR001-0002", "setup-tok", 600);
    search.value = new URLSearchParams("id=TCH-LHR001-0002");
    window.history.replaceState(null, "", "/set-password?id=TCH-LHR001-0002");
    const { calls } = routeFetch({ "POST /auth/first-login/set-password": ok({ user: { role: "TEACHER" }, tokens: { accessToken: "a", refreshToken: "r" } }) });
    auth.signInWith.mockReturnValue({ role: "TEACHER" });
    wrap(<OtpPasswordFlow mode="setup" />);
    const pw = await screen.findByLabelText(/^new password/i, { selector: "input" });
    expect(screen.queryByLabelText(/code from sms/i, { selector: "input" })).toBeNull();
    fireEvent.change(pw, { target: { value: "newpass123" } });
    fireEvent.change(screen.getByLabelText(/confirm new password/i, { selector: "input" }), { target: { value: "newpass123" } });
    fireEvent.submit(pw.closest("form")!);
    await waitFor(() => expect(calls.some((c) => c.path === "/auth/first-login/set-password")).toBe(true));
    expect(calls.find((c) => c.path === "/auth/first-login/set-password")!.body).toEqual({ identifier: "TCH-LHR001-0002", setupToken: "setup-tok", newPassword: "newpass123" });
    expect(calls.some((c) => c.path === "/auth/first-login/request-otp")).toBe(false);
    window.history.replaceState(null, "", "/");
  });
});

describe("dashboard today cards", () => {
  const ENT = (online: boolean) => ok({ tier: online ? "STANDARD" : "FREE", features: { AI_TEACHER: online, AI_STUDENT_VERIFY: true, SMS: online, ONLINE_CLASSES: online } });
  beforeEach(() => {
    auth.user = { id: "p1", role: "PARENT", firstName: "P", lastName: "Two", uniqueId: "PRT-X-1" };
  });
  it("parent: next live class, today's canteen order and the van on a trip", async () => {
    routeFetch({
      "GET /billing/entitlements": ENT(true),
      "GET /live-classes": ok([{ id: "l1", title: "Maths revision", status: "LIVE", startAt: "2026-12-23T09:00:00Z", endAt: "2026-12-23T10:00:00Z" }]),
      "GET /canteen/orders": ok([{ id: "o1", orderNumber: "CO-1", status: "PREPARING", student: { name: "Ali" } }]),
      "GET /transport/my": ok([{ studentId: "s9", studentName: "Ali", activeTrip: { status: "ACTIVE", type: "PICKUP", riderStatus: "WAITING", eta: { etaSeconds: 420 } } }]),
    });
    wrap(<TodayCards base="/parent" role="PARENT" />);
    expect(await screen.findByTestId("dash-next-live")).toHaveAttribute("href", "/parent/live-classes");
    expect(screen.getByText("Maths revision")).toBeInTheDocument();
    expect(await screen.findByTestId("dash-canteen-today")).toHaveTextContent(/preparing/i);
    expect(await screen.findByTestId("dash-van")).toHaveTextContent(/about 7 min/i);
  });

  it("renders nothing when the plan has no online classes and there is no order or trip", async () => {
    const { calls } = routeFetch({
      "GET /billing/entitlements": ENT(false),
      "GET /live-classes": fail(402, "FEATURE_NOT_IN_PLAN", "Upgrade"),
      "GET /canteen/orders": ok([]),
      "GET /transport/my": ok([{ studentId: "s9", studentName: "Ali", activeTrip: null }]),
    });
    wrap(<TodayCards base="/parent" role="PARENT" />);
    await waitFor(() => expect(calls.length).toBe(3));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId("dash-today")).toBeEmptyDOMElement();
    expect(screen.queryByTestId("dash-next-live")).toBeNull();
    // A free plan never asks for online classes (no 402 in the browser console).
    expect(calls.some((c) => c.path === "/live-classes")).toBe(false);
  });
});

describe("super admin: manual grants", () => {
  const item = (over: Record<string, unknown> = {}) => ({
    id: "sub1",
    studentId: "u-s9",
    student: { id: "u-s9", uniqueId: "STD-LHR001-0009", firstName: "Ali", lastName: "Raza" },
    school: { id: "t1", name: "Lahore Model School", code: "LHR001" },
    status: "ACTIVE",
    active: true,
    periodStart: "2026-12-01T00:00:00Z",
    periodEnd: "2027-01-01T00:00:00Z",
    usedToday: 12,
    dailyLimit: 20,
    onFallbackModel: false,
    remaining: 8,
    ...over,
  });

  it("grants a Student AI plan with a bank-transfer payment; a duplicate reference is confirmed and sent again", async () => {
    auth.user = { id: "sa1", role: "SUPER_ADMIN", firstName: "S", lastName: "A", uniqueId: "SA-0001" };
    let grants = 0;
    const { calls } = routeFetch({
      "GET /super-admin/student-ai": ok([item()], { page: 1, limit: 20, total: 1, totalPages: 1 }),
      "GET /super-admin/student-ai/lookup": ok({
        student: { id: "u-s9", uniqueId: "STD-LHR001-0009", firstName: "Ali", lastName: "Raza", className: "Class 7", sectionName: "A", isCurrent: true },
        school: { id: "t1", name: "Lahore Model School", code: "LHR001" },
        parents: [{ id: "p1", uniqueId: "PRT-LHR001-0009", firstName: "Imran", lastName: "Raza" }],
        subscription: item(),
        plan: { priceMonthly: 199, dailyLimit: 20, dailyHardCap: 200, fallbackAfterLimit: true, enabled: true },
      }),
      "POST /super-admin/student-ai/grants": (req) => {
        grants++;
        if (!(req.body as Record<string, unknown>).allowDuplicateReference) return fail(409, "DUPLICATE_PAYMENT_REFERENCE", "Already recorded", { paymentId: "pay0" });
        return ok({ subscription: item(), payment: { id: "pay1" }, extended: true, warnings: [] });
      },
    });
    const { StudentAiPlans } = await import("@/components/feature/admin/ManualBilling");
    wrap(<StudentAiPlans />);
    expect((await screen.findAllByText(/STD-LHR001-0009/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: /grant or extend/i })[1]!);
    expect(await screen.findByTestId("grant-student")).toHaveTextContent(/will be extended/i);
    expect(screen.getByTestId("grant-student")).toHaveTextContent("12 of 20 today");
    expect(screen.getByTestId("grant-daily-limit")).toHaveTextContent(/20 AI checks a day — after that answers continue with a simpler AI model/);
    expect(screen.queryByText(/checks a month/i)).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /record the payment/i }));
    fireEvent.change(screen.getByLabelText(/reference/i, { selector: "input" }), { target: { value: "FT-778899" } });
    fireEvent.change(screen.getByLabelText(/amount received/i, { selector: "input" }), { target: { value: "199" } });
    fireEvent.click(screen.getByTestId("grant-submit"));
    expect((await screen.findAllByText(/this reference was already recorded/i)).length).toBeGreaterThan(0);
    fireEvent.click(await screen.findByRole("button", { name: /record again/i }));
    await waitFor(() => expect(grants).toBe(2));
    const last = calls.filter((c) => c.path === "/super-admin/student-ai/grants").pop()!;
    expect(last.body).toEqual({ student: "STD-LHR001-0009", months: 1, payment: { method: "BANK_TRANSFER", reference: "FT-778899", amount: 199 }, allowDuplicateReference: true });
    expect(await screen.findByText(/student ai plan extended/i)).toBeInTheDocument();
  });

  it("a student who has left cannot be granted the plan", async () => {
    auth.user = { id: "sa1", role: "SUPER_ADMIN", firstName: "S", lastName: "A", uniqueId: "SA-0001" };
    routeFetch({
      "GET /super-admin/student-ai/lookup": ok({
        student: { id: "u-s1", uniqueId: "STD-LHR001-0001", firstName: "Old", lastName: "Boy", isCurrent: false },
        school: { name: "Lahore Model School" },
        parents: [],
        subscription: null,
        plan: { dailyLimit: 20, enabled: true },
      }),
    });
    const { GrantStudentAiModal } = await import("@/components/feature/admin/ManualBilling");
    wrap(<GrantStudentAiModal initialStudent="STD-LHR001-0001" onClose={() => {}} onDone={() => {}} />);
    expect(await screen.findByText(/no longer enrolled/i)).toBeInTheDocument();
    expect(screen.getByTestId("grant-submit")).toBeDisabled();
  });

  it("payments ledger lists offline and online payments in Urdu", async () => {
    auth.user = { id: "sa1", role: "SUPER_ADMIN", firstName: "S", lastName: "A", uniqueId: "SA-0001" };
    routeFetch({
      "GET /super-admin/payments": ok(
        [
          { id: "p1", kind: "INSTITUTION", tier: "BASIC", school: { name: "Lahore Model School" }, amount: 2999, status: "COMPLETED", gateway: "OFFLINE", method: "JAZZCASH", reference: "TID-123", paidAt: "2026-12-20T00:00:00Z", recordedBy: { firstName: "Sana", lastName: "Admin" } },
          { id: "p2", kind: "STUDENT_AI", school: { name: "Lahore Model School" }, student: { uniqueId: "STD-LHR001-0009", firstName: "Ali", lastName: "Raza" }, amount: 199, status: "COMPLETED", gateway: "mock", method: null, reference: null, createdAt: "2026-12-21T00:00:00Z" },
        ],
        { page: 1, limit: 25, total: 2, totalPages: 1 }
      ),
    });
    const { PaymentsLedger } = await import("@/components/feature/admin/ManualBilling");
    wrap(<PaymentsLedger />, "ur");
    expect((await screen.findAllByText("TID-123")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("جاز کیش").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/اسٹوڈنٹ اے آئی/).length).toBeGreaterThan(0);
  });
});
