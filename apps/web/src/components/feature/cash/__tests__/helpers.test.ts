import { describe, expect, it } from "vitest";
import { CASH, cleanNotes, countTotal, differenceKind, parseAmount, pkToday, shiftDay, splitAmount } from "@/lib/hooks/cash";
import { cashierFormErrors } from "../CashOffice";
import { openedBeforeToday } from "../CashierHome";
import { classesOf } from "../CashierDues";
import { billsOf } from "../CollectCounter";
import { canTakeBack, isReversed } from "../receipts";
import type { CashReceipt } from "../types";

describe("cash sums", () => {
  it("adds up a note-by-note count and ignores rubbish", () => {
    expect(countTotal({ "5000": 2, "1000": "3", "100": 4, "75": 1, "1": 2 })).toBe(13477);
    expect(countTotal({ "5000": -1, "500": "abc", "50": "", "20": undefined, "10": 1.9 })).toBe(10);
    expect(countTotal({ "250": 4 })).toBe(0); // not a Pakistani note
    expect(countTotal({})).toBe(0);
  });
  it("sends only the notes that were counted, as whole numbers", () => {
    expect(cleanNotes({ "5000": "2", "1000": "", "500": "0", "100": "7" })).toEqual({ "5000": 2, "100": 7 });
  });
  it("names a difference: exact, short or over", () => {
    expect(differenceKind(0)).toBe("exact");
    expect(differenceKind(null)).toBe("exact");
    expect(differenceKind(0.001)).toBe("exact");
    expect(differenceKind(-500)).toBe("short");
    expect(differenceKind(20)).toBe("over");
  });
  it("reads amounts the way people type them", () => {
    expect(parseAmount("12,500")).toBe(12500);
    expect(parseAmount(" 1 000.50 ")).toBe(1000.5);
    expect(parseAmount("abc")).toBe(0);
    expect(parseAmount("-5")).toBe(0);
    expect(parseAmount("")).toBe(0);
  });
  it("spreads one amount over the chosen bills, oldest first, never above a balance", () => {
    const bills = [
      { id: "dec", balance: 5000, dueDate: "2026-12-10" },
      { id: "nov", balance: 3000, dueDate: "2026-11-10" },
    ];
    expect(splitAmount(bills, 8000).parts.map((p) => [p.bill.id, p.amount])).toEqual([["nov", 3000], ["dec", 5000]]);
    expect(splitAmount(bills, 4000).parts.map((p) => [p.bill.id, p.amount])).toEqual([["nov", 3000], ["dec", 1000]]);
    expect(splitAmount(bills, 2500)).toEqual({ parts: [{ bill: bills[1], amount: 2500 }], left: 0 });
    expect(splitAmount(bills, 9000).left).toBe(1000);
    expect(splitAmount([{ id: "a", balance: 0.1 }, { id: "b", balance: 0.2 }], 0.3).left).toBe(0);
  });
  it("moves a Pakistan day across month and year ends", () => {
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDay("2027-03-01", -1)).toBe("2027-02-28");
    // 20:30 UTC is already the next day in Pakistan (UTC+5).
    expect(pkToday(new Date("2026-12-31T20:30:00Z"))).toBe("2027-01-01");
  });
  it("builds API paths that match the contract", () => {
    expect(CASH.session("a/b")).toBe("/cash/sessions/a%2Fb");
    expect(CASH.sessionPdf("s1")).toBe("/cash/sessions/s1/report.pdf");
    expect(CASH.confirm("s1")).toBe("/cash/sessions/s1/confirm");
    expect(CASH.approve("r1")).toBe("/cash/reversals/r1/approve");
    expect(CASH.topup("st1")).toBe("/cash/wallets/st1/topup");
    expect(CASH.payFine("l1")).toBe("/cash/fines/l1/pay");
  });
});

describe("cashier account form", () => {
  const good = { firstName: "Bilal", phone: "0300-1234567", email: "", password: "" };
  it("a school cashier needs only a name and a mobile number", () => {
    expect(cashierFormErrors(good, { scope: "school", editing: false })).toEqual({});
    expect(cashierFormErrors({ ...good, firstName: " ", phone: "" }, { scope: "school", editing: false })).toEqual({ firstName: "required", phone: "required" });
    expect(cashierFormErrors({ ...good, phone: "12345" }, { scope: "school", editing: false })).toEqual({ phone: "bad" });
    expect(cashierFormErrors({ ...good, email: "bilal@", password: "short" }, { scope: "school", editing: false })).toEqual({ email: "bad", password: "bad" });
  });
  it("a super cashier also needs an email and a temporary password", () => {
    expect(cashierFormErrors(good, { scope: "platform", editing: false })).toEqual({ email: "required", password: "required" });
    expect(cashierFormErrors({ ...good, email: "sc@acadivo.pk", password: "Temp@12345" }, { scope: "platform", editing: false })).toEqual({});
    // Editing never asks for a password.
    expect(cashierFormErrors({ ...good, email: "sc@acadivo.pk" }, { scope: "platform", editing: true })).toEqual({});
  });
});

