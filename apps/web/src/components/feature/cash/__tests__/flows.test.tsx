import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider } from "@/components/ui/toaster";
import { clearApiCache } from "@/lib/api/hooks";
import { fail, ok, routeFetch } from "@/test/fetchRouter";

const search = { value: "" };
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/cashier",
  useSearchParams: () => new URLSearchParams(search.value),
}));
vi.mock("@/lib/auth/AuthProvider", () => {
  const auth = () => ({ user: { id: "c1", role: "CASHIER", firstName: "Bilal", lastName: "Ahmed", tenant: { name: "Lahore Grammar" } } });
  return { useAuth: auth, useAuthOptional: auth };
});

import { CashierAccounts, DrawersToConfirm, ReversalRequests } from "../CashOffice";
import { CollectCounter } from "../CollectCounter";
import { DrawerPage } from "../DrawerPage";
import { ReceiptSheet } from "../receipts";
import type { CashReceipt, CashSession } from "../types";

const wrap = (ui: React.ReactElement, locale: "en" | "ur" = "en") =>
  render(
    <I18nProvider initialLocale={locale}>
      <ToastProvider>{ui}</ToastProvider>
    </I18nProvider>
  );

const session = (over: Partial<CashSession> = {}): CashSession => ({
  id: "s1",
  number: "CD-LHR001-261231-01",
  status: "OPEN",
  cashier: { id: "c1", uniqueId: "CSH-LHR001-0001", name: "Bilal Ahmed" },
  openedAt: "2026-12-31T03:00:00.000Z",
  closedAt: null,
  openingFloat: 2000,
  cashIn: 10500,
  cashOut: 500,
  expected: 12000,
  counted: null,
  difference: null,
  denominations: null,
  openingNote: null,
  closingNote: null,
  receivedAmount: null,
  confirmedAt: null,
  confirmedBy: null,
  confirmNote: null,
  bySource: [{ source: "FEE", direction: "IN", amount: 10500, count: 2 }],
  ...over,
});
const closedNow = { session: null, entries: [], lastClosed: null };
const openNow = { session: session(), entries: [], lastClosed: null };
const typeIn = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

