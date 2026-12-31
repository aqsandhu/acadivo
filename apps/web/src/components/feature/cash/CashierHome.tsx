"use client";
/** The school cashier's home: the drawer first, then what waits, the daily jobs, the takings and the latest receipts. */
import { useState } from "react";
import Link from "next/link";
import { Banknote, BookMarked, ChevronRight, ClipboardList, HandCoins, Hourglass, Lock, Receipt, Undo2, UtensilsCrossed, Wallet } from "lucide-react";
import { pkToday, useCashDashboard } from "@/lib/hooks/cash";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Hero } from "@/components/feature/Hero";
import { NeedsYou, type NeedItem } from "@/components/feature/dashboard/NeedsYou";
import { ActionTile, TileGrid } from "@/components/ui/action-tile";
import { Button } from "@/components/ui/button";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { ErrorState } from "@/components/ui/states";
import { DrawerClosedNotice } from "./DrawerGate";
import { ReversalBadge, ReversedBadge } from "./parts";
import { isReversed, ReceiptSheet, useDetailText } from "./receipts";
import type { CashReceipt, CashSession } from "./types";

/** The drawer was opened on an earlier Pakistan day and never closed. */
export const openedBeforeToday = (s: Pick<CashSession, "openedAt"> | null | undefined, now: Date = new Date()) => !!s && pkToday(new Date(s.openedAt)) < pkToday(now);

