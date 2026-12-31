"use client";

/**
 * The super cashier's home: the drawer, what needs them today (plans that ended or end soon,
 * answers to their take-back requests), the daily jobs, today's and this month's takings and the
 * latest payments. Only money for plans bought from Acadivo; nothing of a school's own.
 */
import { useMemo } from "react";
import Link from "next/link";
import { Banknote, Building2, CalendarClock, CalendarX2, ChevronRight, HandCoins, Lock, LockOpen, Receipt, Sparkles, Undo2 } from "lucide-react";
import { useApi } from "@/lib/api/hooks";
import { PC, type CashDashboard, type PlanPayment, type PlanSummary, type Reversal } from "@/lib/hooks/platformCash";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { ActionTile, TileGrid } from "@/components/ui/action-tile";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Hero } from "@/components/feature/Hero";
import { NeedsYou, type NeedItem } from "@/components/feature/dashboard/NeedsYou";
import { SectionTitle } from "@/app/(app)/super-admin/_parts";
import { KindIcon, PaymentStatusBadge, payerName, usePlanLine } from "./PlanParts";
import { Takings } from "./Takings";

/** Answers of the last week are still news; older ones stay in the list of requests. */
const FRESH_MS = 7 * 86_400_000;

export function freshAnswers(rows: Reversal[] | undefined, now = Date.now()): Reversal[] {
  return (rows ?? []).filter((r) => r.status !== "PENDING" && r.decidedAt && now - new Date(r.decidedAt).getTime() < FRESH_MS);
}

