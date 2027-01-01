"use client";
/** Small pieces every cash screen shares: status badges, the difference in plain words, one drawer's sheet. */
import { useState, type ReactNode } from "react";
import { ArrowDownLeft, ArrowUpRight, FileDown } from "lucide-react";
import { downloadFile } from "@/lib/api/client";
import { useApi } from "@/lib/api/hooks";
import { CASH, differenceKind } from "@/lib/hooks/cash";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { AsyncBlock } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";
import type { CashEntry, CashSession, ReversalStatus, SessionStatus } from "./types";

const SESSION_TONE: Record<SessionStatus, Tone> = { OPEN: "info", CLOSED: "warning", CONFIRMED: "success" };

export function SessionBadge({ status }: { status: SessionStatus }) {
  const { tx } = useI18n();
  return <Badge tone={SESSION_TONE[status] ?? "neutral"}>{tx(`cash.status.${status}`, status)}</Badge>;
}

const REVERSAL_TONE: Record<ReversalStatus, Tone> = { PENDING: "warning", APPROVED: "danger", REJECTED: "neutral" };

/** State of a take-back request on a receipt. */
export function ReversalBadge({ status }: { status: ReversalStatus }) {
  const { tx } = useI18n();
  return <Badge tone={REVERSAL_TONE[status] ?? "neutral"}>{tx(`cash.reversal.state.${status}`, status)}</Badge>;
}

/** A receipt that was taken back. */
export function ReversedBadge() {
  const { t } = useI18n();
  return <Badge tone="danger">{t("cash.reversal.reversed")}</Badge>;
}

/** Hook: the difference of a count in plain words and its colour. */
export function useDifferenceWords() {
  const { t } = useI18n();
  const f = useFormat();
  return (difference: number | null | undefined) => {
    const kind = differenceKind(difference);
    const amount = f.money(Math.abs(Number(difference) || 0));
    return {
      kind,
      text: kind === "exact" ? t("cash.diff.exact") : kind === "short" ? t("cash.diff.short", { amount }) : t("cash.diff.over", { amount }),
      cls: kind === "exact" ? "text-[hsl(var(--success-ink))]" : kind === "short" ? "text-[hsl(var(--destructive-ink))]" : "text-[hsl(var(--warning-ink))]",
      box: kind === "exact" ? "border-success/30 bg-success/[.08]" : kind === "short" ? "border-destructive/30 bg-destructive/[.07]" : "border-warning/40 bg-warning/[.1]",
    };
  };
}

/** "Exact: the count matches" / "Rs 500 short" / "Rs 500 more than expected". */
export function DifferenceNote({ difference, className, boxed }: { difference: number | null | undefined; className?: string; boxed?: boolean }) {
  const words = useDifferenceWords()(difference);
  return (
    <p data-testid="difference" data-kind={words.kind} className={cn("font-semibold", words.cls, boxed && cn("rounded-2xl border px-4 py-3", words.box), className)}>
      {words.text}
    </p>
  );
}

/** One line of a label and an amount; `strong` for the line that matters. */
export function Line({ label, value, strong, sign, className }: { label: ReactNode; value: ReactNode; strong?: boolean; sign?: "+" | "−"; className?: string }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3 py-2", strong && "border-t pt-3 font-display text-lg font-semibold", className)}>
      <span className={cn("min-w-0", !strong && "text-muted-foreground")}>{label}</span>
      <span className="num-block shrink-0 font-semibold">
        {sign && <span className="me-1 text-muted-foreground">{sign}</span>}
        {value}
      </span>
    </div>
  );
}

