"use client";
/**
 * The office's side of the cash: today's daybook, drawers to confirm, take-back (reversal) requests
 * and the cashiers' accounts.
 *
 * Use:  <CashOffice scope="school" />     (/principal/cash, /admin/cash)
 *       <CashOffice scope="platform" />   (/super-admin/cash)
 * The tab is kept in the address (?tab=today|drawers|reversals|cashiers) so notifications can link to it.
 * Each tab is also exported on its own: <Daybook/>, <DrawersToConfirm/>, <ReversalRequests/>, <CashierAccounts/>.
 */
import { Suspense, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Banknote, CalendarDays, Check, ChevronLeft, ChevronRight, KeyRound, Pencil, ShieldCheck, Undo2, UserPlus, UserRound, X } from "lucide-react";
import { api } from "@/lib/api/client";
import { useApi, useMutation } from "@/lib/api/hooks";
import { CASH, differenceKind, parseAmount, pkToday, refreshCash, shiftDay } from "@/lib/hooks/cash";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn, compact } from "@/lib/utils";
import { CredentialsCard } from "@/components/feature/CredentialsCard";
import { useSmsAvailable } from "@/lib/hooks/sms";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { DateField } from "@/components/ui/date-field";
import { Modal } from "@/components/ui/dialog";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { AsyncBlock, EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { DifferenceNote, Line, ReversalBadge, SessionBadge, SessionSheet, SlipButton } from "./parts";
import { ReceiptsTable, useDetailText } from "./receipts";
import type { CashReversal, CashScope, CashSession, CashierAccount, Daybook as DaybookData, ReversalStatus, SessionStatus } from "./types";

export type CashOfficeTab = "today" | "drawers" | "reversals" | "cashiers";
const TABS: CashOfficeTab[] = ["today", "drawers", "reversals", "cashiers"];

export interface CashOfficeProps {
  scope: CashScope;
  /** Leave tabs out, e.g. ["cashiers"] for a super admin without SUPER_ADMINS_MANAGE. */
  hideTabs?: CashOfficeTab[];
  /** Extra buttons in the page heading. */
  actions?: ReactNode;
  /** Leave the page heading out (the page brings its own). */
  bare?: boolean;
}
/** Props of every single tab component. */
export interface CashOfficePartProps {
  scope: CashScope;
}

export function CashOffice(props: CashOfficeProps) {
  return (
    <Suspense>
      <Inner {...props} />
    </Suspense>
  );
}

function Inner({ scope, hideTabs, actions, bare }: CashOfficeProps) {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const tabs = useMemo(() => TABS.filter((x) => !hideTabs?.includes(x)), [hideTabs]);
  const wanted = sp?.get("tab") as CashOfficeTab | null;
  const [tab, setTab] = useState<CashOfficeTab>(wanted && tabs.includes(wanted) ? wanted : "today");
  useEffect(() => {
    if (wanted && tabs.includes(wanted)) setTab(wanted);
  }, [wanted, tabs]);
  const go = (v: CashOfficeTab) => {
    setTab(v);
    router.replace(`${pathname}?tab=${v}`);
  };
  // Small counts on the tabs: what waits for the office.
  const toConfirm = useApi<CashSession[]>(CASH.sessions, { status: "CLOSED", page: 1, limit: 1 });
  const asked = useApi<CashReversal[]>(CASH.reversals, { status: "PENDING", page: 1, limit: 1 });
  const label: Record<CashOfficeTab, string> = { today: t("cash.office.tabToday"), drawers: t("cash.office.tabDrawers"), reversals: t("cash.office.tabReversals"), cashiers: scope === "platform" ? t("cash.office.tabCashiersPlatform") : t("cash.office.tabCashiers") };
  const count: Partial<Record<CashOfficeTab, number>> = { drawers: toConfirm.meta?.total, reversals: asked.meta?.total };
  return (
    <div className="page-container" data-testid="cash-office">
      {!bare && <PageHeader icon={<Banknote />} area="marigold" title={t("cash.office.title")} description={scope === "platform" ? t("cash.office.subPlatform") : t("cash.office.sub")} actions={actions} />}
      <Tabs className="mb-5" label={t("cash.office.title")} value={tab} onChange={go} items={tabs.map((v) => ({ value: v, label: label[v], count: count[v] || undefined }))} />
      {tab === "today" && <Daybook scope={scope} />}
      {tab === "drawers" && <DrawersToConfirm scope={scope} />}
      {tab === "reversals" && <ReversalRequests scope={scope} />}
      {tab === "cashiers" && <CashierAccounts scope={scope} />}
    </div>
  );
}

/* ───────────────────────── Today: the daybook ───────────────────────── */

/** Bars of one hue: how the day's money came in. */
function Shares({ title, rows }: { title: string; rows: { key: string; label: string; amount: number; count: number }[] }) {
  const f = useFormat();
  const max = Math.max(1, ...rows.map((r) => r.amount));
  if (rows.length === 0) return null;
  return (
    <section className="surface p-4 sm:p-5">
      <h3 className="mb-3 font-display text-[15px] font-semibold">{title}</h3>
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.key}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">
                {r.label} <span className="text-muted-foreground">({r.count})</span>
              </span>
              <span className="num-block shrink-0 font-semibold">{f.money(r.amount)}</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-area-marigold" style={{ width: `${Math.max(3, (r.amount / max) * 100)}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Daybook({ scope }: CashOfficePartProps) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const today = pkToday();
  const [date, setDate] = useState(today);
  const [open, setOpen] = useState<string | null>(null);
  const q = useApi<DaybookData>(CASH.daybook, { date });
  const isToday = date === today;
  return (
    <div data-testid="daybook">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon" aria-label={t("cash.office.prevDay")} onClick={() => setDate(shiftDay(date, -1))}>
          <ChevronLeft className="rtl:rotate-180" />
        </Button>
        <div className="w-44">
          <DateField aria-label={t("common.date")} value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </div>
        <Button variant="outline" size="icon" aria-label={t("cash.office.nextDay")} disabled={isToday} title={isToday ? t("cash.office.noFuture") : undefined} onClick={() => setDate(shiftDay(date, 1))}>
          <ChevronRight className="rtl:rotate-180" />
        </Button>
        {!isToday && (
          <Button variant="soft" onClick={() => setDate(today)}>
            <CalendarDays /> {t("common.today")}
          </Button>
        )}
      </div>
      <AsyncBlock state={q}>
        {(d) => {
          const nothing = d.totals.received === 0 && d.receipts.length === 0 && d.sessions.length === 0 && d.totals.expenses === 0 && d.totals.deposits === 0;
          return (
            <div className="space-y-5">
              <StatGrid cols={4}>
                <StatCard area="marigold" label={isToday ? t("cash.office.receivedToday") : t("cash.office.received")} value={f.money(d.totals.received)} hint={t("cash.office.receiptsN", { n: d.byMethod.reduce((n, x) => n + x.count, 0) })} />
                <StatCard area="marigold" label={t("cash.office.inCash")} value={f.money(d.totals.cash)} />
                <StatCard area="marigold" label={t("cash.office.notCash")} value={f.money(d.totals.nonCash)} />
                <StatCard area="marigold" label={t("cash.office.paidOut")} value={f.money(d.totals.expenses + d.totals.refunds)} hint={d.totals.deposits > 0 ? t("cash.office.toBank", { amount: f.money(d.totals.deposits) }) : undefined} />
              </StatGrid>
              {d.totals.reversed > 0 && <p className="rounded-2xl border border-destructive/25 bg-destructive/[.07] px-4 py-3 text-sm">{t("cash.office.reversedToday", { amount: f.money(d.totals.reversed) })}</p>}
              {nothing ? (
                <div className="surface">
                  <EmptyState area="marigold" title={isToday ? t("cash.office.nothingToday") : t("cash.office.nothingThatDay")} description={scope === "platform" ? t("cash.office.nothingHintPlatform") : t("cash.office.nothingHint")} />
                </div>
              ) : (
                <>
                  <div className="grid gap-4 lg:grid-cols-3">
                    <Shares title={t("cash.office.byMethod")} rows={d.byMethod.map((x) => ({ key: x.method, label: tx(`enums.payment.${x.method}`, x.method), amount: x.amount, count: x.count }))} />
                    <Shares title={t("cash.office.bySource")} rows={d.bySource.map((x) => ({ key: x.source, label: tx(`cash.source.${x.source}`, x.source), amount: x.amount, count: x.count }))} />
                    <Shares title={t("cash.office.byReceiver")} rows={d.byReceiver.map((x) => ({ key: x.userId ?? "online", label: x.userId ? x.name : t("cash.receipts.online"), amount: x.amount, count: x.count }))} />
                  </div>
                  {d.sessions.length > 0 && (
                    <section>
                      <h3 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{t("cash.office.drawersOfDay")}</h3>
                      <ul className="surface divide-y overflow-hidden">
                        {d.sessions.map((s) => (
                          <li key={s.id}>
                            <button type="button" onClick={() => setOpen(s.id)} className="flex min-h-[60px] w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none">
                              <Avatar name={s.cashier?.name} size={38} />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate font-medium">{s.cashier?.name}</span>
                                <span className="block text-[13px] text-muted-foreground">
                                  <bdi dir="ltr">{s.number}</bdi>
                                </span>
                              </span>
                              <span className="shrink-0 text-end">
                                <span className="num-block block font-semibold">{f.money(s.status === "OPEN" ? s.expected : (s.counted ?? s.expected))}</span>
                                <SessionBadge status={s.status} />
                              </span>
                              <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  <section>
                    <h3 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{t("cash.office.receiptsOfDay")}</h3>
                    <ReceiptsTable rows={d.receipts} mode="office" scope={scope} showReceiver />
                  </section>
                </>
              )}
            </div>
          );
        }}
      </AsyncBlock>
      {open && <SessionSheet id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/* ───────────────────────── Drawers to confirm ───────────────────────── */

type DrawerFilter = "CLOSED" | "OPEN" | "CONFIRMED";

export function DrawersToConfirm({ scope: _scope }: CashOfficePartProps) {
  const { t } = useI18n();
  const f = useFormat();
  const [filter, setFilter] = useState<DrawerFilter>("CLOSED");
  const [page, setPage] = useState(1);
  const [confirming, setConfirming] = useState<CashSession | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const q = useApi<CashSession[]>(CASH.sessions, { status: filter, page, limit: 20 });
  const rows = Array.isArray(q.data) ? q.data : [];
  const pages = q.meta?.totalPages ?? 1;
  return (
    <div data-testid="drawers-to-confirm">
      <ChipGroup
        single
        className="mb-4"
        label={t("cash.office.tabDrawers")}
        value={[filter]}
        onChange={(v) => {
          setFilter((v[0] as DrawerFilter) ?? "CLOSED");
          setPage(1);
        }}
        options={[
          { value: "CLOSED", label: t("cash.office.filterToConfirm") },
          { value: "OPEN", label: t("cash.office.filterOpen") },
          { value: "CONFIRMED", label: t("cash.office.filterConfirmed") },
        ]}
      />
      {q.initialLoading ? (
        <div className="surface p-4">
          <ListSkeleton rows={3} />
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : rows.length === 0 ? (
        <div className="surface">
          {filter === "CLOSED" ? (
            <EmptyState illustration="done" title={t("cash.office.noneToConfirm")} description={t("cash.office.noneToConfirmHint")} />
          ) : (
            <EmptyState area="marigold" title={filter === "OPEN" ? t("cash.office.noneOpen") : t("cash.office.noneConfirmed")} />
          )}
        </div>
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {rows.map((s) => (
            <li key={s.id} className="surface flex flex-col p-4 sm:p-5" data-testid="drawer-card">
              <div className="flex items-center gap-3">
                <Avatar name={s.cashier?.name} size={44} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-display text-[17px] font-semibold leading-snug">{s.cashier?.name}</p>
                  <p className="text-[13px] text-muted-foreground">
                    <bdi dir="ltr">{s.number}</bdi> · {s.status === "OPEN" ? t("cash.drawer.openSince", { time: f.dateTime(s.openedAt) }) : t("cash.office.closedAt", { when: f.dateTime(s.closedAt) })}
                  </p>
                </div>
                <SessionBadge status={s.status} />
              </div>
              <div className="mt-3 flex-1 text-[15px]">
                {s.status === "OPEN" ? (
                  <Line label={t("cash.drawer.expectedNow")} value={f.money(s.expected)} />
                ) : (
                  <>
                    <Line label={t("cash.drawer.expected")} value={f.money(s.expected)} className="py-1" />
                    <Line label={t("cash.office.cashierCounted")} value={f.money(s.counted ?? 0)} className="py-1" />
                    {differenceKind(s.difference) !== "exact" && <DifferenceNote difference={s.difference} boxed className="mt-2 text-sm" />}
                    {s.closingNote && <p className="mt-2 rounded-2xl bg-muted/60 px-4 py-2.5 text-sm">{t("cash.drawer.noteWas", { note: s.closingNote })}</p>}
                    {s.status === "CONFIRMED" && <p className="mt-2 text-sm font-semibold text-[hsl(var(--success-ink))]">{t("cash.drawer.officeReceived", { amount: f.money(s.receivedAmount ?? s.counted ?? 0) })}</p>}
                  </>
                )}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {s.status === "CLOSED" && (
                  <Button onClick={() => setConfirming(s)} className="max-sm:w-full" data-testid="confirm-drawer">
                    <ShieldCheck /> {t("cash.office.confirm")}
                  </Button>
                )}
                <Button variant="outline" onClick={() => setOpen(s.id)}>
                  {t("cash.office.seeAll")}
                </Button>
                {s.status !== "OPEN" && <SlipButton session={s} />}
              </div>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-3 text-sm">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            <ChevronLeft className="rtl:rotate-180" /> {t("common.back")}
          </Button>
          <span className="ltr-nums text-muted-foreground">
            {page} / {pages}
          </span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            {t("cash.office.more")} <ChevronRight className="rtl:rotate-180" />
          </Button>
        </div>
      )}
      {confirming && <ConfirmDrawerModal session={confirming} onClose={() => setConfirming(null)} />}
      {open && <SessionSheet id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** The office counts what it was handed and confirms; a different amount needs a note. */
export function ConfirmDrawerModal({ session: s, onClose }: { session: CashSession; onClose: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const counted = s.counted ?? 0;
  const [amount, setAmount] = useState(String(counted));
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [done, setDone] = useState<CashSession | null>(null);
  const received = amount.trim() === "" ? NaN : Number(amount.replace(/[,\s]/g, ""));
  const badAmount = !Number.isFinite(received) || received < 0;
  const differs = !badAmount && Math.round((received - counted) * 100) !== 0;
  const noteMissing = differs && note.trim().length < 3;
  const m = useMutation(() => api.post<CashSession>(CASH.confirm(s.id), { receivedAmount: badAmount ? parseAmount(amount) : received, ...(note.trim() ? { note: note.trim() } : {}) }), {
    onSuccess: ({ data }) => {
      refreshCash();
      setDone(data ?? { ...s, status: "CONFIRMED", receivedAmount: received });
    },
    onError: (e) => {
      if (e.code === "DIFFERENCE_NOTE_REQUIRED") setTouched(true);
      if (e.code === "ALREADY_CONFIRMED" || e.code === "NOT_CLOSED") refreshCash();
    },
  });
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    setTouched(true);
    if (badAmount || noteMissing || m.pending) return;
    void m.run();
  };
  if (done)
    return (
      <Modal
        open
        onOpenChange={(o) => !o && onClose()}
        title={t("cash.office.confirmedTitle")}
        footer={
          <>
            <SlipButton session={done} />
            <Button onClick={onClose}>{t("school.fees.done")}</Button>
          </>
        }
      >
        <div role="status" className="flex flex-col items-center text-center" data-testid="confirm-done">
          <DrawnTick size={64} />
          <p className="mt-3 font-display text-xl font-semibold leading-snug">{t("cash.office.confirmedLine", { amount: f.money(done.receivedAmount ?? received), name: s.cashier?.name ?? "" })}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("cash.office.confirmedHint")}</p>
        </div>
      </Modal>
    );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("cash.office.confirm")}
      description={
        <>
          {s.cashier?.name} · <bdi dir="ltr">{s.number}</bdi>
        </>
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} onClick={() => submit()} data-testid="confirm-submit">
            <ShieldCheck /> {t("cash.office.confirm")}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" data-testid="confirm-form">
        {m.error && m.error.code !== "DIFFERENCE_NOTE_REQUIRED" && <FormError message={m.error.message} />}
        <div className="rounded-2xl border p-4">
          <Line label={t("cash.drawer.expected")} value={f.money(s.expected)} className="py-1" />
          <Line label={t("cash.office.cashierCounted")} value={f.money(counted)} className="py-1" />
          {differenceKind(s.difference) !== "exact" && <DifferenceNote difference={s.difference} className="mt-1 text-sm" />}
          {s.closingNote && <p className="mt-1 text-sm text-muted-foreground">{t("cash.drawer.noteWas", { note: s.closingNote })}</p>}
        </div>
        <Field label={t("cash.office.receivedLabel")} hint={t("cash.office.receivedHint")} error={touched && badAmount ? t("cash.entry.needAmount") : m.fieldErrors.receivedAmount}>
          <Input autoFocus inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} onFocus={(e) => e.target.select()} className="h-14 font-display text-2xl font-semibold ltr-nums" data-testid="confirm-amount" />
        </Field>
        {differs && (
          <>
            <p data-testid="confirm-differs" className="rounded-2xl border border-warning/40 bg-warning/[.1] px-4 py-3 text-sm font-semibold text-[hsl(var(--warning-ink))]">
              {received < counted ? t("cash.office.receivedLess", { amount: f.money(counted - received) }) : t("cash.office.receivedMore", { amount: f.money(received - counted) })}
            </p>
            <Field label={t("cash.office.whyDifferent")} error={touched && noteMissing ? t("cash.close.needNote") : undefined}>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} data-testid="confirm-note" />
            </Field>
          </>
        )}
        {!differs && (
          <Field label={t("cash.close.note")} optional>
            <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </Field>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/* ───────────────────────── Take-back requests ───────────────────────── */

export function ReversalRequests({ scope }: CashOfficePartProps) {
  const { t, tx } = useI18n();
  const detailText = useDetailText();
  const f = useFormat();
  const [status, setStatus] = useState<ReversalStatus | "ALL">("PENDING");
  const [page, setPage] = useState(1);
  const [deciding, setDeciding] = useState<{ r: CashReversal; approve: boolean } | null>(null);
  const q = useApi<CashReversal[]>(CASH.reversals, { status: status === "ALL" ? undefined : status, page, limit: 20 });
  const rows = Array.isArray(q.data) ? q.data : [];
  const pages = q.meta?.totalPages ?? 1;
  return (
    <div data-testid="reversal-requests">
      <ChipGroup
        single
        className="mb-4"
        label={t("cash.office.tabReversals")}
        value={[status]}
        onChange={(v) => {
          setStatus((v[0] as ReversalStatus | "ALL") ?? "PENDING");
          setPage(1);
        }}
        options={[
          { value: "PENDING", label: t("cash.reversal.state.PENDING") },
          { value: "APPROVED", label: t("cash.reversal.state.APPROVED") },
          { value: "REJECTED", label: t("cash.reversal.state.REJECTED") },
          { value: "ALL", label: t("common.all") },
        ]}
      />
      {q.initialLoading ? (
        <div className="surface p-4">
          <ListSkeleton rows={3} />
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : rows.length === 0 ? (
        <div className="surface">{status === "PENDING" ? <EmptyState illustration="done" title={t("cash.reversal.nonePending")} description={t("cash.reversal.nonePendingHint")} /> : <EmptyState area="marigold" title={t("cash.reversal.none")} />}</div>
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {rows.map((r) => (
            <li key={r.id} className="surface flex flex-col p-4 sm:p-5" data-testid="reversal-card">
              <div className="flex items-start gap-3">
                <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-destructive/10 text-[hsl(var(--destructive-ink))]">
                  <Undo2 className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="num-block font-display text-xl font-semibold leading-snug">{f.money(r.amount)}</p>
                  <p className="text-sm leading-snug [overflow-wrap:anywhere]">
                    <bdi>{r.payer?.name}</bdi> <span className="text-muted-foreground">·</span> <bdi dir="ltr" className="text-muted-foreground">{r.payer?.uniqueId}</bdi>
                  </p>
                </div>
                <ReversalBadge status={r.status} />
              </div>
              <div className="mt-3 flex-1 divide-y text-sm">
                <Line label={t("school.fees.receipt")} value={<bdi dir="ltr" className="font-mono text-[13px]">{r.receiptNumber}</bdi>} />
                {r.detail && <Line label={t("cash.receipts.for")} value={<bdi>{detailText(r)}</bdi>} />}
                <Line label={t("school.fees.method")} value={`${tx(`enums.payment.${r.method}`, r.method)} · ${f.date(r.paidAt)}`} />
                <Line label={t("cash.reversal.askedBy")} value={`${r.requestedBy?.name ?? "—"} · ${f.dateTime(r.createdAt)}`} />
              </div>
              <p className="mt-3 rounded-2xl bg-muted/60 px-4 py-3 text-sm">
                <span className="block text-[13px] text-muted-foreground">{t("cash.reversal.reason")}</span>
                {r.reason}
              </p>
              {r.status !== "PENDING" && (
                <p className="mt-2 text-[13px] text-muted-foreground">
                  {r.status === "APPROVED" ? t("cash.reversal.approvedBy", { name: r.decidedBy?.name ?? "—", when: f.dateTime(r.decidedAt) }) : t("cash.reversal.rejectedBy", { name: r.decidedBy?.name ?? "—", when: f.dateTime(r.decidedAt) })}
                  {r.decisionNote ? ` — ${r.decisionNote}` : ""}
                  {r.kind === "PLAN" && r.status === "APPROVED" && r.planRolledBack === false ? ` ${t("cash.reversal.planKept")}` : ""}
                </p>
              )}
              {r.status === "PENDING" && (
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button onClick={() => setDeciding({ r, approve: true })} className="max-sm:flex-1" data-testid="reversal-approve">
                    <Check /> {t("cash.reversal.approve")}
                  </Button>
                  <Button variant="outline" onClick={() => setDeciding({ r, approve: false })} className="max-sm:flex-1" data-testid="reversal-reject">
                    <X /> {t("cash.reversal.reject")}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-3 text-sm">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            {t("common.back")}
          </Button>
          <span className="ltr-nums text-muted-foreground">
            {page} / {pages}
          </span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            {t("cash.office.more")}
          </Button>
        </div>
      )}
      {deciding && <DecideModal reversal={deciding.r} approve={deciding.approve} scope={scope} onClose={() => setDeciding(null)} />}
    </div>
  );
}

function DecideModal({ reversal: r, approve, scope, onClose }: { reversal: CashReversal; approve: boolean; scope: CashScope; onClose: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const noteMissing = !approve && note.trim().length < 3;
  const m = useMutation(() => api.post<CashReversal>(approve ? CASH.approve(r.id) : CASH.reject(r.id), compact({ note: note.trim() || undefined })), {
    onSuccess: () => {
      refreshCash();
      toast.success(approve ? t("cash.reversal.approvedToast", { amount: f.money(r.amount) }) : t("cash.reversal.rejectedToast"));
      onClose();
    },
    onError: (e) => {
      // Somebody else decided a moment ago: show the list as it is now.
      if (e.code !== "ALREADY_DECIDED" && e.code !== "ALREADY_REVERSED") return;
      refreshCash();
      toast.error(e.message);
      onClose();
    },
  });
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    setTouched(true);
    if (!noteMissing && !m.pending) void m.run();
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={approve ? t("cash.reversal.approveTitle") : t("cash.reversal.rejectTitle")}
      description={
        <>
          <bdi dir="ltr">{r.receiptNumber}</bdi> · {f.money(r.amount)} · {r.payer?.name}
        </>
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant={approve ? "destructive" : "default"} loading={m.pending} onClick={() => submit()} data-testid="decide-submit">
            {approve ? t("cash.reversal.approveDo") : t("cash.reversal.rejectDo")}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <FormError message={m.error?.message} />
        <p className="rounded-2xl bg-muted/60 px-4 py-3 text-sm text-muted-foreground">{approve ? (scope === "platform" || r.kind === "PLAN" ? t("cash.reversal.takeBackExplainPlan") : r.kind === "CANTEEN" ? t("cash.reversal.takeBackExplainCanteen") : t("cash.reversal.takeBackExplain")) : t("cash.reversal.rejectExplain")}</p>
        <Field label={approve ? t("cash.close.note") : t("cash.reversal.rejectWhy")} optional={approve} error={touched && noteMissing ? t("cash.reversal.needRejectNote") : m.fieldErrors.note}>
          <Textarea autoFocus value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} data-testid="decide-note" />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/* ───────────────────────── Cashiers' accounts ───────────────────────── */

export function CashierAccounts({ scope }: CashOfficePartProps) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const q = useApi<CashierAccount[]>(CASH.cashiers);
  const [form, setForm] = useState<{ cashier: CashierAccount | null } | null>(null);
  const [password, setPassword] = useState<CashierAccount | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<{ id: string; message: string } | null>(null);
  const toggle = async (c: CashierAccount) => {
    if (busy) return;
    setBusy(c.id);
    setBlocked(null);
    try {
      await api.patch(CASH.cashier(c.id), { isActive: !c.isActive });
      refreshCash();
      toast.success(c.isActive ? t("cash.accounts.offToast", { name: c.name }) : t("cash.accounts.onToast", { name: c.name }));
    } catch (e) {
      // A drawer still open: say it on the card, where the fix is.
      setBlocked({ id: c.id, message: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div data-testid="cashier-accounts">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">{scope === "platform" ? t("cash.accounts.introPlatform") : t("cash.accounts.intro")}</p>
        <Button onClick={() => setForm({ cashier: null })} data-testid="add-cashier">
          <UserPlus /> {scope === "platform" ? t("cash.accounts.addPlatform") : t("cash.accounts.add")}
        </Button>
      </div>
      <AsyncBlock
        state={q}
        isEmpty={(d) => !Array.isArray(d) || d.length === 0}
        empty={
          <div className="surface">
            <EmptyState area="marigold" icon={<UserRound className="h-7 w-7" aria-hidden />} title={t("cash.accounts.none")} description={scope === "platform" ? t("cash.accounts.noneHintPlatform") : t("cash.accounts.noneHint")} />
          </div>
        }
      >
        {(list) => (
          <ul className="grid gap-4 lg:grid-cols-2">
            {list.map((c) => (
              <li key={c.id} className={cn("surface p-4 sm:p-5", !c.isActive && "opacity-80")} data-testid="cashier-card">
                <div className="flex items-center gap-3">
                  <Avatar name={c.name} size={46} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-display text-[17px] font-semibold leading-snug">{c.name}</p>
                    <p className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
                      <bdi dir="ltr">{c.uniqueId}</bdi>
                      {c.phone ? (
                        <>
                          {" · "}
                          <bdi dir="ltr">{c.phone}</bdi>
                        </>
                      ) : null}
                    </p>
                  </div>
                  {c.isActive ? <Badge tone="quiet">{t("common.active")}</Badge> : <Badge tone="danger">{t("cash.accounts.off")}</Badge>}
                </div>
                <div className="mt-3 space-y-1 text-sm text-muted-foreground">
                  {c.email && (
                    <p className="[overflow-wrap:anywhere]">
                      <bdi dir="ltr">{c.email}</bdi>
                    </p>
                  )}
                  <p>{c.openSession ? <span className="font-medium text-[hsl(var(--info-ink))]">{t("cash.accounts.drawerOpen", { amount: f.money(c.openSession.expected) })}</span> : t("cash.accounts.drawerShut")}</p>
                  <p>{c.passwordSetupRequired ? t("cash.accounts.neverSigned") : c.mustChangePassword ? t("cash.accounts.tempPassword") : c.lastLoginAt ? t("cash.accounts.lastLogin", { when: f.relative(c.lastLoginAt) }) : t("cash.accounts.neverSigned")}</p>
                </div>
                {blocked?.id === c.id && (
                  <p role="alert" className="mt-3 rounded-2xl border border-destructive/25 bg-destructive/[.08] px-3.5 py-2.5 text-sm font-medium text-[hsl(var(--destructive-ink))]">
                    {blocked.message}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setForm({ cashier: c })} data-testid="edit-cashier">
                    <Pencil /> {t("common.edit")}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setPassword(c)} data-testid="temp-password">
                    <KeyRound /> {t("cash.accounts.newPassword")}
                  </Button>
                  <Button variant="outline" size="sm" loading={busy === c.id} onClick={() => void toggle(c)} className={cn("ms-auto", c.isActive && "text-[hsl(var(--destructive-ink))]")} data-testid="toggle-cashier">
                    {c.isActive ? t("cash.accounts.switchOff") : t("cash.accounts.switchOn")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </AsyncBlock>
      {form && <CashierForm scope={scope} cashier={form.cashier} onClose={() => setForm(null)} />}
      {password && <TempPasswordModal cashier={password} onClose={() => setPassword(null)} />}
    </div>
  );
}

const PHONE = /^(\+92|0092|0)?3\d{9}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** What the form checks before it is sent; the API checks again. Empty object = fine. */
export function cashierFormErrors(v: { firstName: string; phone: string; email: string; password: string }, o: { scope: CashScope; editing: boolean }): Partial<Record<"firstName" | "phone" | "email" | "password", "required" | "bad">> {
  const out: Partial<Record<"firstName" | "phone" | "email" | "password", "required" | "bad">> = {};
  if (v.firstName.trim().length < 2) out.firstName = "required";
  const phone = v.phone.replace(/[\s-]/g, "");
  if (!phone) out.phone = "required";
  else if (!PHONE.test(phone)) out.phone = "bad";
  if (v.email.trim()) {
    if (!EMAIL.test(v.email.trim())) out.email = "bad";
  } else if (o.scope === "platform") out.email = "required";
  if (!o.editing) {
    if (v.password) {
      if (v.password.length < 8) out.password = "bad";
    } else if (o.scope === "platform") out.password = "required";
  }
  return out;
}

export function CashierForm({ scope, cashier, onClose }: { scope: CashScope; cashier: CashierAccount | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const sms = useSmsAvailable();
  const editing = !!cashier;
  const [v, setV] = useState({ firstName: cashier?.firstName ?? "", lastName: cashier?.lastName ?? "", phone: cashier?.phone ?? "", email: cashier?.email ?? "", password: "" });
  const [touched, setTouched] = useState(false);
  const [created, setCreated] = useState<{ c: CashierAccount; password: string } | null>(null);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((p) => ({ ...p, [k]: e.target.value }));
  const errs = cashierFormErrors(v, { scope, editing });
  const m = useMutation(
    () => {
      const body = { firstName: v.firstName.trim(), lastName: v.lastName.trim() || undefined, phone: v.phone.replace(/[\s-]/g, ""), email: v.email.trim() || undefined, ...(editing ? {} : { password: v.password || undefined }) };
      return editing ? api.patch<CashierAccount>(CASH.cashier(cashier!.id), compact(body)) : api.post<CashierAccount>(CASH.cashiers, compact(body));
    },
    {
      onSuccess: ({ data }) => {
        refreshCash();
        if (editing || !data) {
          toast.success(t("common.savedOk"));
          onClose();
        } else setCreated({ c: data, password: v.password || (data as { temporaryPassword?: string | null }).temporaryPassword || "" });
      },
    }
  );
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    setTouched(true);
    if (Object.keys(errs).length === 0 && !m.pending) void m.run();
  };
  const msg = (k: keyof typeof errs) => {
    const local = touched ? errs[k] : undefined;
    if (local === "required") return t("cash.accounts.required");
    if (local === "bad") return k === "phone" ? t("cash.accounts.badPhone") : k === "email" ? t("cash.accounts.badEmail") : k === "password" ? t("cash.accounts.badPassword") : t("cash.accounts.required");
    return m.fieldErrors[k];
  };

  if (created)
    return (
      <Modal open onOpenChange={(o) => !o && onClose()} title={t("cash.accounts.createdTitle")} footer={<Button onClick={onClose}>{t("school.fees.done")}</Button>}>
        <div data-testid="cashier-created" className="space-y-4">
          <div className="flex items-center gap-3">
            <DrawnTick size={48} />
            <p className="font-display text-lg font-semibold leading-snug">{t("cash.accounts.createdLine", { name: created.c.name })}</p>
          </div>
          <CredentialsCard hideTitle phone={created.c.phone} items={[{ label: created.c.name, uniqueId: created.c.uniqueId, password: created.password || null }]} />
          <p className="text-sm text-muted-foreground">{created.password ? t("cash.accounts.createdTemp") : t("cash.accounts.createdSms")}</p>
        </div>
      </Modal>
    );

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={editing ? t("cash.accounts.editTitle") : scope === "platform" ? t("cash.accounts.addPlatform") : t("cash.accounts.add")}
      description={editing ? <bdi dir="ltr">{cashier!.uniqueId}</bdi> : t("cash.accounts.addHint")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} onClick={() => submit()} data-testid="cashier-save">
            {editing ? t("common.saveChanges") : t("cash.accounts.create")}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" data-testid="cashier-form" noValidate>
        <FormError message={m.error && Object.keys(m.fieldErrors).length === 0 ? m.error.message : undefined} />
        <FormGrid>
          <Field label={t("common.firstName")} error={msg("firstName")}>
            <Input autoFocus value={v.firstName} onChange={set("firstName")} maxLength={60} autoComplete="off" />
          </Field>
          <Field label={t("common.lastName")} optional>
            <Input value={v.lastName} onChange={set("lastName")} maxLength={60} autoComplete="off" />
          </Field>
        </FormGrid>
        <Field label={t("cash.accounts.mobile")} hint={t("cash.accounts.mobileHint")} error={msg("phone")}>
          <Input inputMode="tel" value={v.phone} onChange={set("phone")} placeholder="03001234567" className="ltr-nums" autoComplete="off" />
        </Field>
        <Field label={t("common.email")} optional={scope !== "platform"} error={msg("email")}>
          <Input type="email" inputMode="email" value={v.email} onChange={set("email")} className="ltr-nums" autoComplete="off" />
        </Field>
        {!editing && (
          <Field label={t("cash.accounts.tempLabel")} optional={scope !== "platform"} hint={scope === "platform" ? t("cash.accounts.tempHintPlatform") : sms ? t("cash.accounts.tempHint") : t("cash.accounts.tempHintNoSms")} error={msg("password")}>
            <Input value={v.password} onChange={set("password")} className="ltr-nums font-mono" autoComplete="off" maxLength={72} />
          </Field>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** A new temporary password, chosen by the office; the cashier must replace it at the next sign-in. */
function TempPasswordModal({ cashier: c, onClose }: { cashier: CashierAccount; onClose: () => void }) {
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [touched, setTouched] = useState(false);
  const [done, setDone] = useState(false);
  const short = password.length < 8;
  const m = useMutation(() => api.patch<CashierAccount>(CASH.cashier(c.id), { password }), {
    onSuccess: () => {
      refreshCash();
      setDone(true);
    },
  });
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    setTouched(true);
    if (!short && !m.pending) void m.run();
  };
  if (done)
    return (
      <Modal open onOpenChange={(o) => !o && onClose()} title={t("cash.accounts.passwordSetTitle")} footer={<Button onClick={onClose}>{t("school.fees.done")}</Button>}>
        <div className="space-y-4" data-testid="password-set">
          <CredentialsCard hideTitle phone={c.phone} items={[{ label: c.name, uniqueId: c.uniqueId, password }]} />
          <p className="text-sm text-muted-foreground">{t("cash.accounts.createdTemp")}</p>
        </div>
      </Modal>
    );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("cash.accounts.newPassword")}
      description={
        <>
          {c.name} · <bdi dir="ltr">{c.uniqueId}</bdi>
        </>
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} onClick={() => submit()} data-testid="password-save">
            <KeyRound /> {t("cash.accounts.setPassword")}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormError message={m.error && !m.fieldErrors.password ? m.error.message : undefined} />
        <Field label={t("cash.accounts.tempLabel")} hint={t("cash.accounts.tempHintPlatform")} error={touched && short ? t("cash.accounts.badPassword") : m.fieldErrors.password}>
          <Input autoFocus value={password} onChange={(e) => setPassword(e.target.value)} className="ltr-nums font-mono" autoComplete="off" maxLength={72} />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
