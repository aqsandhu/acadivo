"use client";

/**
 * The super cashier's ledger: every payment for a plan bought from Acadivo, with search, what it
 * was for, how it was paid, its state and the dates. A row opens its receipt (print, PDF) and,
 * for a wrong one, "Ask to take back" with a reason. The state of each request shows on the row.
 */
import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Banknote, HandCoins, Receipt, Undo2 } from "lucide-react";
import { useApi } from "@/lib/api/hooks";
import type { PageMeta } from "@/lib/api/types";
import { PC, PLAN_METHODS, periodRange, type Period, type PlanPayment, type Reversal } from "@/lib/hooks/platformCash";
import { AREA } from "@/lib/areas";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { DataTable } from "@/components/ui/data-table";
import { DateField } from "@/components/ui/date-field";
import { PageHeader } from "@/components/ui/page-header";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { MoreOptions } from "@/app/(app)/super-admin/_parts";
import { KindIcon, PaymentStatusBadge, REVERSAL_TONE, ReceiptModal, TakeBackModal, payerName, usePlanLine } from "./PlanParts";

const PERIODS: Period[] = ["today", "month", "last", "year", "all", "custom"];
const STATUSES = ["COMPLETED", "REVERSED", "PENDING", "FAILED"] as const;

type View = "payments" | "requests";

