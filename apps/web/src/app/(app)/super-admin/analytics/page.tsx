"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { BarChart3, Bell, Building2, LogIn, MapPin, MessageCircle, Plus, Sparkles, TrendingUp, UserCheck, UserX, Users } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { hasPermission } from "@/lib/auth/roles";
import { AREA, areaColor, type Area } from "@/lib/areas";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { provinceKey } from "@/lib/pakistan";
import { cn } from "@/lib/utils";
import { AreaChart, BarChart, ChartEmpty, DonutChart, ProgressBar } from "@/components/charts/charts";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { rich, roleArea, slot, SectionTitle, tierArea, TIERS } from "../_parts";

type Period = "7d" | "30d" | "90d" | "1y";
const ROLE_ORDER = ["STUDENT", "PARENT", "TEACHER", "PRINCIPAL", "ADMIN", "CASHIER", "DRIVER", "ALUMNI"];

/** One plain sentence of the summary, with its numbers standing out. */
function Say({ icon, area, children }: { icon: ReactNode; area: Area; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span aria-hidden className={cn("mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl [&_svg]:h-[18px] [&_svg]:w-[18px]", AREA[area].soft, AREA[area].text)}>
        {icon}
      </span>
      <p className="min-w-0 pt-1 text-[15px] leading-relaxed text-foreground/90 sm:text-base">{children}</p>
    </li>
  );
}
const Num = ({ children }: { children: ReactNode }) => <strong className="font-display text-[1.15em] font-semibold text-foreground ltr-nums">{children}</strong>;

