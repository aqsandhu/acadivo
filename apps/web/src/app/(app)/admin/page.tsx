"use client";

import Link from "next/link";
import { BellRing, BookOpen, CalendarCheck, GraduationCap, KeyRound, Megaphone, Plus, School, UserCog, UsersRound, Wallet } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { BarChart, CHART_COLORS, DonutChart } from "@/components/charts/charts";
import { Hero } from "@/components/feature/Hero";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState } from "@/components/ui/states";

export default function AdminDashboard() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.schoolAdmin.dashboard);
  const enr = useApi<Rec>(E.schoolAdmin.reportEnrollment);
  const d = q.data;
  const loading = q.initialLoading;
  const byClass = new Map<string, number>();
  for (const r of asList<Rec>(enr.data?.bySection ?? enr.data?.byClass)) {
    const name = String(r.className ?? r.class?.name ?? r.classId ?? "");
    byClass.set(name, (byClass.get(name) ?? 0) + pickNum(r, "students", "count", "_count._all"));
  }
  const enrollment = Array.from(byClass.entries()).map(([label, value], i) => ({ label, value, color: CHART_COLORS[i % 5] }));
  const quick = [
    { href: "/admin/students?add=1", icon: <GraduationCap />, label: t("school.dash.addStudent") },
    { href: "/admin/teachers?add=1", icon: <UserCog />, label: t("school.dash.addTeacher") },
    { href: "/admin/fees", icon: <Wallet />, label: t("school.dash.collectFee") },
    { href: "/notices", icon: <Megaphone />, label: t("school.dash.postNotice") },
    { href: "/admin/send", icon: <BellRing />, label: t("nav.sendNotification") },
    { href: "/admin/timetable", icon: <BookOpen />, label: t("nav.timetable") },
  ];
  return (
    <div className="page-container">
      <Hero
        subtitle={t("school.dash.adminSubtitle")}
        actions={
          <Button asChild>
            <Link href="/admin/students">
              <Plus /> {t("school.dash.addStudent")}
            </Link>
          </Button>
        }
      />
      {q.error && !d ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : (
        <div className="space-y-6">
          <StatGrid>
            <StatCard loading={loading} icon={<GraduationCap />} label={t("school.dash.students")} value={f.number(pickNum(d, "counts.students"))} href="/admin/students" />
            <StatCard loading={loading} tone="blue" icon={<UserCog />} label={t("school.dash.teachers")} value={f.number(pickNum(d, "counts.teachers"))} href="/admin/teachers" />
            <StatCard loading={loading} tone="violet" icon={<UsersRound />} label={t("school.dash.parents")} value={f.number(pickNum(d, "counts.parents"))} href="/admin/parents" />
            <StatCard loading={loading} tone="amber" icon={<School />} label={t("school.dash.classes")} value={f.number(pickNum(d, "counts.classes"))} hint={t("school.dash.sectionsCount", { n: f.number(pickNum(d, "counts.sections")) })} href="/admin/classes" />
          </StatGrid>
          <StatGrid cols={3}>
            <StatCard loading={loading} icon={<CalendarCheck />} label={t("school.dash.attendanceToday")} value={f.percent(pickNum(d, "today.attendancePercentage"))} hint={t("school.dash.notMarked", { n: f.number(pickNum(d, "today.sectionsNotMarked")) })} href="/admin/attendance" />
            <StatCard loading={loading} tone="rose" icon={<Wallet />} label={t("school.dash.outstanding")} value={f.money(pickNum(d, "fees.pendingAmount"))} hint={t("school.dash.defaulters", { n: f.number(pickNum(d, "fees.pendingRecords")) })} href="/admin/fees" />
            <StatCard loading={loading} tone="violet" icon={<KeyRound />} label={t("school.people.awaitingSetup")} value={f.number(pickNum(d, "accounts.awaitingPasswordSetup"))} hint={`${t("school.people.locked")}: ${f.number(pickNum(d, "accounts.locked"))}`} />
          </StatGrid>
          <div className="grid gap-6 lg:grid-cols-3">
            <Panel title={t("school.dash.enrollment")} className="lg:col-span-2">
              {enrollment.length ? <BarChart data={enrollment} format={f.number} label={t("school.dash.enrollment")} /> : <EmptyState compact />}
            </Panel>
            <Panel title={t("school.dash.attendanceBreakdown")}>
              {pickNum(d, "today.attendanceMarked") > 0 ? (
                <DonutChart
                  size={160}
                  data={[
                    { label: tx("enums.attendance.PRESENT"), value: pickNum(d, "today.attendanceMarked") - pickNum(d, "today.absent"), color: "hsl(var(--success))" },
                    { label: tx("enums.attendance.ABSENT"), value: pickNum(d, "today.absent"), color: "hsl(var(--destructive))" },
                  ]}
                  center={f.percent(pickNum(d, "today.attendancePercentage"))}
                  format={f.number}
                />
              ) : (
                <EmptyState compact icon={<CalendarCheck className="h-6 w-6" />} title={t("school.dash.notMarked", { n: f.number(pickNum(d, "today.sectionsNotMarked")) })} />
              )}
            </Panel>
          </div>
          <div>
            <Panel title={t("school.dash.quickActions")}>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {quick.map((a) => (
                  <Link key={a.href} href={a.href} className="flex flex-col items-center gap-2 rounded-xl border p-3 text-center text-sm font-medium transition hover:border-primary hover:bg-primary/5 [&_svg]:h-5 [&_svg]:w-5 [&_svg]:text-primary">
                    {a.icon}
                    {a.label}
                  </Link>
                ))}
              </div>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
