// A homework row on the student's home screen links to /student/homework?open=<id>: the list opens that homework at once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider } from "@/components/ui/toaster";
import { clearApiCache } from "@/lib/api/hooks";
import { ok, routeFetch } from "@/test/fetchRouter";

vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => ({ user: { id: "s1", role: "STUDENT", firstName: "Sara", lastName: "Khan" } }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/student/homework", useSearchParams: () => new URLSearchParams() }));

import { HomeworkView } from "../HomeworkView";

const hw = (id: string, title: string) => ({ id, title, description: "Do it.", dueDate: new Date(Date.now() + 2 * 86400_000).toISOString(), subject: { name: "English" }, teacher: { firstName: "Sadia", lastName: "Malik" } });

beforeEach(() => clearApiCache());
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("homework list", () => {
  it("opens the homework named in ?open= and takes the parameter out of the address", async () => {
    window.history.replaceState(null, "", "/student/homework?open=h2");
    routeFetch({
      "GET /student/homework": (r: { query: URLSearchParams }) => (r.query.get("status") === "pending" ? ok([hw("h1", "Essay"), hw("h2", "Exercise 4.2")], { page: 1, limit: 30, total: 2, totalPages: 1 }) : ok([], { page: 1, limit: 30, total: 0, totalPages: 1 })),
    });
    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <HomeworkView path="/student/homework" canSubmit />
        </ToastProvider>
      </I18nProvider>
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Exercise 4.2");
    await waitFor(() => expect(window.location.search).toBe(""));
  });
});
