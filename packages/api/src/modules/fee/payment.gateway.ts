// ═══════════════════════════════════════════════
// Online fee payment gateway interface.
// Real JazzCash / EasyPaisa / card merchants plug in here. Until a school has a
// merchant account, PAYMENT_GATEWAY=mock (default) gives a working simulated flow:
// initiate → (payer confirms on the mock checkout) → payment recorded + receipt.
// ═══════════════════════════════════════════════

import { randomBytes } from "crypto";

export type OnlineMethod = "JAZZCASH" | "EASYPAYSA" | "CARD" | "ONLINE";

export interface InitiateRequest {
  amount: number;
  currency: "PKR";
  reference: string; // our FeePayment id
  method: OnlineMethod;
  description: string;
  /** What is being bought, for the checkout screen (the test gateway shows it with the amount). */
  item?: { kind: "FEE" | "PLAN" | "STUDENT_AI" | "CANTEEN"; name?: string | null };
  customer: { name: string; phone?: string | null; email?: string | null };
}

export interface InitiateResponse {
  gatewayRef: string;
  checkoutUrl: string;
  expiresAt: Date;
  instructions: string;
}

export interface VerifyResult {
  gatewayRef: string;
  status: "COMPLETED" | "FAILED";
  transactionId: string | null;
}

export interface PaymentGateway {
  readonly name: string;
  /** true for the simulated gateway (enables POST /fee/online/:paymentId/confirm). */
  readonly isMock: boolean;
  initiate(req: InitiateRequest): Promise<InitiateResponse>;
  /** Verify a gateway callback / webhook payload. */
  verify(payload: Record<string, unknown>): Promise<VerifyResult>;
}

class MockGateway implements PaymentGateway {
  readonly name = "mock";
  readonly isMock = true;

  async initiate(req: InitiateRequest): Promise<InitiateResponse> {
    const gatewayRef = `MOCK-${Date.now().toString(36).toUpperCase()}-${randomBytes(4).toString("hex").toUpperCase()}`;
    const base = (process.env.WEB_URL || "http://localhost:3000").replace(/\/$/, "");
    return {
      gatewayRef,
      checkoutUrl: `${base}/payments/mock/${encodeURIComponent(gatewayRef)}?${new URLSearchParams({
        ref: req.reference,
        amount: String(req.amount),
        ...(req.item ? { kind: req.item.kind.toLowerCase() } : {}),
        ...(req.item?.name ? { item: req.item.name.slice(0, 120) } : {}),
      }).toString()}`,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      instructions: `Simulated ${req.method} payment of Rs. ${req.amount}. Confirm it to record the payment (test mode — no money moves).`,
    };
  }

  async verify(payload: Record<string, unknown>): Promise<VerifyResult> {
    const gatewayRef = String(payload.gatewayRef ?? "");
    const ok = payload.success !== false;
    return { gatewayRef, status: ok ? "COMPLETED" : "FAILED", transactionId: ok ? `MOCKTXN-${randomBytes(5).toString("hex").toUpperCase()}` : null };
  }
}

let gateway: PaymentGateway | null = null;

/** Gateway selected by PAYMENT_GATEWAY (default "mock"). Real providers return null until implemented. */
export function getPaymentGateway(): PaymentGateway | null {
  if (gateway) return gateway;
  const name = (process.env.PAYMENT_GATEWAY || "mock").toLowerCase();
  if (name === "mock") {
    // The simulated checkout records a fee as PAID without any money moving. On a production
    // server that would let any payer clear their own dues for free, so it is switched off there
    // unless a demo deployment opts in explicitly with ALLOW_MOCK_PAYMENTS=true.
    if (process.env.NODE_ENV === "production" && process.env.ALLOW_MOCK_PAYMENTS !== "true") return null;
    gateway = new MockGateway();
  }
  return gateway;
}

/** Test hook. */
export function setPaymentGateway(g: PaymentGateway | null) {
  gateway = g;
}
