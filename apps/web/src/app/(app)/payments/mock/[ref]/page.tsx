"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { CheckCircle2, Clock, FlaskConical, RotateCcw, XCircle } from "lucide-react";
import { ApiError, api } from "@/lib/api/client";
import { billingApi, clearPendingCheckout, pendingCheckout, type PendingCheckout } from "@/lib/api/billing";
import { billingPathFor } from "@/lib/hooks/billing";
import { E } from "@/lib/api/endpoints";
import { invalidate, useMutation } from "@/lib/api/hooks";
import { useAuth } from "@/lib/auth/AuthProvider";
import { homeFor } from "@/lib/auth/roles";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/field";
import { ReceiptButton } from "@/components/learner/ReceiptButton";

/**
 * The built-in test payment gateway's checkout screen (no real money moves).
 * Serves fee payments and (wave 4) plan / student-AI payments: a billing checkout started in this
 * browser is remembered in sessionStorage; otherwise a fee confirm that the fee API does not know
 * (404) is retried on the billing API.
 */
export default function MockCheckout() {
  const { t } = useI18n();
  const f = useFormat();
  const { user } = useAuth();
  const params = useParams<{ ref: string }>();
  const sp = useSearchParams();
  const paymentId = sp.get("ref") ?? "";
  // What is being paid for (the test gateway puts it on the checkout link).
  const kindParam = (sp.get("kind") ?? "").toLowerCase();
  const itemName = (sp.get("item") ?? "").trim();
  const amountParam = Number(sp.get("amount"));
  const forLabel =
    kindParam === "fee"
      ? itemName
        ? t("family.fees.mockForFee", { name: itemName })
        : t("family.fees.mockForFeeNoName")
      : kindParam === "plan"
        ? itemName
          ? t("family.fees.mockForPlan", { name: itemName })
          : t("family.fees.mockForPlanNoName")
        : kindParam === "student_ai"
          ? t("family.fees.mockForStudentAi")
          : kindParam === "canteen"
            ? t("family.fees.mockForCanteen")
            : null;
  const [done, setDone] = useState<"ok" | "failed" | "expired" | null>(null);
  const [receiptNo, setReceiptNo] = useState<string | null>(null);
  // Set when this checkout pays for a plan or the student AI helper (not a fee).
  const [billing, setBilling] = useState<PendingCheckout | null>(null);
  useEffect(() => {
    const p = pendingCheckout(paymentId);
    if (p) setBilling(p);
    // Principals and administration never pay fees online: their checkouts are plan payments.
    else if (kindParam === "student_ai") setBilling({ paymentId, kind: "studentAi", returnTo: "" });
    else if (kindParam === "billing" || kindParam === "plan" || user?.role === "PRINCIPAL" || user?.role === "ADMIN") setBilling({ paymentId, kind: "institution", returnTo: "" });
  }, [paymentId, kindParam, user?.role]);

  const m = useMutation(async (success: boolean): Promise<{ billing: boolean; receiptNumber?: string | null }> => {
    // The API says what the payment was for (INSTITUTION plan or STUDENT_AI); keep the return page.
    const confirmBilling = async (base: PendingCheckout) => {
      const r = await billingApi.confirmPayment(paymentId, success);
      const kind = r?.kind === "STUDENT_AI" ? "studentAi" : r?.kind === "INSTITUTION" ? "institution" : base.kind;
      setBilling({ ...base, kind });
      return { billing: true };
    };
    if (billing) return confirmBilling(billing);
    try {
      const r = await api.post<{ payment?: { receiptNumber?: string | null } }>(E.fee.confirmOnline(paymentId), { success });
      return { billing: false, receiptNumber: r.data?.payment?.receiptNumber ?? null };
    } catch (e) {
      // Not a fee payment (unknown to the fee API, or a role that cannot pay fees): it is a plan payment.
      if (!(e instanceof ApiError) || (e.status !== 404 && e.status !== 403)) throw e;
      return confirmBilling({ paymentId, kind: "institution", returnTo: "" });
    }
  }, {
    onError: (e) => {
      // 409 PAYMENT_EXPIRED (checkout older than 30 min) / PAYMENT_NOT_PENDING: this checkout is
      // finished; the only way forward is a fresh checkout from the plan page.
      if (e.code === "PAYMENT_EXPIRED" || e.code === "PAYMENT_NOT_PENDING") {
        clearPendingCheckout();
        setDone("expired");
      }
    },
    onSuccess: (r) => {
      if (r.billing) {
        clearPendingCheckout();
        invalidate("/billing");
      } else invalidate("/student", "/parent", "/fee");
    },
  });
  const confirm = async (success: boolean) => {
    const r = await m.run(success);
    if (r) {
      setReceiptNo(r.receiptNumber ?? null);
      setDone(success ? "ok" : "failed");
    }
  };
  const back = billing || done === "expired"
    ? billing?.returnTo || billingPathFor(user?.role) || (user ? homeFor(user.role) : "/")
    : user
      ? `${homeFor(user.role)}/fees`
      : "/";

  return (
    <div className="page-container flex justify-center">
      <div className="surface w-full max-w-md p-6 text-center">
        {done === "expired" ? (
          <div data-testid="checkout-expired">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-warning/10 text-warning">
              <Clock className="h-8 w-8" />
            </div>
            <p className="text-lg font-semibold" role="status">
              {t("ai.checkout.expired")}
            </p>
            <div className="mt-6 flex justify-center">
              <Button asChild>
                <Link href={back}>
                  <RotateCcw /> {t("ai.checkout.startAgain")}
                </Link>
              </Button>
            </div>
          </div>
        ) : done ? (
          <>
            <div className={`mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl ${done === "ok" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`}>
              {done === "ok" ? <CheckCircle2 className="h-8 w-8" /> : <XCircle className="h-8 w-8" />}
            </div>
            <p className="text-lg font-semibold" role="status">
              {done === "ok"
                ? billing
                  ? billing.kind === "studentAi"
                    ? t("ai.checkout.studentActive")
                    : t("ai.checkout.planActive")
                  : t("family.fees.paidOk")
                : billing
                  ? t("ai.checkout.failed")
                  : t("family.fees.failedOk")}
            </p>
            {done === "ok" && !billing && receiptNo && <p className="mt-1 text-sm text-muted-foreground ltr-nums">{t("family.fees.receiptNo", { no: receiptNo })}</p>}
            <div className="mt-6 flex flex-col items-stretch gap-2 sm:flex-row sm:justify-center">
              {done === "ok" && !billing && <ReceiptButton paymentId={paymentId} receiptNumber={receiptNo ?? paymentId} />}
              <Button asChild variant={done === "ok" && !billing ? "outline" : "default"}>
                <Link href={back}>{billing ? t("ai.checkout.back") : t("family.fees.backToFees")}</Link>
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-info/10 text-info">
              <FlaskConical className="h-8 w-8" />
            </div>
            <h1 className="text-xl font-bold">{t("family.fees.mockTitle")}</h1>
            <p className="mt-2 text-sm text-muted-foreground">{t("family.fees.mockBody")}</p>
            {(forLabel || amountParam > 0) && (
              <div className="mt-4 rounded-xl border bg-card px-4 py-3 text-start" data-testid="checkout-summary">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("family.fees.mockPaying")}</p>
                <div className="mt-1 flex items-baseline justify-between gap-3">
                  <p className="min-w-0 text-sm font-medium" dir="auto">
                    {forLabel ?? "—"}
                  </p>
                  {amountParam > 0 && <p className="shrink-0 text-xl font-bold ltr-nums">{f.money(amountParam)}</p>}
                </div>
              </div>
            )}
            <p className="mt-3 break-all rounded-lg bg-muted px-3 py-2 font-mono text-xs ltr-nums">{decodeURIComponent(String(params.ref))}</p>
            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
              <Button variant="outline" onClick={() => void confirm(false)} disabled={m.pending || !paymentId}>
                {t("family.fees.mockFail")}
              </Button>
              <Button onClick={() => void confirm(true)} loading={m.pending} disabled={!paymentId}>
                {t("family.fees.mockSucceed")}
              </Button>
            </div>
            <FormError message={m.error?.message} />
          </>
        )}
      </div>
    </div>
  );
}
