"use client";

/**
 * Parts every screen of Acadivo's cash desk shares: who a payment is from, its state, the receipt
 * (on screen, printed, as PDF) and asking to take a payment back.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Building2, Download, Printer, Sparkles, Undo2 } from "lucide-react";
import { api, downloadFile } from "@/lib/api/client";
import { invalidate, useMutation } from "@/lib/api/hooks";
import { PC, canAskReversal, type PaymentStatus, type PlanPayment, type Reversal, type ReversalStatus } from "@/lib/hooks/platformCash";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";

export const STATUS_TONE: Record<PaymentStatus, Tone> = { COMPLETED: "success", PENDING: "warning", FAILED: "danger", REVERSED: "danger" };
export const REVERSAL_TONE: Record<ReversalStatus, Tone> = { PENDING: "warning", APPROVED: "danger", REJECTED: "neutral" };

/** Who paid: the school, or the student with their school under the name. */
export const payerName = (p: Pick<PlanPayment, "kind" | "school" | "student">) => (p.kind === "STUDENT_AI" && p.student ? p.student.name : (p.school?.name ?? "")) || "—";

/** The icon of what was bought: a school's plan (marigold) or a student's AI plan (violet). */
export function KindIcon({ kind, size = 40 }: { kind: string; size?: number }) {
  return (
    <AreaIcon area={kind === "STUDENT_AI" ? "violet" : "marigold"} size={size}>
      {kind === "STUDENT_AI" ? <Sparkles /> : <Building2 />}
    </AreaIcon>
  );
}

const TIER_EN: Record<string, string> = { FREE: "free", BASIC: "basic", STANDARD: "standard", PREMIUM: "premium" };

/**
 * A plan's name for the screen: a plan still called by its tier ("Standard") is shown in the
 * reader's language; a plan the super admin renamed keeps its own name.
 */
export function usePlanName() {
  const { tx } = useI18n();
  return (name: string | null | undefined, tier: string | null | undefined): string => {
    const n = (name ?? "").trim();
    const known = tier ? tx(`enums.plan.${tier}`, tier) : "";
    if (!n) return known;
    return tier && TIER_EN[tier] === n.toLowerCase() ? known : n;
  };
}

/** For how long: "3 months" / "3 ماہ" from `sold`; older payments only have the API's English `period` text. */
export function useSoldLabel() {
  const { t } = useI18n();
  return (p: Pick<PlanPayment, "period"> & { sold?: PlanPayment["sold"] }): string => {
    const n = Number(p.sold?.count);
    if (p.sold && Number.isFinite(n) && n > 0) return p.sold.unit === "YEAR" ? t("platformCash.receive.yearsN", { n }) : t("platformCash.receive.monthsN", { n });
    return p.period ?? "";
  };
}

/** What was bought, in one line: "Standard · 3 months". */
export function usePlanLine() {
  const { t } = useI18n();
  const planName = usePlanName();
  const sold = useSoldLabel();
  return (p: Pick<PlanPayment, "kind" | "tier" | "planName" | "period"> & { sold?: PlanPayment["sold"] }) => {
    const what = p.kind === "STUDENT_AI" ? t("platformCash.kind.STUDENT_AI") : planName(p.planName, p.tier) || t("platformCash.kind.INSTITUTION");
    return [what, sold(p)].filter(Boolean).join(" · ");
  };
}

/** The state of a payment; a payment taken back is struck through wherever its amount is shown. */
export function PaymentStatusBadge({ payment }: { payment: Pick<PlanPayment, "status" | "reversal"> }) {
  const { tx } = useI18n();
  if (payment.status === "COMPLETED" && payment.reversal && payment.reversal.status !== "APPROVED")
    return <Badge tone={REVERSAL_TONE[payment.reversal.status]}>{tx(`platformCash.reversal.short.${payment.reversal.status}`)}</Badge>;
  return (
    <Badge tone={STATUS_TONE[payment.status] ?? "neutral"} data-testid={payment.status === "REVERSED" ? "badge-reversed" : undefined}>
      {tx(`platformCash.status.${payment.status}`, String(payment.status))}
    </Badge>
  );
}

