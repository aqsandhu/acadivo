"use client";
/** Download the PDF receipt of one fee payment (kept separate so the checkout screen stays light). */
import { useState } from "react";
import { Download } from "lucide-react";
import { downloadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Button } from "@/components/ui/button";

/** paymentId = FeePayment id. */
export function ReceiptButton({ paymentId, receiptNumber, compact }: { paymentId: string; receiptNumber: string; compact?: boolean }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await downloadFile(E.fee.receiptPdf(paymentId), `receipt-${receiptNumber}.pdf`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="inline-flex flex-col items-end">
      <Button size={compact ? "sm" : "default"} variant={compact ? "outline" : "default"} onClick={() => void go()} loading={busy} aria-label={`${t("family.fees.downloadReceipt")} ${receiptNumber}`}>
        <Download /> {compact ? t("family.fees.receipt") : t("family.fees.downloadReceipt")}
      </Button>
      {error && <span role="alert" className="mt-1 text-xs text-destructive">{error}</span>}
    </span>
  );
}