export function PlanPaymentsLedger() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const planLine = usePlanLine();
  const params = useSearchParams();
  const [view, setView] = useState<View>(params?.get("view") === "requests" ? "requests" : "payments");
  const [qText, setQ] = useState(params?.get("q") ?? "");
  const [kind, setKind] = useState("");
  const [method, setMethod] = useState("");
  const [status, setStatus] = useState("");
  const [period, setPeriod] = useState<Period>(params?.get("q") ? "all" : "month");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<PlanPayment | null>(null);
  const [takeBack, setTakeBack] = useState<PlanPayment | null>(null);
  const range = period === "custom" ? { from, to } : periodRange(period);
  const q = useApi<PlanPayment[]>(view === "payments" ? PC.payments : null, {
    page,
    limit: 25,
    q: qText || undefined,
    kind: kind || undefined,
    method: method || undefined,
    status: status || undefined,
    from: range.from || undefined,
    to: range.to || undefined,
  });
  const requests = useApi<Reversal[]>(PC.reversals, { page: 1, limit: 50 });
  const waiting = (requests.data ?? []).filter((r) => r.status === "PENDING").length;
  const meta = q.meta as (PageMeta & { totalAmount?: number; counted?: number }) | undefined;
  const reset =
    <T,>(fn: (v: T) => void) =>
    (v: T) => {
      fn(v);
      setPage(1);
    };
  const extra = (method ? 1 : 0) + (status ? 1 : 0);
  const periodLabel: Record<Period, string> = {
    today: t("platformCash.ledger.today"),
    month: t("platformCash.ledger.thisMonth"),
    last: t("platformCash.ledger.lastMonth"),
    year: t("platformCash.ledger.thisYear"),
    all: t("platformCash.ledger.allTime"),
    custom: t("platformCash.ledger.chooseDates"),
  };
  const filtered = Boolean(qText || kind || extra || period !== "month");
  const clear = () => {
    setQ("");
    setKind("");
    setMethod("");
    setStatus("");
    setPeriod("month");
    setFrom("");
    setTo("");
    setPage(1);
  };

  return (
    <div className="page-container" data-testid="plan-ledger">
      <PageHeader
        icon={<Receipt />}
        area="marigold"
        title={t("platformCash.ledger.title")}
        description={t("platformCash.ledger.subtitle")}
        actions={
          <Button asChild>
            <Link href="/super-cashier/receive">
              <HandCoins /> {t("platformCash.nav.receive")}
            </Link>
          </Button>
        }
      />
      <Tabs<View>
        label={t("platformCash.ledger.title")}
        value={view}
        onChange={setView}
        className="mb-4"
        items={[
          { value: "payments", label: t("platformCash.ledger.tabPayments"), icon: <Receipt /> },
          { value: "requests", label: t("platformCash.ledger.tabRequests"), icon: <Undo2 />, count: waiting || undefined },
        ]}
      />

      {view === "requests" ? (
        <RequestsList state={requests} />
      ) : (
        <>
          <section className={cn("surface relative mb-5 overflow-hidden", AREA.marigold.wash)} data-testid="ledger-total" aria-label={t("platformCash.ledger.total")}>
            <span aria-hidden className={cn("absolute inset-y-0 start-0 w-1.5", AREA.marigold.bar)} />
            <div className="flex items-start gap-3.5 p-5 sm:p-6">
              <AreaIcon area="marigold" solid size={48}>
                <Banknote />
              </AreaIcon>
              <div>
                <p className="text-sm text-muted-foreground">
                  {t("platformCash.ledger.total")} · {periodLabel[period]}
                </p>
                {q.initialLoading ? <Skeleton className="mt-1 h-10 w-40" /> : <p className="num-block font-display text-[32px] font-semibold leading-tight tracking-tight sm:text-[38px]">{f.money(meta?.totalAmount ?? 0)}</p>}
                <p className="mt-0.5 text-[13px] text-muted-foreground">{t("platformCash.ledger.countLine", { n: f.number(meta?.counted ?? meta?.total ?? 0) })}</p>
              </div>
            </div>
            <div className="border-t px-5 py-3 sm:px-6">
              <ChipGroup
                single
                label={t("platformCash.ledger.period")}
                value={[period]}
                onChange={(v) => reset(setPeriod)((v[0] ?? "month") as Period)}
                options={PERIODS.map((p) => ({ value: p as string, label: periodLabel[p] }))}
                className="flex-nowrap overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] sm:flex-wrap [&::-webkit-scrollbar]:hidden [&>button]:shrink-0"
              />
              {period === "custom" && (
                <div className="mt-3 grid max-w-md grid-cols-2 gap-3">
                  <label className="space-y-1 text-sm text-muted-foreground">
                    <span>{t("platformCash.ledger.from")}</span>
                    <DateField value={from} max={to || undefined} onChange={(e) => reset(setFrom)(e.target.value)} className="h-11" />
                  </label>
                  <label className="space-y-1 text-sm text-muted-foreground">
                    <span>{t("platformCash.ledger.to")}</span>
                    <DateField value={to} min={from || undefined} onChange={(e) => reset(setTo)(e.target.value)} className="h-11" />
                  </label>
                </div>
              )}
            </div>
          </section>

          <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
            <SearchInput value={qText} onChange={reset(setQ)} placeholder={t("platformCash.ledger.search")} className="lg:max-w-sm" />
            <ChipGroup
              single
              label={t("platformCash.ledger.kind")}
              value={[kind]}
              onChange={(v) => reset(setKind)(v[0] ?? "")}
              options={[{ value: "", label: t("platformCash.ledger.allKinds") }, ...["INSTITUTION", "STUDENT_AI"].map((k) => ({ value: k, label: tx(`platformCash.kindPlural.${k}`) }))]}
            />
            <MoreOptions icon="filter" label={t("platformCash.ledger.moreFilters")} count={extra} className="lg:relative lg:ms-auto [&>div]:lg:absolute [&>div]:lg:end-0 [&>div]:lg:z-20 [&>div]:lg:w-[26rem]">
              <div className="surface grid gap-3 p-4 sm:grid-cols-2">
                <Select aria-label={t("platformCash.receive.method")} value={method} onChange={(e) => reset(setMethod)(e.target.value)} placeholder={t("platformCash.ledger.anyMethod")} options={PLAN_METHODS.map((m) => ({ value: m, label: tx(`enums.payment.${m}`) }))} className="h-11" />
                <Select aria-label={t("common.status")} value={status} onChange={(e) => reset(setStatus)(e.target.value)} placeholder={t("platformCash.ledger.anyStatus")} options={STATUSES.map((x) => ({ value: x, label: tx(`platformCash.status.${x}`) }))} className="h-11" />
              </div>
            </MoreOptions>
          </div>

          <DataTable<PlanPayment>
            rows={q.data}
            loading={q.loading}
            error={q.error}
            onRetry={() => void q.reload()}
            meta={q.meta}
            onPage={setPage}
            rowKey={(r) => r.id}
            onRowClick={setOpen}
            caption={t("platformCash.ledger.title")}
            lead={(r) => <KindIcon kind={r.kind} size={38} />}
            empty={
              <EmptyState
                area="marigold"
                title={filtered ? t("platformCash.ledger.noneFound") : t("platformCash.ledger.noneThisMonth")}
                description={filtered ? undefined : t("platformCash.ledger.noneHint")}
                action={
                  filtered ? (
                    <Button variant="outline" onClick={clear}>
                      {t("platformCash.ledger.clear")}
                    </Button>
                  ) : (
                    <Button asChild>
                      <Link href="/super-cashier/receive">
                        <HandCoins /> {t("platformCash.nav.receive")}
                      </Link>
                    </Button>
                  )
                }
              />
            }
            columns={[
              {
                key: "payer",
                header: t("platformCash.ledger.from2"),
                primary: true,
                cell: (r) => (
                  <div className="flex items-center gap-3">
                    <span className="hidden md:inline-flex">
                      <KindIcon kind={r.kind} size={38} />
                    </span>
                    <div className="min-w-0">
                      <p className="font-medium [overflow-wrap:anywhere]">{payerName(r)}</p>
                      <p className="text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">
                        <bdi>{planLine(r)}</bdi>
                        {r.kind === "STUDENT_AI" && r.student ? (
                          <>
                            {" · "}
                            <bdi className="ltr-nums">{r.student.uniqueId}</bdi>
                          </>
                        ) : null}
                      </p>
                    </div>
                  </div>
                ),
              },
              { key: "receipt", header: t("platformCash.receipt.number"), nowrap: true, mobileHidden: true, cell: (r) => <bdi className="font-mono text-xs ltr-nums">{r.receiptNumber || "—"}</bdi> },
              { key: "when", header: t("platformCash.receipt.date"), meta: true, cell: (r) => f.date(r.paidAt) },
              { key: "method", header: t("platformCash.receive.method"), meta: true, cell: (r) => (r.gateway && r.gateway !== "OFFLINE" ? <Badge tone="info">{t("platformCash.ledger.online")}</Badge> : tx(`enums.payment.${r.method}`, r.method)) },
              { key: "ref", header: t("platformCash.receive.reference"), mobileHidden: true, cell: (r) => <bdi className="font-mono text-xs ltr-nums">{(r.reference !== r.receiptNumber && r.reference) || "—"}</bdi> },
              {
                key: "amount",
                header: t("platformCash.receipt.amount"),
                trailing: true,
                align: "end",
                cell: (r) => (
                  <span className="inline-flex flex-col items-end gap-0.5">
                    <b className={cn("font-display ltr-nums", r.status === "REVERSED" && "font-medium text-muted-foreground line-through")}>{f.money(r.amount)}</b>
                    <span className="md:hidden">{(r.status !== "COMPLETED" || r.reversal) && <PaymentStatusBadge payment={r} />}</span>
                  </span>
                ),
              },
              { key: "status", header: t("common.status"), desktopOnly: true, mobileHidden: true, cell: (r) => <PaymentStatusBadge payment={r} /> },
            ]}
          />
        </>
      )}

      {open && (
        <ReceiptModal
          payment={open}
          onClose={() => setOpen(null)}
          onTakeBack={(p) => {
            setOpen(null);
            setTakeBack(p);
          }}
        />
      )}
      {takeBack && <TakeBackModal payment={takeBack} mode="ask" onClose={() => setTakeBack(null)} onDone={() => void requests.reload()} />}
    </div>
  );
}

