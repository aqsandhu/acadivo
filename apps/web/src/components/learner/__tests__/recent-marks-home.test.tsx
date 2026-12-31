// Student home: the newest single papers under the latest result carry their own heading and the kind of
// test (they are not the subjects of that result), and an absent paper says "Absent", not "Needs practice ABS".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider } from "@/components/ui/toaster";
import { clearApiCache } from "@/lib/api/hooks";
import { ok, routeFetch } from "@/test/fetchRouter";

vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => ({ user: { id: "u1", role: "STUDENT", firstName: "Ali", lastName: "Khan" } }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import StudentHome from "@/app/(app)/student/page";

beforeEach(() => clearApiCache());
afterEach(() => void vi.unstubAllGlobals());

describe("student home > latest result", () => {
  it("names the recent marks and says Absent for a missed paper", async () => {
    routeFetch({
      "GET /student/dashboard": () =>
        ok({
          latestResult: { id: "r1", term: "SECOND", academicYear: "2026-2027", percentage: 20, grade: "F", status: "FAIL" },
          recentMarks: [
            { id: "m1", subject: { name: "English" }, obtainedMarks: 10, totalMarks: 50, grade: "F", examType: "QUIZ" },
            { id: "m2", subject: { name: "Mathematics" }, obtainedMarks: 0, totalMarks: 100, grade: "ABS", examType: "MIDTERM" },
          ],
        }),
    });
    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <StudentHome />
        </ToastProvider>
      </I18nProvider>
    );
    expect(await screen.findByText("Recent marks")).toBeTruthy();
    const [quiz, missed] = screen.getAllByTestId("subject-bar");
    expect(within(quiz!).getByText("Quiz")).toBeTruthy();
    expect(within(quiz!).getByText("Needs practice")).toBeTruthy();
    expect(within(missed!).getByText("Absent")).toBeTruthy();
    expect(within(missed!).queryByText("Needs practice")).toBeNull();
    expect(within(missed!).queryByText("ABS")).toBeNull();
  });
});
