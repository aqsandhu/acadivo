"use client";
/**
 * The counter: the cashier's most used screen.
 * One search box (name, ID, roll number) → the student with what they owe → tick the fee(s), the
 * amount is already filled in → how they paid → confirm → receipt (print / PDF) → next student.
 * Everything works from the keyboard: type, ↓ ↑, Enter, Enter, Enter; Esc goes back to the search.
 */
import { Suspense, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, ArrowLeft, Banknote, Check, ChevronDown, Download, HandCoins, Printer, Search, UserRound } from "lucide-react";
import { api, type ApiError } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { CASH, isDrawerClosed, parseAmount, refreshCash, splitAmount, useDrawer } from "@/lib/hooks/cash";
import { dropUrlParams } from "@/lib/hooks/urlParams";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { shown } from "@/lib/i18n/names";
import { cn, compact, dateInputToISO, todayISODate } from "@/lib/utils";
import { shortClassLabel } from "@/components/feature/ClassSectionPicker";
import { METHODS, usePeriodLabel } from "@/components/feature/school/CollectFee";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { DateField } from "@/components/ui/date-field";
import { Modal } from "@/components/ui/dialog";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { DrawerClosedNotice, OpenDrawerModal } from "./DrawerGate";
import { useReceiptFiles } from "./receipts";
import type { CounterStudent } from "./types";

/** One open bill of the student at the counter. */
export interface Bill {
  id: string;
  name: string;
  period?: string;
  dueDate?: string;
  balance: number;
  overdue: boolean;
  /** Open instalments of this bill (when the office made a plan). */
  instalments: { id: string; amount: number; dueDate?: string }[];
}

/** Open bills out of GET /fee/student/:id, oldest first. */
export function billsOf(data: unknown): Bill[] {
  return asList<Rec>((data as Rec | undefined)?.records)
    .filter((r) => pickNum(r, "balance") > 0 && r.status !== "WAIVED")
    .map((r) => ({
      id: String(r.id),
      name: pickStr(r, "feeStructure.name"),
      period: r.period ? String(r.period) : undefined,
      dueDate: r.dueDate ? String(r.dueDate) : undefined,
      balance: pickNum(r, "balance"),
      overdue: !!r.isOverdue,
      instalments: asList<Rec>(r.installments)
        .map((i) => ({ id: String(i.id), amount: Math.round((pickNum(i, "amount") - pickNum(i, "paidAmount")) * 100) / 100, dueDate: i.dueDate ? String(i.dueDate) : undefined }))
        .filter((i) => i.amount > 0),
    }))
    .sort((a, b) => String(a.dueDate ?? "").localeCompare(String(b.dueDate ?? "")));
}

interface Taken {
  id: string;
  receiptNumber: string;
  amount: number;
  bill: Bill;
}
interface Result {
  student: CounterStudent;
  method: string;
  taken: Taken[];
  /** What is still owed on the chosen bills after this payment. */
  left: number;
  /** A later part failed after earlier ones were saved. */
  failed?: string;
}

export function CollectCounter() {
  return (
    <Suspense>
      <Inner />
    </Suspense>
  );
}

function Inner() {
  const { t } = useI18n();
  const sp = useSearchParams();
  const initial = sp?.get("q") ?? "";
  const drawer = useDrawer();
  const drawerOpen = !!drawer.data?.session;
  const drawerKnown = drawer.data !== undefined;
  const [student, setStudent] = useState<CounterStudent | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [searchKey, setSearchKey] = useState(0);
  const [seed, setSeed] = useState(initial);
  const next = () => {
    setResult(null);
    setStudent(null);
    setSeed("");
    setSearchKey((k) => k + 1);
    dropUrlParams("q");
  };
  return (
    <div className="page-container" data-testid="collect-counter">
      <PageHeader icon={<HandCoins />} area="marigold" title={t("cash.collect.title")} description={t("cash.collect.sub")} />
      {drawerKnown && !drawerOpen && !result && <DrawerClosedNotice soft className="mb-4" />}
      {result ? (
        <Done result={result} onNext={next} />
      ) : student ? (
        <PayPanel student={student} drawerOpen={drawerOpen} onBack={next} onDone={setResult} />
      ) : (
        <StudentSearch key={searchKey} initial={seed} auto={!!initial && seed === initial} onPick={setStudent} />
      )}
    </div>
  );
}

