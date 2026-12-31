"use client";

/**
 * What Acadivo took for plans: the total, schools' plans against students' plans, and by method.
 * `Takings` is the block on the super cashier's home; `PlanSalesSummary` is the fuller one on the
 * super admin's cash page (period chips, by plan, the last twelve months, plans ending).
 */
import { useState } from "react";
import Link from "next/link";
import { Banknote, CalendarClock, CalendarX2, ChevronRight } from "lucide-react";
import { useApi } from "@/lib/api/hooks";
import { PC, amountOf, periodRange, type KeyAmount, type Period, type PlanSummary } from "@/lib/hooks/platformCash";
import { AREA, type Area } from "@/lib/areas";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { BarChart, monthLabel } from "@/components/charts/charts";
import { AreaIcon } from "@/components/ui/area-icon";
import { ChipGroup } from "@/components/ui/chips";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { tierArea } from "@/app/(app)/super-admin/_parts";

const KIND_AREA: Record<string, Area> = { INSTITUTION: "marigold", STUDENT_AI: "violet" };

/** One bar split in two (schools' plans / students' plans) with the two figures under it. */
export function KindSplit({ byKind, total }: { byKind: KeyAmount[] | undefined; total: number }) {
  const { tx } = useI18n();
  const f = useFormat();
  const parts = ["INSTITUTION", "STUDENT_AI"].map((k) => ({ k, amount: amountOf(byKind, k), count: byKind?.find((x) => x.key === k)?.count ?? 0 }));
  const sum = Math.max(1, total || parts.reduce((a, p) => a + p.amount, 0));
  return (
    <div data-testid="kind-split">
      <div className="flex h-3 overflow-hidden rounded-full bg-muted" role="img" aria-label={parts.map((p) => `${tx(`platformCash.kindPlural.${p.k}`)} ${f.money(p.amount)}`).join(", ")}>
        {parts.map((p) => (p.amount > 0 ? <span key={p.k} className={cn("h-full min-w-[4px] border-e-2 border-card last:border-e-0", AREA[KIND_AREA[p.k]!].bar)} style={{ width: `${(p.amount / sum) * 100}%` }} /> : null))}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-4">
        {parts.map((p) => (
          <div key={p.k}>
            <dt className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <span aria-hidden className={cn("h-2.5 w-2.5 shrink-0 rounded-full", AREA[KIND_AREA[p.k]!].bar)} />
              {tx(`platformCash.kindPlural.${p.k}`)}
            </dt>
            <dd className="num-block mt-0.5 font-display text-xl font-semibold">{f.money(p.amount)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Amounts by method (or by plan), largest first, each with a thin bar of its share. */
export function ShareList({ rows, label, area = "marigold", areaOf }: { rows: { key: string; label: string; amount: number; count: number }[]; label: string; area?: Area; areaOf?: (key: string) => Area }) {
  const f = useFormat();
  const { t } = useI18n();
  const shown = rows.filter((r) => r.amount > 0 || r.count > 0).sort((a, b) => b.amount - a.amount);
  const max = Math.max(1, ...shown.map((r) => r.amount));
  if (shown.length === 0) return null;
  return (
    <div>
      <p className="mb-2 text-sm font-medium">{label}</p>
      <ul className="space-y-2.5">
        {shown.map((r) => (
          <li key={r.key}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">
                {r.label} <span className="text-xs text-muted-foreground">· {t("platformCash.takings.countShort", { n: f.number(r.count) })}</span>
              </span>
              <b className="shrink-0 font-display font-semibold ltr-nums">{f.money(r.amount)}</b>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className={cn("block h-full rounded-full", AREA[areaOf ? areaOf(r.key) : area].bar)} style={{ width: `${Math.max(2, (r.amount / max) * 100)}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Home block: this month's takings. */
export function Takings({ summary, loading }: { summary: PlanSummary | undefined; loading: boolean }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  return (
    <section className="surface overflow-hidden" aria-labelledby="takings-title" data-testid="takings">
      <div className="flex items-start gap-3.5 p-5 pb-4">
        <AreaIcon area="marigold" solid size={48}>
          <Banknote />
        </AreaIcon>
        <div className="min-w-0 flex-1">
          <h2 id="takings-title" className="text-sm text-muted-foreground">
            {t("platformCash.takings.thisMonth")}
          </h2>
          {loading ? <Skeleton className="mt-1 h-9 w-36" /> : <p className="num-block font-display text-[32px] font-semibold leading-tight tracking-tight">{f.money(summary?.total ?? 0)}</p>}
          {!loading && <p className="text-[13px] text-muted-foreground">{t("platformCash.takings.count", { n: f.number(summary?.count ?? 0) })}</p>}
        </div>
      </div>
      {!loading && (summary?.total ?? 0) > 0 && (
        <div className="space-y-5 border-t p-5">
          <KindSplit byKind={summary?.byKind} total={summary?.total ?? 0} />
          <ShareList label={t("platformCash.takings.byMethod")} rows={(summary?.byMethod ?? []).map((m) => ({ ...m, label: tx(`enums.payment.${m.key}`, m.key) }))} />
        </div>
      )}
      {!loading && (summary?.total ?? 0) === 0 && <p className="border-t px-5 py-4 text-sm text-muted-foreground">{t("platformCash.takings.none")}</p>}
    </section>
  );
}

const PERIODS: Period[] = ["month", "last", "year"];

/** Super admin: plan sales for a period, with the plans that end soon. */
export function PlanSalesSummary({ schoolsHref }: { schoolsHref?: (filter: "expiring" | "expired") => string }) {
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const [period, setPeriod] = useState<Period>("month");
  const range = periodRange(period);
  const q = useApi<PlanSummary>(PC.summary, period === "month" ? undefined : { from: range.from, to: range.to });
  const s = q.data;
  const label: Record<string, string> = { month: t("platformCash.ledger.thisMonth"), last: t("platformCash.ledger.lastMonth"), year: t("platformCash.ledger.thisYear") };
  if (q.error && !s)
    return (
      <div className="surface">
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      </div>
    );
  const months = (s?.byMonth ?? []).map((m) => ({ label: monthLabel(m.month, locale), value: m.amount }));
  const ending = [
    { k: "in7", n: s?.expiring?.in7 ?? 0, icon: <CalendarClock />, text: t("platformCash.sales.endIn7"), tone: "warning", filter: "expiring" as const },
    { k: "in30", n: s?.expiring?.in30 ?? 0, icon: <CalendarClock />, text: t("platformCash.sales.endIn30"), tone: "quiet", filter: "expiring" as const },
    { k: "ended", n: s?.expired ?? 0, icon: <CalendarX2 />, text: t("platformCash.sales.ended"), tone: "danger", filter: "expired" as const },
  ];
  return (
    <section className="space-y-4" aria-labelledby="plan-sales" data-testid="plan-sales">
      <div className="grid gap-4 lg:grid-cols-3 lg:items-start">
        <div className={cn("surface relative overflow-hidden lg:col-span-2", AREA.marigold.wash)}>
          <span aria-hidden className={cn("absolute inset-y-0 start-0 w-1.5", AREA.marigold.bar)} />
          <div className="flex flex-col gap-4 p-5 sm:p-6">
            <div className="flex items-start gap-3.5">
              <AreaIcon area="marigold" solid size={48}>
                <Banknote />
              </AreaIcon>
              <div className="min-w-0 flex-1">
                <h2 id="plan-sales" className="text-sm text-muted-foreground">
                  {t("platformCash.sales.title")} · {label[period]}
                </h2>
                {q.initialLoading ? <Skeleton className="mt-1 h-10 w-40" /> : <p className="num-block font-display text-[32px] font-semibold leading-tight tracking-tight sm:text-[38px]">{f.money(s?.total ?? 0)}</p>}
                <p className="mt-0.5 text-[13px] text-muted-foreground">{t("platformCash.takings.count", { n: f.number(s?.count ?? 0) })}</p>
              </div>
            </div>
            <ChipGroup single label={t("platformCash.ledger.period")} value={[period]} onChange={(v) => setPeriod((v[0] ?? "month") as Period)} options={PERIODS.map((p) => ({ value: p as string, label: label[p]! }))} />
            {(s?.total ?? 0) > 0 && <KindSplit byKind={s?.byKind} total={s?.total ?? 0} />}
          </div>
        </div>
        <ul className="surface divide-y overflow-hidden" data-testid="plans-ending" aria-label={t("platformCash.sales.endingTitle")}>
          {ending.map((e) => {
            const body = (
              <>
                <span aria-hidden className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] [&_svg]:h-5 [&_svg]:w-5", e.n === 0 ? "bg-muted text-muted-foreground" : e.tone === "danger" ? "bg-destructive/[.12] text-[hsl(var(--destructive-ink))]" : e.tone === "warning" ? "bg-warning/20 text-[hsl(var(--warning-ink))]" : cn(AREA.marigold.soft, AREA.marigold.text))}>
                  {e.icon}
                </span>
                <span className="min-w-0 flex-1 text-sm leading-snug">{e.text}</span>
                <b className="num-block shrink-0 font-display text-xl font-semibold">{q.initialLoading ? "–" : f.number(e.n)}</b>
                {schoolsHref && <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />}
              </>
            );
            return (
              <li key={e.k}>
                {schoolsHref ? (
                  <Link href={schoolsHref(e.filter)} className="flex min-h-[60px] items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50">
                    {body}
                  </Link>
                ) : (
                  <div className="flex min-h-[60px] items-center gap-3 px-4 py-3">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      {(s?.total ?? 0) > 0 && (
        <div className={cn("grid gap-4", (s?.byTier ?? []).length > 0 && "lg:grid-cols-2")}>
          <div className="surface p-5">
            <ShareList label={t("platformCash.takings.byMethod")} rows={(s?.byMethod ?? []).map((m) => ({ ...m, label: tx(`enums.payment.${m.key}`, m.key) }))} />
          </div>
          {/* Only students' plans sold: no school plan to split, so no empty card. */}
          {(s?.byTier ?? []).length > 0 && <div className="surface p-5">
            <ShareList label={t("platformCash.sales.byPlan")} rows={(s?.byTier ?? []).map((m) => ({ ...m, label: tx(`enums.plan.${m.key}`, m.key) }))} areaOf={(k) => tierArea(k)} />
          </div>}
        </div>
      )}
      {months.some((m) => m.value > 0) && (
        <div className="surface p-5">
          <p className="mb-2 text-sm font-medium">{t("platformCash.sales.byMonth")}</p>
          <BarChart data={months} area="marigold" format={f.money} label={t("platformCash.sales.byMonth")} height={200} horizontal={false} />
        </div>
      )}
    </section>
  );
}