describe("receipts and bills", () => {
  const r = (over: Partial<CashReceipt>): CashReceipt => ({ id: "p1", source: "FEE", receiptNumber: "RCP-1", paidAt: "2026-12-31T05:00:00Z", amount: 5000, method: "CASH", status: "COMPLETED", payer: { name: "Ali", uniqueId: "STD-1" }, detail: null, receivedBy: { id: "c1", name: "Bilal" }, reversal: null, ...over });
  it("a completed fee, plan or canteen receipt without a live request can be taken back", () => {
    expect(canTakeBack(r({}))).toBe(true);
    expect(canTakeBack(r({ source: "PLAN_PAYMENT" }))).toBe(true);
    expect(canTakeBack(r({ source: "CANTEEN_TOPUP" }))).toBe(true);
    expect(canTakeBack(r({ source: "LIBRARY_FINE" }))).toBe(false);
    // Paid online: nobody received it, the payment company refunds it.
    expect(canTakeBack(r({ receivedBy: null }))).toBe(false);
    expect(canTakeBack(r({ reversal: { id: "x", status: "PENDING" } }))).toBe(false);
    expect(canTakeBack(r({ reversal: { id: "x", status: "REJECTED" } }))).toBe(true);
    expect(canTakeBack(r({ status: "REVERSED", reversal: { id: "x", status: "APPROVED" } }))).toBe(false);
    expect(isReversed(r({ status: "REVERSED" }))).toBe(true);
    expect(isReversed(r({ reversal: { id: "x", status: "PENDING" } }))).toBe(false);
  });
  it("reads a student's open bills, oldest first, with open instalments", () => {
    const bills = billsOf({
      records: [
        { id: "b2", balance: 4000, status: "PENDING", dueDate: "2026-12-10", period: "2026-12", feeStructure: { name: "Tuition Fee" } },
        { id: "b0", balance: 0, status: "PAID", dueDate: "2026-10-10", feeStructure: { name: "Tuition Fee" } },
        { id: "bw", balance: 900, status: "WAIVED", dueDate: "2026-09-10", feeStructure: { name: "Trip" } },
        { id: "b1", balance: 6000, status: "OVERDUE", isOverdue: true, dueDate: "2026-11-10", feeStructure: { name: "Admission Fee" }, installments: [{ id: "i1", amount: 3000, paidAmount: 3000 }, { id: "i2", amount: 3000, paidAmount: 1000 }, { id: "i3", amount: 3000, paidAmount: 0 }] },
      ],
    });
    expect(bills.map((b) => b.id)).toEqual(["b1", "b2"]);
    expect(bills[0]!.overdue).toBe(true);
    expect(bills[0]!.instalments).toEqual([{ id: "i2", amount: 2000, dueDate: undefined }, { id: "i3", amount: 3000, dueDate: undefined }]);
    expect(billsOf(undefined)).toEqual([]);
  });
  it("knows a drawer left open from an earlier day", () => {
    const now = new Date("2026-12-31T06:00:00Z");
    expect(openedBeforeToday({ openedAt: "2026-12-30T04:00:00Z" }, now)).toBe(true);
    expect(openedBeforeToday({ openedAt: "2026-12-31T03:00:00Z" }, now)).toBe(false);
    // 19:30 UTC on the 30th is 00:30 on the 31st in Pakistan: today.
    expect(openedBeforeToday({ openedAt: "2026-12-30T19:30:00Z" }, now)).toBe(false);
    expect(openedBeforeToday(null, now)).toBe(false);
  });
  it("lists the classes that owe, in class order", () => {
    expect(classesOf([{ class: { id: "c10", name: "Class 10" } }, { class: { id: "c2", name: "Class 2" } }, { class: { id: "c10", name: "Class 10" } }, {}])).toEqual([{ id: "c2", name: "Class 2" }, { id: "c10", name: "Class 10" }]);
  });
});