const esc = (v: unknown) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export interface ReceiptRow {
  label: string;
  value: string;
  strong?: boolean;
}

/** The receipt as a small page for the printer (A5), built from rows already worded for the reader. */
export function receiptHtml(o: { dir: "ltr" | "rtl"; title: string; number: string; rows: ReceiptRow[]; footLeft: string; reversed?: string }): string {
  const row = (r: ReceiptRow) => (r.value ? `<tr><th>${esc(r.label)}</th><td${r.strong ? ' class="big"' : ""}><bdi>${esc(r.value)}</bdi></td></tr>` : "");
  return `<!doctype html><html dir="${o.dir}"><head><meta charset="utf-8"><title>${esc(o.number)}</title><style>
  @page{size:A5;margin:14mm}body{font-family:"Noto Nastaliq Urdu",Figtree,system-ui,sans-serif;color:#10231f;line-height:${o.dir === "rtl" ? 2 : 1.5}}
  h1{font-size:22px;margin:0;letter-spacing:.01em}h2{font-size:15px;margin:14px 0 6px}p{margin:2px 0;font-size:12px;color:#44534f}
  table{width:100%;border-collapse:collapse;margin-top:8px;font-size:13.5px}th{text-align:start;font-weight:500;color:#44534f;padding:6px 0;width:42%}td{padding:6px 0;text-align:end;font-weight:600}
  tr{border-bottom:1px solid #dfe7e3}.big{font-size:18px}.foot{margin-top:28px;display:flex;justify-content:space-between;font-size:12px;color:#44534f}
  .void{margin-top:12px;border:2px solid #b3261e;color:#b3261e;padding:6px 10px;font-weight:700;display:inline-block}
  </style></head><body>
  <h1><bdi>Acadivo</bdi></h1>
  <h2>${esc(o.title)}</h2>
  ${o.reversed ? `<div class="void">${esc(o.reversed)}</div>` : ""}
  <table>${o.rows.map(row).join("")}</table>
  <div class="foot"><span>${esc(o.footLeft)}</span><span>____________________</span></div>
  </body></html>`;
}

/** Print in a hidden frame: no pop-up, no new tab. */
export function printHtml(html: string) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;inset-inline-end:0;bottom:0;width:0;height:0;border:0";
  frame.srcdoc = html;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } finally {
      setTimeout(() => frame.remove(), 60_000);
    }
  };
  document.body.appendChild(frame);
}

/** The lines of a receipt, in the order people read them out. `until` = the day the plan now runs to. */
export function useReceiptRows() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const planLine = usePlanLine();
  return (p: PlanPayment, until?: string | null): ReceiptRow[] => [
    { label: t("platformCash.receipt.number"), value: p.receiptNumber ?? "" },
    { label: t("platformCash.receipt.date"), value: f.dateTime(p.paidAt) },
    { label: t("platformCash.receipt.from"), value: p.kind === "STUDENT_AI" && p.student ? `${p.student.name} (${p.student.uniqueId})` : (p.school?.name ?? "") },
    { label: t("platformCash.receipt.school"), value: p.kind === "STUDENT_AI" ? (p.school?.name ?? "") : (p.school?.code ?? "") },
    { label: t("platformCash.receipt.for"), value: planLine(p) },
    { label: t("platformCash.receipt.until"), value: until ? f.date(until) : "" },
    { label: t("platformCash.receipt.method"), value: tx(`enums.payment.${p.method}`, p.method) },
    { label: t("platformCash.receipt.reference"), value: p.reference && p.reference !== p.receiptNumber ? p.reference : "" },
    { label: t("platformCash.receipt.amount"), value: f.money(p.amount), strong: true },
    { label: t("platformCash.receipt.note"), value: p.note ?? "" },
  ];
}