export function CashierHome() {
  const { t, tx } = useI18n();
  const detailText = useDetailText();
  const f = useFormat();
  const { user } = useAuth();
  const q = useCashDashboard();
  const d = q.data;
  const [open, setOpen] = useState<CashReceipt | null>(null);
  const s = d?.session ?? null;
  const stale = openedBeforeToday(s);

  const needs: NeedItem[] = [];
  if (d) {
    if (stale) needs.push({ key: "stale", area: "marigold", icon: <Lock />, title: t("cash.home.needClose"), hint: t("cash.home.needCloseHint"), href: "/cashier/drawer", action: t("cash.home.actClose") });
    if (d.unconfirmedSessions > 0) needs.push({ key: "unconfirmed", area: "marigold", icon: <Hourglass />, title: t("cash.home.needUnconfirmed", { n: d.unconfirmedSessions }), hint: t("cash.home.needUnconfirmedHint"), href: "/cashier/drawer", action: t("cash.home.actSee") });
    if (d.pendingReversals > 0) needs.push({ key: "reversals", area: "rose", icon: <Undo2 />, title: t("cash.home.needReversals", { n: d.pendingReversals }), hint: t("cash.home.needReversalsHint"), href: "/cashier/receipts?tab=asked", action: t("cash.home.actSee") });
    if ((d.dues?.students ?? 0) > 0) needs.push({ key: "dues", area: "marigold", icon: <ClipboardList />, title: t("cash.home.needDues", { n: d.dues!.students, amount: f.money(d.dues!.amount) }), hint: t("cash.home.needDuesHint"), href: "/cashier/dues", action: t("cash.home.actRemind") });
  }

  return (
    <div className="page-container" data-testid="cashier-home">
      <Hero
        subtitle={t("cash.home.subtitle")}
        context={
          user?.tenant?.name ? (
            <>
              <Wallet className="h-3.5 w-3.5" aria-hidden />
              <span className="truncate">{user.tenant.name}</span>
            </>
          ) : undefined
        }
        actions={
          <>
            <Button asChild>
              <Link href="/cashier/collect">
                <HandCoins /> {t("cash.nav.collect")}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/cashier/drawer">
                <Banknote /> {t("cash.nav.drawer")}
              </Link>
            </Button>
          </>
        }
      />
      {q.error && !d ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : (
        <div className="space-y-6">
          {/* The drawer is the first thing: open or closed decides what the cashier can do today. */}
          {d &&
            (s ? (
              <Link href="/cashier/drawer" data-testid="home-drawer-open" className="surface group flex flex-wrap items-center gap-x-5 gap-y-2 bg-[hsl(var(--area-marigold)/0.08)] p-4 transition hover:shadow-lift focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-5">
                <span className="relative flex h-3 w-3 shrink-0">
                  <span className="absolute inline-flex h-full w-full rounded-full bg-success opacity-60 motion-safe:animate-ping" />
                  <span className="relative inline-flex h-3 w-3 rounded-full bg-success" />
                </span>
                <span className="min-w-0 flex-1 basis-52">
                  <span className="block text-sm text-muted-foreground">{t("cash.home.drawerOpen", { time: stale ? f.dateTime(s.openedAt) : f.time(s.openedAt) })}</span>
                  <span className="num-block block font-display text-3xl font-semibold leading-tight">{f.money(s.expected)}</span>
                  <span className="block text-[13px] text-muted-foreground">{t("cash.drawer.expectedNow")}</span>
                </span>
                <span className="inline-flex items-center gap-1 text-sm font-semibold text-[hsl(var(--primary-ink))]">
                  {t("cash.home.openDrawerPage")} <ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" aria-hidden />
                </span>
              </Link>
            ) : (
              <DrawerClosedNotice />
            ))}
          <NeedsYou items={needs} loading={q.initialLoading} />
          <section aria-labelledby="daily-jobs">
            <h2 id="daily-jobs" className="mb-3 text-base font-semibold">
              {t("dash.dailyJobs")}
            </h2>
            <TileGrid>
              <ActionTile area="marigold" icon={<HandCoins />} label={t("cash.nav.collect")} href="/cashier/collect" />
              <ActionTile area="marigold" icon={<ClipboardList />} label={t("cash.nav.dues")} href="/cashier/dues" count={d?.dues?.students} />
              <ActionTile area="marigold" icon={<Receipt />} label={t("cash.nav.receipts")} href="/cashier/receipts" />
              <ActionTile area="clay" icon={<UtensilsCrossed />} label={t("cash.home.tileCanteen")} href="/cashier/other?tab=canteen" />
              <ActionTile area="clay" icon={<BookMarked />} label={t("cash.home.tileFines")} href="/cashier/other?tab=library" />
              <ActionTile area="marigold" icon={<Banknote />} label={t("cash.nav.drawer")} href="/cashier/drawer" />
            </TileGrid>
          </section>
          <section aria-labelledby="takings">
            <h2 id="takings" className="mb-3 text-base font-semibold">
              {t("cash.home.takings")}
            </h2>
            <StatGrid cols={4}>
              <StatCard area="marigold" icon={<HandCoins />} loading={q.initialLoading} label={t("cash.home.today")} value={f.money(d?.today.received ?? 0)} hint={t("cash.office.receiptsN", { n: d?.today.count ?? 0 })} />
              <StatCard area="marigold" loading={q.initialLoading} label={t("cash.office.inCash")} value={f.money(d?.today.cash ?? 0)} />
              <StatCard area="marigold" loading={q.initialLoading} label={t("cash.office.notCash")} value={f.money(d?.today.nonCash ?? 0)} />
              <StatCard area="marigold" loading={q.initialLoading} label={t("cash.home.month")} value={f.money(d?.month.received ?? 0)} hint={t("cash.office.receiptsN", { n: d?.month.count ?? 0 })} />
            </StatGrid>
          </section>
          {(d?.recent?.length ?? 0) > 0 && (
            <section aria-labelledby="latest-receipts">
              <div className="mb-2 flex items-center justify-between gap-3 px-1">
                <h2 id="latest-receipts" className="text-base font-semibold">
                  {t("cash.home.latest")}
                </h2>
                <Link href="/cashier/receipts" className="text-sm font-semibold text-[hsl(var(--primary-ink))] hover:underline">
                  {t("common.viewAll")}
                </Link>
              </div>
              <ul className="surface divide-y overflow-hidden" data-testid="home-latest">
                {d!.recent.map((r) => (
                  <li key={`${r.source}-${r.id}`}>
                    <button type="button" onClick={() => setOpen(r)} className="flex min-h-[60px] w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{r.payer?.name}</span>
                        <span className="block text-[13px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">
                          {f.time(r.paidAt)} · {tx(`enums.payment.${r.method}`, r.method)} · <bdi>{detailText(r) || tx(`cash.source.${r.source}`, r.source)}</bdi>
                        </span>
                      </span>
                      <span className="inline-flex shrink-0 flex-col items-end gap-0.5">
                        <span className={isReversed(r) ? "num-block font-semibold text-muted-foreground line-through" : "num-block font-semibold"}>{f.money(r.amount)}</span>
                        {isReversed(r) ? <ReversedBadge /> : r.reversal ? <ReversalBadge status={r.reversal.status} /> : null}
                      </span>
                      <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      {open && <ReceiptSheet receipt={open} mode="cashier" scope="school" onClose={() => setOpen(null)} />}
    </div>
  );
}
