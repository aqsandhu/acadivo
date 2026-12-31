"use client";

import Link from "next/link";
import { BarChart3, BellRing, CalendarCheck, CalendarDays, FileClock, GraduationCap, KeyRound, Megaphone, MessageCircle, School, Send, UserCog, UserX, UsersRound, Wallet } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { listComma } from "@/lib/i18n/names";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Hero } from "@/components/feature/Hero";
import { NeedsYou, type NeedItem } from "@/components/feature/dashboard/NeedsYou";
import { SchoolSetup, setupOpen, setupSteps } from "@/components/feature/school/SchoolSetup";
import { SchoolToday, useTodayAttendance } from "@/components/feature/school/SchoolToday";
import { ActionTile, TileGrid } from "@/components/ui/action-tile";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { ErrorState } from "@/components/ui/states";

export default function PrincipalDashboard() {
  const { t } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.principal.dashboard);
  // Accounts waiting for a first login: the administration's dashboard knows; the principal may read it too.
  const accounts = useApi<Rec>(E.schoolAdmin.dashboard);
  const att = useTodayAttendance();
  const d = q.data;
  const loading = q.initialLoading;
  const n = (k: string) => pickNum(d, k);
  const awaiting = pickNum(accounts.data, "accounts.awaitingPasswordSetup");

  const needs: NeedItem[] = [];
  if (att.schoolDay && att.notMarked.length > 0)
    needs.push({
      key: "mark",
      area: "leaf",
      icon: <CalendarCheck />,
      title: t("school.dash.needMark", { n: att.notMarked.length }),
      hint: t("school.dash.needMarkHint", { list: att.notMarked.map((s) => s.short).join(listComma()) }),
      href: "/principal/attendance",
      action: t("school.dash.actSee"),
    });
  if (n("fees.defaulters") > 0)
    needs.push({
      key: "fees",
      area: "marigold",
      icon: <Wallet />,
      title: t("school.dash.needDefaulters", { n: n("fees.defaulters") }),
      hint: t("school.dash.needDefaultersHint", { amount: f.money(n("fees.overdue") || n("fees.outstanding")) }),
      href: "/principal/fees?tab=defaulters",
      action: t("school.dash.actRemind"),
    });
  if (n("pendingReportRequests") > 0)
    needs.push({
      key: "reports",
      area: "violet",
      icon: <FileClock />,
      title: t("school.dash.needReports", { n: n("pendingReportRequests") }),
      hint: t("school.dash.needReportsHint"),
      href: "/principal/reports?tab=requests",
      action: t("school.dash.actSee"),
    });
  if (n("teachers.inactive7d") > 0)
    needs.push({
      key: "inactive",
      area: "indigo",
      icon: <UserX />,
      title: t("school.dash.needInactive", { n: n("teachers.inactive7d") }),
      hint: t("school.dash.needInactiveHint"),
      href: "/principal/reports?tab=activity",
      action: t("school.dash.actSee"),
    });
  if (awaiting > 0)
    needs.push({
      key: "password",
      area: "slate",
      icon: <KeyRound />,
      title: t("school.dash.needPassword", { n: awaiting }),
      hint: t("school.dash.needPasswordHint"),
      href: "/principal/students?pending=1",
      action: t("school.dash.actOpen"),
    });
  if (n("unreadMessages") > 0)
    needs.push({ key: "messages", area: "teal", icon: <MessageCircle />, title: t("school.dash.needMessages", { n: n("unreadMessages") }), href: "/messages", action: t("school.dash.actRead") });

  const sent = asList<Rec>(d?.recentNotifications).slice(0, 4);

  return (
    <div className="page-container">
      <Hero
        subtitle={t("school.dash.principalSubtitle")}
        context={d?.school?.name ? String(d.school.name) : undefined}
        actions={
          <>
            <Button asChild>
              <Link href="/principal/send">
                <BellRing /> {t("nav.sendNotification")}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/notices">
                <Megaphone /> {t("school.dash.postNotice")}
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
          <SchoolSetup data={accounts.data} base="/principal" />
          {(needs.length > 0 || loading || att.loading || accounts.initialLoading || !setupOpen(setupSteps(accounts.data, "/principal"))) && <NeedsYou items={needs} loading={loading || att.loading || accounts.initialLoading} />}
          <section aria-labelledby="daily-jobs">
            <h2 id="daily-jobs" className="mb-3 text-base font-semibold">
              {t("dash.dailyJobs")}
            </h2>
            <TileGrid className="xl:grid-cols-8">
              <ActionTile area="coral" icon={<Send />} label={t("school.dash.tileSend")} href="/principal/send" />
              <ActionTile area="rose" icon={<Megaphone />} label={t("school.dash.tileNotice")} href="/notices" />
              <ActionTile area="leaf" icon={<CalendarCheck />} label={t("school.dash.tileAttendance")} href="/principal/attendance" />
              <ActionTile area="marigold" icon={<Wallet />} label={t("school.dash.tileFees")} href="/principal/fees" count={n("fees.defaulters")} />
              <ActionTile area="indigo" icon={<CalendarDays />} label={t("nav.timetable")} href="/principal/timetable" />
              <ActionTile area="slate" icon={<GraduationCap />} label={t("school.dash.tileStudents")} href="/principal/students" />
              <ActionTile area="slate" icon={<UserCog />} label={t("school.dash.tileTeachers")} href="/principal/teachers" />
              <ActionTile area="indigo" icon={<BarChart3 />} label={t("school.dash.tileReports")} href="/principal/reports" />
            </TileGrid>
          </section>
          <SchoolToday base="/principal" />
          <section aria-labelledby="school-numbers">
            <h2 id="school-numbers" className="mb-3 text-base font-semibold">
              {t("school.dash.schoolNumbers")}
            </h2>
            <StatGrid>
              <StatCard loading={loading} area="slate" icon={<GraduationCap />} label={t("school.dash.students")} value={f.number(n("counts.students"))} href="/principal/students" />
              <StatCard loading={loading} area="slate" icon={<UserCog />} label={t("school.dash.teachers")} value={f.number(n("counts.teachers"))} hint={`${t("school.dash.activeTeachers")}: ${f.number(n("teachers.active7d"))}`} href="/principal/teachers" />
              <StatCard loading={loading} area="slate" icon={<UsersRound />} label={t("school.dash.parents")} value={f.number(n("counts.parents"))} href="/principal/parents" />
              <StatCard loading={loading} area="pine" icon={<School />} label={t("school.dash.classes")} value={f.number(n("counts.classes"))} hint={pickNum(accounts.data, "counts.sections") ? t("school.dash.sectionsCount", { n: pickNum(accounts.data, "counts.sections") }) : undefined} href="/principal/classes" />
            </StatGrid>
          </section>
          {sent.length > 0 && (
            <Panel
              title={t("school.dash.recentlySent")}
              action={
                <Button asChild variant="ghost" size="sm">
                  <Link href="/principal/send">{t("nav.sendNotification")}</Link>
                </Button>
              }
            >
              <ul className="divide-y">
                {sent.map((s) => (
                  <li key={String(s.id)} className="flex items-center justify-between gap-3 py-2.5">
                    <p className="min-w-0 truncate font-medium">{String(s.title ?? "")}</p>
                    <p className="shrink-0 text-xs text-muted-foreground">
                      {f.relative(s.createdAt)} · {t("comms.compose.sentTo", { n: pickNum(s, "recipientCount", "recipients", "sentCount") })}
                    </p>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      )}
    </div>
  );
}