/* ───────────── 1. Who is paying? ───────────── */

function StudentSearch({ initial, auto, onPick }: { initial: string; auto: boolean; onPick: (s: CounterStudent) => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const [text, setText] = useState(initial);
  const [term, setTerm] = useState(initial.trim());
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const id = setTimeout(() => setTerm(text.trim()), 250);
    return () => clearTimeout(id);
  }, [text]);
  useEffect(() => {
    input.current?.focus();
  }, []);
  // "/" anywhere on the page jumps to the search box.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key === "/" && el && !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const searching = term.length >= 2;
  const q = useApi<CounterStudent[]>(searching ? CASH.students : null, { search: term });
  const rows = useMemo(() => (Array.isArray(q.data) ? q.data : []), [q.data]);
  useEffect(() => setAt(0), [term]);
  // Came from "Unpaid fees" with an ID: open that student straight away.
  const autoDone = useRef(false);
  useEffect(() => {
    if (!auto || autoDone.current || !q.data) return;
    autoDone.current = true;
    const exact = rows.filter((r) => r.uniqueId.toLowerCase() === initial.trim().toLowerCase());
    if (exact.length === 1) onPick(exact[0]!);
  }, [auto, q.data, rows, initial, onPick]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setAt((i) => Math.min(rows.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setAt((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      // Typed faster than the search: wait for the answer rather than open the wrong student.
      if (text.trim() !== term || q.loading) return;
      const row = rows[at];
      if (row) onPick(row);
    } else if (e.key === "Escape" && text) {
      e.preventDefault();
      setText("");
    }
  };
  return (
    <div>
      <div className="surface mb-4 p-4 sm:p-5">
        <label htmlFor="counter-search" className="mb-2 block font-display text-[17px] font-semibold">
          {t("cash.collect.who")}
        </label>
        <div className="relative">
          <Search className="pointer-events-none absolute start-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            id="counter-search"
            ref={input}
            role="combobox"
            aria-expanded={searching && rows.length > 0}
            aria-controls="counter-results"
            aria-activedescendant={rows[at] ? `counter-row-${at}` : undefined}
            autoComplete="off"
            enterKeyHint="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={t("cash.collect.searchPlaceholder")}
            className="h-14 ps-12 text-lg"
            data-testid="counter-search"
          />
        </div>
        <p className="mt-2 hidden text-[13px] text-muted-foreground sm:block">{t("cash.collect.keys")}</p>
      </div>
      {!searching ? (
        <div className="surface">
          <EmptyState area="marigold" icon={<UserRound className="h-7 w-7" aria-hidden />} title={t("cash.collect.startTitle")} description={t("cash.collect.startHint")} />
        </div>
      ) : q.initialLoading ? (
        <div className="surface p-4">
          <ListSkeleton rows={4} />
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : rows.length === 0 ? (
        <div className="surface">
          <EmptyState illustration="search" title={t("school.fees.collectNoMatch", { q: term })} description={t("cash.collect.noMatchHint")} />
        </div>
      ) : (
        <ul id="counter-results" role="listbox" aria-label={t("school.fees.collectResults")} className="surface divide-y overflow-hidden">
          {rows.map((r, i) => (
            <li key={r.studentId} id={`counter-row-${i}`} role="option" aria-selected={i === at}>
              <button
                type="button"
                tabIndex={-1}
                onClick={() => onPick(r)}
                onMouseMove={() => setAt(i)}
                data-testid="counter-result"
                className={cn("flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-start transition-colors focus-visible:outline-none", i === at ? "bg-[hsl(var(--area-marigold)/0.1)]" : "hover:bg-muted/50")}
              >
                <Avatar name={r.name} size={42} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium leading-snug">{r.name}</span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">
                    <bdi className="ltr-nums">{shortClassLabel(r.className ?? "", r.sectionName || undefined)}</bdi> · <bdi className="ltr-nums">{r.uniqueId}</bdi>
                    {r.rollNumber ? (
                      <>
                        {" · "}
                        {t("cash.collect.roll", { n: r.rollNumber })}
                      </>
                    ) : null}
                  </span>
                </span>
                {r.balance > 0 ? (
                  <span className="shrink-0 text-end">
                    <span className={cn("num-block block font-display font-semibold", r.overdue > 0 && "text-destructive")}>{f.money(r.balance)}</span>
                    {r.overdue > 0 && <span className="block text-xs text-muted-foreground">{t("cash.collect.overdue")}</span>}
                  </span>
                ) : (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold text-success">
                    <Check className="h-4 w-4" aria-hidden /> {t("school.fees.nothingDue")}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ───────────── 2. What, how much, how ───────────── */

function PayPanel({ student, drawerOpen, onBack, onDone }: { student: CounterStudent; drawerOpen: boolean; onBack: () => void; onDone: (r: Result) => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const periodLabel = usePeriodLabel();
  const q = useApi<Rec>(E.fee.student(student.studentId));
  const bills = useMemo(() => billsOf(q.data), [q.data]);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [instalment, setInstalment] = useState("");
  const [amountText, setAmountText] = useState<string | null>(null);
  const [method, setMethod] = useState("CASH");
  const [reference, setReference] = useState("");
  const [paidAt, setPaidAt] = useState(todayISODate());
  const [remarks, setRemarks] = useState("");
  const [touched, setTouched] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [opening, setOpening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amountBox = useRef<HTMLInputElement | null>(null);

  const picked = useMemo(() => (chosen === null ? bills : bills.filter((b) => chosen.includes(b.id))), [bills, chosen]);
  const single = picked.length === 1 ? picked[0]! : null;
  const inst = single?.instalments.find((i) => i.id === instalment);
  const due = inst ? inst.amount : picked.reduce((n, b) => n + b.balance, 0);
  const amount = amountText === null ? due : parseAmount(amountText);
  const cash = method === "CASH";
  const loaded = q.data !== undefined;

  // The amount box is where the hands go next.
  useEffect(() => {
    if (loaded && bills.length > 0) {
      amountBox.current?.focus();
      amountBox.current?.select();
    }
  }, [loaded, bills.length]);
  // Esc: back to the search (unless a dialog is open; it takes Esc itself).
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && !confirming && !opening && !busy) onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming, opening, busy, onBack]);

  const toggle = (id: string) => {
    const now = picked.map((b) => b.id);
    setChosen(now.includes(id) ? now.filter((x) => x !== id) : [...now, id]);
    setInstalment("");
    setAmountText(null);
  };
  const errors = {
    bills: picked.length === 0 ? t("cash.collect.needBill") : undefined,
    amount: amount <= 0 ? t("cash.entry.needAmount") : amount > due + 0.009 ? t("cash.collect.tooMuch", { amount: f.money(due) }) : undefined,
    reference: !cash && !reference.trim() ? t("cash.collect.needReference") : undefined,
  };
  const invalid = Object.values(errors).some(Boolean);
  const needsDrawer = cash && !drawerOpen;

  const review = (e?: FormEvent) => {
    e?.preventDefault();
    setTouched(true);
    setError(null);
    if (invalid) return;
    if (needsDrawer) return setOpening(true);
    setConfirming(true);
  };

  const pay = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const parts = inst && single ? [{ bill: single, amount }] : splitAmount(picked, amount).parts;
    const taken: Taken[] = [];
    let failed: ApiError | undefined;
    for (const p of parts) {
      try {
        const { data } = await api.post<Rec>(
          E.fee.pay(p.bill.id),
          compact({ amount: p.amount, method, transactionId: cash ? undefined : reference.trim(), paidAt: cash || paidAt === todayISODate() ? undefined : dateInputToISO(paidAt), remarks: remarks.trim(), installmentId: inst?.id })
        );
        const pay = ((data?.payment ?? data ?? {}) as Rec) || {};
        taken.push({ id: String(pay.id ?? ""), receiptNumber: String(pay.receiptNumber ?? ""), amount: p.amount, bill: p.bill });
      } catch (e) {
        failed = e as ApiError;
        break;
      }
    }
    setBusy(false);
    setConfirming(false);
    refreshCash();
    if (taken.length === 0) {
      setError(failed?.message ?? t("common.errorBody"));
      if (isDrawerClosed(failed)) setOpening(false);
      return;
    }
    const paid = taken.reduce((n, x) => n + x.amount, 0);
    onDone({ student, method, taken, left: Math.max(0, Math.round((picked.reduce((n, b) => n + b.balance, 0) - paid) * 100) / 100), failed: failed?.message });
  };

  const billLine = (b: Bill) => (
    <>
      <bdi>{shown.fee(b.name)}</bdi>
      {periodLabel(b.period) ? (
        <>
          {" · "}
          <bdi>{periodLabel(b.period)}</bdi>
        </>
      ) : null}
    </>
  );

  return (
    <div data-testid="pay-panel">
      <div className="surface mb-4 flex flex-wrap items-center gap-3 p-4 sm:p-5">
        <Avatar name={student.name} size={52} />
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="truncate font-display text-xl font-semibold leading-snug">{student.name}</h2>
          <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
            <bdi className="ltr-nums">{shortClassLabel(student.className ?? "", student.sectionName || undefined)}</bdi> · <bdi className="ltr-nums">{student.uniqueId}</bdi>
            {student.rollNumber ? <> · {t("cash.collect.roll", { n: student.rollNumber })}</> : null}
          </p>
        </div>
        <Button variant="outline" onClick={onBack} data-testid="change-student">
          <ArrowLeft className="rtl:rotate-180" /> {t("cash.collect.other")}
        </Button>
      </div>

      {q.initialLoading ? (
        <div className="surface p-4">
          <ListSkeleton rows={3} />
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : bills.length === 0 ? (
        <div className="surface">
          <EmptyState illustration="done" title={t("cash.collect.nothingDue", { name: student.name })} description={t("cash.collect.nothingDueHint")} action={<Button onClick={onBack}>{t("cash.collect.next")}</Button>} />
        </div>
      ) : (
        <form onSubmit={review} className="grid gap-4 lg:grid-cols-5 lg:items-start" noValidate>
          <section className="surface p-4 sm:p-5 lg:col-span-3" aria-labelledby="bills-title">
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <h3 id="bills-title" className="font-display text-[17px] font-semibold">
                {t("school.fees.whatIsDue")}
              </h3>
              <span className="num-block text-sm text-muted-foreground">{t("cash.collect.totalDue", { amount: f.money(bills.reduce((n, b) => n + b.balance, 0)) })}</span>
            </div>
            <div role="group" aria-labelledby="bills-title" className="space-y-2">
              {bills.map((b) => {
                const on = picked.some((x) => x.id === b.id);
                return (
                  <button
                    key={b.id}
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    onClick={() => toggle(b.id)}
                    data-testid="bill"
                    className={cn("flex min-h-[60px] w-full items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "border-primary bg-primary/[.06]" : "hover:bg-muted/50")}
                  >
                    <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2", on ? "border-primary bg-primary text-primary-foreground" : "border-border")}>{on && <Check className="h-4 w-4" strokeWidth={3} aria-hidden />}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium leading-snug [overflow-wrap:anywhere]">{billLine(b)}</span>
                      <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                        {b.dueDate && <span>{t("school.fees.dueOn", { date: f.date(b.dueDate) })}</span>}
                        {b.overdue && <Badge tone="danger">{t("cash.collect.overdue")}</Badge>}
                      </span>
                    </span>
                    <span className="num-block shrink-0 font-semibold">{f.money(b.balance)}</span>
                  </button>
                );
              })}
            </div>
            {touched && errors.bills && <p className="mt-2 text-sm font-medium text-[hsl(var(--destructive-ink))]">{errors.bills}</p>}
            {single && single.instalments.length > 0 && (
              <div className="mt-4">
                <p className="mb-1.5 text-sm font-medium">{t("cash.collect.instalments")}</p>
                <ChipGroup
                  single
                  label={t("cash.collect.instalments")}
                  value={[instalment || "ALL"]}
                  onChange={(v) => {
                    setInstalment(v[0] === "ALL" || !v[0] ? "" : v[0]);
                    setAmountText(null);
                  }}
                  options={[{ value: "ALL", label: t("cash.collect.wholeBill", { amount: f.money(single.balance) }) }, ...single.instalments.map((i, n) => ({ value: i.id, label: t("cash.collect.instalmentN", { n: n + 1, amount: f.money(i.amount) }) }))]}
                />
              </div>
            )}
          </section>

          <section className="surface space-y-4 p-4 sm:p-5 lg:col-span-2">
            <FormError message={error} />
            <Field label={t("cash.collect.amount")} error={touched ? errors.amount : undefined} hint={amount > 0 && amount < due ? t("school.fees.partHint", { left: f.money(due - amount) }) : undefined}>
              <Input
                ref={amountBox}
                inputMode="decimal"
                autoComplete="off"
                value={amountText ?? String(due || "")}
                onChange={(e) => setAmountText(e.target.value)}
                onFocus={(e) => e.target.select()}
                className="h-16 font-display text-3xl font-semibold ltr-nums"
                data-testid="pay-amount"
              />
            </Field>
            <div>
              <p className="mb-1.5 text-sm font-medium">{t("school.fees.howPaid")}</p>
              <ChipGroup single label={t("school.fees.method")} value={[method]} onChange={(v) => setMethod(v[0] ?? "CASH")} options={METHODS.map((x) => ({ value: x, label: tx(`enums.payment.${x}`) }))} />
            </div>
            {needsDrawer && (
              <p className="flex items-start gap-2 rounded-2xl border border-warning/40 bg-warning/[.1] px-3.5 py-3 text-sm font-medium text-[hsl(var(--warning-ink))]" data-testid="cash-needs-drawer">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {t("cash.collect.cashNeedsDrawer")}
              </p>
            )}
            {!cash && (
              <Field label={t("cash.collect.reference")} hint={t("cash.collect.referenceHint")} error={touched ? errors.reference : undefined}>
                <Input value={reference} onChange={(e) => setReference(e.target.value)} className="ltr-nums" maxLength={100} autoComplete="off" data-testid="pay-reference" />
              </Field>
            )}
            <details className="group rounded-2xl border px-4 py-1 open:pb-4">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
                {t("school.fees.moreOptions")}
                <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <div className="space-y-4 pt-2">
                {!cash && (
                  <Field label={t("school.fees.paidAt")} hint={t("cash.collect.paidAtHint")}>
                    <DateField value={paidAt} max={todayISODate()} onChange={(e) => setPaidAt(e.target.value || todayISODate())} />
                  </Field>
                )}
                <Field label={t("common.remarks")} optional>
                  <Input value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={500} />
                </Field>
              </div>
            </details>
            <div className="sticky bottom-[calc(env(safe-area-inset-bottom)+4.5rem)] z-10 -mx-1 rounded-2xl bg-card/95 p-1 backdrop-blur sm:static sm:mx-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
              <Button type="submit" size="lg" className="w-full" data-testid="pay-review">
                {needsDrawer ? (
                  <>
                    <Banknote /> {t("cash.collect.openFirst")}
                  </>
                ) : (
                  <>
                    <HandCoins /> {amount > 0 ? t("cash.collect.take", { amount: f.money(amount) }) : t("cash.nav.collect")}
                  </>
                )}
              </Button>
            </div>
          </section>
        </form>
      )}

      <OpenDrawerModal open={opening} onClose={() => setOpening(false)} />
      {confirming && (
        <Modal
          open
          onOpenChange={(o) => !o && !busy && setConfirming(false)}
          title={t("cash.collect.confirmTitle")}
          footer={
            <>
              <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
                {t("cash.collect.fix")}
              </Button>
              <Button autoFocus loading={busy} onClick={() => void pay()} data-testid="pay-confirm">
                <Check /> {t("cash.collect.confirm")}
              </Button>
            </>
          }
        >
          <div data-testid="pay-summary">
            <p className="num-block font-display text-4xl font-semibold leading-tight">{f.money(amount)}</p>
            <p className="mt-1 text-[15px]">{t("cash.collect.confirmLine", { method: tx(`enums.payment.${method}`), name: student.name })}</p>
            <ul className="mt-4 divide-y rounded-2xl border text-sm">
              {(inst && single ? [{ bill: single, amount }] : splitAmount(picked, amount).parts).map((p) => (
                <li key={p.bill.id} className="flex items-baseline justify-between gap-3 px-4 py-2.5">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{billLine(p.bill)}</span>
                  <span className="num-block shrink-0 font-semibold">{f.money(p.amount)}</span>
                </li>
              ))}
            </ul>
            {!cash && (
              <p className="mt-3 text-sm text-muted-foreground">
                {t("cash.collect.reference")}: <bdi dir="ltr">{reference}</bdi>
              </p>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ───────────── 3. Receipt, next student ───────────── */

function Done({ result, onNext }: { result: Result; onNext: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const files = useReceiptFiles();
  const periodLabel = usePeriodLabel();
  const nextBtn = useRef<HTMLButtonElement | null>(null);
  const total = result.taken.reduce((n, x) => n + x.amount, 0);
  useEffect(() => {
    nextBtn.current?.focus();
  }, []);
  return (
    <section className="surface mx-auto max-w-xl p-5 text-center sm:p-8" role="status" data-testid="payment-success">
      <DrawnTick size={72} className="mx-auto" />
      <p className="mt-4 font-display text-2xl font-semibold leading-snug">{t("school.fees.receivedFrom", { amount: f.money(total), name: result.student.name })}</p>
      <p className="mt-1 text-sm text-muted-foreground">{tx(`enums.payment.${result.method}`)}</p>
      <p className={cn("mt-2 text-sm font-medium", result.left > 0 ? "text-[hsl(var(--warning-ink))]" : "text-[hsl(var(--success-ink))]")}>{result.left > 0 ? t("cash.collect.stillLeft", { left: f.money(result.left) }) : t("cash.collect.allPaid")}</p>
      {result.failed && (
        <div className="mt-4 text-start">
          <FormError message={t("cash.collect.partFailed", { error: result.failed })} />
        </div>
      )}
      <ul className="mt-5 space-y-2.5 text-start">
        {result.taken.map((x) => (
          <li key={x.id || x.bill.id} className="rounded-2xl border p-3.5" data-testid="receipt-line">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
                <bdi>{shown.fee(x.bill.name)}</bdi>
                {periodLabel(x.bill.period) ? <> · {periodLabel(x.bill.period)}</> : null}
              </span>
              <span className="num-block shrink-0 font-semibold">{f.money(x.amount)}</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="me-auto text-sm">
                <span className="text-muted-foreground">{t("school.fees.receiptNo")}</span>
                <bdi dir="ltr" className="ms-2 whitespace-nowrap font-mono font-semibold" data-testid="receipt-number">
                  {x.receiptNumber || "—"}
                </bdi>
              </span>
              <Button size="sm" variant="outline" disabled={!x.id} loading={files.busy === "print"} onClick={() => void files.print({ id: x.id, source: "FEE" })} data-testid="print-receipt">
                <Printer /> {t("school.fees.printReceipt")}
              </Button>
              <Button size="sm" variant="outline" disabled={!x.id} loading={files.busy === "pdf"} onClick={() => void files.pdf({ id: x.id, source: "FEE", receiptNumber: x.receiptNumber })} data-testid="pdf-receipt">
                <Download /> {t("cash.receipts.pdf")}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <Button ref={nextBtn} size="lg" className="mt-6 w-full" onClick={onNext} data-testid="next-student">
        <HandCoins /> {t("cash.collect.next")}
      </Button>
      <p className="mt-2 hidden text-[13px] text-muted-foreground sm:block">{t("cash.collect.nextKey")}</p>
    </section>
  );
}
