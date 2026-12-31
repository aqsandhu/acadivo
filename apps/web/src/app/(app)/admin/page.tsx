"use client";

import Link from "next/link";
import { CalendarCheck, CalendarDays, GraduationCap, HandCoins, KeyRound, Lock, Megaphone, Plus, School, Send, Trophy, UserCog, UserPlus, UsersRound, Wallet } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { BarChart } from "@/components/charts/charts";
import { cn } from "@/lib/utils";
import { Hero } from "@/components/feature/Hero";
import { NeedsYou, type NeedItem } from "@/components/feature/dashboard/NeedsYou";
import { SchoolSetup, setupOpen, setupSteps } from "@/components/feature/school/SchoolSetup";
import { SchoolToday, useTodayAttendance } from "@/components/feature/school/SchoolToday";
import { ActionTile, TileGrid } from "@/components/ui/action-tile";
import { Button } from "@/components/ui/button";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { ErrorState } from "@/components/ui/states";
import { listComma, shown } from "@/lib/i18n/names";

export default function AdminDashboard() {
  const { t } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.schoolAdmin.dashboard);
  const enr = useApi<Rec>(E.schoolAdmin.reportEnrollment);
  const att = useTodayAttendance();
  const d = q.data;
  const loading = q.initialLoading;
  const n = (k: string) => pickNum(d, k);

  const byClass = new Map<string, number>();
  for (const r of asList<Rec>(enr.data?.bySection ?? enr.data?.byClass)) {
    const name = String(r.className ?? r.class?.name ?? r.classId ?? "");
    byClass.set(name, (byClass.get(name) ?? 0) + pickNum(r, "students", "count", "_count._all"));
  }
  const enrollment = Array.from(byClass.entries()).map(([label, value]) => ({ label: shown.cls(label), value }));

  const needs: NeedItem[] = [];
  if (att.schoolDay && att.notMarked.length > 0)
    needs.push({
      key: "mark",
      area: "leaf",
      icon: <CalendarCheck />,
      title: t("school.dash.needMark", { n: att.notMarked.length }),
      hint: t("school.dash.needMarkHint", { list: att.notMarked.map((s) => s.short).join(listComma()) }),
      href: "/admin/attendance",
      action: t("school.dash.actSee"),
    });
  // Late = past the due date: the same students and amount as Fees > Not paid (bills not yet due are not "late").
  if (n("fees.lateStudents") > 0)
    needs.push({
      key: "fees",
      area: "marigold",
      icon: <Wallet />,
      title: t("school.dash.needDefaulters", { n: n("fees.lateStudents") }),
      hint: t("school.dash.needDefaultersHint", { amount: f.money(n("fees.lateAmount")) }),
      href: "/admin/fees?tab=defaulters",
      action: t("school.dash.actRemind"),
    });
  if (n("accounts.awaitingPasswordSetup") > 0)
    needs.push({
      key: "password",
      area: "slate",
      icon: <KeyRound />,
      title: t("school.dash.needPassword", { n: n("accounts.awaitingPasswordSetup") }),
      hint: t("school.dash.needPasswordHint"),
      href: "/admin/students?pending=1",
      action: t("school.dash.actOpen"),
    });
  if (n("accounts.locked") > 0)
    needs.push({
      key: "locked",
      area: "rose",
      icon: <Lock />,
      title: t("school.dash.needLocked", { n: n("accounts.locked") }),
      hint: t("school.dash.needLockedHint"),
      href: "/admin/students",
      action: t("school.dash.actOpen"),
    });

  return (
    <div className="page-container">
      <Hero
        subtitle={t("school.dash.adminSubtitle")}
        actions={
          <>
            <Button asChild>
              <Link href="/admin/fees?tab=collect">
                <HandCoins /> {t("school.fees.collect")}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/admin/students?add=1">
                <Plus /> {t("school.dash.addStudent")}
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
          {/* A new school gets its set-up list here; "All done" would be wrong while nothing is set up. */}
          <SchoolSetup data={d} base="/admin" />
          {(needs.length > 0 || loading || att.loading || !setupOpen(setupSteps(d, "/admin"))) && <NeedsYou items={needs} loading={loading || att.loading} />}
          <section aria-labelledby="daily-jobs">
            <h2 id="daily-jobs" className="mb-3 text-base font-semibold">
              {t("dash.dailyJobs")}
            </h2>
            <TileGrid className="xl:grid-cols-8">
              <ActionTile area="marigold" icon={<HandCoins />} label={t("school.dash.tileCollect")} href="/admin/fees?tab=collect" />
              <ActionTile area="slate" icon={<UserPlus />} label={t("school.dash.addStudent")} href="/admin/students?add=1" />
              <ActionTile area="coral" icon={<Send />} label={t("school.dash.tileSend")} href="/admin/send" />
              <ActionTile area="rose" icon={<Megaphone />} label={t("school.dash.tileNotice")} href="/notices" />
              <ActionTile area="leaf" icon={<CalendarCheck />} label={t("school.dash.tileAttendance")} href="/admin/attendance" />
              <ActionTile area="indigo" icon={<CalendarDays />} label={t("nav.timetable")} href="/admin/timetable" />
              <ActionTile area="violet" icon={<Trophy />} label={t("school.dash.tileExams")} href="/admin/exams" />
              <ActionTile area="slate" icon={<UserCog />} label={t("school.dash.addTeacher")} href="/admin/teachers?add=1" />
            </TileGrid>
          </section>
          <SchoolToday base="/admin" />
          {/* The numbers and the class sizes share one row: three short bars alone on a full-width card looked empty. */}
          <div className={cn("grid gap-4 lg:items-start", enrollment.length > 0 && "lg:grid-cols-3")}>
            <section aria-labelledby="school-numbers" className="lg:col-span-2">
              <h2 id="school-numbers" className="mb-3 text-base font-semibold">
                {t("school.dash.schoolNumbers")}
              </h2>
              <StatGrid cols={enrollment.length > 0 ? 2 : 4}>
                <StatCard loading={loading} area="slate" icon={<GraduationCap />} label={t("school.dash.students")} value={f.number(n("counts.students"))} href="/admin/students" />
                <StatCard loading={loading} area="slate" icon={<UserCog />} label={t("school.dash.teachers")} value={f.number(n("counts.teachers"))} href="/admin/teachers" />
                <StatCard loading={loading} area="slate" icon={<UsersRound />} label={t("school.dash.parents")} value={f.number(n("counts.parents"))} href="/admin/parents" />
                <StatCard loading={loading} area="pine" icon={<School />} label={t("school.dash.classes")} value={f.number(n("counts.classes"))} hint={t("school.dash.sectionsCount", { n: n("counts.sections") })} href="/admin/classes" />
              </StatGrid>
            </section>
            {enrollment.length > 0 && (
              <section aria-labelledby="school-enrollment">
                <h2 id="school-enrollment" className="mb-3 text-base font-semibold">
                  {t("school.dash.enrollment")}
                </h2>
                <div className="surface p-4 sm:p-5">
                  <BarChart data={enrollment} format={f.number} label={t("school.dash.enrollment")} area="pine" height={200} horizontal />
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
