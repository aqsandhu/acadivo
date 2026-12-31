"use client";

/**
 * Taking a fee at the desk, the job the office does most:
 * find the student → see what is due → the amount is already filled in → choose how they paid →
 * a receipt sheet with Print, Download and Share, and "Next payment" for the next person in line.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Check, ChevronDown, ChevronRight, Download, HandCoins, Printer, Receipt, Share2 } from "lucide-react";
import { api, downloadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn, compact, dateInputToISO, todayISODate } from "@/lib/utils";
import { monthLabel } from "@/components/charts/charts";
import { shortClassLabel } from "@/components/feature/ClassSectionPicker";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { Modal } from "@/components/ui/dialog";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { NeedFirst } from "@/components/feature/school/SchoolSetup";
import { useToast } from "@/components/ui/toaster";
import { shown } from "@/lib/i18n/names";
import { DateField } from "@/components/ui/date-field";

export const METHODS = ["CASH", "BANK_TRANSFER", "JAZZCASH", "EASYPAYSA", "CHEQUE", "CARD"];

/** One unpaid bill of a student. */
export interface Due {
  id: string;
  name: string;
  period?: string;
  dueDate?: string;
  balance: number;
}

export interface Payer {
  key: string;
  name: string;
  uniqueId: string;
  classLabel: string;
  dues: Due[];
  /** True when the search found bills for this student and none is open. */
  allPaid?: boolean;
}

/** "2026-12" → "Dec 2026"; anything else stays as written. */
export function usePeriodLabel() {
  const { locale, t } = useI18n();
  return (period?: unknown) => {
    const p = String(period ?? "");
    // A library bill carries the loan's internal number: it says nothing to a reader.
    if (p === "ONE_TIME" || /^LIB-/.test(p)) return t("school.fees.periodOneTime");
    return /^\d{4}-\d{2}$/.test(p) ? monthLabel(p, locale) : p;
  };
}

const dueOfRecord = (r: Rec): Due => ({ id: String(r.id), name: pickStr(r, "feeStructure.name"), period: r.period ? String(r.period) : undefined, dueDate: r.dueDate ? String(r.dueDate) : undefined, balance: pickNum(r, "balance") });

export function payerOfRecord(r: Rec): Payer {
  return {
    key: String(r.studentId ?? r.student?.userId ?? r.id),
    name: fullName(r.student?.user as Rec),
    uniqueId: pickStr(r, "student.user.uniqueId"),
    classLabel: shortClassLabel(pickStr(r, "student.class.name"), pickStr(r, "student.section.name") || undefined),
    dues: [dueOfRecord(r)],
  };
}

