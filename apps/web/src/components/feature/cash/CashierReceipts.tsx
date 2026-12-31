"use client";
/** The cashier's own receipts, day by day, with a method filter; and the take-back requests they sent. */
import { Suspense, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, ChevronLeft, ChevronRight, Receipt, Undo2 } from "lucide-react";
import { useApi } from "@/lib/api/hooks";
import { CASH, pkToday, shiftDay } from "@/lib/hooks/cash";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { DateField } from "@/components/ui/date-field";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Line, ReversalBadge } from "./parts";
import { isReversed, ReceiptsTable } from "./receipts";
import type { CashReversal, Daybook } from "./types";

type Tab = "mine" | "asked";

export function CashierReceipts() {
  return (
    <Suspense>
      <Inner />
    </Suspense>
  );
}

function Inner() {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const wanted = sp?.get("tab") === "asked" ? "asked" : "mine";
  const [tab, setTab] = useState<Tab>(wanted);
  useEffect(() => setTab(wanted), [wanted]);
  const asked = useApi<CashReversal[]>(CASH.reversals, { status: "PENDING", page: 1, limit: 1 });
  return (
    <div className="page-container" data-testid="cashier-receipts">
      <PageHeader icon={<Receipt />} area="marigold" title={t("cash.receipts.title")} description={t("cash.receipts.sub")} />
      <Tabs
        className="mb-5"
        label={t("cash.receipts.title")}
        value={tab}
        onChange={(v) => {
          setTab(v);
          router.replace(`${pathname}?tab=${v}`);
        }}
        items={[
          { value: "mine", label: t("cash.receipts.tabMine"), icon: <Receipt /> },
          { value: "asked", label: t("cash.receipts.tabAsked"), icon: <Undo2 />, count: asked.meta?.total || undefined },
        ]}
      />
      {tab === "mine" ? <Mine /> : <Asked />}
    </div>
  );
}

function Mine() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const today = pkToday();
  const [date, setDate] = useState(today);
  const [method, setMethod] = useState("ALL");
  const q = useApi<Daybook>(CASH.daybook, { date });
  const isToday = date === today;
  const all = q.data?.receipts;
  const methods = useMemo(() => Array.from(new Set((all ?? []).map((r) => r.method))), [all]);
  const rows = useMemo(() => (method === "ALL" ? all : all?.filter((r) => r.method === method)), [all, method]);
  const total = (rows ?? []).filter((r) => !isReversed(r)).reduce((n, r) => n + r.amount, 0);
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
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
      {methods.length > 1 && (
        <ChipGroup
          single
          className="mb-3"
          label={t("school.fees.method")}
          value={[methods.includes(method) ? method : "ALL"]}
          onChange={(v) => setMethod(v[0] ?? "ALL")}
          options={[{ value: "ALL", label: t("common.all") }, ...methods.map((m) => ({ value: m, label: tx(`enums.payment.${m}`, m) }))]}
        />
      )}
      {rows && rows.length > 0 && (
        <p className="mb-3 px-1 text-sm text-muted-foreground" data-testid="receipts-total">
          {t("cash.receipts.dayLine", { n: rows.filter((r) => !isReversed(r)).length, amount: f.money(total) })}
        </p>
      )}
      <ReceiptsTable
        rows={q.data ? rows : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        mode="cashier"
        scope="school"
        empty={<EmptyState area="marigold" title={isToday ? t("cash.receipts.noneToday") : t("cash.receipts.noneDay")} description={t("cash.receipts.noneHint")} />}
      />
    </div>
  );
}

/** Requests to take a receipt back, newest first, with what the office decided. */
function Asked() {
  const { t } = useI18n();
  const f = useFormat();
  const [page, setPage] = useState(1);
  const q = useApi<CashReversal[]>(CASH.reversals, { page, limit: 20 });
  const rows = Array.isArray(q.data) ? q.data : [];
  const pages = q.meta?.totalPages ?? 1;
  if (q.initialLoading)
    return (
      <div className="surface p-4">
        <ListSkeleton rows={3} />
      </div>
    );
  if (q.error && !q.data)
    return (
      <div className="surface">
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      </div>
    );
  if (rows.length === 0)
    return (
      <div className="surface">
        <EmptyState area="marigold" icon={<Undo2 className="h-7 w-7" aria-hidden />} title={t("cash.receipts.noAsked")} description={t("cash.receipts.noAskedHint")} />
      </div>
    );
  return (
    <>
      <ul className="grid gap-4 lg:grid-cols-2" data-testid="my-reversals">
        {rows.map((r) => (
          <li key={r.id} className="surface p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="num-block font-display text-xl font-semibold leading-snug">{f.money(r.amount)}</p>
                <p className="text-sm [overflow-wrap:anywhere]">
                  <bdi>{r.payer?.name}</bdi> · <bdi dir="ltr" className="font-mono text-[13px] text-muted-foreground">{r.receiptNumber}</bdi>
                </p>
              </div>
              <ReversalBadge status={r.status} />
            </div>
            <div className="mt-2 divide-y text-sm">
              <Line label={t("cash.reversal.reason")} value={<span className="font-normal">{r.reason}</span>} className="items-start [&>span:last-child]:max-w-[65%] [&>span:last-child]:whitespace-normal [&>span:last-child]:text-end" />
              <Line label={t("cash.reversal.askedOn")} value={f.dateTime(r.createdAt)} />
            </div>
            <p className="mt-3 rounded-2xl bg-muted/60 px-4 py-2.5 text-sm">
              {r.status === "PENDING"
                ? t("cash.reversal.pendingCashier")
                : r.status === "APPROVED"
                  ? t("cash.reversal.approvedBy", { name: r.decidedBy?.name ?? "—", when: f.dateTime(r.decidedAt) })
                  : t("cash.reversal.rejectedBy", { name: r.decidedBy?.name ?? "—", when: f.dateTime(r.decidedAt) })}
              {r.decisionNote ? ` — ${r.decisionNote}` : ""}
            </p>
          </li>
        ))}
      </ul>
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
    </>
  );
}