export default function AnalyticsPage() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const { user } = useAuth();
  const [period, setPeriod] = useState<Period>("30d");
  const q = useApi<Rec>(E.superAdmin.analytics, { period });
  const d = q.data;
  const loading = q.initialLoading;
  const periodLabel = { "7d": t("platform.analytics.p7"), "30d": t("platform.analytics.p30"), "90d": t("platform.analytics.p90"), "1y": t("platform.analytics.p1y") }[period];

  const series = (key: string) => asList<Rec>(d?.growth?.[key]).map((p) => ({ label: f.dayMonth(p.date), value: Number(p.count) || 0 }));
  const entries = (obj: unknown) => Object.entries((obj ?? {}) as Record<string, number>).sort((a, b) => b[1] - a[1]);
  const toBars = (obj: unknown, labeller: (k: string) => string) =>
    entries(obj)
      .slice(0, 10)
      .map(([k, v]) => ({ label: labeller(k), value: v }));
  const locations = asList<Rec>(d?.locations);
  const maxLoc = Math.max(1, ...locations.map((l) => Number(l.schools) || 0));
  const cityBars = toBars(d?.schools?.byCity, (k) => k);

  const totalUsers = pickNum(d, "users.total");
  const newSchools = pickNum(d, "schools.newInRange");
  const newUsers = pickNum(d, "users.newInRange");
  const never = pickNum(d, "users.neverLoggedIn");
  const byRole = (d?.users?.byRole ?? {}) as Record<string, number>;
  const roleRows = [...ROLE_ORDER.filter((r) => byRole[r]), ...Object.keys(byRole).filter((r) => !ROLE_ORDER.includes(r) && byRole[r])].map((r) => ({ label: tx(`enums.role.${r}`, r), value: byRole[r] ?? 0, color: areaColor(roleArea(r)) }));
  const byPlan = (d?.schools?.byPlan ?? {}) as Record<string, number>;
  const planRows = [...TIERS.filter((p) => byPlan[p]), ...Object.keys(byPlan).filter((p) => !(TIERS as readonly string[]).includes(p) && byPlan[p])].map((p) => ({ label: tx(`enums.plan.${p}`, p), value: byPlan[p] ?? 0, color: areaColor(tierArea(p)) }));

  const growth: { key: string; title: string; area: Area; icon: ReactNode }[] = [
    { key: "users", title: t("platform.analytics.userGrowth"), area: "slate", icon: <Users /> },
    { key: "schools", title: t("platform.analytics.schoolGrowth"), area: "pine", icon: <Building2 /> },
    { key: "messages", title: t("platform.analytics.messageActivity"), area: "teal", icon: <MessageCircle /> },
    { key: "notifications", title: t("platform.analytics.notifActivity"), area: "rose", icon: <Bell /> },
  ];

  return (
    <div className="page-container">
      <PageHeader
        icon={<BarChart3 />}
        title={t("platform.analytics.title")}
        description={t("platform.analytics.subtitle")}
        facts={d && [totalUsers > 0 && t("platform.analytics.factPeople", { n: f.number(totalUsers) }), pickNum(d, "schools.total") > 0 && t("platform.schools.factSchools", { n: pickNum(d, "schools.total") }), pickNum(d, "users.active.dau") > 0 && t("platform.analytics.factActiveToday", { n: f.number(pickNum(d, "users.active.dau")) })]}
        actions={
          <Tabs
            value={period}
            onChange={setPeriod}
            label={t("platform.analytics.period")}
            items={[
              { value: "7d", label: t("platform.analytics.p7") },
              { value: "30d", label: t("platform.analytics.p30") },
              { value: "90d", label: t("platform.analytics.p90") },
              { value: "1y", label: t("platform.analytics.p1y") },
            ]}
          />
        }
      />
      {q.error && !d ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : d && !loading && pickNum(d, "schools.total") === 0 ? (
        // A platform without schools has nothing to chart: one calm card instead of ten empty panels.
        <div className="surface" data-testid="analytics-fresh">
          <EmptyState
            area="indigo"
            title={t("platform.analytics.freshTitle")}
            description={t("platform.analytics.freshBody")}
            action={
              hasPermission(user?.permissions, "SCHOOLS_MANAGE") ? (
                <Button asChild>
                  <Link href="/super-admin/schools?onboard=1">
                    <Plus /> {t("platform.schools.onboard")}
                  </Link>
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className={cn("space-y-8 transition-opacity", q.loading && !loading && "opacity-70")}>
          {/* The story first, in words; the charts below back it up. */}
          <section aria-labelledby="an-short" className="surface relative overflow-hidden p-5 sm:p-7" data-testid="analytics-summary">
            <span aria-hidden className="pointer-events-none absolute -end-16 -top-20 h-56 w-56 rounded-full bg-area-indigo/[.09] blur-2xl" />
            <span aria-hidden className="pointer-events-none absolute -bottom-24 end-24 h-48 w-48 rounded-full bg-area-pine/[.08] blur-2xl" />
            <h2 id="an-short" className="relative mb-4 flex items-center gap-2 text-[13px] font-semibold text-area-indigo">
              <Sparkles className="h-4 w-4" aria-hidden /> {t("platform.analytics.inShort")}
            </h2>
            {loading ? (
              <div className="space-y-3">
                <Skeleton className="h-6 w-4/5" />
                <Skeleton className="h-6 w-3/5" />
                <Skeleton className="h-6 w-2/3" />
              </div>
            ) : (
              <ul className="relative max-w-3xl space-y-3.5">
                <Say icon={<TrendingUp />} area="pine">
                  {newSchools || newUsers
                    ? rich(t("platform.analytics.sayJoined", { period: periodLabel, schools: slot("schools", newSchools), users: slot("users", newUsers) }), { schools: <Num>{f.number(newSchools)}</Num>, users: <Num>{f.number(newUsers)}</Num> })
                    : t("platform.analytics.sayNoneJoined", { period: periodLabel })}
                </Say>
                <Say icon={<UserCheck />} area="leaf">
                  {rich(t("platform.analytics.sayActive", { today: slot("today", pickNum(d, "users.active.dau")), week: slot("week") }), { today: <Num>{f.number(pickNum(d, "users.active.dau"))}</Num>, week: <Num>{f.number(pickNum(d, "users.active.wau"))}</Num> })}
                </Say>
                {never > 0 ? (
                  <Say icon={<UserX />} area="marigold">
                    {rich(t("platform.analytics.sayNever", { n: "{{n}}", total: "{{total}}" }), { n: <Num>{f.number(never)}</Num>, total: <Num>{f.number(totalUsers)}</Num> })}
                  </Say>
                ) : totalUsers > 0 ? (
                  <Say icon={<UserCheck />} area="leaf">
                    {t("platform.analytics.sayAllIn")}
                  </Say>
                ) : null}
              </ul>
            )}
          </section>

          <StatGrid>
            <StatCard loading={loading} area="pine" icon={<Building2 />} label={t("platform.analytics.newSchools")} value={f.number(newSchools)} hint={t("platform.analytics.totalNow", { n: f.number(pickNum(d, "schools.total")) })} />
            <StatCard loading={loading} area="slate" icon={<Users />} label={t("platform.analytics.newUsers")} value={f.number(newUsers)} hint={t("platform.analytics.totalNow", { n: f.number(totalUsers) })} />
            <StatCard loading={loading} area="teal" icon={<MessageCircle />} label={t("platform.analytics.messages")} value={f.number(pickNum(d, "activity.messages.inRange"))} hint={`${t("platform.analytics.notifications")}: ${f.number(pickNum(d, "activity.notifications.inRange"))}`} />
            <StatCard loading={loading} area="indigo" icon={<LogIn />} label={t("platform.analytics.logins")} value={f.number(pickNum(d, "activity.logins.inRange"))} hint={`${t("platform.analytics.neverLoggedIn")}: ${f.number(never)}`} />
          </StatGrid>

          <section aria-labelledby="an-growth">
            <SectionTitle id="an-growth">{t("platform.analytics.growth")}</SectionTitle>
            <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-2">
              {growth.map((g) => {
                const data = series(g.key);
                return (
                  <Panel
                    key={g.key}
                    title={
                      <span className="flex items-center gap-2.5">
                        <span aria-hidden className={cn("flex h-8 w-8 items-center justify-center rounded-lg [&_svg]:h-4 [&_svg]:w-4", AREA[g.area].soft, AREA[g.area].text)}>
                          {g.icon}
                        </span>
                        {g.title}
                      </span>
                    }
                  >
                    {loading ? <Skeleton className="h-[200px]" /> : data.length ? <AreaChart data={data} area={g.area} format={f.number} label={g.title} height={200} /> : <ChartEmpty height={200} message={t("platform.analytics.noGrowth")} />}
                  </Panel>
                );
              })}
            </div>
          </section>

          <section aria-labelledby="an-people">
            <SectionTitle id="an-people">{t("platform.analytics.people")}</SectionTitle>
            <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-3">
              <Panel title={t("platform.analytics.activeUsers")}>
                <div className="space-y-5">
                  {[
                    { k: "dau", label: t("platform.analytics.dau") },
                    { k: "wau", label: t("platform.analytics.wau") },
                    { k: "mau", label: t("platform.analytics.mau") },
                  ].map((r) => {
                    const v = pickNum(d, `users.active.${r.k}`);
                    return (
                      <div key={r.k}>
                        <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
                          <span className="font-medium">{r.label}</span>
                          <span className="text-muted-foreground">{rich(t("platform.analytics.ofTotal", { n: "{{n}}", total: f.number(totalUsers) }), { n: <strong className="font-display text-base font-semibold text-foreground ltr-nums">{f.number(v)}</strong> })}</span>
                        </div>
                        <ProgressBar value={v} max={totalUsers || 1} tone="success" label={r.label} />
                      </div>
                    );
                  })}
                </div>
              </Panel>
              <Panel title={t("platform.analytics.byRole")}>{roleRows.length ? <BarChart data={roleRows} horizontal format={f.number} label={t("platform.analytics.byRole")} height={Math.max(160, roleRows.length * 34)} /> : <EmptyState compact />}</Panel>
              <Panel title={t("platform.analytics.byPlan")}>{planRows.length ? <DonutChart data={planRows} format={f.number} /> : <EmptyState compact />}</Panel>
            </div>
          </section>

          <section aria-labelledby="an-places">
            <SectionTitle id="an-places">{t("platform.analytics.places")}</SectionTitle>
            <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-3">
              <Panel title={t("platform.analytics.locations")}>
                {locations.length === 0 ? (
                  cityBars.length ? (
                    <BarChart data={cityBars} area="pine" format={f.number} label={t("platform.analytics.byCity")} />
                  ) : (
                    <EmptyState compact />
                  )
                ) : (
                  <ul className="max-h-[340px] space-y-4 overflow-y-auto pe-1" aria-label={t("platform.analytics.byCity")}>
                    {locations.map((l) => (
                      <li key={`${l.city}-${l.province}`}>
                        <div className="mb-1.5 flex items-start justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-area-pine" aria-hidden />
                            <span className="truncate">{String(l.city)}</span>
                            <span className="truncate text-xs font-normal text-muted-foreground">{l.province ? tx(provinceKey(String(l.province)), String(l.province)) : ""}</span>
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {t("platform.analytics.schoolsN", { n: f.number(l.schools) })} · {t("platform.analytics.peopleN", { n: f.number(l.users) })}
                          </span>
                        </div>
                        <ProgressBar value={Number(l.schools) || 0} max={maxLoc} label={String(l.city)} />
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
              <Panel title={t("platform.analytics.byProvince")}>
                <DonutChart data={toBars(d?.schools?.byProvince, (k) => tx(provinceKey(k), k))} area="pine" format={f.number} />
              </Panel>
              <Panel title={t("platform.analytics.byType")}>
                <DonutChart data={toBars(d?.schools?.byType, (k) => tx(`enums.tenantType.${k}`))} area="indigo" format={f.number} />
              </Panel>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