/** "Print receipt" and "Download PDF" as two big tiles; each guards against a second click while busy. */
export function ReceiptActions({ payment, until, className }: { payment: PlanPayment; until?: string | null; className?: string }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const rows = useReceiptRows();
  const [busy, setBusy] = useState(false);
  const print = () =>
    printHtml(
      receiptHtml({
        dir: locale === "ur" ? "rtl" : "ltr",
        title: t("platformCash.receipt.title"),
        number: payment.receiptNumber ?? payment.id,
        rows: rows(payment, until),
        footLeft: `${t("platformCash.receipt.receivedBy")}: ${payment.recordedBy?.name ?? ""}`,
        reversed: payment.status === "REVERSED" ? t("platformCash.receipt.reversedMark") : undefined,
      })
    );
  const pdf = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await downloadFile(PC.receiptPdf(payment.id), `receipt-${payment.receiptNumber || payment.id}.pdf`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const tile =
    "flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl border bg-card px-2 py-3 text-center text-[13px] font-semibold transition hover:border-primary/40 hover:bg-primary/[.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] disabled:opacity-60 [&_svg]:h-5 [&_svg]:w-5 [&_svg]:text-[hsl(var(--primary-ink))]";
  return (
    <div className={cn("grid grid-cols-2 gap-2.5", className)}>
      <button type="button" className={tile} onClick={print} data-testid="receipt-print">
        <Printer aria-hidden /> {t("platformCash.receipt.print")}
      </button>
      <button type="button" className={tile} onClick={() => void pdf()} disabled={busy} aria-busy={busy || undefined} data-testid="receipt-pdf">
        <Download aria-hidden /> {t("platformCash.receipt.pdf")}
      </button>
    </div>
  );
}

/** One payment, opened from a list: every line of its receipt, its state, print / PDF and "take back". */
export function ReceiptModal({
  payment,
  onClose,
  onTakeBack,
  takeBackLabel,
  footerExtra,
}: {
  payment: PlanPayment;
  onClose: () => void;
  /** Shown only for a payment that can still be taken back. */
  onTakeBack?: (p: PlanPayment) => void;
  takeBackLabel?: ReactNode;
  footerExtra?: ReactNode;
}) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const rows = useReceiptRows();
  const rev = payment.reversal;
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("platformCash.receipt.title")}
      description={payment.receiptNumber ? <bdi className="ltr-nums font-mono">{payment.receiptNumber}</bdi> : undefined}
      footer={
        <>
          {footerExtra}
          <Button variant="outline" onClick={onClose}>
            {t("common.close")}
          </Button>
        </>
      }
    >
      <div className="space-y-4" data-testid="receipt-sheet">
        <div className="flex items-center gap-3">
          <KindIcon kind={payment.kind} size={46} />
          <div className="min-w-0 flex-1">
            <p className="font-display text-lg font-semibold leading-snug [overflow-wrap:anywhere]">{payerName(payment)}</p>
            <PaymentStatusBadge payment={payment} />
          </div>
          <p className={cn("num-block shrink-0 font-display text-2xl font-semibold", payment.status === "REVERSED" && "text-muted-foreground line-through")}>{f.money(payment.amount)}</p>
        </div>
        {payment.status === "REVERSED" && <p className="rounded-2xl bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-[hsl(var(--destructive-ink))]">{t("platformCash.receipt.reversedBody")}</p>}
        {rev && payment.status !== "REVERSED" && (
          <p className={cn("rounded-2xl px-3.5 py-2.5 text-sm", rev.status === "PENDING" ? "bg-warning/10" : "bg-muted/60")} data-testid="reversal-state">
            {tx(`platformCash.reversal.long.${rev.status}`)}
          </p>
        )}
        <dl className="divide-y rounded-2xl border text-sm">
          {rows(payment)
            .filter((r) => r.value && !r.strong)
            .map((r) => (
              <div key={r.label} className="flex items-baseline justify-between gap-4 px-3.5 py-2.5">
                <dt className="shrink-0 text-muted-foreground">{r.label}</dt>
                <dd className="min-w-0 text-end font-medium [overflow-wrap:anywhere]">
                  <bdi>{r.value}</bdi>
                </dd>
              </div>
            ))}
          {payment.recordedBy && (
            <div className="flex items-baseline justify-between gap-4 px-3.5 py-2.5">
              <dt className="shrink-0 text-muted-foreground">{t("platformCash.receipt.receivedBy")}</dt>
              <dd className="min-w-0 text-end font-medium">{payment.recordedBy.name}</dd>
            </div>
          )}
        </dl>
        <ReceiptActions payment={payment} />
        {onTakeBack && canAskReversal(payment) && (
          <div className="border-t pt-3">
            <Button variant="ghost" className="text-[hsl(var(--destructive-ink))] hover:bg-destructive/10 hover:text-[hsl(var(--destructive-ink))]" onClick={() => onTakeBack(payment)} data-testid="take-back">
              <Undo2 /> {takeBackLabel ?? t("platformCash.reversal.ask")}
            </Button>
            <p className="mt-1 px-1 text-xs leading-snug text-muted-foreground">{t("platformCash.reversal.askHint")}</p>
          </div>
        )}
      </div>
    </Modal>
  );
}