/** The "Collect fee" tab. */
export function CollectFee({ initialQuery = "" }: { initialQuery?: string }) {
  const { t, locale } = useI18n();
  const setupData = useApi<Rec>(E.schoolAdmin.dashboard).data;
  const f = useFormat();
  const [search, setSearch] = useState(initialQuery);
  const [sheet, setSheet] = useState<Payer | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const term = search.trim();
  const searching = term.length >= 2;
  const owing = useApi<unknown>(searching ? null : E.fee.defaulters, { page: 1, limit: 50 });
  const found = useApi<unknown>(searching ? E.fee.records : null, { page: 1, limit: 50, search: term });
  const q = searching ? found : owing;

  const payers = useMemo<Payer[]>(() => {
    if (!searching)
      return asList<Rec>(owing.data, "defaulters").map((r) => ({
        key: String(r.studentId ?? r.id),
        name: String(r.name ?? fullName(r.student as Rec)),
        uniqueId: String(r.uniqueId ?? ""),
        classLabel: shortClassLabel(pickStr(r, "class.name"), pickStr(r, "section.name") || undefined, locale),
        dues: asList<Rec>(r.fees).map((x) => ({ id: String(x.feeRecordId ?? x.id), name: String(x.name ?? ""), period: x.period ? String(x.period) : undefined, dueDate: x.dueDate ? String(x.dueDate) : undefined, balance: pickNum(x, "balance") })),
      }));
    const map = new Map<string, Payer>();
    for (const r of asList<Rec>(found.data, "records")) {
      const p = payerOfRecord(r);
      const open = pickNum(r, "balance") > 0 && r.status !== "WAIVED";
      const cur = map.get(p.key) ?? { ...p, dues: [] };
      if (open) cur.dues.push(p.dues[0]!);
      map.set(p.key, cur);
    }
    return Array.from(map.values())
      .map((p) => ({ ...p, allPaid: p.dues.length === 0 }))
      .sort((a, b) => Number(a.allPaid) - Number(b.allPaid));
  }, [searching, owing.data, found.data, locale]);

  const meta = (owing.meta ?? {}) as unknown as Rec;
  const focusSearch = () => box.current?.querySelector("input")?.focus();

  return (
    <div data-testid="collect-fee">
      <div ref={box} className="surface mb-4 p-4 sm:p-5">
        <p className="mb-2 font-display text-[17px] font-semibold">{t("school.fees.collectWho")}</p>
        <SearchInput value={search} onChange={setSearch} placeholder={t("school.fees.searchStudent")} className="w-full sm:max-w-none [&_input]:h-12 [&_input]:text-base" />
      </div>
      <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">
        {searching ? t("school.fees.collectResults") : pickNum(meta, "total") > 0 ? t("school.fees.collectOwing", { n: pickNum(meta, "total"), amount: f.money(pickNum(meta, "totalOutstanding")) }) : t("school.fees.collectOwingTitle")}
      </h2>
      {q.loading && !q.data ? (
        <div className="surface p-2">
          <ListSkeleton rows={5} />
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : payers.length === 0 ? (
        <div className="surface">
          {searching ? (
            <EmptyState illustration="search" title={t("school.fees.collectNoMatch", { q: term })} description={t("school.fees.collectNoMatchHint")} />
          ) : (
            setupData && pickNum(setupData, "counts.students") === 0 ? (
              // A new school: "nobody owes" would be true but useless. Say what comes first.
              <NeedFirst title={t("setup.noStudentsTitle")} body={t("setup.feesNoStudents")} links={[{ to: "students", label: t("setup.goStudents") }, ...(pickNum(setupData, "setup.feeStructures") === 0 ? [{ to: "fees?tab=structures", label: t("setup.goStructure") }] : [])]} />
            ) : setupData && pickNum(setupData, "setup.feeStructures") === 0 ? (
              <NeedFirst title={t("school.fees.noStructures")} body={t("setup.feesNoStructure")} links={[{ to: "fees?tab=structures", label: t("setup.goStructure") }]} />
            ) : (
              <EmptyState illustration="done" title={t("school.fees.collectNobodyOwes")} description={t("school.fees.collectNobodyOwesHint")} />
            )
          )}
        </div>
      ) : (
        <ul className="surface divide-y overflow-hidden">
          {payers.map((p) => {
            const due = p.dues.reduce((n, d) => n + d.balance, 0);
            const body = (
              <>
                <Avatar name={p.name} size={42} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium leading-snug">{p.name}</span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">
                    <bdi className="ltr-nums">{p.classLabel}</bdi> · <bdi className="ltr-nums">{p.uniqueId}</bdi>
                  </span>
                </span>
                {p.allPaid ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold text-success">
                    <Check className="h-4 w-4" aria-hidden /> {t("school.fees.nothingDue")}
                  </span>
                ) : (
                  <>
                    <span className="shrink-0 text-end">
                      <span className="num-block block font-display font-semibold text-destructive">{f.money(due)}</span>
                      {p.dues.length > 1 && <span className="block text-xs text-muted-foreground">{t("school.fees.billsCount", { n: p.dues.length })}</span>}
                    </span>
                    <span className="hidden shrink-0 rounded-full bg-primary px-3.5 py-1.5 text-[13px] font-semibold text-primary-foreground transition-transform group-active:scale-95 sm:inline-block">{t("school.fees.collectShort")}</span>
                    <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180 sm:hidden" aria-hidden />
                  </>
                )}
              </>
            );
            return (
              <li key={p.key}>
                {p.allPaid ? (
                  <div className="flex min-h-[64px] items-center gap-3 px-4 py-3">{body}</div>
                ) : (
                  <button type="button" onClick={() => setSheet(p)} aria-label={`${t("school.fees.collect")} — ${p.name}`} className="group flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none">
                    {body}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {sheet && (
        <PaymentSheet
          payer={sheet}
          onClose={() => setSheet(null)}
          onNext={() => {
            setSheet(null);
            setSearch("");
            setTimeout(focusSearch, 50);
          }}
        />
      )}
    </div>
  );
}

/** The old entry point (fee records, instalments): one bill of one student. */
export function PaymentModal({ record, installment, onClose }: { record: Rec; installment?: Rec; onClose: () => void }) {
  return <PaymentSheet payer={payerOfRecord(record)} installment={installment} onClose={onClose} />;
}

function PaymentSheet({ payer, installment, onClose, onNext }: { payer: Payer; installment?: Rec; onClose: () => void; onNext?: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const periodLabel = usePeriodLabel();
  const [dueId, setDueId] = useState(payer.dues[0]?.id ?? "");
  const due = payer.dues.find((d) => d.id === dueId) ?? payer.dues[0]!;
  const owed = installment ? pickNum(installment, "amount") - pickNum(installment, "paidAmount") : due.balance;
  const [form, setForm] = useState({ amount: String(owed), method: "CASH", transactionId: "", paidAt: todayISODate(), remarks: "" });
  const [paid, setPaid] = useState<Rec | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const amount = Number(form.amount);
  const m = useMutation(
    () => api.post<Rec>(E.fee.pay(due.id), compact({ amount, method: form.method, transactionId: form.transactionId, paidAt: dateInputToISO(form.paidAt), remarks: form.remarks, installmentId: installment?.id })),
    {
      onSuccess: ({ data }) => {
        // What is still to pay comes from the server's updated bill: the bill on screen can be stale
        // (e.g. an instalment paid a moment ago from the instalments box).
        const after = (data as Rec | undefined)?.record as Rec | undefined;
        const left = after && after.balance != null ? pickNum(after, "balance") : Math.max(0, due.balance - amount);
        setPaid({ ...((data?.payment ?? data ?? {}) as Rec), _amount: amount, _left: left });
        invalidate(E.fee.records, E.fee.summary, E.fee.payments, E.fee.defaulters, E.fee.installments(due.id));
      },
    }
  );
  const pick = (id: string) => {
    setDueId(id);
    setForm((p) => ({ ...p, amount: String(payer.dues.find((d) => d.id === id)?.balance ?? p.amount) }));
  };
  const submit = () => {
    if (!m.pending) void m.run();
  };
  /** Fee name (often English) and its month, each isolated so neither is reordered inside an Urdu line. */
  const dueLine = (d: Due) => (
    <>
      <bdi>{shown.fee(d.name)}</bdi>
      {periodLabel(d.period) ? (
        <>
          {" · "}
          <bdi>{periodLabel(d.period)}</bdi>
        </>
      ) : null}
    </>
  );

  if (paid)
    return (
      <Modal
        open
        onOpenChange={(o) => !o && onClose()}
        title={t("school.fees.receivedTitle")}
        footer={
          <>
            <Button variant={onNext ? "outline" : "default"} onClick={onClose}>
              {t("school.fees.done")}
            </Button>
            {onNext && (
              <Button onClick={onNext}>
                <HandCoins /> {t("school.fees.nextPayment")}
              </Button>
            )}
          </>
        }
      >
        <PaidReceipt payment={paid} payer={payer} due={due} />
      </Modal>
    );

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("school.fees.recordPayment")}
      description={
        <>
          {payer.name} · <bdi className="ltr-nums">{payer.classLabel}</bdi>
        </>
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} onClick={submit}>
            <Receipt /> {t("school.fees.recordPayment")}
          </Button>
        </>
      }
    >
      <form
        className="space-y-5"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          submit();
        }}
      >
        <FormError message={m.error?.message} />
        {payer.dues.length > 1 && !installment ? (
          <div>
            <p id="due-pick" className="mb-1.5 text-sm font-medium">
              {t("school.fees.whatIsDue")}
            </p>
            <div role="radiogroup" aria-labelledby="due-pick" className="space-y-2">
              {payer.dues.map((d) => {
                const on = d.id === due.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => pick(d.id)}
                    className={cn("flex min-h-[56px] w-full items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "border-primary bg-primary/[.06]" : "hover:bg-muted/50")}
                  >
                    <span className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2", on ? "border-primary bg-primary text-primary-foreground" : "border-border")}>{on && <Check className="h-3 w-3" strokeWidth={3} aria-hidden />}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium leading-snug [overflow-wrap:anywhere]">{dueLine(d)}</span>
                      {d.dueDate && <span className="block text-xs text-muted-foreground">{t("school.fees.dueOn", { date: f.date(d.dueDate) })}</span>}
                    </span>
                    <span className="num-block shrink-0 font-semibold">{f.money(d.balance)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3 rounded-2xl bg-[hsl(var(--area-marigold)/0.1)] px-4 py-3">
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] text-muted-foreground">{t("school.fees.whatIsDue")}</span>
              <span className="block font-medium leading-snug [overflow-wrap:anywhere]">{dueLine(due)}</span>
              {due.dueDate && <span className="block text-xs text-muted-foreground">{t("school.fees.dueOn", { date: f.date(due.dueDate) })}</span>}
            </span>
            <span className="num-block shrink-0 font-display text-xl font-semibold">{f.money(owed)}</span>
          </div>
        )}
        <Field label={t("common.amount")} error={m.fieldErrors.amount} hint={amount > 0 && amount < owed ? t("school.fees.partHint", { left: f.money(owed - amount) }) : undefined}>
          <Input type="number" inputMode="numeric" min={1} value={form.amount} onChange={set("amount")} className="h-14 font-display text-2xl font-semibold ltr-nums" />
        </Field>
        <div>
          <p className="mb-1.5 text-sm font-medium">{t("school.fees.howPaid")}</p>
          <ChipGroup single label={t("school.fees.method")} value={[form.method]} onChange={(v) => setForm((p) => ({ ...p, method: v[0] ?? "CASH" }))} options={METHODS.map((x) => ({ value: x, label: tx(`enums.payment.${x}`) }))} />
        </div>
        {form.method !== "CASH" && (
          <Field label={t("school.fees.transactionId")} optional>
            <Input value={form.transactionId} onChange={set("transactionId")} className="ltr-nums" />
          </Field>
        )}
        <details className="group rounded-2xl border px-4 py-1 open:pb-4">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
            {t("school.fees.moreOptions")}
            <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="grid gap-4 pt-2 sm:grid-cols-2">
            <Field label={t("school.fees.paidAt")}>
              <DateField value={form.paidAt} onChange={set("paidAt")} />
            </Field>
            <Field label={t("common.remarks")} optional>
              <Input value={form.remarks} onChange={set("remarks")} />
            </Field>
          </div>
        </details>
      </form>
    </Modal>
  );
}

/** What the clerk sees after saving: the amount, the receipt number and three ways to hand it over. */
function PaidReceipt({ payment, payer, due }: { payment: Rec; payer: Payer; due: Due }) {
  const { t, locale } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const periodLabel = usePeriodLabel();
  const [busy, setBusy] = useState<"print" | "pdf" | null>(null);
  const id = payment.id ? String(payment.id) : "";
  const no = String(payment.receiptNumber ?? "");
  const amount = pickNum(payment, "amount", "_amount");
  const left = pickNum(payment, "_left");
  const feeLine = [shown.fee(due.name), periodLabel(due.period)].filter(Boolean).join(" · ");
  const shareText = t("school.fees.shareText", { amount: f.money(amount), name: payer.name, fee: feeLine, no, left: f.money(left) });

  // The sheet is the confirmation; it also tells screen readers.
  useEffect(() => {
    document.getElementById("paid-receipt")?.focus();
  }, []);

  const print = async () => {
    if (!id) return;
    setBusy("print");
    try {
      const { data } = await api.get<Rec>(E.fee.receipt(id));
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
  const pdf = async () => {
    if (!id) return;
    setBusy("pdf");
    try {
      await downloadFile(E.fee.receiptPdf(id), `receipt-${no || id}.pdf`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const share = async () => {
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") await navigator.share({ text: shareText });
      else window.open(`https://wa.me/?text=${encodeURIComponent(shareText)}`, "_blank", "noopener,noreferrer");
    } catch {
      /* the person closed the share sheet */
    }
  };
  const tile = "flex min-h-[76px] flex-col items-center justify-center gap-1.5 rounded-2xl border bg-card px-2 py-3 text-center text-[13px] font-semibold transition hover:border-primary/40 hover:bg-primary/[.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] disabled:opacity-60 [&_svg]:h-5 [&_svg]:w-5 [&_svg]:text-[hsl(var(--primary-ink))]";
  return (
    <div id="paid-receipt" tabIndex={-1} role="status" data-testid="payment-success" className="flex flex-col items-center text-center outline-none">
      <DrawnTick size={64} />
      <p className="mt-3 font-display text-xl font-semibold leading-snug">{t("school.fees.receivedFrom", { amount: f.money(amount), name: payer.name })}</p>
      <p className="mt-1 text-sm text-muted-foreground">{feeLine}</p>
      {no && (
        <p className="mt-4 rounded-2xl bg-muted/60 px-4 py-2.5 text-sm">
          <span className="text-muted-foreground">{t("school.fees.receiptNo")}</span>
          <bdi dir="ltr" className="ms-2 whitespace-nowrap font-mono font-semibold">
            {no}
          </bdi>
        </p>
      )}
      <p className={cn("mt-3 text-sm font-medium", left > 0 ? "text-warning" : "text-success")}>{left > 0 ? t("school.fees.stillLeft", { left: f.money(left) }) : t("school.fees.fullyPaid")}</p>
      <div className="mt-5 grid w-full grid-cols-3 gap-2.5">
        <button type="button" className={tile} onClick={() => void print()} disabled={!id || busy === "print"}>
          <Printer aria-hidden /> {t("school.fees.printReceipt")}
        </button>
        <button type="button" className={tile} onClick={() => void pdf()} disabled={!id || busy === "pdf"}>
          <Download aria-hidden /> {t("common.download")}
        </button>
        <button type="button" className={tile} onClick={() => void share()}>
          <Share2 aria-hidden /> {t("school.fees.shareReceipt")}
        </button>
      </div>
    </div>
  );
}

const esc = (v: unknown) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Print a small receipt from the receipt data, in a hidden frame (no pop-up, no new tab). */
export function printReceipt(
  r: Rec,
  o: { dir: "ltr" | "rtl"; labels: Record<"title" | "no" | "date" | "student" | "cls" | "fee" | "method" | "amount" | "balance" | "by", string>; money: (n: unknown) => string; date: (v: unknown) => string; period: (p?: unknown) => string }
) {
  const school = (r.school ?? {}) as Rec;
  const st = (r.student ?? {}) as Rec;
  const row = (k: string, v: unknown, strong = false) => (v == null || v === "" ? "" : `<tr><th>${esc(k)}</th><td${strong ? ' class="big"' : ""}><bdi>${esc(v)}</bdi></td></tr>`);
  const html = `<!doctype html><html dir="${o.dir}"><head><meta charset="utf-8"><title>${esc(r.receiptNumber)}</title><style>
  @page{size:A5;margin:14mm}body{font-family:"Noto Nastaliq Urdu",Figtree,system-ui,sans-serif;color:#10231f;line-height:${o.dir === "rtl" ? 2 : 1.5}}
  h1{font-size:20px;margin:0}h2{font-size:15px;margin:14px 0 6px;letter-spacing:.02em}p{margin:2px 0;font-size:12px;color:#44534f}
  table{width:100%;border-collapse:collapse;margin-top:8px;font-size:13.5px}th{text-align:start;font-weight:500;color:#44534f;padding:6px 0;width:42%}td{padding:6px 0;text-align:end;font-weight:600}
  tr{border-bottom:1px solid #dfe7e3}.big{font-size:18px}.foot{margin-top:28px;display:flex;justify-content:space-between;font-size:12px;color:#44534f}
  </style></head><body>
  <h1>${esc(school.name)}</h1><p>${esc([school.address, school.phone].filter(Boolean).join(" · "))}</p>
  <h2>${esc(o.labels.title)}</h2>
  <table>${row(o.labels.no, r.receiptNumber)}${row(o.labels.date, o.date(r.paidAt))}${row(o.labels.student, `${st.name ?? ""} (${st.uniqueId ?? ""})`)}${row(o.labels.cls, [st.className, st.sectionName].filter(Boolean).join(" – "))}${row(o.labels.fee, [r.feeName, o.period(r.period)].filter(Boolean).join(" · "))}${row(o.labels.method, r.method)}${row(o.labels.amount, o.money(r.amount), true)}${row(o.labels.balance, o.money(r.balance))}</table>
  <div class="foot"><span>${esc(o.labels.by)}: ${esc(r.receivedBy ?? "")}</span><span>____________________</span></div>
  </body></html>`;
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