/** float + in − out = expected, then the count, the difference and what the office received. */
export function SessionFigures({ s }: { s: CashSession }) {
  const { t } = useI18n();
  const f = useFormat();
  return (
    <div className="text-[15px]">
      <Line label={t("cash.drawer.float")} value={f.money(s.openingFloat)} />
      <Line label={t("cash.drawer.cashIn")} value={f.money(s.cashIn)} sign="+" />
      <Line label={t("cash.drawer.cashOut")} value={f.money(s.cashOut)} sign="−" />
      <Line strong label={s.status === "OPEN" ? t("cash.drawer.expectedNow") : t("cash.drawer.expected")} value={f.money(s.expected)} />
      {s.counted != null && <Line label={t("cash.drawer.counted")} value={f.money(s.counted)} />}
      {s.counted != null && <DifferenceNote difference={s.difference} boxed className="mt-2 text-sm" />}
      {s.closingNote && <p className="mt-2 rounded-2xl bg-muted/60 px-4 py-2.5 text-sm">{t("cash.drawer.noteWas", { note: s.closingNote })}</p>}
      {s.status === "CONFIRMED" && (
        <div className="mt-3 rounded-2xl border border-success/30 bg-success/[.08] px-4 py-3 text-sm">
          <p className="font-semibold text-[hsl(var(--success-ink))]">{t("cash.drawer.officeReceived", { amount: f.money(s.receivedAmount ?? s.counted ?? 0) })}</p>
          <p className="text-muted-foreground">{t("cash.drawer.confirmedBy", { name: s.confirmedBy?.name ?? "—", when: f.dateTime(s.confirmedAt) })}</p>
          {s.confirmNote && <p className="mt-1">{s.confirmNote}</p>}
        </div>
      )}
    </div>
  );
}

/** One movement of cash: in (green arrow) or out (red arrow). */
export function EntryRow({ e, showCashier }: { e: CashEntry; showCashier?: boolean }) {
  const { tx } = useI18n();
  const f = useFormat();
  const inn = e.direction === "IN";
  // Each word once: a cash payment without an own number carries its receipt number as the reference.
  const sub = [...new Set([e.partyName, e.description, e.reference, e.voucherNumber, showCashier ? e.cashier?.name : null].filter(Boolean))];
  return (
    <li className="flex items-center gap-3 px-4 py-3" data-testid="cash-entry">
      <span aria-hidden className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full", inn ? "bg-success/10 text-[hsl(var(--success-ink))]" : "bg-destructive/10 text-[hsl(var(--destructive-ink))]")}>
        {inn ? <ArrowDownLeft className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium leading-snug">{tx(`cash.source.${e.source}`, e.source)}</span>
        <span className="block text-[13px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">
          {f.time(e.createdAt)}
          {sub.map((x, i) => (
            <span key={i}>
              {" · "}
              <bdi>{x}</bdi>
            </span>
          ))}
        </span>
      </span>
      <span className={cn("num-block shrink-0 font-semibold", inn ? "text-[hsl(var(--success-ink))]" : "text-[hsl(var(--destructive-ink))]")}>
        {inn ? "+" : "−"} {f.money(e.amount)}
      </span>
    </li>
  );
}

/** Button that downloads a drawer's closing slip. */
export function SlipButton({ session, variant = "outline", size }: { session: Pick<CashSession, "id" | "number">; variant?: "outline" | "default" | "soft"; size?: "sm" | "default" }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const get = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await downloadFile(CASH.sessionPdf(session.id), `${session.number || "cash-drawer"}.pdf`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button variant={variant} size={size} loading={busy} onClick={() => void get()} data-testid="slip-pdf">
      <FileDown /> {t("cash.drawer.slip")}
    </Button>
  );
}

/** Everything about one drawer day: the sums, every movement, the slip. */
export function SessionSheet({ id, onClose, footer }: { id: string; onClose: () => void; footer?: (s: CashSession) => ReactNode }) {
  const { t } = useI18n();
  const f = useFormat();
  const q = useApi<CashSession>(CASH.session(id));
  const s = q.data;
  return (
    <Modal
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={s ? <bdi dir="ltr">{s.number}</bdi> : t("cash.drawer.title")}
      description={s ? `${s.cashier?.name ?? ""} · ${f.dateTime(s.openedAt)}${s.closedAt ? ` → ${f.time(s.closedAt)}` : ""}` : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.close")}
          </Button>
          {s && s.status !== "OPEN" && <SlipButton session={s} variant={footer ? "outline" : "default"} />}
          {s && footer?.(s)}
        </>
      }
    >
      <AsyncBlock state={q}>
        {(d) => (
          <div className="space-y-5" data-testid="session-sheet">
            <div className="flex items-center gap-2">
              <SessionBadge status={d.status} />
            </div>
            <SessionFigures s={d} />
            {(d.entries?.length ?? 0) > 0 && (
              <div>
                <h3 className="mb-1 text-sm font-semibold text-muted-foreground">{t("cash.drawer.movements", { n: d.entries!.length })}</h3>
                <ul className="divide-y rounded-2xl border">
                  {d.entries!.map((e) => (
                    <EntryRow key={e.id} e={e} />
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </AsyncBlock>
    </Modal>
  );
}