/**
 * A wrong receipt is never deleted. The super cashier ASKS for it to be taken back (`mode="ask"`,
 * a super admin decides); a super admin takes it back at once (`mode="now"`). Both give the reason.
 */
export function TakeBackModal({ payment, mode, onClose, onDone, also = [] }: { payment: Pick<PlanPayment, "id" | "amount" | "receiptNumber" | "kind" | "school" | "student">; mode: "ask" | "now"; onClose: () => void; onDone?: (r: Reversal | undefined) => void; /** More cached lists to refresh. */ also?: string[] }) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const [reason, setReason] = useState("");
  /** Counts presses of the button: a new press shows the "reason needed" line again after an edit hid it. */
  const [tries, setTries] = useState(0);
  const touched = tries > 0;
  const short = reason.trim().length < 5;
  const m = useMutation(() => api.post<Reversal>(PC.reversals, { paymentId: payment.id, reason: reason.trim() }), {
    onSuccess: (r) => {
      toast.success(mode === "ask" ? t("platformCash.reversal.asked") : t("platformCash.reversal.doneNow"));
      invalidate(PC.payments, PC.reversals, PC.dashboard, PC.summary, PC.schools, PC.session, ...also);
      onDone?.(r.data);
      onClose();
    },
  });
  useEffect(() => {
    document.getElementById("take-back-reason")?.focus();
  }, []);
  const submit = () => {
    setTries((n) => n + 1);
    if (!short && !m.pending) void m.run();
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={mode === "ask" ? t("platformCash.reversal.askTitle") : t("platformCash.reversal.nowTitle")}
      description={mode === "ask" ? t("platformCash.reversal.askBody") : t("platformCash.reversal.nowBody")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("platformCash.reversal.keep")}
          </Button>
          <Button variant="destructive" loading={m.pending} onClick={submit} data-testid="take-back-submit">
            <Undo2 /> {mode === "ask" ? t("platformCash.reversal.send") : t("platformCash.reversal.takeBackNow")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={m.error?.message} />
        <div className="flex items-center gap-3 rounded-2xl bg-muted/60 px-3.5 py-3">
          <KindIcon kind={payment.kind} />
          <div className="min-w-0 flex-1">
            <p className="font-medium leading-snug [overflow-wrap:anywhere]">{payerName(payment)}</p>
            {payment.receiptNumber && <bdi className="ltr-nums block font-mono text-xs text-muted-foreground">{payment.receiptNumber}</bdi>}
          </div>
          <p className="num-block shrink-0 font-display text-lg font-semibold">{f.money(payment.amount)}</p>
        </div>
        <Field key={tries} id="take-back-reason" label={t("platformCash.reversal.reason")} hint={t("platformCash.reversal.reasonHint")} error={touched && short ? t("platformCash.reversal.reasonNeeded") : m.fieldErrors.reason}>
          <Textarea rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
