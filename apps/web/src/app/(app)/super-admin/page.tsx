"use client";

import Link from "next/link";
import { Activity, Building2, CalendarClock, MessageCircle, Plus, ShieldAlert, Users } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { hasPermission } from "@/lib/auth/roles";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { BarChart, CHART_COLORS, DonutChart } from "@/components/charts/charts";
import { Hero } from "@/components/feature/Hero";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState } from "@/components/ui/states";

export default function SuperAdminDashboard() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const { user } = useAuth();
  const canView = hasPermission(user?.permissions, "ANALYTICS_VIEW");
  const q = useApi<Rec>(canView ? E.superAdmin.dashboard : null);
  const d = q.data;
  const loading = q.initialLoading;

  const byRole = Object.entries((d?.users?.byRole ?? {}) as Record<string, number>).map(([k, v], i) => ({ label: tx(`enums.role.${k}`), value: v, color: CHART_COLORS[i % 5] }));
  const byPlan = ["FREE", "BASIC", "STANDARD", "PREMIUM"].map((p, i) => ({ label: tx(`enums.plan.${p}`), value: pickNum(d?.schools?.byPlan as Rec, p), color: CHART_COLORS[i] }));
  const status = [
    { label: tx("enums.tenantStatus.ACTIVE"), value: pickNum(d?.schools, "active"), color: "hsl(var(--success))" },
    { label: tx("enums.tenantStatus.PENDING"), value: pickNum(d?.schools, "pending"), color: "hsl(var(--warning))" },
    { label: tx("enums.tenantStatus.SUSPENDED"), value: pickNum(d?.schools, "suspended"), color: "hsl(var(--destructive))" },
    { label: t("common.inactive"), value: pickNum(d?.schools, "inactive"), color: "hsl(var(--muted-foreground))" },
  ];

  return (
    <div className="page-container">
      <Hero
        subtitle={t("platform.dash.subtitle")}
        actions={
          hasPermission(user?.permissions, "SCHOOLS_MANAGE") && (
            <Button asChild>
              <Link href="/super-admin/schools?onboard=1">
                <Plus /> {t("platform.schools.onboard")}
              </Link>
            </Button>
          )
        }
      />
      {!canView ? (
        <div className="surface">
          <EmptyState icon={<ShieldAlert className="h-7 w-7" />} title={t("platform.dash.limitedAccess")} description={t("platform.dash.limitedAccessBody")} />
        </div>
      ) : q.error && !d ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : (
        <div className="space-y-6">
          <StatGrid>
            <StatCard loading={loading} icon={<Building2 />} label={t("platform.dash.totalSchools")} value={f.number(pickNum(d, "schools.total"))} hint={t("platform.dash.activeSchools", { n: f.number(pickNum(d, "schools.active")) })} href="/super-admin/schools" />
            <StatCard loading={loading} tone="blue" icon={<Users />} label={t("platform.dash.totalUsers")} value={f.number(pickNum(d, "users.total"))} hint={t("platform.dash.monthlyActive", { n: f.number(pickNum(d, "users.mau")) })} href="/super-admin/users" />
            <StatCard loading={loading} tone="violet" icon={<Activity />} label={t("platform.dash.dailyActive")} value={f.number(pickNum(d, "users.dau"))} hint={t("platform.dash.notificationsToday", { n: f.number(pickNum(d, "activityToday.notifications")) })} />
            <StatCard loading={loading} tone="amber" icon={<CalendarClock />} label={t("platform.dash.expiring")} value={f.number(pickNum(d, "subscriptionsExpiringIn30Days"))} href="/super-admin/subscriptions" />
          </StatGrid>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <Panel title={t("platform.dash.usersByRole")} className="lg:col-span-2">
              {byRole.length ? <BarChart data={byRole} format={f.number} label={t("platform.dash.usersByRole")} /> : <EmptyState compact />}
            </Panel>
            <Panel title={t("platform.dash.schoolStatus")}>
              <DonutChart data={status} center={f.number(pickNum(d, "schools.total"))} centerLabel={t("platform.dash.totalSchools")} format={f.number} />
            </Panel>
          </div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <Panel title={t("platform.dash.schoolsByPlan")}>
              <DonutChart data={byPlan} format={f.number} />
            </Panel>
            <Panel
              title={t("platform.dash.recentSchools")}
              className="lg:col-span-2"
              action={
                <Button asChild variant="ghost" size="sm">
                  <Link href="/super-admin/schools">{t("common.viewAll")}</Link>
                </Button>
              }
            >
              {asList<Rec>(d?.recentSchools).length === 0 ? (
                <EmptyState compact />
              ) : (
                <ul className="divide-y">
                  {asList<Rec>(d?.recentSchools).map((s) => (
                    <li key={String(s.id)}>
                      <Link href={`/super-admin/schools/${s.id}`} className="flex items-center gap-3 py-3 hover:opacity-80">
                        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-sm font-bold text-primary ltr-nums">{String(s.code ?? "").slice(0, 3)}</span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{String(s.name)}</p>
                          <p className="text-xs text-muted-foreground">
                            {tx(`enums.tenantType.${s.type}`)} · {String(s.city ?? "")} · <span className="ltr-nums">{String(s.code ?? "")}</span>
                          </p>
                        </div>
                        <Badge tone="outline">{tx(`enums.plan.${s.subscriptionPlan}`)}</Badge>
                        <Badge tone={toneFor(String(s.status))}>{tx(`enums.tenantStatus.${s.status}`)}</Badge>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <MessageCircle className="h-4 w-4" aria-hidden /> {t("platform.dash.messagesToday")}: <span className="font-semibold ltr-nums">{f.number(pickNum(d, "activityToday.messages"))}</span>
          </p>
        </div>
      )}
    </div>
  );
}
