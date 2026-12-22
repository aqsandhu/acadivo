"use client";

import { useState } from "react";
import { BarChart3, Building2, LogIn, MessageCircle, Users } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { provinceKey } from "@/lib/pakistan";
import { AreaChart, BarChart, CHART_COLORS, DonutChart, ProgressBar } from "@/components/charts/charts";
import { Panel } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";

type Period = "7d" | "30d" | "90d" | "1y";

export default function AnalyticsPage() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const [period, setPeriod] = useState<Period>("30d");
  const q = useApi<Rec>(E.superAdmin.analytics, { period });
  const d = q.data;
  const loading = q.initialLoading;

  const series = (key: string) =>
    asList<Rec>(d?.growth?.[key]).map((p) => ({ label: new Date(String(p.date)).toLocaleDateString(undefined, { day: "numeric", month: "short" }), value: Number(p.count) || 0 }));
  const toBars = (obj: unknown, labeller: (k: string) => string) =>
    Object.entries((obj ?? {}) as Record<string, number>)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([k, v], i) => ({ label: labeller(k), value: v, color: CHART_COLORS[i % 5] }));
  const locations = asList<Rec>(d?.locations);
  const maxLoc = Math.max(1, ...locations.map((l) => Number(l.schools) || 0));

  return (
    <div className="page-container">
      <PageHeader
        icon={<BarChart3 />}
        title={t("platform.analytics.title")}
        description={t("platform.analytics.subtitle")}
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
      ) : (
        <div className="space-y-6">
          <StatGrid>
            <StatCard loading={loading} icon={<Building2 />} label={t("platform.analytics.newSchools")} value={f.number(pickNum(d, "schools.newInRange"))} hint={`${t("common.total")}: ${f.number(pickNum(d, "schools.total"))}`} />
            <StatCard loading={loading} tone="blue" icon={<Users />} label={t("platform.analytics.newUsers")} value={f.number(pickNum(d, "users.newInRange"))} hint={`${t("common.total")}: ${f.number(pickNum(d, "users.total"))}`} />
            <StatCard loading={loading} tone="violet" icon={<MessageCircle />} label={t("platform.analytics.messages")} value={f.number(pickNum(d, "activity.messages.inRange"))} hint={`${t("platform.analytics.notifications")}: ${f.number(pickNum(d, "activity.notifications.inRange"))}`} />
            <StatCard loading={loading} tone="amber" icon={<LogIn />} label={t("platform.analytics.logins")} value={f.number(pickNum(d, "activity.logins.inRange"))} hint={`${t("platform.analytics.neverLoggedIn")}: ${f.number(pickNum(d, "users.neverLoggedIn"))}`} />
          </StatGrid>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title={t("platform.analytics.userGrowth")}>{series("users").length ? <AreaChart data={series("users")} format={f.number} label={t("platform.analytics.userGrowth")} /> : <EmptyState compact />}</Panel>
            <Panel title={t("platform.analytics.messageActivity")}>
              {series("messages").length ? <AreaChart data={series("messages")} color={CHART_COLORS[1]} format={f.number} label={t("platform.analytics.messageActivity")} /> : <EmptyState compact />}
            </Panel>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <Panel title={t("platform.analytics.activeUsers")}>
              <div className="space-y-4">
                {[
                  { k: "dau", label: t("platform.analytics.dau") },
                  { k: "wau", label: t("platform.analytics.wau") },
                  { k: "mau", label: t("platform.analytics.mau") },
                ].map((r) => {
                  const v = pickNum(d, `users.active.${r.k}`);
                  const total = pickNum(d, "users.total") || 1;
                  return (
                    <div key={r.k}>
                      <div className="mb-1 flex justify-between text-sm">
                        <span className="text-muted-foreground">{r.label}</span>
                        <span className="font-semibold ltr-nums">{f.number(v)}</span>
                      </div>
                      <ProgressBar value={v} max={total} label={r.label} />
                    </div>
                  );
                })}
              </div>
            </Panel>
            <Panel title={t("platform.analytics.byType")}>
              <DonutChart data={toBars(d?.schools?.byType, (k) => tx(`enums.tenantType.${k}`))} format={f.number} />
            </Panel>
            <Panel title={t("platform.analytics.byProvince")}>
              <DonutChart data={toBars(d?.schools?.byProvince, (k) => tx(provinceKey(k), k))} format={f.number} />
            </Panel>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title={t("platform.analytics.byCity")}>
              {toBars(d?.schools?.byCity, (k) => k).length ? <BarChart data={toBars(d?.schools?.byCity, (k) => k)} format={f.number} /> : <EmptyState compact />}
            </Panel>
            <Panel title={t("platform.analytics.locations")}>
              {locations.length === 0 ? (
                <EmptyState compact />
              ) : (
                <ul className="max-h-[320px] space-y-3 overflow-y-auto pe-1">
                  {locations.map((l) => (
                    <li key={`${l.city}-${l.province}`}>
                      <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                        <span className="font-medium">
                          {String(l.city)} <span className="text-xs text-muted-foreground">{l.province ? tx(provinceKey(String(l.province)), String(l.province)) : ""}</span>
                        </span>
                        <span className="text-xs text-muted-foreground ltr-nums">
                          {f.number(l.schools)} {t("platform.dash.totalSchools")} · {f.number(l.users)} {t("platform.dash.totalUsers")}
                        </span>
                      </div>
                      <ProgressBar value={Number(l.schools) || 0} max={maxLoc} label={String(l.city)} />
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
