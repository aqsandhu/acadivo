"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Activity, BadgeCheck, Ban, Bot, Building2, CalendarClock, ChevronRight, CreditCard, Hourglass, Megaphone, MessageCircle, Plus, Receipt, Search, Send, ShieldAlert, ShieldCheck, Sparkles, Users } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { AREA } from "@/lib/areas";
import { useAuth } from "@/lib/auth/AuthProvider";
import { hasPermission, type SuperAdminPermission } from "@/lib/auth/roles";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { AreaChart } from "@/components/charts/charts";
import { Hero } from "@/components/feature/Hero";
import { NeedsYou, type NeedItem } from "@/components/feature/dashboard/NeedsYou";
import { ActionTile, TileGrid, type ActionTileProps } from "@/components/ui/action-tile";
import { AreaIcon } from "@/components/ui/area-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { PlanPill, roleArea, SchoolMark, SectionTitle, TIERS, tierArea } from "./_parts";

const ROLE_ORDER = ["STUDENT", "PARENT", "TEACHER", "ADMIN", "PRINCIPAL", "CASHIER", "DRIVER", "ALUMNI"];
const roleRank = (role: string) => {
  const i = ROLE_ORDER.indexOf(role);
  return i < 0 ? ROLE_ORDER.length : i;
};

