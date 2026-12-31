"use client";

import { useUrlTab } from "@/lib/hooks/useUrlTab";
import { useState } from "react";
import { BarChart3, BookCheck, LogIn, MessageCircle, BellRing } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { DonutChart, ProgressBar } from "@/components/charts/charts";
import { AcademicReport, AttendanceReport } from "@/components/feature/SchoolReports";
import { Panel } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { ErrorState, Spinner } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { shown } from "@/lib/i18n/names";

type Tab = "performance" | "attendance" | "engagement" | "enrollment";

export default function AdminAnalytics() {
  const { t } = useI18n();
  const [tab, setTab] = useUrlTab<Tab>("performance", ["performance", "attendance", "engagement", "enrollment"]);
  return (
    <div className="page-container">
      <PageHeader icon={<BarChart3 />} title={t("nav.analytics")} description={t("school.reports.subtitle")} />
      <Tabs
        className="mb-6"
        value={tab}
        onChange={setTab}
        items={[
          { value: "performance", label: t("school.reports.performance") },
          { value: "attendance", label: t("school.reports.attendance") },
          { value: "engagement", label: t("school.reports.engagement") },
          { value: "enrollment", label: t("school.reports.enrollment") },
        ]}
      />
      {tab === "performance" && <AcademicReport path={E.schoolAdmin.reportPerformance} withTerm={false} />}
      {tab === "attendance" && <AttendanceReport path={E.schoolAdmin.reportAttendance} />}
      {tab === "engagement" && <Engagement />}
      {tab === "enrollment" && <Enrollment />}
    </div>
  );
}

function Engagement() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.schoolAdmin.reportEngagement);
  const d = q.data;
  if (q.initialLoading) return <Spinner />;
  if (!d) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;
  return (
    <div className="space-y-6">
      <StatGrid>
        <StatCard icon={<LogIn />} label={t("platform.analytics.logins")} value={f.number(pickNum(d, "logins.total"))} hint={`${f.number(pickNum(d, "logins.uniqueUsers"))} ${t("platform.dash.totalUsers")}`} />
        <StatCard tone="blue" icon={<MessageCircle />} label={t("platform.analytics.messages")} value={f.number(pickNum(d, "messages.total"))} />
        <StatCard tone="violet" icon={<BookCheck />} label={t("nav.homework")} value={f.percent(pickNum(d, "homework.submissionRate"))} hint={`${f.number(pickNum(d, "homework.submissions"))} / ${f.number(pickNum(d, "homework.expectedSubmissions"))}`} />
        <StatCard tone="amber" icon={<BellRing />} label={t("nav.notifications")} value={f.percent(pickNum(d, "notifications.readRate"))} hint={`${f.number(pickNum(d, "notifications.read"))} / ${f.number(pickNum(d, "notifications.sent"))}`} />
      </StatGrid>
      <Panel title={t("platform.analytics.activeUsers")}>
        <ul className="space-y-4">
          {asList<Rec>(d.activeUsersByRole).map((r) => (
            <li key={String(r.role)}>
              <div className="mb-1 flex justify-between text-sm">
                <span>{tx(`enums.role.${r.role}`)}</span>
                <span className="ltr-nums">
                  {f.number(r.active)} / {f.number(r.total)} ({f.percent(r.activePercentage)})
                </span>
              </div>
              <ProgressBar value={pickNum(r, "activePercentage")} label={String(r.role)} />
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

function Enrollment() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.schoolAdmin.reportEnrollment);
  const d = q.data;
  if (q.initialLoading) return <Spinner />;
  if (!d) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;
  const gender = Object.entries((d.byGender ?? {}) as Record<string, number>).map(([k, v]) => ({ label: tx(`enums.gender.${k}`), value: v }));
  const status = Object.entries((d.byStatus ?? {}) as Record<string, number>).map(([k, v]) => ({ label: tx(`school.people.status.${k}`), value: v }));
  return (
    <div className="space-y-6">
      <StatGrid cols={2}>
        <StatCard label={t("school.dash.students")} value={f.number(pickNum(d, "total"))} />
      </StatGrid>
      <div className="grid gap-6 lg:grid-cols-3">
        <Panel title={t("common.gender")}>
          <DonutChart data={gender} format={f.number} />
        </Panel>
        <Panel title={t("common.status")}>
          <DonutChart data={status} format={f.number} />
        </Panel>
        <Panel title={t("school.dash.enrollment")}>
          <ul className="max-h-72 space-y-3 overflow-y-auto">
            {asList<Rec>(d.bySection).map((s) => (
              <li key={String(s.sectionId)}>
                <div className="mb-1 flex justify-between text-sm">
                  <span>
                    {shown.clsSec(s.className ?? "", s.sectionName ?? "")}
                  </span>
                  <span className="ltr-nums">
                    {f.number(s.students)}
                    {s.capacity ? ` / ${f.number(s.capacity)}` : ""}
                  </span>
                </div>
                <ProgressBar value={pickNum(s, "students")} max={pickNum(s, "capacity") || pickNum(s, "students") || 1} tone={s.capacity && pickNum(s, "students") > pickNum(s, "capacity") ? "danger" : "primary"} label={String(s.className)} />
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  );
}