beforeEach(() => {
  clearApiCache();
  search.value = "";
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("cash drawer: closed", () => {
  it("says the drawer is closed and opens it with the float", async () => {
    const { calls } = routeFetch({
      "GET /cash/session/current": ok(closedNow),
      "GET /cash/sessions": ok([], { page: 1, limit: 10, total: 0, totalPages: 0 }),
      "POST /cash/session/open": { status: 201, body: { success: true, data: session({ cashIn: 0, cashOut: 0, expected: 1500, openingFloat: 1500 }) } },
    });
    wrap(<DrawerPage scope="school" />);
    expect(await screen.findByText("Your drawer is closed")).toBeInTheDocument();
    expect(screen.queryByTestId("close-drawer")).not.toBeInTheDocument();
    typeIn(screen.getByLabelText(/Cash in the drawer at the start/), "1,500");
    fireEvent.click(screen.getByTestId("open-drawer-submit"));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/cash/session/open")).toBe(true));
    expect(calls.find((c) => c.path === "/cash/session/open")!.body).toEqual({ openingFloat: 1500 });
  });

  it("refuses a float that is not a number, without calling the API", async () => {
    const { calls } = routeFetch({ "GET /cash/session/current": ok(closedNow), "GET /cash/sessions": ok([]) });
    wrap(<DrawerPage scope="school" />);
    typeIn(await screen.findByLabelText(/Cash in the drawer at the start/), "two thousand");
    fireEvent.click(screen.getByTestId("open-drawer-submit"));
    expect(await screen.findByText(/Write the amount in digits/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("tells the cashier when the office has not confirmed the last drawer yet", async () => {
    routeFetch({ "GET /cash/session/current": ok({ ...closedNow, lastClosed: session({ status: "CLOSED", counted: 11500, difference: -500, closedAt: "2026-12-30T11:00:00.000Z" }) }), "GET /cash/sessions": ok([]) });
    wrap(<DrawerPage scope="school" />);
    const last = await screen.findByTestId("last-closed");
    expect(within(last).getByText(/waiting for the office to confirm/)).toBeInTheDocument();
    expect(within(last).getByTestId("difference")).toHaveTextContent("Rs 500 short");
  });
});

describe("cash drawer: open, count and close", () => {
  const routes = () => ({
    "GET /cash/session/current": ok(openNow),
    "GET /cash/sessions": ok([]),
  });

  it("shows what should be inside and how it adds up", async () => {
    routeFetch(routes());
    wrap(<DrawerPage scope="school" />);
    expect(await screen.findByTestId("drawer-expected")).toHaveTextContent("Rs 12,000");
    expect(screen.getByText("Fee (2)")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Take a fee/ })).toHaveAttribute("href", "/cashier/collect");
  });

  it("the super cashier's drawer leads to receiving a plan payment", async () => {
    routeFetch(routes());
    wrap(<DrawerPage scope="platform" />);
    expect(await screen.findByRole("link", { name: /Receive a payment/ })).toHaveAttribute("href", "/super-cashier/receive");
  });

  it("a count that matches closes at once", async () => {
    const { calls } = routeFetch({ ...routes(), "POST /cash/session/close": ok(session({ status: "CLOSED", counted: 12000, difference: 0, closedAt: "2026-12-31T11:00:00.000Z" })) });
    wrap(<DrawerPage scope="school" />);
    fireEvent.click(await screen.findByTestId("close-drawer"));
    const dialog = await screen.findByRole("dialog");
    typeIn(within(dialog).getByLabelText("How many Rs 5,000 notes"), "2");
    typeIn(within(dialog).getByLabelText("How many Rs 1,000 notes"), "2");
    expect(within(dialog).getByTestId("counted-total")).toHaveTextContent("Rs 12,000");
    expect(within(dialog).getByTestId("close-difference")).toHaveAttribute("data-kind", "exact");
    expect(within(dialog).queryByTestId("close-note")).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByTestId("close-submit"));
    expect(await screen.findByTestId("drawer-closed-result")).toHaveTextContent("You counted Rs 12,000");
    expect(calls.find((c) => c.path === "/cash/session/close")!.body).toEqual({ denominations: { "5000": 2, "1000": 2 } });
  });

  it("a difference is shown plainly and needs a note before the drawer closes", async () => {
    const { calls } = routeFetch({ ...routes(), "POST /cash/session/close": ok(session({ status: "CLOSED", counted: 11500, difference: -500, closingNote: "Gave too much change" })) });
    wrap(<DrawerPage scope="school" />);
    fireEvent.click(await screen.findByTestId("close-drawer"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Type the total" }));
    typeIn(within(dialog).getByTestId("close-total"), "11500");
    const diff = within(dialog).getByTestId("close-difference");
    expect(diff).toHaveAttribute("data-kind", "short");
    expect(diff).toHaveTextContent("Rs 500 short");
    fireEvent.click(within(dialog).getByTestId("close-submit"));
    expect(await within(dialog).findByText("Write a few words about the difference.")).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/cash/session/close")).toBe(false);
    typeIn(within(dialog).getByTestId("close-note"), "Gave too much change");
    fireEvent.click(within(dialog).getByTestId("close-submit"));
    const done = await screen.findByTestId("drawer-closed-result");
    expect(within(done).getByTestId("difference")).toHaveTextContent("Rs 500 short");
    expect(calls.find((c) => c.path === "/cash/session/close")!.body).toEqual({ countedAmount: 11500, note: "Gave too much change" });
  });

  it("more cash than expected is named as such", async () => {
    routeFetch(routes());
    wrap(<DrawerPage scope="school" />);
    fireEvent.click(await screen.findByTestId("close-drawer"));
    const dialog = await screen.findByRole("dialog");
    typeIn(within(dialog).getByLabelText("How many Rs 5,000 notes"), "3");
    expect(within(dialog).getByTestId("close-difference")).toHaveTextContent("Rs 3,000 more than there should be");
  });

  it("nothing counted: asks for the count instead of closing with zero", async () => {
    const { calls } = routeFetch(routes());
    wrap(<DrawerPage scope="school" />);
    fireEvent.click(await screen.findByTestId("close-drawer"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByTestId("close-submit"));
    expect(await within(dialog).findByText(/Count the cash first/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("takes the server's sums when a payment came in while counting", async () => {
    routeFetch({ ...routes(), "POST /cash/session/close": fail(400, "DIFFERENCE_NOTE_REQUIRED", "A note is needed", { expected: 13000, counted: 12000, difference: -1000 }) });
    wrap(<DrawerPage scope="school" />);
    fireEvent.click(await screen.findByTestId("close-drawer"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Type the total" }));
    typeIn(within(dialog).getByTestId("close-total"), "12000");
    fireEvent.click(within(dialog).getByTestId("close-submit"));
    await waitFor(() => expect(within(dialog).getByTestId("close-difference")).toHaveTextContent("Rs 1,000 short"));
    expect(within(dialog).getByText("Write a few words about the difference.")).toBeInTheDocument();
  });

  it("cash out: more than is in the drawer is stopped before the API, a bank deposit needs its slip number", async () => {
    const { calls } = routeFetch({ ...routes(), "POST /cash/entries": { status: 201, body: { success: true, data: { id: "e1", direction: "OUT", source: "BANK_DEPOSIT", amount: 10000, voucherNumber: "CV-0007" } } } });
    wrap(<DrawerPage scope="school" />);
    fireEvent.click(await screen.findByTestId("cash-out"));
    const dialog = await screen.findByRole("dialog");
    typeIn(within(dialog).getByLabelText("Amount"), "50000");
    typeIn(within(dialog).getByLabelText("What was it for?"), "Chalk and markers");
    fireEvent.click(within(dialog).getByTestId("entry-save"));
    expect(await within(dialog).findByText("Only Rs 12,000 is in the drawer.")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Bank deposit" }));
    typeIn(within(dialog).getByLabelText("Amount"), "10000");
    typeIn(within(dialog).getByLabelText("Which bank and account?"), "HBL main account");
    fireEvent.click(within(dialog).getByTestId("entry-save"));
    expect(await within(dialog).findByText(/number on the bank's deposit slip/)).toBeInTheDocument();
    typeIn(within(dialog).getByLabelText("Deposit slip number"), "DS-991");
    fireEvent.click(within(dialog).getByTestId("entry-save"));
    expect(await screen.findByTestId("entry-saved")).toHaveTextContent("CV-0007");
    expect(calls.find((c) => c.path === "/cash/entries")!.body).toEqual({ source: "BANK_DEPOSIT", amount: 10000, description: "HBL main account", reference: "DS-991" });
  });
});

describe("taking a fee at the counter", () => {
  const ali = { studentId: "st1", name: "Ali Khan", uniqueId: "STD-LHR001-0001", rollNumber: "12", className: "Class 5", sectionName: "A", balance: 8000, overdue: 3000 };
  const fees = {
    records: [
      { id: "dec", balance: 5000, status: "PENDING", dueDate: "2026-12-10", period: "2026-12", feeStructure: { name: "Tuition Fee" } },
      { id: "nov", balance: 3000, status: "OVERDUE", isOverdue: true, dueDate: "2026-11-10", period: "2026-11", feeStructure: { name: "Tuition Fee" } },
    ],
  };
  const base = (current: unknown) => ({
    "GET /cash/session/current": ok(current),
    "GET /cash/students": ok([ali]),
    "GET /fee/student/st1": ok(fees),
  });
  const pick = async () => {
    typeIn(await screen.findByTestId("counter-search"), "ali");
    fireEvent.click(await screen.findByTestId("counter-result"));
    return screen.findByTestId("pay-panel");
  };

  it("closed drawer: says so up front, offers to open it, and never sends a cash payment", async () => {
    const { calls } = routeFetch(base(closedNow));
    wrap(<CollectCounter />);
    expect(await screen.findByTestId("drawer-closed")).toHaveTextContent("Your cash drawer is closed");
    const panel = await pick();
    await within(panel).findByTestId("pay-amount");
    expect(within(panel).getByTestId("cash-needs-drawer")).toBeInTheDocument();
    expect(within(panel).getByTestId("pay-review")).toHaveTextContent("Open the drawer to take cash");
    fireEvent.click(within(panel).getByTestId("pay-review"));
    expect(await screen.findByTestId("open-drawer-form")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("closed drawer: a bank transfer still works, with its reference", async () => {
    const { calls } = routeFetch({ ...base(closedNow), "POST /fee/records/nov/payments": { status: 201, body: { success: true, data: { payment: { id: "p1", receiptNumber: "RCP-0101" } } } } });
    wrap(<CollectCounter />);
    const panel = await pick();
    fireEvent.click(await within(panel).findByRole("button", { name: "Bank transfer" }));
    expect(within(panel).queryByTestId("cash-needs-drawer")).not.toBeInTheDocument();
    typeIn(within(panel).getByTestId("pay-amount"), "3000");
    fireEvent.click(within(panel).getByTestId("pay-review"));
    expect(await within(panel).findByText("Write the transaction or cheque number.")).toBeInTheDocument();
    typeIn(within(panel).getByTestId("pay-reference"), "TXN-55");
    fireEvent.click(within(panel).getByTestId("pay-review"));
    fireEvent.click(await screen.findByTestId("pay-confirm"));
    expect(await screen.findByTestId("payment-success")).toHaveTextContent("RCP-0101");
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ amount: 3000, method: "BANK_TRANSFER", transactionId: "TXN-55" });
  });

  it("open drawer: the whole balance is filled in, one receipt per fee, then the next student", async () => {
    const { calls } = routeFetch({
      ...base(openNow),
      "POST /fee/records/nov/payments": { status: 201, body: { success: true, data: { payment: { id: "p1", receiptNumber: "RCP-0101" } } } },
      "POST /fee/records/dec/payments": { status: 201, body: { success: true, data: { payment: { id: "p2", receiptNumber: "RCP-0102" } } } },
    });
    wrap(<CollectCounter />);
    expect(screen.queryByTestId("drawer-closed")).not.toBeInTheDocument();
    const panel = await pick();
    const amount = (await within(panel).findByTestId("pay-amount")) as HTMLInputElement;
    expect(amount.value).toBe("8000");
    expect(within(panel).getAllByRole("checkbox", { checked: true })).toHaveLength(2);
    expect(within(panel).getByTestId("pay-review")).toHaveTextContent("Receive Rs 8,000");
    fireEvent.click(within(panel).getByTestId("pay-review"));
    const summary = await screen.findByTestId("pay-summary");
    expect(summary).toHaveTextContent("Rs 8,000");
    expect(summary).toHaveTextContent("Cash from Ali Khan");
    fireEvent.click(screen.getByTestId("pay-confirm"));
    const done = await screen.findByTestId("payment-success");
    expect(done).toHaveTextContent("Rs 8,000 received from Ali Khan");
    expect(within(done).getAllByTestId("receipt-number").map((n) => n.textContent)).toEqual(["RCP-0101", "RCP-0102"]);
    expect(done).toHaveTextContent("Nothing is left to pay on these fees.");
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts.map((c) => [c.path, c.body])).toEqual([
      ["/fee/records/nov/payments", { amount: 3000, method: "CASH" }],
      ["/fee/records/dec/payments", { amount: 5000, method: "CASH" }],
    ]);
    fireEvent.click(within(done).getByTestId("next-student"));
    expect(((await screen.findByTestId("counter-search")) as HTMLInputElement).value).toBe("");
  });

  it("a part payment goes to the oldest fee and says what is left; more than owed is refused", async () => {
    const { calls } = routeFetch({ ...base(openNow), "POST /fee/records/nov/payments": { status: 201, body: { success: true, data: { payment: { id: "p1", receiptNumber: "RCP-0101" } } } } });
    wrap(<CollectCounter />);
    const panel = await pick();
    const amount = await within(panel).findByTestId("pay-amount");
    typeIn(amount, "9000");
    fireEvent.click(within(panel).getByTestId("pay-review"));
    expect(await within(panel).findByText("That is more than is owed (Rs 8,000).")).toBeInTheDocument();
    typeIn(amount, "2,000");
    expect(within(panel).getByText(/Rs 6,000/)).toBeInTheDocument();
    fireEvent.click(within(panel).getByTestId("pay-review"));
    fireEvent.click(await screen.findByTestId("pay-confirm"));
    const done = await screen.findByTestId("payment-success");
    expect(done).toHaveTextContent("Rs 6,000");
    expect(calls.filter((c) => c.method === "POST").map((c) => [c.path, c.body])).toEqual([["/fee/records/nov/payments", { amount: 2000, method: "CASH" }]]);
  });

  it("unticking a fee lowers the amount; nothing ticked cannot be saved", async () => {
    routeFetch(base(openNow));
    wrap(<CollectCounter />);
    const panel = await pick();
    const amount = (await within(panel).findByTestId("pay-amount")) as HTMLInputElement;
    const bills = within(panel).getAllByTestId("bill");
    fireEvent.click(bills[1]!); // December (the list is oldest first)
    expect(amount.value).toBe("3000");
    fireEvent.click(bills[0]!);
    fireEvent.click(within(panel).getByTestId("pay-review"));
    expect(await within(panel).findByText("Tick at least one fee.")).toBeInTheDocument();
    expect(screen.queryByTestId("pay-confirm")).not.toBeInTheDocument();
  });

  it("the keyboard alone picks the student: arrows and Enter", async () => {
    routeFetch({ ...base(openNow), "GET /cash/students": ok([{ ...ali, studentId: "st0", name: "Ali Ahmed", uniqueId: "STD-LHR001-0009" }, ali]), "GET /fee/student/st1": ok(fees) });
    wrap(<CollectCounter />);
    const box = await screen.findByTestId("counter-search");
    typeIn(box, "ali");
    await screen.findAllByTestId("counter-result");
    await new Promise((r) => setTimeout(r, 300)); // the search settles
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByTestId("pay-panel")).toHaveTextContent("Ali Khan");
  });

  it("the drawer closed in between: the API's refusal is shown and nothing is marked paid", async () => {
    routeFetch({ ...base(openNow), "POST /fee/records/nov/payments": fail(409, "CASH_DRAWER_CLOSED", "Open your cash drawer first") });
    wrap(<CollectCounter />);
    const panel = await pick();
    await within(panel).findByTestId("pay-amount");
    fireEvent.click(within(panel).getByTestId("pay-review"));
    fireEvent.click(await screen.findByTestId("pay-confirm"));
    expect(await within(panel).findByText("Open your cash drawer first")).toBeInTheDocument();
    expect(screen.queryByTestId("payment-success")).not.toBeInTheDocument();
  });

  it("works in Urdu too", async () => {
    routeFetch(base(closedNow));
    wrap(<CollectCounter />, "ur");
    expect(await screen.findByTestId("drawer-closed")).toHaveTextContent("آپ کی کیش دراز بند ہے");
    expect(screen.getByTestId("open-drawer")).toHaveTextContent("دراز کھولیں");
  });
});

describe("taking a receipt back", () => {
  const receipt: CashReceipt = { id: "p1", source: "FEE", receiptNumber: "RCP-0101", paidAt: "2026-12-31T05:00:00Z", amount: 5000, method: "CASH", status: "COMPLETED", payer: { name: "Ali Khan", uniqueId: "STD-LHR001-0001" }, detail: "Tuition Fee · Dec 2026", receivedBy: { id: "c1", name: "Bilal Ahmed" }, reversal: null };

  it("the cashier asks with a reason; the request goes to the office", async () => {
    const { calls } = routeFetch({ "POST /cash/reversals": { status: 201, body: { success: true, data: { id: "r1", status: "PENDING" } } } });
    wrap(<ReceiptSheet receipt={receipt} mode="cashier" scope="school" onClose={() => {}} />);
    fireEvent.click(await screen.findByTestId("take-back"));
    const form = await screen.findByTestId("take-back-form");
    fireEvent.click(screen.getByTestId("take-back-submit"));
    expect(await within(form).findByText("Write the reason in a few words.")).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    typeIn(screen.getByTestId("take-back-reason"), "Typed 5,000 instead of 500");
    fireEvent.click(screen.getByTestId("take-back-submit"));
    expect(await screen.findByTestId("take-back-done")).toHaveTextContent("The office has your request");
    expect(calls[0]!.body).toEqual({ paymentId: "p1", reason: "Typed 5,000 instead of 500" });
  });

  it("the office takes it back at once", async () => {
    routeFetch({ "POST /cash/reversals": { status: 201, body: { success: true, data: { id: "r1", status: "APPROVED" } } } });
    wrap(<ReceiptSheet receipt={receipt} mode="office" scope="school" onClose={() => {}} />);
    fireEvent.click(await screen.findByTestId("take-back"));
    typeIn(await screen.findByTestId("take-back-reason"), "Wrong student");
    fireEvent.click(screen.getByTestId("take-back-submit"));
    expect(await screen.findByTestId("take-back-done")).toHaveTextContent("Rs 5,000 is taken back");
  });

  it("a receipt with a waiting request, a reversed one or a canteen top-up offers no take-back", async () => {
    const { unmount } = wrap(<ReceiptSheet receipt={{ ...receipt, reversal: { id: "r1", status: "PENDING" } }} mode="cashier" scope="school" onClose={() => {}} />);
    expect(await screen.findByText(/The office has not decided yet/)).toBeInTheDocument();
    expect(screen.queryByTestId("take-back")).not.toBeInTheDocument();
    unmount();
    const second = wrap(<ReceiptSheet receipt={{ ...receipt, status: "REVERSED", reversal: { id: "r1", status: "APPROVED" } }} mode="cashier" scope="school" onClose={() => {}} />);
    expect(await screen.findByText(/This receipt was taken back/)).toBeInTheDocument();
    expect(screen.queryByTestId("take-back")).not.toBeInTheDocument();
    second.unmount();
    wrap(<ReceiptSheet receipt={{ ...receipt, source: "CANTEEN_TOPUP" }} mode="cashier" scope="school" onClose={() => {}} />);
    await screen.findByTestId("receipt-sheet");
    expect(screen.queryByTestId("take-back")).not.toBeInTheDocument();
  });

  it("the API's refusal (asked already) is shown in the form", async () => {
    routeFetch({ "POST /cash/reversals": fail(409, "REVERSAL_EXISTS", "A request for this receipt is already waiting") });
    wrap(<ReceiptSheet receipt={receipt} mode="cashier" scope="school" onClose={() => {}} />);
    fireEvent.click(await screen.findByTestId("take-back"));
    typeIn(await screen.findByTestId("take-back-reason"), "Wrong amount typed");
    fireEvent.click(screen.getByTestId("take-back-submit"));
    expect(await screen.findByText("A request for this receipt is already waiting")).toBeInTheDocument();
  });

  it("the office approves a request, and must say why when it rejects one", async () => {
    const pending = { id: "r1", kind: "FEE", paymentId: "p1", receiptNumber: "RCP-0101", amount: 5000, method: "CASH", paidAt: "2026-12-31T05:00:00Z", payer: { name: "Ali Khan", uniqueId: "STD-LHR001-0001" }, detail: "Tuition Fee", reason: "Typed 5,000 instead of 500", status: "PENDING", requestedBy: { id: "c1", name: "Bilal Ahmed" }, createdAt: "2026-12-31T06:00:00Z", decidedBy: null, decidedAt: null, decisionNote: null, planRolledBack: null };
    const { calls } = routeFetch({
      "GET /cash/reversals": ok([pending], { page: 1, limit: 20, total: 1, totalPages: 1 }),
      "POST /cash/reversals/r1/reject": ok({ ...pending, status: "REJECTED" }),
      "POST /cash/reversals/r1/approve": ok({ ...pending, status: "APPROVED" }),
    });
    wrap(<ReversalRequests scope="school" />);
    const card = await screen.findByTestId("reversal-card");
    expect(card).toHaveTextContent("Typed 5,000 instead of 500");
    expect(card).toHaveTextContent("Bilal Ahmed");
    fireEvent.click(within(card).getByTestId("reversal-reject"));
    fireEvent.click(await screen.findByTestId("decide-submit"));
    expect(await screen.findByText("Write a few words for the cashier.")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    typeIn(screen.getByTestId("decide-note"), "The amount is right");
    fireEvent.click(screen.getByTestId("decide-submit"));
    await waitFor(() => expect(calls.find((c) => c.path === "/cash/reversals/r1/reject")?.body).toEqual({ note: "The amount is right" }));
    await waitFor(() => expect(screen.queryByTestId("decide-submit")).not.toBeInTheDocument());
    fireEvent.click(within(await screen.findByTestId("reversal-card")).getByTestId("reversal-approve"));
    fireEvent.click(await screen.findByTestId("decide-submit"));
    await waitFor(() => expect(calls.some((c) => c.path === "/cash/reversals/r1/approve")).toBe(true));
  });
});

describe("the office confirms a drawer", () => {
  const closed = session({ status: "CLOSED", counted: 11500, difference: -500, closingNote: "Gave too much change", closedAt: "2026-12-31T11:00:00Z" });
  it("the counted amount is filled in; a different amount needs a note", async () => {
    const { calls } = routeFetch({ "GET /cash/sessions": ok([closed], { page: 1, limit: 20, total: 1, totalPages: 1 }), "POST /cash/sessions/s1/confirm": ok({ ...closed, status: "CONFIRMED", receivedAmount: 11000 }) });
    wrap(<DrawersToConfirm scope="school" />);
    const card = await screen.findByTestId("drawer-card");
    expect(within(card).getByTestId("difference")).toHaveTextContent("Rs 500 short");
    expect(card).toHaveTextContent("Gave too much change");
    fireEvent.click(within(card).getByTestId("confirm-drawer"));
    const amount = (await screen.findByTestId("confirm-amount")) as HTMLInputElement;
    expect(amount.value).toBe("11500");
    expect(screen.queryByTestId("confirm-differs")).not.toBeInTheDocument();
    typeIn(amount, "11000");
    expect(screen.getByTestId("confirm-differs")).toHaveTextContent("Rs 500 less than the cashier counted");
    fireEvent.click(screen.getByTestId("confirm-submit"));
    expect(await screen.findByText("Write a few words about the difference.")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    typeIn(screen.getByTestId("confirm-note"), "One note was torn");
    fireEvent.click(screen.getByTestId("confirm-submit"));
    expect(await screen.findByTestId("confirm-done")).toHaveTextContent("Rs 11,000 received from Bilal Ahmed");
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ receivedAmount: 11000, note: "One note was torn" });
  });

  it("nothing waiting: says so", async () => {
    routeFetch({ "GET /cash/sessions": ok([], { page: 1, limit: 20, total: 0, totalPages: 0 }) });
    wrap(<DrawersToConfirm scope="school" />);
    expect(await screen.findByText("No drawer is waiting")).toBeInTheDocument();
  });
});

describe("cashier accounts", () => {
  const bilal = { id: "c1", uniqueId: "CSH-LHR001-0001", firstName: "Bilal", lastName: "Ahmed", name: "Bilal Ahmed", phone: "03001234567", email: null, isActive: true, passwordSetupRequired: false, mustChangePassword: false, lastLoginAt: null, createdAt: "2026-12-31T00:00:00Z", openSession: { id: "s1", number: "CD-1", openedAt: "2026-12-31T03:00:00Z", expected: 12000 } };

  it("creates a school cashier and shows the new login ID with the temporary password", async () => {
    const { calls } = routeFetch({ "GET /cash/cashiers": ok([]), "POST /cash/cashiers": { status: 201, body: { success: true, data: { ...bilal, id: "c2", uniqueId: "CSH-LHR001-0002", firstName: "Sana", lastName: null, name: "Sana", openSession: null } } } });
    wrap(<CashierAccounts scope="school" />);
    expect(await screen.findByText("No cashier yet")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("add-cashier"));
    const form = await screen.findByTestId("cashier-form");
    fireEvent.click(screen.getByTestId("cashier-save"));
    expect(await within(form).findAllByText("This is needed.")).toHaveLength(2);
    typeIn(within(form).getByLabelText("First name"), "Sana");
    typeIn(within(form).getByLabelText("Mobile number"), "0300 1234567");
    typeIn(within(form).getByLabelText(/Temporary password/), "Temp@12345");
    fireEvent.click(screen.getByTestId("cashier-save"));
    const created = await screen.findByTestId("cashier-created");
    expect(created).toHaveTextContent("CSH-LHR001-0002");
    expect(created).toHaveTextContent("Temp@12345");
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ firstName: "Sana", phone: "03001234567", password: "Temp@12345" });
  });

  it("a super cashier cannot be created without an email and a password", async () => {
    const { calls } = routeFetch({ "GET /cash/cashiers": ok([]) });
    wrap(<CashierAccounts scope="platform" />);
    fireEvent.click(await screen.findByTestId("add-cashier"));
    const form = await screen.findByTestId("cashier-form");
    typeIn(within(form).getByLabelText("First name"), "Hina");
    typeIn(within(form).getByLabelText("Mobile number"), "03001234567");
    fireEvent.click(screen.getByTestId("cashier-save"));
    expect(await within(form).findAllByText("This is needed.")).toHaveLength(2);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("switching off a cashier whose drawer is open shows the API's reason on the card", async () => {
    routeFetch({ "GET /cash/cashiers": ok([bilal]), "PATCH /cash/cashiers/c1": fail(409, "DRAWER_STILL_OPEN", "Close this cashier's drawer first") });
    wrap(<CashierAccounts scope="school" />);
    const card = await screen.findByTestId("cashier-card");
    expect(card).toHaveTextContent("Drawer open: Rs 12,000 inside");
    fireEvent.click(within(card).getByTestId("toggle-cashier"));
    expect(await within(card).findByRole("alert")).toHaveTextContent("Close this cashier's drawer first");
  });

  it("sets a new temporary password of at least 8 characters", async () => {
    const { calls } = routeFetch({ "GET /cash/cashiers": ok([bilal]), "PATCH /cash/cashiers/c1": ok({ ...bilal, mustChangePassword: true }) });
    wrap(<CashierAccounts scope="school" />);
    fireEvent.click(within(await screen.findByTestId("cashier-card")).getByTestId("temp-password"));
    const box = await screen.findByRole("textbox", { name: /Temporary password/ });
    typeIn(box, "short");
    fireEvent.click(screen.getByTestId("password-save"));
    expect(await screen.findByText("Use at least 8 characters.")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    typeIn(box, "NewTemp@2027");
    fireEvent.click(screen.getByTestId("password-save"));
    expect(await screen.findByTestId("password-set")).toHaveTextContent("NewTemp@2027");
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ password: "NewTemp@2027" });
  });
});
