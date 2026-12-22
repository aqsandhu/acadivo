"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { CheckCircle2, FlaskConical, XCircle } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useMutation } from "@/lib/api/hooks";
import { useAuth } from "@/lib/auth/AuthProvider";
import { homeFor } from "@/lib/auth/roles";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/field";
import { ReceiptButton } from "@/components/learner/ReceiptButton";

/** The built-in test payment gateway's checkout screen (no real money moves). */
export default function MockCheckout() {
  const { t } = useI18n();
  const { user } = useAuth();
  const params = useParams<{ ref: string }>();
  const paymentId = useSearchParams().get("ref") ?? "";
  const [done, setDone] = useState<"ok" | "failed" | null>(null);
  const [receiptNo, setReceiptNo] = useState<string | null>(null);
  const m = useMutation((success: boolean) => api.post<{ payment?: { receiptNumber?: string | null } }>(E.fee.confirmOnline(paymentId), { success }), {
    onSuccess: (_r) => {
      invalidate("/student", "/parent", "/fee");
    },
  });
  const confirm = async (success: boolean) => {
    const r = await m.run(success);
    if (r) {
      setReceiptNo(r.data?.payment?.receiptNumber ?? null);
      setDone(success ? "ok" : "failed");
    }
  };
  const back = user ? `${homeFor(user.role)}/fees` : "/";

  return (
    <div className="page-container flex justify-center">
      <div className="surface w-full max-w-md p-6 text-center">
        {done ? (
          <>
            <div className={`mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl ${done === "ok" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`}>
              {done === "ok" ? <CheckCircle2 className="h-8 w-8" /> : <XCircle className="h-8 w-8" />}
            </div>
            <p className="text-lg font-semibold" role="status">
              {done === "ok" ? t("family.fees.paidOk") : t("family.fees.failedOk")}
            </p>
            {done === "ok" && receiptNo && <p className="mt-1 text-sm text-muted-foreground ltr-nums">{t("family.fees.receiptNo", { no: receiptNo })}</p>}
            <div className="mt-6 flex flex-col items-stretch gap-2 sm:flex-row sm:justify-center">
              {done === "ok" && <ReceiptButton paymentId={paymentId} receiptNumber={receiptNo ?? paymentId} />}
              <Button asChild variant={done === "ok" ? "outline" : "default"}>
                <Link href={back}>{t("family.fees.backToFees")}</Link>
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
