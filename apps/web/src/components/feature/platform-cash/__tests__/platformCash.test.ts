import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/client";
import {
  amountDue,
  canAskReversal,
  canManageSuperCashiers,
  cashTabsFor,
  clampPeriods,
  cleanStudentId,
  dueFromError,
  isDowngrade,
  looksLikeStudentId,
  maxPeriods,
  needsReference,
  paymentProblem,
  periodRange,
  planState,
  refusalKind,
  studentAmountDue,
  yearlySaving,
  type CatalogPlan,
} from "@/lib/hooks/platformCash";
import { freshAnswers } from "../SuperCashierHome";

const BASIC: CatalogPlan = { id: "p-basic", name: "Basic", tier: "BASIC", priceMonthly: 2999, priceYearly: 29990 };
const STANDARD: CatalogPlan = { id: "p-std", name: "Standard", tier: "STANDARD", priceMonthly: 6999, priceYearly: 69990 };
const PREMIUM: CatalogPlan = { id: "p-prem", name: "Premium", tier: "PREMIUM", priceMonthly: 14999, priceYearly: 149990 };
const CATALOG = [BASIC, STANDARD, PREMIUM];

describe("the amount due is worked out, never typed", () => {
  it("is the plan's price times the months", () => {
    expect(amountDue(STANDARD, "MONTHLY", 3)).toBe(20997);
    expect(amountDue(BASIC, "MONTHLY", 12)).toBe(35988);
  });
  it("uses the yearly price for years, at most three", () => {
    expect(amountDue(STANDARD, "YEARLY", 2)).toBe(139980);
    expect(amountDue(STANDARD, "YEARLY", 9)).toBe(69990 * 3);
    expect(maxPeriods("YEARLY")).toBe(3);
    expect(maxPeriods("MONTHLY")).toBe(12);
  });
  it("keeps the number of periods between 1 and the limit", () => {
    expect(clampPeriods(0, "MONTHLY")).toBe(1);
    expect(clampPeriods(40, "MONTHLY")).toBe(12);
    expect(clampPeriods(Number.NaN, "YEARLY")).toBe(1);
    expect(clampPeriods(2.9, "YEARLY")).toBe(2);
  });
  it("a student pays the monthly price times 1 to 12 months", () => {
    expect(studentAmountDue(499, 6)).toBe(2994);
    expect(studentAmountDue(499, 30)).toBe(499 * 12);
  });
  it("says what a year saves against twelve months", () => {
    expect(yearlySaving(STANDARD)).toBe(6999 * 12 - 69990);
    expect(yearlySaving({ priceMonthly: 100, priceYearly: 1500 })).toBe(0);
  });
});

