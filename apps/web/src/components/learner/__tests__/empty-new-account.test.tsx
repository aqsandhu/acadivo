// A brand-new account has nothing in it: the pages must say "none yet", not praise work that never existed
// or show forms that cannot be filled in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider } from "@/components/ui/toaster";
import { clearApiCache } from "@/lib/api/hooks";
import { ok, routeFetch } from "@/test/fetchRouter";

const auth = vi.hoisted(() => ({ role: "STUDENT" }));
vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => ({ user: { id: "u1", role: auth.role, firstName: "Sara", lastName: "Khan" } }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/student/homework", useSearchParams: () => new URLSearchParams() }));

import { HomeworkView } from "../HomeworkView";
import { ResultsView } from "../ResultsView";
import { RequestReportModal } from "../RequestReport";
import { ClassSectionPicker } from "@/components/feature/ClassSectionPicker";
import { CanteenFamily } from "@/components/feature/canteen/CanteenFamily";

const none = () => ok([], { page: 1, limit: 30, total: 0, totalPages: 1 });
const wrap = (ui: React.ReactNode) =>
  render(
    <I18nProvider initialLocale="en">
      <ToastProvider>{ui}</ToastProvider>
    </I18nProvider>
  );

beforeEach(() => {
  clearApiCache();
  auth.role = "STUDENT";
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a new account with nothing in it", () => {
  it("homework: says none has been given yet, without 'Well done'", async () => {
    routeFetch({ "GET /student/homework": none });
    wrap(<HomeworkView path="/student/homework" canSubmit />);
    expect(await screen.findByText("No homework yet")).toBeTruthy();
    expect(screen.queryByText(/Well done/)).toBeNull();
  });

  it("homework: still praises a student who has handed everything in", async () => {
    routeFetch({
      "GET /student/homework": (r: { query: URLSearchParams }) => (r.query.get("status") === "submitted" ? ok([{ id: "h1", title: "Essay" }], { page: 1, limit: 1, total: 1, totalPages: 1 }) : none()),
    });
    wrap(<HomeworkView path="/student/homework" canSubmit />);
    expect(await screen.findByText(/Well done/)).toBeTruthy();
  });

  it("results: one 'nothing yet' card, not a second empty 'Test marks' box", async () => {
    routeFetch({ "GET /student/results": () => ok([]), "GET /student/marks": none });
    wrap(<ResultsView resultsPath="/student/results" marksPath="/student/marks" resultPath={(id) => `/student/results/${id}`} />);
    expect(await screen.findByText(/as soon as the school publishes them/)).toBeTruthy();
    expect(screen.queryByText("Test marks")).toBeNull();
  });

  it("request a report: with no teacher there is no form to send", async () => {
    auth.role = "PARENT";
    routeFetch({ "GET /parent/children/c1/teachers": () => ok([]) });
    wrap(<RequestReportModal childId="c1" onClose={() => {}} />);
    expect(await screen.findByTestId("report-no-teachers")).toBeTruthy();
    expect(screen.queryByTestId("report-send")).toBeNull();
  });

  it("class picker: a teacher without classes is told who adds them, not shown empty drop-downs", async () => {
    auth.role = "TEACHER";
    routeFetch({ "GET /teacher/classes": () => ok([]) });
    wrap(<ClassSectionPicker value={{ classId: "", sectionId: "" }} onChange={() => {}} />);
    expect(await screen.findByTestId("picker-no-classes")).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("canteen: a school with no dishes shows 'not on Acadivo yet' instead of a low-balance wallet", async () => {
    routeFetch({
      "GET /canteen/menu": () => ok({ date: "2026-12-31", items: [], hasItems: false }),
      "GET /canteen/settings": () => ok({}),
      "GET /canteen/wallets/u1": () => ok({ balance: 0, recent: [] }),
      "GET /canteen/orders": none,
    });
    wrap(<CanteenFamily studentId="u1" isStudent />);
    expect(await screen.findByTestId("canteen-not-set-up")).toBeTruthy();
    expect(screen.queryByText(/Low balance/)).toBeNull();
  });
});
