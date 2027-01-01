"use client";
/**
 * Receipts as the cash office sees them: one table for the cashier's own receipts and the office's
 * daybook, one sheet per receipt with Print / PDF, and taking a wrong receipt back
 * (the cashier asks with a reason; the office does it at once).
 */
import { useState, type FormEvent } from "react";
import { Download, Printer, Undo2 } from "lucide-react";
import { api, downloadFile, type ApiError } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useMutation } from "@/lib/api/hooks";
import type { PageMeta, Rec } from "@/lib/api/types";
import { CASH, refreshCash } from "@/lib/hooks/cash";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { shown } from "@/lib/i18n/names";
import { usePeriodLabel, printReceipt } from "@/components/feature/school/CollectFee";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/dialog";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Field, FormError } from "@/components/ui/field";
import { EmptyState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { Line, ReversalBadge, ReversedBadge } from "./parts";
import type { CashReceipt, CashReversal, CashScope } from "./types";

/** Who looks at the receipt: the cashier asks to take it back, the office takes it back. */
export type ReceiptMode = "cashier" | "office";

export const isReversed = (r: Pick<CashReceipt, "status" | "reversal">) => r.status === "REVERSED" || r.reversal?.status === "APPROVED";
/** Fees, plans and canteen top-ups can be taken back here, once, and never an online payment's: nobody received it (the API says so too). */
export const canTakeBack = (r: CashReceipt) => r.source !== "LIBRARY_FINE" && !!r.receivedBy && r.status === "COMPLETED" && (!r.reversal || r.reversal.status === "REJECTED");

/**
 * What a receipt was for, in the reader's language. The API sends a fee as "Monthly tuition — Class 5 · 2026-12":
 * the fee's name is shown the way the fee screens show it and the month as a month. Anything else is shown as it is.
 */
export function useDetailText() {
  const { t, tx } = useI18n();
  const periodLabel = usePeriodLabel();
  return (r: { detail?: string | null; source?: string; kind?: string }): string => {
    const detail = String(r.detail ?? "").trim();
    if (!detail) return detail;
    // A plan bought from Acadivo: the API sends the tier ("STANDARD") or "Student AI".
    if (r.source === "PLAN_PAYMENT" || r.kind === "PLAN") {
      if (/^(FREE|BASIC|STANDARD|PREMIUM)$/.test(detail)) return tx(`enums.plan.${detail}`, detail);
      if (/^student ai$/i.test(detail)) return t("platformCash.kind.STUDENT_AI");
      return detail;
    }
    if (!(r.source === "FEE" || r.kind === "FEE")) return detail;
    const parts = detail.split(" · ");
    const last = parts.length > 1 ? parts[parts.length - 1]! : "";
    if (/^\d{4}-\d{2}$/.test(last)) return `${shown.fee(parts.slice(0, -1).join(" · "))} · ${periodLabel(last)}`;
    return shown.fee(detail);
  };
}

/** Print (fee receipts) and PDF (fee and plan receipts). */
export function useReceiptFiles() {
  const { t, locale } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const periodLabel = usePeriodLabel();
  const [busy, setBusy] = useState<"print" | "pdf" | null>(null);
  const hasPdf = (r: Pick<CashReceipt, "source">) => r.source === "FEE" || r.source === "PLAN_PAYMENT";
  const canPrint = (r: Pick<CashReceipt, "source">) => r.source === "FEE";
  const pdf = async (r: Pick<CashReceipt, "id" | "source" | "receiptNumber">) => {
    if (busy || !hasPdf(r)) return;
    setBusy("pdf");
    try {
      await downloadFile(r.source === "PLAN_PAYMENT" ? CASH.planReceiptPdf(r.id) : E.fee.receiptPdf(r.id), `receipt-${r.receiptNumber || r.id}.pdf`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const print = async (r: Pick<CashReceipt, "id" | "source">) => {
    if (busy || !canPrint(r)) return;
    setBusy("print");
    try {
      const { data } = await api.get<Rec>(E.fee.receipt(r.id));
      printReceipt(data ?? {}, {
        dir: locale === "ur" ? "rtl" : "ltr",
        labels: {
          title: t("school.fees.receipt"),
          no: t("school.fees.receiptNo"),
          date: t("school.fees.paidAt"),
          student: t("common.student"),
          cls: t("common.class"),
          fee: t("school.fees.feeName"),
          method: t("school.fees.method"),
          amount: t("school.fees.amountReceived"),
          balance: t("school.fees.balance"),
          by: t("school.fees.receivedBy"),
        },
        money: f.money,
        date: f.date,
        period: periodLabel,
      });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return { pdf, print, busy, hasPdf, canPrint };
}

export function ReceiptsTable({
  rows,
  loading,
  error,
  onRetry,
  meta,
  onPage,
  mode,
  scope,
  showReceiver,
  empty,
}: {
  rows: CashReceipt[] | undefined;
  loading?: boolean;
  error?: ApiError;
  onRetry?: () => void;
  meta?: PageMeta;
  onPage?: (p: number) => void;
  mode: ReceiptMode;
  scope: CashScope;
  showReceiver?: boolean;
  empty?: React.ReactNode;
}) {
  const { t, tx } = useI18n();
  const detailText = useDetailText();
  const f = useFormat();
  const [open, setOpen] = useState<CashReceipt | null>(null);
  return (
    <>
      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        onRetry={onRetry}
        meta={meta}
        onPage={onPage}
        rowKey={(r) => `${r.source}-${r.id}`}
        onRowClick={setOpen}
        empty={empty ?? <EmptyState area="marigold" title={t("cash.receipts.none")} description={t("cash.receipts.noneHint")} />}
        columns={[
          {
            key: "payer",
            header: scope === "platform" ? t("cash.receipts.payer") : t("common.student"),
            primary: true,
            cell: (r) => (
              <div className="min-w-0">
                <p className="truncate font-medium">{r.payer?.name || "—"}</p>
                <p className="text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">
                  <bdi className="ltr-nums">{r.payer?.uniqueId}</bdi>
                  {" · "}
                  <bdi>{detailText(r) || tx(`cash.source.${r.source}`, r.source)}</bdi>
                </p>
              </div>
            ),
          },
          { key: "receipt", header: t("school.fees.receipt"), mobileHidden: true, cell: (r) => <bdi dir="ltr" className="whitespace-nowrap font-mono text-[13px]">{r.receiptNumber || "—"}</bdi> },
          { key: "method", header: t("school.fees.method"), meta: true, cell: (r) => tx(`enums.payment.${r.method}`, r.method) },
          { key: "date", header: t("cash.receipts.when"), meta: true, nowrap: true, cell: (r) => f.dateTime(r.paidAt) },
          ...(showReceiver ? [{ key: "by", header: t("school.fees.receivedBy"), mobileHidden: true, nowrap: true, cell: (r: CashReceipt) => r.receivedBy?.name ?? t("cash.receipts.online") }] : []),
          {
            key: "amount",
            header: t("common.amount"),
            trailing: true,
            align: "end" as const,
            cell: (r) => (
              <span className="inline-flex flex-col items-end gap-0.5">
                <span className={isReversed(r) ? "num-block font-semibold text-muted-foreground line-through" : "num-block font-semibold"}>{f.money(r.amount)}</span>
                {isReversed(r) ? <ReversedBadge /> : r.reversal ? <ReversalBadge status={r.reversal.status} /> : null}
              </span>
            ),
          },
        ]}
      />
      {open && <ReceiptSheet receipt={open} mode={mode} scope={scope} onClose={() => setOpen(null)} />}
    </>
  );
}

/** One receipt: what was paid, Print / PDF, and the way to take it back. */
export function ReceiptSheet({ receipt: r, mode, scope, onClose }: { receipt: CashReceipt; mode: ReceiptMode; scope: CashScope; onClose: () => void }) {
  const { t, tx } = useI18n();
  const detailText = useDetailText();
  const f = useFormat();
  const files = useReceiptFiles();
  const [asking, setAsking] = useState(false);
  if (asking) return <TakeBackModal receipt={r} mode={mode} scope={scope} onClose={onClose} onBack={() => setAsking(false)} />;
  const reversed = isReversed(r);
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("school.fees.receipt")}
      description={<bdi dir="ltr">{r.receiptNumber}</bdi>}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.close")}
          </Button>
          {files.canPrint(r) && !reversed && (
            <Button variant="outline" loading={files.busy === "print"} onClick={() => void files.print(r)}>
              <Printer /> {t("school.fees.printReceipt")}
            </Button>
          )}
          {files.hasPdf(r) && !(reversed && r.source === "FEE") && (
            <Button loading={files.busy === "pdf"} onClick={() => void files.pdf(r)} data-testid="receipt-pdf">
              <Download /> {t("cash.receipts.pdf")}
            </Button>
          )}
        </>
      }
    >
      <div data-testid="receipt-sheet">
        <p className={reversed ? "num-block font-display text-3xl font-semibold text-muted-foreground line-through" : "num-block font-display text-3xl font-semibold"}>{f.money(r.amount)}</p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {reversed ? <ReversedBadge /> : r.reversal ? <ReversalBadge status={r.reversal.status} /> : null}
        </div>
        <div className="mt-3 divide-y text-[15px]">
          <Line label={scope === "platform" ? t("cash.receipts.payer") : t("common.student")} value={<bdi>{r.payer?.name}</bdi>} />
          <Line label={t("cash.receipts.id")} value={<bdi dir="ltr">{r.payer?.uniqueId}</bdi>} />
          <Line label={t("cash.receipts.kind")} value={tx(`cash.source.${r.source}`, r.source)} />
          {r.detail && <Line label={t("cash.receipts.for")} value={<bdi>{detailText(r)}</bdi>} />}
          <Line label={t("school.fees.method")} value={tx(`enums.payment.${r.method}`, r.method)} />
          <Line label={t("cash.receipts.when")} value={f.dateTime(r.paidAt)} />
          <Line label={t("school.fees.receivedBy")} value={r.receivedBy?.name ?? t("cash.receipts.online")} />
        </div>
        {r.reversal?.status === "PENDING" && <p className="mt-4 rounded-2xl border border-warning/40 bg-warning/[.1] px-4 py-3 text-sm">{mode === "cashier" ? t("cash.reversal.pendingCashier") : t("cash.reversal.pendingOffice")}</p>}
        {reversed && <p className="mt-4 rounded-2xl border border-destructive/25 bg-destructive/[.07] px-4 py-3 text-sm">{r.source === "CANTEEN_TOPUP" ? t("cash.reversal.reversedHintCanteen") : t("cash.reversal.reversedHint")}</p>}
        {canTakeBack(r) && (
          <div className="mt-5 border-t pt-4">
            {r.reversal?.status === "REJECTED" && <p className="mb-2 text-sm text-muted-foreground">{t("cash.reversal.wasRejected")}</p>}
            <Button variant="outline" className="text-[hsl(var(--destructive-ink))]" onClick={() => setAsking(true)} data-testid="take-back">
              <Undo2 /> {mode === "cashier" ? t("cash.reversal.ask") : t("cash.reversal.takeBack")}
            </Button>
            <p className="mt-2 text-[13px] text-muted-foreground">{mode === "cashier" ? t("cash.reversal.askHint") : r.source === "CANTEEN_TOPUP" ? t("cash.reversal.takeBackHintCanteen") : t("cash.reversal.takeBackHint")}</p>
          </div>
        )}
      </div>
    </Modal>
  );
}

/**
 * The reason, then: a cashier's request goes to the office; the office's own take-back happens at once.
 * `payment` may be any payment with an id, a receipt number and an amount (the fees page uses it too).
 */
export function TakeBackModal({
  receipt: r,
  mode,
  scope = "school",
  onClose,
  onBack,
}: {
  receipt: Pick<CashReceipt, "id" | "receiptNumber" | "amount"> & { source?: CashReceipt["source"]; payer?: { name: string } };
  mode: ReceiptMode;
  scope?: CashScope;
  onClose: () => void;
  onBack?: () => void;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [done, setDone] = useState<CashReversal | null>(null);
  const canteen = r.source === "CANTEEN_TOPUP";
  const short = reason.trim().length < 5;
  const m = useMutation(() => api.post<CashReversal>(CASH.reversals, { paymentId: r.id, reason: reason.trim() }), {
    onSuccess: ({ data }) => {
      refreshCash();
      setDone(data ?? ({ status: mode === "office" ? "APPROVED" : "PENDING" } as CashReversal));
    },
  });
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    setTouched(true);
    if (!short && !m.pending) void m.run();
  };
  if (done)
    return (
      <Modal open onOpenChange={(o) => !o && onClose()} title={mode === "cashier" ? t("cash.reversal.sentTitle") : t("cash.reversal.doneTitle")} footer={<Button onClick={onClose}>{t("school.fees.done")}</Button>}>
        <div role="status" className="flex flex-col items-center text-center" data-testid="take-back-done">
          <DrawnTick size={64} />
          <p className="mt-3 font-display text-lg font-semibold leading-snug">{done.status === "PENDING" ? t("cash.reversal.sentLine") : t("cash.reversal.doneLine", { amount: f.money(r.amount) })}</p>
          <p className="mt-1 text-sm text-muted-foreground">{done.status === "PENDING" ? t("cash.reversal.sentHint") : scope === "platform" ? t("cash.reversal.doneHintPlan") : canteen ? t("cash.reversal.doneHintCanteen") : t("cash.reversal.doneHint")}</p>
        </div>
      </Modal>
    );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={mode === "cashier" ? t("cash.reversal.ask") : t("cash.reversal.takeBack")}
      description={
        <>
          {r.receiptNumber ? <bdi dir="ltr">{r.receiptNumber}</bdi> : canteen ? t("cash.source.CANTEEN_TOPUP") : null} · {f.money(r.amount)}
          {r.payer?.name ? <> · {r.payer.name}</> : null}
        </>
      }
      footer={
        <>
          <Button variant="outline" onClick={onBack ?? onClose}>
            {onBack ? t("common.back") : t("common.cancel")}
          </Button>
          <Button variant={mode === "office" ? "destructive" : "default"} loading={m.pending} onClick={() => submit()} data-testid="take-back-submit">
            <Undo2 /> {mode === "cashier" ? t("cash.reversal.send") : t("cash.reversal.takeBack")}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" data-testid="take-back-form">
        <FormError message={m.error?.message} />
        <p className="rounded-2xl bg-muted/60 px-4 py-3 text-sm text-muted-foreground">{canteen ? t(mode === "cashier" ? "cash.reversal.askExplainCanteen" : "cash.reversal.takeBackExplainCanteen") : mode === "cashier" ? t("cash.reversal.askExplain") : scope === "platform" ? t("cash.reversal.takeBackExplainPlan") : t("cash.reversal.takeBackExplain")}</p>
        <Field label={t("cash.reversal.reason")} hint={t("cash.reversal.reasonHint")} error={touched && short ? t("cash.reversal.needReason") : m.fieldErrors.reason}>
          <Textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} data-testid="take-back-reason" />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
