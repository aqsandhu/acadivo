import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider } from "@/components/ui/toaster";
import { clearApiCache } from "@/lib/api/hooks";
import { E } from "@/lib/api/endpoints";
import { NAV } from "@/components/layout/nav";
import { fail, ok, routeFetch } from "@/test/fetchRouter";

const auth = { user: { id: "s1", role: "STUDENT", firstName: "Sara", lastName: "Khan", uniqueId: "STD-X-1" } as Record<string, unknown> };
vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/here",
  useSearchParams: () => new URLSearchParams(),
}));

import { CanteenFamily, firstOpenDay, orderedFor, pkDateKey } from "../CanteenFamily";
import { CatalogueBrowser, ReaderSummary } from "../../library/LibraryParts";
import { LibraryDesk } from "../../library/LibraryStaff";

const wrap = (ui: React.ReactElement, locale: "en" | "ur" = "en") =>
  render(
    <I18nProvider initialLocale={locale}>
      <ToastProvider>{ui}</ToastProvider>
    </I18nProvider>
  );

beforeEach(() => {
  clearApiCache();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("navigation + endpoints", () => {
  it("every school role gets Library and Canteen; super admin does not", () => {
    for (const [role, base] of [["PRINCIPAL", "/principal"], ["ADMIN", "/admin"], ["TEACHER", "/teacher"], ["STUDENT", "/student"], ["PARENT", "/parent"]] as const) {
      const hrefs = NAV[role].flatMap((g) => g.items.map((i) => i.href));
      expect(hrefs).toEqual(expect.arrayContaining([`${base}/library`, `${base}/canteen`]));
    }
    expect(NAV.SUPER_ADMIN.flatMap((g) => g.items.map((i) => i.href)).some((h) => /library|canteen/.test(h))).toBe(false);
  });

  it("builds API paths that match the server routes", () => {
    expect(E.library.loanReturn("a/b")).toBe("/library/loans/a%2Fb/return");
    expect(E.canteen.topUpOnline("s1")).toBe("/canteen/wallets/s1/topup-online");
    expect(E.canteen.menuDay("2026-12-25")).toBe("/canteen/menu/2026-12-25");
  });

  it("Pakistan date keys", () => {
    expect(pkDateKey(0, new Date("2026-12-22T20:00:00Z"))).toBe("2026-12-23");
    expect(pkDateKey(1, new Date("2026-12-22T10:00:00Z"))).toBe("2026-12-23");
  });
});

describe("library", () => {
  it("search lists books with availability and reserves one for the child", async () => {
    const { calls } = routeFetch({
      "GET /library/categories": ok({ categories: [{ name: "Poetry", count: 1 }], languages: [{ name: "Urdu", count: 1 }] }),
      "GET /library/books": ok([{ id: "b1", title: "بانگِ درا", author: "Iqbal", language: "Urdu", category: "Poetry", total: 2, available: 0, waitingHolds: 1 }], { page: 1, limit: 20, total: 1, totalPages: 1 }),
      "POST /library/holds": ok({ id: "h1", status: "WAITING", position: 2 }),
    });
    wrap(<CatalogueBrowser reserveFor={{ studentId: "s9", name: "Ali" }} />);
    expect(await screen.findByText("بانگِ درا")).toBeInTheDocument();
    expect(screen.getByText(/no copies on the shelf/i)).toBeInTheDocument();
    expect(screen.getByText(/1 waiting/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /reserve/i }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/library/holds")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ bookId: "b1", studentId: "s9" });
  });

  it("reader summary shows overdue books and fines (Urdu)", async () => {
    routeFetch({
      "GET /library/me": ok({
        totals: { onLoan: 1, overdue: 1, limit: 3, unpaidFines: 50, accruingFines: 40 },
        active: [{ id: "l1", status: "ACTIVE", isOverdue: true, overdueDays: 4, accruingFine: 40, book: { title: "Raja Gidh" }, copy: { accessionNumber: "ACC-000001" }, dueDate: "2026-12-18", fineStatus: "NONE" }],
        history: [],
        holds: [],
      }),
    });
    wrap(<ReaderSummary path={E.library.me} canRenew />, "ur");
    expect(await screen.findByText("Raja Gidh")).toBeInTheDocument();
    expect(screen.getAllByText(/تاخیر/).length).toBeGreaterThan(0);
    // overdue books cannot be renewed from the app
    expect(screen.queryByRole("button", { name: /تجدید/ })).toBeNull();
  });

  it("the desk issues by barcode and reader ID and shows the server's refusal", async () => {
    const { calls } = routeFetch({
      "GET /library/loans": ok([], { page: 1, limit: 20, total: 0, totalPages: 1 }),
      "POST /library/loans": fail(409, "LOAN_LIMIT_REACHED", "Loan limit reached (3/3 books)"),
    });
    wrap(<LibraryDesk canAdminister />);
    fireEvent.change(screen.getByLabelText(/barcode or accession/i), { target: { value: "ACC-000007" } });
    fireEvent.change(screen.getByLabelText(/reader id/i), { target: { value: "std-abc-0001" } });
    fireEvent.click(screen.getByRole("button", { name: /^issue$/i }));
    expect(await screen.findByText(/loan limit reached/i)).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ copyCode: "ACC-000007", borrowerCode: "STD-ABC-0001" });
  });
});

describe("canteen", () => {
  const menu = () =>
    ok({
      date: pkDateKey(),
      orderingOpen: true,
      cutoff: "09:30",
      items: [
        { id: "i1", nameEn: "Biryani", nameUr: "بریانی", price: 180, category: "MEAL", dietaryTags: ["halal"], remaining: 2 },
        { id: "i2", nameEn: "Juice", price: 60, category: "DRINK", dietaryTags: [], remaining: null },
      ],
    });

  it("a parent builds an order from the menu and places it for the child", async () => {
    const { calls } = routeFetch({
      "GET /canteen/settings": ok({ allowStudentOrders: true, onlineTopupAvailable: true }),
      "GET /canteen/wallets/s9": ok({ balance: 500, dailyLimit: 300, todaySpent: 0, lowBalance: false, recent: [] }),
      "GET /canteen/menu": menu(),
      "GET /canteen/orders": ok([], { page: 1, limit: 50, total: 0, totalPages: 1 }),
      "POST /canteen/orders": ok({ id: "o1", status: "PLACED" }),
    });
    wrap(<CanteenFamily studentId="s9" studentName="Ali" />);
    expect(await screen.findByText("Biryani")).toBeInTheDocument();
    expect(screen.getByText(/2 left/i)).toBeInTheDocument();
    const adds = screen.getAllByRole("button", { name: /^add$/i });
    fireEvent.click(adds[0]!);
    fireEvent.click(adds[0]!);
    expect(adds[0]).toBeDisabled(); // stock reached
    fireEvent.click(adds[1]!);
    fireEvent.click(screen.getByRole("button", { name: /place order/i }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/canteen/orders")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ studentId: "s9", forDate: pkDateKey(), items: [{ itemId: "i1", quantity: 2 }, { itemId: "i2", quantity: 1 }] });
  });

  it("picks the first day that takes orders and has a menu, and adds up what is already ordered for a day", () => {
    const days = ["d0", "d1", "d2", "d3"];
    expect(firstOpenDay(days, { d0: { open: false, items: 3 }, d1: { open: false, items: 0 }, d2: { open: true, items: 2 }, d3: { open: true, items: 2 } })).toBe("d2");
    expect(firstOpenDay(days, { d0: { open: false, items: 3 }, d1: { open: true, items: 0 }, d2: { open: true, items: 4 } })).toBe("d2");
    expect(firstOpenDay(days, { d0: { open: false, items: 3 }, d1: { open: true, items: 0 } })).toBe("d1");
    expect(firstOpenDay(days, {})).toBeUndefined();
    const orders = [
      { forDate: "2026-12-28T00:00:00.000Z", total: 200, status: "PLACED" },
      { forDate: "2026-12-28", total: 120, status: "READY" },
      { forDate: "2026-12-28", total: 90, status: "CANCELLED" },
      { forDate: "2026-12-29", total: 50, status: "PLACED" },
    ];
    expect(orderedFor(orders, "2026-12-28")).toBe(320);
    expect(orderedFor(orders, "2026-12-30")).toBe(0);
  });

  it("opens on the next school day when today is closed, says what is already ordered, and sums up the order afterwards", async () => {
    const open = pkDateKey(2);
    const { calls } = routeFetch({
      "GET /canteen/settings": ok({ allowStudentOrders: true, onlineTopupAvailable: true }),
      "GET /canteen/wallets/s9": ok({ balance: 500, dailyLimit: 400, todaySpent: 0, lowBalance: false, recent: [] }),
      "GET /canteen/menu": (c: { query: URLSearchParams }) =>
        c.query.get("date") === open ? menu() : ok({ date: c.query.get("date"), orderingOpen: false, closedCode: "CLOSED_DAY", cutoff: "09:30", items: [] }),
      "GET /canteen/orders": ok([{ id: "o0", orderNumber: "C-1", forDate: open, total: 320, status: "PLACED", items: [] }], { page: 1, limit: 50, total: 1, totalPages: 1 }),
      "POST /canteen/orders": fail(409, "DAILY_LIMIT_EXCEEDED", "Daily limit reached"),
    });
    wrap(<CanteenFamily studentId="s9" studentName="Ali" />);
    expect(await screen.findByText("Biryani")).toBeInTheDocument();
    expect(screen.getAllByRole("radio").filter((r) => r.getAttribute("aria-checked") === "true")).toHaveLength(1);
    expect(screen.getAllByRole("radio")[2]).toHaveAttribute("aria-checked", "true");
    expect(screen.getAllByRole("radio")[0]).toHaveAttribute("data-closed");
    expect(screen.getByTestId("canteen-already").textContent).toMatch(/Rs\.?\s?320.*Rs\.?\s?80 left/);
    fireEvent.click(screen.getAllByRole("button", { name: /^add$/i })[0]!);
    // Rs 180 on top of Rs 320 is over the limit of Rs 400: said before the order is sent, with the numbers.
    expect(screen.getByTestId("canteen-over-limit").textContent).toMatch(/400.*320.*80.*180/);
    fireEvent.click(screen.getByRole("button", { name: /place order/i }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect((await screen.findByRole("alert")).textContent).toMatch(/400.*320.*80.*180/);
  });

  it("shows dish names in Urdu and hides online top-up when no gateway is configured", async () => {
    routeFetch({
      "GET /canteen/settings": ok({ allowStudentOrders: true, onlineTopupAvailable: false }),
      "GET /canteen/wallets/s1": ok({ balance: 100, dailyLimit: null, todaySpent: 0, lowBalance: true, recent: [] }),
      "GET /canteen/menu": menu(),
    });
    wrap(<CanteenFamily studentId="s1" isStudent />, "ur");
    expect(await screen.findByText("بریانی")).toBeInTheDocument();
    expect(screen.getByText(/آن لائن رقم جمع کرنا ابھی دستیاب نہیں/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /آن لائن رقم جمع کریں/ })).toBeNull();
    // a student cannot set the daily limit
    expect(screen.queryByRole("button", { name: /حد مقرر کریں/ })).toBeNull();
  });
});
