/** Shapes of the cash office API (docs/CASH_OFFICE_CONTRACT.md). */

/** Whose cash: a school's (cashier + school office) or the platform's (super cashier + super admin). */
export type CashScope = "school" | "platform";

export interface Who {
  id: string;
  name: string;
  uniqueId?: string;
}

export type SessionStatus = "OPEN" | "CLOSED" | "CONFIRMED";
export type EntrySource = "FEE" | "CANTEEN_TOPUP" | "LIBRARY_FINE" | "PLAN_PAYMENT" | "OTHER_INCOME" | "EXPENSE" | "BANK_DEPOSIT" | "REFUND" | "REVERSAL";
/** The kinds of entry a cashier writes by hand. */
export type ManualSource = "OTHER_INCOME" | "EXPENSE" | "BANK_DEPOSIT" | "REFUND";

export interface CashSession {
  id: string;
  number: string;
  status: SessionStatus;
  cashier: Who;
  openedAt: string;
  closedAt: string | null;
  openingFloat: number;
  cashIn: number;
  cashOut: number;
  expected: number;
  counted: number | null;
  difference: number | null;
  denominations: Record<string, number> | null;
  openingNote: string | null;
  closingNote: string | null;
  receivedAmount: number | null;
  confirmedAt: string | null;
  confirmedBy: Who | null;
  confirmNote: string | null;
  bySource: { source: EntrySource; direction: "IN" | "OUT"; amount: number; count: number }[];
  entries?: CashEntry[];
}

export interface CashEntry {
  id: string;
  sessionId: string;
  sessionNumber: string;
  createdAt: string;
  direction: "IN" | "OUT";
  source: EntrySource;
  amount: number;
  description: string | null;
  partyName: string | null;
  reference: string | null;
  voucherNumber: string | null;
  paymentId: string | null;
  cashier: Who;
}

export interface CashReceipt {
  id: string;
  source: "FEE" | "CANTEEN_TOPUP" | "LIBRARY_FINE" | "PLAN_PAYMENT";
  receiptNumber: string;
  paidAt: string;
  amount: number;
  method: string;
  status: string;
  payer: { name: string; uniqueId: string };
  detail: string | null;
  receivedBy: { id: string; name: string } | null;
  reversal: { id: string; status: ReversalStatus } | null;
}

export type ReversalStatus = "PENDING" | "APPROVED" | "REJECTED";
export interface CashReversal {
  id: string;
  kind: "FEE" | "PLAN" | "CANTEEN";
  paymentId: string;
  receiptNumber: string;
  amount: number;
  method: string;
  paidAt: string;
  payer: { name: string; uniqueId: string };
  detail: string | null;
  reason: string;
  status: ReversalStatus;
  requestedBy: Who;
  createdAt: string;
  decidedBy: Who | null;
  decidedAt: string | null;
  decisionNote: string | null;
  planRolledBack: boolean | null;
}

export interface CashierAccount {
  id: string;
  uniqueId: string;
  firstName: string;
  lastName: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  isActive: boolean;
  passwordSetupRequired: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  openSession: { id: string; number: string; openedAt: string; expected: number } | null;
}

export interface CurrentDrawer {
  session: CashSession | null;
  entries: CashEntry[];
  lastClosed: CashSession | null;
}

export interface Daybook {
  date: string;
  totals: { received: number; cash: number; nonCash: number; expenses: number; deposits: number; refunds: number; reversed: number };
  byMethod: { method: string; amount: number; count: number }[];
  bySource: { source: string; amount: number; count: number }[];
  byReceiver: { userId: string | null; name: string; uniqueId: string; role: string; amount: number; count: number }[];
  sessions: CashSession[];
  receipts: CashReceipt[];
}

export interface CashDashboard {
  session: CashSession | null;
  today: { received: number; cash: number; nonCash: number; count: number };
  month: { received: number; count: number };
  recent: CashReceipt[];
  pendingReversals: number;
  unconfirmedSessions: number;
  dues?: { students: number; amount: number };
  expiring?: { schools: number };
}

export interface CounterStudent {
  studentId: string;
  name: string;
  uniqueId: string;
  rollNumber: string | null;
  className: string | null;
  sectionName: string | null;
  balance: number;
  overdue: number;
}

/** Bank notes and coins of Pakistan, biggest first (the keys the API accepts). */
export const NOTES = [5000, 1000, 500, 100, 75, 50, 20, 10, 5, 2, 1] as const;