export default function SuperAdminDashboard() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const { user } = useAuth();
  const can = (p: SuperAdminPermission) => hasPermission(user?.permissions, p);
  const canView = can("ANALYTICS_VIEW");
  const canBill = can("SUBSCRIPTIONS_MANAGE");
  const canSchools = can("SCHOOLS_MANAGE");
  const q = useApi<Rec>(canView ? E.superAdmin.dashboard : null);
  const growth = useApi<Rec>(canView ? E.superAdmin.analytics : null, { period: "30d" });
  // Payments that a gateway started and never finished: someone has to look at them.
  const waitingPay = useApi<unknown>(canBill ? E.superAdmin.payments : null, { status: "PENDING", limit: 1 });
  // The newest money in: the three latest payments, so the owner sees them without opening the ledger.
  const lastPay = useApi<Rec[]>(canBill ? E.superAdmin.payments : null, { page: 1, limit: 3 });
  const d = q.data;
  const loading = q.initialLoading;

  const pending = pickNum(d, "schools.pending");
  const suspended = pickNum(d, "schools.suspended");
  const inactive = pickNum(d, "schools.inactive");
  const expiring = pickNum(d, "subscriptionsExpiringIn30Days");
  const payWaiting = waitingPay.meta?.total ?? 0;
  const totalSchools = pickNum(d, "schools.total");

  const needs: NeedItem[] = [];
  if (pending > 0 && canSchools)
    needs.push({ key: "pending", area: "pine", icon: <Hourglass />, title: t("platform.dash.needPending", { n: f.number(pending) }), hint: t("platform.dash.needPendingHint"), href: "/super-admin/schools?status=PENDING", action: t("platform.dash.review") });
  if (expiring > 0 && canBill)
    needs.push({ key: "expiring", area: "marigold", icon: <CalendarClock />, title: t("platform.dash.needExpiring", { n: f.number(expiring) }), hint: t("platform.dash.needExpiringHint"), href: "/super-admin/subscriptions?tab=subs&expiring=1", action: t("platform.dash.see") });
  if (payWaiting > 0 && canBill)
    needs.push({ key: "pay", area: "marigold", icon: <Receipt />, title: t("platform.dash.needPayments", { n: f.number(payWaiting) }), hint: t("platform.dash.needPaymentsHint"), href: "/super-admin/payments?status=PENDING" });
  if (suspended > 0 && canSchools)
    needs.push({ key: "suspended", area: "rose", icon: <Ban />, title: t("platform.dash.needSuspended", { n: f.number(suspended) }), hint: t("platform.dash.needSuspendedHint"), href: "/super-admin/schools?status=SUSPENDED" });
  if (inactive > 0 && canSchools)
    needs.push({ key: "inactive", area: "slate", icon: <Building2 />, title: t("platform.dash.needInactive", { n: f.number(inactive) }), hint: t("platform.dash.needInactiveHint"), href: "/super-admin/schools?status=INACTIVE" });

  const tiles: (ActionTileProps & { need: SuperAdminPermission })[] = [
    { need: "SCHOOLS_MANAGE", area: "pine", icon: <Plus />, label: t("platform.dash.jobAddSchool"), href: "/super-admin/schools?onboard=1", testId: "tile-onboard" },
    { need: "SUBSCRIPTIONS_MANAGE", area: "marigold", icon: <Receipt />, label: t("platform.dash.jobPayment"), href: "/super-admin/payments?record=1", testId: "tile-payment" },
    { need: "ANNOUNCEMENTS_SEND", area: "coral", icon: <Send className="rtl:-scale-x-100" />, label: t("platform.dash.jobAnnounce"), href: "/super-admin/broadcast" },
    { need: "ADS_MANAGE", area: "rose", icon: <Megaphone />, label: t("platform.dash.jobAds"), href: "/super-admin/ads" },
    { need: "SUBSCRIPTIONS_MANAGE", area: "marigold", icon: <CreditCard />, label: t("platform.dash.jobPlans"), href: "/super-admin/subscriptions" },
    { need: "USERS_DATA_VIEW", area: "slate", icon: <Search />, label: t("platform.dash.jobPeople"), href: "/super-admin/users" },
    { need: "SUBSCRIPTIONS_MANAGE", area: "violet", icon: <Sparkles />, label: t("platform.dash.jobStudentAi"), href: "/super-admin/student-ai" },
    { need: "SUBSCRIPTIONS_MANAGE", area: "violet", icon: <Bot />, label: t("platform.dash.jobAi"), href: "/super-admin/ai" },
    { need: "SUPER_ADMINS_MANAGE", area: "slate", icon: <ShieldCheck />, label: t("platform.dash.jobTeam"), href: "/super-admin/team" },
  ];
  const jobs = tiles.filter((x) => can(x.need)).slice(0, 8);

  const roleCounts = (d?.users?.byRole ?? {}) as Record<string, number>;
  const roles = Object.keys(roleCounts)
    .sort((a, b) => roleRank(a) - roleRank(b))
    .map((k) => ({ key: k, label: tx(`enums.role.${k}`), value: Number(roleCounts[k]) || 0 }));
  const roleSum = Math.max(1, roles.reduce((a, r) => a + r.value, 0));
  const totalUsers = pickNum(d, "users.total");
  const plans = TIERS.map((p) => ({ tier: p, value: pickNum(d?.schools?.byPlan as Rec, p) }));
  const series = asList<Rec>(growth.data?.growth?.users).map((p) => ({ label: f.dayMonth(p.date), value: Number(p.count) || 0 }));
  const newUsers = pickNum(growth.data, "users.newInRange");
  const recent = asList<Rec>(d?.recentSchools);
  // A brand-new platform: no school yet. Zeros and "all in order" say nothing; show the way in instead.
  const fresh = canView && !loading && Boolean(d) && totalSchools === 0;
  const firstSteps: { key: string; need: SuperAdminPermission; area: "pine" | "marigold" | "slate"; icon: ReactNode; title: string; hint: string; href: string }[] = [
    { key: "school", need: "SCHOOLS_MANAGE", area: "pine", icon: <Building2 />, title: t("platform.dash.step1"), hint: t("platform.dash.step1Hint"), href: "/super-admin/schools?onboard=1" },
    { key: "plans", need: "SUBSCRIPTIONS_MANAGE", area: "marigold", icon: <CreditCard />, title: t("platform.dash.step2"), hint: t("platform.dash.step2Hint"), href: "/super-admin/subscriptions" },
    { key: "team", need: "SUPER_ADMINS_MANAGE", area: "slate", icon: <ShieldCheck />, title: t("platform.dash.step3"), hint: t("platform.dash.step3Hint"), href: "/super-admin/team" },
  ];
  const steps = firstSteps.filter((x) => can(x.need));

  return (
    <div className="page-container">
      <Hero
        subtitle={canView ? t("platform.dash.subtitle") : t("platform.dash.subtitleLimited")}
        context={
          canView && d && !fresh ? (
            <>
              <Building2 className="h-3.5 w-3.5" aria-hidden />
              <span>{t("platform.dash.heroContext", { schools: f.number(totalSchools), users: f.number(totalUsers) })}</span>
            </>
          ) : undefined
        }
        actions={
          canSchools && (
            <Button asChild>
              <Link href="/super-admin/schools?onboard=1">
                <Plus /> {t("platform.schools.onboard")}
              </Link>
            </Button>
          )
        }
      />
      <div className="space-y-6">
        {fresh && steps.length > 0 ? (
          <section className="surface overflow-hidden" data-testid="sa-first-steps" aria-labelledby="sa-first-title">
            <div className={cn("flex items-start gap-3.5 p-5 pb-4", AREA.pine.wash)}>
              <AreaIcon area="pine" solid size={48}>
                <Sparkles />
              </AreaIcon>
              <div className="min-w-0">
                <h2 id="sa-first-title" className="font-display text-lg font-semibold leading-snug">
                  {t("platform.dash.firstTitle")}
                </h2>
                <p className="mt-0.5 text-sm text-muted-foreground">{t("platform.dash.firstBody")}</p>
              </div>
            </div>
            <ol className="divide-y border-t">
              {steps.map((st, i) => (
                <li key={st.key}>
                  <Link href={st.href} className="group flex min-h-[72px] items-center gap-3.5 px-4 py-3.5 transition-colors hover:bg-muted/50 sm:px-5">
                    <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted font-display text-sm font-semibold ltr-nums">
                      {f.number(i + 1)}
                    </span>
                    <span className="hidden sm:block">
                      <AreaIcon area={st.area} size={42}>
                        {st.icon}
                      </AreaIcon>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium leading-snug">{st.title}</span>
                      <span className="mt-0.5 block text-[13px] text-muted-foreground">{st.hint}</span>
                    </span>
                    {i === 0 ? (
                      <span className="shrink-0 rounded-full bg-primary px-3.5 py-1.5 text-[13px] font-semibold text-primary-foreground transition-transform group-active:scale-95">{t("platform.dash.startHere")}</span>
                    ) : (
                      <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
                    )}
                  </Link>
                </li>
              ))}
            </ol>
          </section>
        ) : (
          canView && (q.error && !d ? null : <NeedsYou items={needs} loading={loading} allDone={t("platform.dash.allDone")} />)
        )}

        {jobs.length > 0 && (
          <section aria-labelledby="sa-jobs">
            <SectionTitle id="sa-jobs">{t("dash.dailyJobs")}</SectionTitle>
            <TileGrid className="xl:grid-cols-8">
              {jobs.map(({ need: _need, ...tile }) => (
                <ActionTile key={String(tile.href)} {...tile} />
              ))}
            </TileGrid>
          </section>
        )}

        {!canView ? (
          jobs.length > 0 ? (
            <p className="flex items-start gap-2.5 rounded-2xl border bg-card px-4 py-3 text-sm text-muted-foreground" data-testid="sa-limited">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
              <span>{t("platform.dash.limitedNote")}</span>
            </p>
          ) : (
            <div className="surface">
              <EmptyState icon={<ShieldAlert className="h-7 w-7" />} title={t("platform.dash.limitedAccess")} description={t("platform.dash.limitedNone")} />
            </div>
          )
        ) : fresh ? (
          <p className="px-1 text-sm text-muted-foreground" data-testid="sa-fresh-note">
            {t("platform.dash.freshNote")}
          </p>
        ) : q.error && !d ? (
          <div className="surface">
            <ErrorState error={q.error} onRetry={() => void q.reload()} />
          </div>
        ) : (
          <section aria-labelledby="sa-pulse" className="space-y-4">
            <SectionTitle
              id="sa-pulse"
              className="mb-0"
              action={
                <Button asChild variant="ghost" size="sm">
                  <Link href="/super-admin/analytics">
                    {t("platform.dash.fullAnalytics")} <ChevronRight className="rtl:rotate-180" />
                  </Link>
                </Button>
              }
            >
              {t("platform.dash.pulse")}
            </SectionTitle>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 lg:items-start">
              {/* Lead card: the people on the platform and how they grow. */}
              <div className="surface flex flex-col overflow-hidden lg:col-span-2" data-testid="sa-lead">
                <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 p-5 pb-2">
                  <div className="flex items-start gap-3.5">
                    <AreaIcon area="slate" solid size={48}>
                      <Users />
                    </AreaIcon>
                    <div>
                      <p className="text-sm text-muted-foreground">{t("platform.dash.peopleOn")}</p>
                      {loading ? <Skeleton className="mt-1 h-9 w-28" /> : <p className="num-block font-display text-[34px] font-semibold leading-none tracking-tight sm:text-[40px]">{f.number(totalUsers)}</p>}
                    </div>
                  </div>
                  <dl className="grid grid-cols-3 gap-x-5 gap-y-1 text-start sm:gap-x-8">
                    {[
                      { k: "dau", label: t("platform.dash.dailyActive"), v: pickNum(d, "users.dau"), cls: "text-[hsl(var(--success-ink))]" },
                      { k: "mau", label: t("platform.dash.activeMonth"), v: pickNum(d, "users.mau"), cls: "" },
                      { k: "new", label: t("platform.dash.new30"), v: newUsers, cls: "" },
                    ].map((s) => (
                      <div key={s.k}>
                        <dt className="text-xs text-muted-foreground">{s.label}</dt>
                        <dd className={cn("num-block font-display text-xl font-semibold", s.cls)}>{loading ? "–" : f.number(s.v)}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
                <div className="px-3 pb-1 pt-2 sm:px-4">
                  {growth.initialLoading ? (
                    <Skeleton className="mx-2 mb-3 h-[168px]" />
                  ) : series.length < 4 ? null : series.length ? (
                    <AreaChart data={series} area="slate" format={f.number} label={t("platform.dash.growthTitle")} height={176} />
                  ) : (
                    <p className="px-2 py-10 text-center text-sm text-muted-foreground">{t("platform.dash.noGrowth")}</p>
                  )}
                </div>
                {/* Who these people are: one bar in the colours each role has everywhere, with the figures under it. */}
                {!loading && roles.length > 0 && (
                  <div className="px-5 pb-4 pt-3" data-testid="sa-roles">
                    <p className="mb-2 text-sm font-medium">{t("platform.dash.whoTheyAre")}</p>
                    <div className="flex h-3 overflow-hidden rounded-full bg-muted" role="img" aria-label={roles.map((r) => `${r.label} ${r.value}`).join(", ")}>
                      {roles.map((r) => (r.value > 0 ? <span key={r.key} className={cn("h-full min-w-[3px] border-e-2 border-card last:border-e-0", AREA[roleArea(r.key)].bar)} style={{ width: `${(r.value / roleSum) * 100}%` }} /> : null))}
                    </div>
                    <ul className="mt-3 grid grid-cols-2 gap-x-5 gap-y-2 sm:grid-cols-4">
                      {roles.map((r) => (
                        <li key={r.key} className="flex items-center justify-between gap-2 text-sm">
                          <span className="inline-flex min-w-0 items-center gap-2">
                            <span aria-hidden className={cn("h-2.5 w-2.5 shrink-0 rounded-full", AREA[roleArea(r.key)].bar)} />
                            <span className="truncate text-muted-foreground">{r.label}</span>
                          </span>
                          <span className="font-display font-semibold ltr-nums">{f.number(r.value)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <Link href="/super-admin/analytics" className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-1 border-t px-5 py-3 text-[13px] text-muted-foreground transition-colors hover:bg-muted/40">
                  <span className="font-medium text-foreground/80">{t("platform.dash.todayLine")}</span>
                  <span className="inline-flex items-center gap-1.5">
                    <Activity className={cn("h-4 w-4", AREA.rose.text)} aria-hidden />
                    {t("platform.dash.notificationsToday", { n: f.number(pickNum(d, "activityToday.notifications")) })}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <MessageCircle className={cn("h-4 w-4", AREA.teal.text)} aria-hidden />
                    {t("platform.dash.messagesN", { n: f.number(pickNum(d, "activityToday.messages")) })}
                  </span>
                </Link>
              </div>

              {/* Schools: how many, in what state, on which plan. */}
              <div className="surface flex flex-col p-5" data-testid="sa-schools">
                <Link href="/super-admin/schools" className="group flex items-start gap-3.5">
                  <AreaIcon area="pine" solid size={48}>
                    <Building2 />
                  </AreaIcon>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-muted-foreground">{t("platform.dash.totalSchools")}</p>
                    {loading ? <Skeleton className="mt-1 h-9 w-16" /> : <p className="num-block font-display text-[34px] font-semibold leading-none tracking-tight sm:text-[40px]">{f.number(totalSchools)}</p>}
                  </div>
                  <ChevronRight className="mt-1 h-5 w-5 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" aria-hidden />
                </Link>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {pending + suspended + inactive === 0 ? (
                    !loading && totalSchools > 0 && (
                      <Badge tone="success">
                        <BadgeCheck className="h-3.5 w-3.5" aria-hidden /> {t("platform.dash.allActive")}
                      </Badge>
                    )
                  ) : (
                    <>
                      <Badge tone="quiet">{t("platform.dash.activeSchools", { n: f.number(pickNum(d, "schools.active")) })}</Badge>
                      {pending > 0 && <Badge tone="warning">{t("platform.dash.nPending", { n: f.number(pending) })}</Badge>}
                      {suspended > 0 && <Badge tone="danger">{t("platform.dash.nSuspended", { n: f.number(suspended) })}</Badge>}
                      {inactive > 0 && <Badge tone="neutral">{t("platform.dash.nInactive", { n: f.number(inactive) })}</Badge>}
                    </>
                  )}
                </div>
                <div className="mt-5">
                  <p className="mb-2 text-sm font-medium">{t("platform.dash.schoolsByPlan")}</p>
                  <div className="flex h-3 overflow-hidden rounded-full bg-muted" role="img" aria-label={plans.map((p) => `${tx(`enums.plan.${p.tier}`)} ${p.value}`).join(", ")}>
                    {plans.map((p) => (p.value > 0 ? <span key={p.tier} className={cn("h-full border-e-2 border-card last:border-e-0", AREA[tierArea(p.tier)].bar)} style={{ width: `${(p.value / Math.max(1, totalSchools)) * 100}%` }} /> : null))}
                  </div>
                  <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
                    {plans.map((p) => (
                      <li key={p.tier} className={cn("flex items-center justify-between gap-2 text-sm", p.value === 0 && "opacity-55")}>
                        <span className="inline-flex min-w-0 items-center gap-2">
                          <span aria-hidden className={cn("h-2.5 w-2.5 shrink-0 rounded-full", AREA[tierArea(p.tier)].bar)} />
                          <span className="truncate">{tx(`enums.plan.${p.tier}`)}</span>
                        </span>
                        <span className="font-display font-semibold ltr-nums">{f.number(p.value)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 lg:items-start">
              <div className={cn("surface overflow-hidden", canBill ? "lg:col-span-2" : "lg:col-span-3")}>
                <div className="flex items-center justify-between gap-3 p-5 pb-2">
                  <h3 className="text-[15px] font-semibold">{t("platform.dash.recentSchools")}</h3>
                  <Button asChild variant="ghost" size="sm">
                    <Link href="/super-admin/schools">{t("common.viewAll")}</Link>
                  </Button>
                </div>
                {loading ? (
                  <div className="space-y-3 p-5 pt-2">
                    <Skeleton className="h-12" />
                    <Skeleton className="h-12" />
                    <Skeleton className="h-12" />
                  </div>
                ) : recent.length === 0 ? (
                  <EmptyState
                    compact
                    className="pb-6"
                    title={t("platform.dash.noSchoolsYet")}
                    action={
                      canSchools ? (
                        <Button asChild size="sm">
                          <Link href="/super-admin/schools?onboard=1">
                            <Plus /> {t("platform.schools.onboard")}
                          </Link>
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  <ul className="divide-y">
                    {recent.map((s) => (
                      <li key={String(s.id)}>
                        <Link href={`/super-admin/schools/${s.id}`} className="group flex min-h-[64px] items-center gap-3 px-5 py-3 transition-colors hover:bg-muted/50">
                          <SchoolMark name={s.name} code={s.code} size={42} />
                          <div className="min-w-0 flex-1">
                            <p className="font-medium leading-snug [overflow-wrap:anywhere]">{String(s.name)}</p>
                            <p className="mt-0.5 text-[13px] text-muted-foreground">
                              {[tx(`enums.tenantType.${s.type}`), String(s.city ?? "")].filter(Boolean).join(" · ")} · {t("platform.dash.joinedAgo", { when: f.relative(s.createdAt) })}
                            </p>
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2">
                            <PlanPill tier={s.subscriptionPlan} />
                            {s.status !== "ACTIVE" && <Badge tone={s.status === "PENDING" ? "warning" : s.status === "SUSPENDED" ? "danger" : "neutral"}>{s.status === "INACTIVE" ? t("common.inactive") : tx(`enums.tenantStatus.${s.status}`)}</Badge>}
                          </div>
                          <ChevronRight className="hidden h-4 w-4 shrink-0 text-muted-foreground/60 rtl:rotate-180 sm:block" aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {canBill && (
                <div className="surface overflow-hidden" data-testid="sa-payments">
                  <div className="flex items-center justify-between gap-3 p-5 pb-2">
                    <h3 className="text-[15px] font-semibold">{t("platform.dash.latestPayments")}</h3>
                    <Button asChild variant="ghost" size="sm">
                      <Link href="/super-admin/payments">{t("common.viewAll")}</Link>
                    </Button>
                  </div>
                  {lastPay.initialLoading ? (
                    <div className="space-y-3 p-5 pt-2">
                      <Skeleton className="h-12" />
                      <Skeleton className="h-12" />
                    </div>
                  ) : asList<Rec>(lastPay.data).length === 0 ? (
                    <EmptyState
                      compact
                      className="pb-6"
                      area="marigold"
                      title={t("platform.dash.noPaymentsYet")}
                      description={t("platform.dash.noPaymentsHint")}
                      action={
                        <Button asChild size="sm">
                          <Link href="/super-admin/payments?record=1">
                            <Receipt /> {t("platform.dash.jobPayment")}
                          </Link>
                        </Button>
                      }
                    />
                  ) : (
                    <ul className="divide-y">
                      {asList<Rec>(lastPay.data).map((r) => (
                        <li key={String(r.id)}>
                          <Link href="/super-admin/payments" className="flex min-h-[64px] items-center gap-3 px-5 py-3 transition-colors hover:bg-muted/50">
                            <AreaIcon area={r.kind === "STUDENT_AI" ? "violet" : "marigold"} size={40}>
                              {r.kind === "STUDENT_AI" ? <Sparkles /> : <Building2 />}
                            </AreaIcon>
                            <div className="min-w-0 flex-1">
                              <p className="font-medium leading-snug [overflow-wrap:anywhere]">{pickStr(r, "school.name") || t("platform.dash.studentAiPlan")}</p>
                              <p className="mt-0.5 text-[13px] text-muted-foreground">
                                {r.kind === "STUDENT_AI" ? t("platform.dash.studentAiPlan") : r.tier ? tx(`enums.plan.${r.tier}`) : ""}
                                {(r.kind === "STUDENT_AI" || r.tier) && <span aria-hidden> · </span>}
                                {f.relative(r.paidAt ?? r.createdAt)}
                              </p>
                            </div>
                            <b className="font-display shrink-0 ltr-nums">{f.money(pickNum(r, "amount"))}</b>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