export function SuperCashierHome() {
  const { t } = useI18n();
  const f = useFormat();
  const planLine = usePlanLine();
  const dash = useApi<CashDashboard>(PC.dashboard);
  const sum = useApi<PlanSummary>(PC.summary);
  const latest = useApi<PlanPayment[]>(PC.payments, { page: 1, limit: 6 });
  const reversals = useApi<Reversal[]>(PC.reversals, { page: 1, limit: 50 });
  const d = dash.data;
  const session = d?.session ?? null;
  const open = session?.status === "OPEN";
  const answers = useMemo(() => freshAnswers(reversals.data), [reversals.data]);
  const expired = sum.data?.expired ?? 0;
  const in7 = sum.data?.expiring?.in7 ?? 0;
  const in30 = Math.max(sum.data?.expiring?.in30 ?? d?.expiring?.schools ?? 0, in7);

  const needs: NeedItem[] = [];
  if (d && !open) needs.push({ key: "drawer", area: "marigold", icon: <Lock />, title: t("platformCash.home.needDrawer"), hint: t("platformCash.home.needDrawerHint"), href: "/super-cashier/drawer", action: t("platformCash.drawer.openShort") });
  if (expired > 0) needs.push({ key: "expired", area: "rose", icon: <CalendarX2 />, title: t("platformCash.home.needExpired", { n: expired }), hint: t("platformCash.home.needExpiredHint"), href: "/super-cashier/schools?filter=expired", action: t("platformCash.home.see") });
  if (in7 > 0) needs.push({ key: "in7", area: "marigold", icon: <CalendarClock />, title: t("platformCash.home.needIn7", { n: in7 }), hint: t("platformCash.home.needIn7Hint"), href: "/super-cashier/schools?filter=expiring", action: t("platformCash.home.see") });
  else if (in30 > 0) needs.push({ key: "in30", area: "marigold", icon: <CalendarClock />, title: t("platformCash.home.needIn30", { n: in30 }), href: "/super-cashier/schools?filter=expiring" });
  if (answers.length > 0) {
    const yes = answers.filter((a) => a.status === "APPROVED").length;
    needs.push({ key: "answers", area: "slate", icon: <Undo2 />, title: t("platformCash.home.needAnswers", { n: answers.length }), hint: t("platformCash.home.needAnswersHint", { yes, no: answers.length - yes }), href: "/super-cashier/payments?view=requests" });
  }
  const loading = dash.initialLoading;

  return (
    <div className="page-container" data-testid="super-cashier-home">
      <Hero
        subtitle={t("platformCash.home.subtitle")}
        context={
          d ? (
            <>
              {open ? <LockOpen className="h-3.5 w-3.5" aria-hidden /> : <Lock className="h-3.5 w-3.5" aria-hidden />}
              <span>{open ? t("platformCash.home.drawerOpen") : t("platformCash.home.drawerClosed")}</span>
            </>
          ) : undefined
        }
        actions={
          <Button asChild>
            <Link href="/super-cashier/receive">
              <HandCoins /> {t("platformCash.nav.receive")}
            </Link>
          </Button>
        }
      />
      <div className="space-y-6">
        {dash.error && !d ? (
          <div className="surface">
            <ErrorState error={dash.error} onRetry={() => void dash.reload()} />
          </div>
        ) : (
          <NeedsYou items={needs} loading={loading || sum.initialLoading} allDone={t("platformCash.home.allDone")} />
        )}

        <section aria-labelledby="sc-jobs">
          <SectionTitle id="sc-jobs">{t("dash.dailyJobs")}</SectionTitle>
          <TileGrid className="xl:grid-cols-5">
            <ActionTile area="marigold" icon={<Building2 />} label={t("platformCash.home.jobSchool")} href="/super-cashier/receive?kind=school" testId="tile-school" />
            <ActionTile area="violet" icon={<Sparkles />} label={t("platformCash.home.jobStudent")} href="/super-cashier/receive?kind=student" testId="tile-student" />
            <ActionTile area="marigold" icon={<Receipt />} label={t("platformCash.nav.payments")} href="/super-cashier/payments" count={d?.pendingReversals || undefined} />
            <ActionTile area="pine" icon={<CalendarClock />} label={t("platformCash.nav.schools")} href="/super-cashier/schools" count={expired + in7 || undefined} />
            <ActionTile area="marigold" icon={<Banknote />} label={t("platformCash.nav.drawer")} href="/super-cashier/drawer" />
          </TileGrid>
        </section>

                <section aria-labelledby="sc-today" className="space-y-3">
          <SectionTitle id="sc-today" className="mb-0">
            {t("platformCash.home.today")}
          </SectionTitle>
          {/* A closed drawer is already the first line of "Waiting for you": the card shows only what that line does not say. */}
          {(loading || open || (d?.unconfirmedSessions ?? 0) > 0) && (
            <Link
              href="/super-cashier/drawer"
              data-testid="drawer-card"
              className={cn("surface group flex items-center gap-3.5 p-4 transition duration-200 hover:-translate-y-0.5 hover:shadow-lift sm:p-5", open && "border-success/40 bg-success/[.06]")}
            >
              <span aria-hidden className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px]", open ? "bg-success/15 text-[hsl(var(--success-ink))]" : "bg-muted text-muted-foreground")}>
                {open ? <LockOpen className="h-6 w-6" /> : <Lock className="h-6 w-6" />}
              </span>
              <span className="min-w-0 flex-1">
                {loading ? (
                  <Skeleton className="h-5 w-40" />
                ) : (
                  <>
                    <span className="block font-display font-semibold leading-snug">{open ? t("platformCash.home.drawerOpenSince", { time: f.time(session?.openedAt) }) : t("platformCash.home.drawerClosedLong")}</span>
                    <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground">
                      {open ? t("platformCash.home.drawerOpenHint") : (d?.unconfirmedSessions ?? 0) > 0 ? t("platformCash.home.unconfirmed", { n: d?.unconfirmedSessions ?? 0 }) : t("platformCash.home.drawerClosedHint")}
                    </span>
                  </>
                )}
              </span>
              {open && !loading && (
                <span className="shrink-0 text-end">
                  <span className="block text-xs text-muted-foreground">{t("platformCash.home.cashInDrawer")}</span>
                  <span className="num-block block font-display text-xl font-semibold">{f.money(session?.expected ?? 0)}</span>
                </span>
              )}
              <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
            </Link>
          )}
          <StatGrid cols={3}>
            <StatCard area="marigold" icon={<HandCoins />} label={t("platformCash.home.receivedToday")} value={f.money(d?.today?.received ?? 0)} hint={t("platformCash.takings.count", { n: f.number(d?.today?.count ?? 0) })} loading={loading} />
            <StatCard area="leaf" icon={<Banknote />} label={t("platformCash.home.inCash")} value={f.money(d?.today?.cash ?? 0)} loading={loading} />
            <StatCard area="sky" icon={<Building2 />} label={t("platformCash.home.otherMethods")} value={f.money(d?.today?.nonCash ?? 0)} loading={loading} />
          </StatGrid>
        </section>

        <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
          <Takings summary={sum.data} loading={sum.initialLoading} />
          <section className="surface overflow-hidden" aria-labelledby="sc-latest" data-testid="latest-payments">
            <div className="flex items-center justify-between gap-3 px-4 pb-1 pt-4 sm:px-5">
              <h2 id="sc-latest" className="font-display text-base font-semibold">
                {t("platformCash.home.latest")}
              </h2>
              <Button asChild variant="ghost" size="sm">
                <Link href="/super-cashier/payments">
                  {t("platformCash.home.seeAll")} <ChevronRight className="rtl:rotate-180" />
                </Link>
              </Button>
            </div>
            {latest.initialLoading ? (
              <div className="space-y-2 p-4">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : latest.error && !latest.data ? (
              <ErrorState error={latest.error} onRetry={() => void latest.reload()} />
            ) : (latest.data ?? []).length === 0 ? (
              <EmptyState
                compact
                area="marigold"
                title={t("platformCash.home.noPayments")}
                description={t("platformCash.home.noPaymentsHint")}
                action={
                  <Button asChild>
                    <Link href="/super-cashier/receive">
                      <HandCoins /> {t("platformCash.nav.receive")}
                    </Link>
                  </Button>
                }
              />
            ) : (
              <ul className="divide-y">
                {(latest.data ?? []).map((p) => (
                  <li key={p.id}>
                    <Link href={`/super-cashier/payments?q=${encodeURIComponent(p.receiptNumber ?? "")}`} className="flex min-h-[60px] items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/50 sm:px-5">
                      <KindIcon kind={p.kind} size={38} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium leading-snug">{payerName(p)}</span>
                        <span className="block truncate text-[13px] leading-snug text-muted-foreground">
                          <bdi>{planLine(p)}</bdi> · {f.relative(p.paidAt)}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-0.5">
                        <b className={cn("font-display ltr-nums", p.status === "REVERSED" && "font-medium text-muted-foreground line-through")}>{f.money(p.amount)}</b>
                        {(p.status !== "COMPLETED" || p.reversal) && <PaymentStatusBadge payment={p} />}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <p className="px-1 text-[13px] leading-snug text-muted-foreground">{t("platformCash.onlyPlans")}</p>
      </div>
    </div>
  );
}