/** The cashier's own requests to take a payment back, newest first, each with what was decided. */
function RequestsList({ state }: { state: { data: Reversal[] | undefined; error?: Error; initialLoading: boolean; reload: () => Promise<void> } }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const rows = state.data ?? [];
  if (state.initialLoading)
    return (
      <div className="surface p-2">
        <ListSkeleton rows={4} />
      </div>
    );
  if (state.error && !state.data)
    return (
      <div className="surface">
        <ErrorState error={state.error} onRetry={() => void state.reload()} />
      </div>
    );
  if (rows.length === 0)
    return (
      <div className="surface">
        <EmptyState area="marigold" illustration="done" title={t("platformCash.reversal.noneTitle")} description={t("platformCash.reversal.noneHint")} />
      </div>
    );
  return (
    <ul className="space-y-3" data-testid="reversal-requests">
      {rows.map((r) => (
        <li key={r.id} className="surface p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <AreaIcon area="marigold" size={42}>
              <Undo2 />
            </AreaIcon>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="font-medium leading-snug [overflow-wrap:anywhere]">{r.payer?.name || "—"}</p>
                <Badge tone={REVERSAL_TONE[r.status]}>{tx(`platformCash.reversal.short.${r.status}`)}</Badge>
              </div>
              <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">
                {r.receiptNumber ? <bdi className="ltr-nums font-mono text-xs">{r.receiptNumber}</bdi> : null}
                {r.receiptNumber ? " · " : ""}
                {t("platformCash.reversal.askedOn", { date: f.date(r.createdAt) })}
              </p>
            </div>
            <p className="num-block shrink-0 font-display text-lg font-semibold">{f.money(r.amount)}</p>
          </div>
          <dl className="mt-3 space-y-1.5 rounded-2xl bg-muted/50 px-3.5 py-3 text-sm">
            <div>
              <dt className="inline text-muted-foreground">{t("platformCash.reversal.reason")}: </dt>
              <dd className="inline [overflow-wrap:anywhere]">{r.reason}</dd>
            </div>
            {r.status !== "PENDING" && (
              <div data-testid="reversal-decision">
                <dt className="inline text-muted-foreground">{t("platformCash.reversal.decision")}: </dt>
                <dd className="inline [overflow-wrap:anywhere]">
                  {tx(`platformCash.reversal.long.${r.status}`)}
                  {r.decidedBy ? ` ${t("platformCash.reversal.decidedBy", { name: r.decidedBy.name, date: f.date(r.decidedAt) })}` : ""}
                  {r.decisionNote ? ` “${r.decisionNote}”` : ""}
                  {r.status === "APPROVED" && r.planRolledBack ? ` ${t("platformCash.reversal.rolledBack")}` : ""}
                </dd>
              </div>
            )}
          </dl>
        </li>
      ))}
    </ul>
  );
}