describe("a reference is needed for everything but cash", () => {
  it("cash needs none, the others do", () => {
    expect(needsReference("CASH")).toBe(false);
    for (const m of ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA", "CHEQUE", "OTHER"]) expect(needsReference(m)).toBe(true);
  });
  it("stops a bank transfer without its reference, lets it through with one", () => {
    expect(paymentProblem({ method: "BANK_TRANSFER", reference: " ", due: 2999, drawerOpen: true })).toBe("reference");
    expect(paymentProblem({ method: "BANK_TRANSFER", reference: "TRX-88213", due: 2999, drawerOpen: false })).toBeNull();
  });
  it("stops cash while the drawer is closed, before the button and not after", () => {
    expect(paymentProblem({ method: "CASH", reference: "", due: 2999, drawerOpen: false })).toBe("drawerClosed");
    expect(paymentProblem({ method: "CASH", reference: "", due: 2999, drawerOpen: true })).toBeNull();
    // Still loading: do not block; the API has the last word.
    expect(paymentProblem({ method: "CASH", reference: "", due: 2999, drawerOpen: undefined })).toBeNull();
  });
  it("needs an amount", () => {
    expect(paymentProblem({ method: "CASH", reference: "", due: 0, drawerOpen: true })).toBe("amount");
  });
});

describe("a cheaper plan while a dearer one still runs is for the super admin", () => {
  const onStandard = { plan: { id: "p-std", name: "Standard", tier: "STANDARD" }, daysLeft: 12 };
  it("marks the cheaper plan, not the same or a dearer one", () => {
    expect(isDowngrade(onStandard, BASIC, CATALOG)).toBe(true);
    expect(isDowngrade(onStandard, STANDARD, CATALOG)).toBe(false);
    expect(isDowngrade(onStandard, PREMIUM, CATALOG)).toBe(false);
  });
  it("lets any plan through once the plan has ended, and from the free plan", () => {
    expect(isDowngrade({ ...onStandard, daysLeft: -3 }, BASIC, CATALOG)).toBe(false);
    expect(isDowngrade({ plan: { id: "p-free", name: "Free", tier: "FREE" }, daysLeft: null }, BASIC, CATALOG)).toBe(false);
    expect(isDowngrade(null, BASIC, CATALOG)).toBe(false);
  });
  it("falls back to the order of tiers for a plan that is no longer on sale", () => {
    expect(isDowngrade({ plan: { id: "old", name: "Gold", tier: "PREMIUM" }, daysLeft: 40 }, STANDARD, CATALOG)).toBe(true);
  });
  it("sorts the API's refusals into the cases the screen explains", () => {
    expect(refusalKind(new ApiError("A dearer plan is still running", 409, "PLAN_DOWNGRADE_NEEDS_ADMIN"))).toBe("downgrade");
    expect(refusalKind(new ApiError("x", 409, "CASH_DRAWER_CLOSED"))).toBe("drawerClosed");
    expect(refusalKind(new ApiError("x", 400, "AMOUNT_MISMATCH"))).toBe("amountChanged");
    expect(refusalKind(new ApiError("x", 409, "DUPLICATE_PAYMENT_REFERENCE"))).toBe("duplicateReference");
    expect(refusalKind(new ApiError("x", 400, "REFERENCE_REQUIRED"))).toBe("reference");
    expect(refusalKind(new ApiError("x", 500, "BOOM"))).toBe("other");
    expect(refusalKind(undefined)).toBeNull();
  });
  it("reads the right amount out of AMOUNT_MISMATCH", () => {
    expect(dueFromError(new ApiError("x", 400, "AMOUNT_MISMATCH", { due: 20997 }))).toBe(20997);
    expect(dueFromError(new ApiError("x", 400, "AMOUNT_MISMATCH"))).toBeNull();
  });
});

describe("student lookup", () => {
  it("tidies what was typed at the counter", () => {
    expect(cleanStudentId("  std-lhr001-0001 ")).toBe("STD-LHR001-0001");
    expect(cleanStudentId("STD-LHR001 -0001")).toBe("STD-LHR001-0001");
  });
  it("knows a student ID from something else", () => {
    expect(looksLikeStudentId("std-lhr001-0001")).toBe(true);
    expect(looksLikeStudentId("TCH-LHR001-0001")).toBe(false);
    expect(looksLikeStudentId("Ali")).toBe(false);
  });
});

describe("a school's plan at a glance", () => {
  const paid = { id: "p-std", name: "Standard", tier: "STANDARD" };
  it("free, ended, ending soon, paid", () => {
    expect(planState({ plan: { id: "f", name: "Free", tier: "FREE" }, daysLeft: null })).toBe("free");
    expect(planState({ plan: null, daysLeft: null })).toBe("free");
    expect(planState({ plan: paid, daysLeft: -1 })).toBe("ended");
    expect(planState({ plan: paid, daysLeft: 0 })).toBe("endingSoon");
    expect(planState({ plan: paid, daysLeft: 30 })).toBe("endingSoon");
    expect(planState({ plan: paid, daysLeft: 31 })).toBe("paid");
  });
});

describe("the accounts tab of the super admin's cash page", () => {
  it("is there for the owner and for who manages the team", () => {
    expect(canManageSuperCashiers(["OWNER"])).toBe(true);
    expect(cashTabsFor(["SUBSCRIPTIONS_MANAGE", "SUPER_ADMINS_MANAGE"])).toContain("cashiers");
  });
  it("is left out for a super admin who only manages subscriptions", () => {
    const tabs = cashTabsFor(["SUBSCRIPTIONS_MANAGE"]);
    expect(tabs).not.toContain("cashiers");
    expect(tabs).toEqual(["sales", "today", "drawers", "reversals"]);
  });
});

describe("taking a payment back", () => {
  const base = { status: "COMPLETED" as const, gateway: "OFFLINE", reversal: null };
  it("can be asked for a finished payment recorded by hand", () => {
    expect(canAskReversal(base)).toBe(true);
    expect(canAskReversal({ ...base, gateway: null })).toBe(true);
  });
  it("cannot be asked twice, for an online payment or for one already taken back", () => {
    expect(canAskReversal({ ...base, reversal: { id: "r", status: "PENDING" } })).toBe(false);
    expect(canAskReversal({ ...base, gateway: "JAZZCASH" })).toBe(false);
    expect(canAskReversal({ ...base, status: "REVERSED", reversal: { id: "r", status: "APPROVED" } })).toBe(false);
  });
  it("can be asked again after a refusal", () => {
    expect(canAskReversal({ ...base, reversal: { id: "r", status: "REJECTED" } })).toBe(true);
  });
  it("answers of the last week are news on the home screen", () => {
    const now = Date.parse("2026-12-31T10:00:00Z");
    const r = (status: string, decidedAt: string | null) => ({ status, decidedAt }) as never;
    expect(freshAnswers([r("APPROVED", "2026-12-30T10:00:00Z"), r("REJECTED", "2026-12-01T10:00:00Z"), r("PENDING", null)], now)).toHaveLength(1);
  });
});

describe("period chips", () => {
  it("this month, last month across a year's end, this year", () => {
    expect(periodRange("month", "2026-12-31")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(periodRange("last", "2027-01-05")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(periodRange("year", "2026-12-31")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(periodRange("today", "2026-12-31")).toEqual({ from: "2026-12-31", to: "2026-12-31" });
    expect(periodRange("all", "2026-12-31")).toEqual({ from: "", to: "" });
  });
});
