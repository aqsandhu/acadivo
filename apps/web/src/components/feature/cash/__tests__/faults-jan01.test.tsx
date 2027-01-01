/** Faults found by using the site (1 January 2027): see parts/cash.md K1, K7, K8, F21. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider } from "@/components/ui/toaster";
import { clearApiCache } from "@/lib/api/hooks";
import { ok, routeFetch } from "@/test/fetchRouter";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/cashier/other",
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/lib/auth/AuthProvider", () => {
  const auth = () => ({ user: { id: "c1", role: "CASHIER", firstName: "Bilal", lastName: "Ahmed", tenant: { name: "Lahore Grammar" } } });
  return { useAuth: auth, useAuthOptional: auth };
});

import { CashierDues } from "../CashierDues";
import { CashierOther } from "../CashierOther";
import { EntryModal } from "../DrawerPage";
import { EntryRow } from "../parts";
import { CorrectBillModal } from "@/components/feature/school/FeesManager";

const wrap = (ui: React.ReactElement) =>
  render(
    <I18nProvider initialLocale="en">
      <ToastProvider>{ui}</ToastProvider>
    </I18nProvider>
  );
const typeIn = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

beforeEach(() => clearApiCache());
afterEach(() => {
  vi.restoreAllMocks();
});

describe("K1: the send button never looks dead", () => {
  it("shows the same error again when the corrected value is still wrong", async () => {
    routeFetch({});
    wrap(<EntryModal direction="IN" inDrawer={0} onClose={() => {}} />);
    const save = await screen.findByRole("button", { name: "Save cash in" });
    fireEvent.click(save);
    expect(await screen.findByText("Write an amount above 0.")).toBeInTheDocument();
    typeIn(screen.getByLabelText("Amount"), "0");
    expect(screen.queryByText("Write an amount above 0.")).not.toBeInTheDocument();
    fireEvent.click(save);
    expect(await screen.findByText("Write an amount above 0.")).toBeInTheDocument();
  });
});

describe("K7: canteen top-up", () => {
  const wallet = { studentId: "s1", name: "Laiba Qazi", uniqueId: "STD-1", className: "Class 9", sectionName: "A", balance: 0 };
  it("asks once more before saving and refuses more than Rs 50,000", async () => {
    const { calls } = routeFetch({
      "GET /cash/session/current": ok({ session: { id: "d1", status: "OPEN" }, entries: [], lastClosed: null }),
      "GET /cash/wallets": ok([wallet]),
      "POST /cash/wallets/s1/topup": ok({ transactionId: "t1", balance: 500 }),
    });
    const posts = () => calls.filter((c) => c.method === "POST").length;
    wrap(<CashierOther />);
    fireEvent.click((await screen.findAllByTestId("topup-open"))[0]!);
    typeIn(await screen.findByTestId("topup-amount"), "9999999");
    fireEvent.click(screen.getByTestId("topup-save"));
    expect(await screen.findByText(/At most Rs 50,000 at once/)).toBeInTheDocument();
    typeIn(screen.getByTestId("topup-amount"), "100.5");
    fireEvent.click(screen.getByTestId("topup-save"));
    expect(await screen.findByText(/Use whole rupees/)).toBeInTheDocument();
    typeIn(screen.getByTestId("topup-amount"), "500");
    fireEvent.click(screen.getByTestId("topup-save"));
    expect(await screen.findByText(/Rs 500 for Laiba Qazi's canteen wallet/)).toBeInTheDocument();
    expect(posts()).toBe(0);
    fireEvent.click(screen.getByTestId("topup-confirm"));
    expect(await screen.findByTestId("topup-done")).toBeInTheDocument();
    expect(posts()).toBe(1);
  });
});

describe("K8: unpaid fees", () => {
  it("offers no reminder to everyone while one name is being searched", async () => {
    routeFetch({ "GET /fee/defaulters": ok([{ studentId: "s1", name: "Noor", uniqueId: "STD-6", amountDue: 8200, daysOverdue: 52, class: { id: "c5", name: "Class 5" }, fees: [{ feeRecordId: "f1" }] }], { page: 1, limit: 25, total: 1, totalPages: 1, totalOutstanding: 8200 }) });
    wrap(<CashierDues />);
    expect(await screen.findByTestId("remind-all")).toBeInTheDocument();
    typeIn(screen.getByRole("searchbox"), "Noor");
    await waitFor(() => expect(screen.queryByTestId("remind-all")).not.toBeInTheDocument());
  });
});

describe("F21: correct this bill", () => {
  const bill = { id: "b1", amount: 1200, discountAmount: 1200, fineAmount: 0, finalAmount: 0, paidAmount: 0, balance: 0, status: "PAID", dueDate: "2027-01-15T00:00:00.000Z", feeStructure: { name: "Annual fund" }, student: { user: { firstName: "Usman", lastName: "Tariq" } } };
  it("needs a change and a reason, shows what is left, and sends only what changed", async () => {
    const { calls } = routeFetch({ "PUT /fee/records/b1": ok({}) });
    const onClose = vi.fn();
    wrap(<CorrectBillModal record={bill} onClose={onClose} />);
    const save = await screen.findByTestId("correct-save");
    expect(save).toBeDisabled();
    typeIn(screen.getByLabelText("Discount"), "200.50");
    expect(screen.getByTestId("correct-left")).toHaveTextContent("Rs 999.50");
    fireEvent.click(save);
    expect(await screen.findByText("Write the reason in a few words.")).toBeInTheDocument();
    typeIn(screen.getByLabelText("Reason"), "Wrong discount");
    fireEvent.click(save);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls.find((c) => c.method === "PUT")!.body).toEqual({ discountAmount: 200.5, discountReason: "Wrong discount", reason: "Wrong discount" });
  });
  it("cannot go below what is paid or give more discount than the fee", async () => {
    routeFetch({});
    wrap(<CorrectBillModal record={{ ...bill, discountAmount: 0, finalAmount: 1200, paidAmount: 700, balance: 500, status: "PARTIAL" }} onClose={() => {}} />);
    typeIn(await screen.findByLabelText("Reason"), "Try");
    typeIn(screen.getByLabelText("Discount"), "600");
    fireEvent.click(screen.getByTestId("correct-save"));
    expect(await screen.findByText(/Rs 700 is already paid/)).toBeInTheDocument();
    typeIn(screen.getByLabelText("Discount"), "1300");
    expect(await screen.findByText("The discount is more than the fee.")).toBeInTheDocument();
  });
});

describe("K17: drawer entries", () => {
  it("prints a receipt number once when the payment has no own reference", () => {
    wrap(<EntryRow e={{ id: "e1", direction: "IN", kind: "PLAN", amount: 6999, at: "2027-01-01T03:26:00.000Z", partyName: "A School", reference: "ACD-1", voucherNumber: "ACD-1" } as never} />);
    expect(screen.getByTestId("cash-entry").textContent?.match(/ACD-1/g)).toHaveLength(1);
  });
});
