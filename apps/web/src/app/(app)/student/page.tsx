"use client";

import Link from "next/link";
import { BookOpenCheck, CalendarCheck, FileText, MessageCircleQuestion, Trophy, Wallet } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { ltrIsolate, useFormat } from "@/lib/i18n/format";
import { Hero } from "@/components/feature/Hero";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { TodayCards } from "@/components/feature/dashboard/TodayCards";

export default function StudentDashboard() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.student.dashboard);
  const d = q.data;
  const loading = q.initialLoading;
  const today = asList<Rec>(d?.today?.classes);
  const upcoming = asList<Rec>(d?.homework?.upcoming);
  const marks = asList<Rec>(d?.recentMarks);
  const reports = asList<Rec>(d?.reports);
  const latest = d?.latestResult as Rec | null | undefined;
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const toMin = (s: unknown) => {
    const [h, m] = String(s ?? "0:0").split(":").map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };

  return (
    <div className="page-container">
      <Hero
        subtitle={d?.profile ? `${pickStr(d, "profile.class.name")} – ${pickStr(d, "profile.section.name")} · ${pickStr(d, "profile.uniqueId")}` : t("family.sdash.subtitle")}
        actions={
          <>
            <Button asChild>
              <Link href="/student/homework">
                <BookOpenCheck /> {t("nav.homework")}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/student/questions">
                <MessageCircleQuestion /> {t("family.sdash.askTeacher")}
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
          <StatGrid>
            <StatCard loading={loading} icon={<CalendarCheck />} label={t("family.sdash.attendanceMonth")} value={f.percent(pickNum(d, "attendance.percentage"))} href="/student/attendance" />
            <StatCard
              loading={loading}
              tone="amber"
              icon={<BookOpenCheck />}
              label={t("family.sdash.homeworkPending")}
              value={f.number(pickNum(d, "homework.pending"))}
              hint={pickNum(d, "homework.overdue") ? t("family.sdash.overdue", { n: f.number(pickNum(d, "homework.overdue")) }) : undefined}
              href="/student/homework"
            />
            <StatCard loading={loading} tone="violet" icon={<Trophy />} label={t("family.sdash.latestResult")} value={latest ? `${f.percent(pickNum(latest, "percentage"))}${latest.grade ? ` · ${latest.grade}` : ""}` : "—"} hint={latest ? `${latest.term ? tx(`classroom.terms.${latest.term}`) : ""} ${ltrIsolate(latest.academicYear)}` : t("family.sdash.noResult")} href="/student/results" />
            <StatCard loading={loading} tone="rose" icon={<Wallet />} label={t("family.sdash.feesDue")} value={f.money(pickNum(d, "fees.outstanding"))} href="/student/fees" />
          </StatGrid>
          <TodayCards base="/student" role="STUDENT" />

          <div className="grid gap-6 lg:grid-cols-3">
            <Panel className="lg:col-span-2" title={t("family.sdash.todayClasses")} action={<Button asChild variant="ghost" size="sm"><Link href="/student/timetable">{t("nav.timetable")}</Link></Button>}>
              {loading ? (
                <ListSkeleton rows={3} />
              ) : today.length === 0 ? (
                <EmptyState compact icon={<CalendarCheck className="h-7 w-7" />} title={t("family.sdash.noClasses")} />
              ) : (
                <ol className="relative space-y-2">
                  {today.map((c) => {
                    const live = nowMin >= toMin(c.startTime) && nowMin < toMin(c.endTime);
                    const past = nowMin >= toMin(c.endTime);
                    return (
                      <li key={String(c.id)} className={`flex items-center gap-3 rounded-xl border p-3 ${live ? "border-primary bg-primary/5" : past ? "opacity-60" : ""}`}>
                        <div className="w-14 shrink-0 text-center">
                          <p className="text-sm font-semibold ltr-nums">{String(c.startTime)}</p>
                          <p className="text-[11px] text-muted-foreground ltr-nums">{String(c.endTime)}</p>
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold">{pickStr(c, "subject.name")}</p>
                          <p className="truncate text-sm text-muted-foreground">
                            {fullName((c.teacher as Rec)?.user as Rec)}
                            {c.roomNumber ? ` · ${t("classroom.timetable.room")} ${c.roomNumber}` : ""}
                          </p>
                        </div>
                        {live && <Badge tone="primary">{t("classroom.timetable.now")}</Badge>}
                      </li>
                    );
                  })}
                </ol>
              )}
            </Panel>
            <Panel title={t("family.sdash.myQuestions")} action={<Button asChild variant="ghost" size="sm"><Link href="/student/questions">{t("common.viewAll")}</Link></Button>}>
              <div className="space-y-3">
                <div className="flex items-center justify-between rounded-lg bg-success/10 px-3 py-2.5 text-success">
                  <span className="text-sm font-medium">{tx("enums.question.ANSWERED")}</span>
                  <b className="ltr-nums">{f.number(pickNum(d, "questions.answered"))}</b>
                </div>
                <div className="flex items-center justify-between rounded-lg bg-warning/10 px-3 py-2.5 text-warning">
                  <span className="text-sm font-medium">{tx("enums.question.OPEN")}</span>
                  <b className="ltr-nums">{f.number(pickNum(d, "questions.open"))}</b>
                </div>
                <Button asChild variant="soft" className="w-full">
                  <Link href="/student/questions">
                    <MessageCircleQuestion /> {t("classroom.qa.ask")}
                  </Link>
                </Button>
              </div>
            </Panel>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <Panel title={t("family.sdash.upcomingHomework")} action={<Button asChild variant="ghost" size="sm"><Link href="/student/homework">{t("common.viewAll")}</Link></Button>}>
              {upcoming.length === 0 ? (
                <EmptyState compact title={t("classroom.tdash.allCaughtUp")} />
              ) : (
                <ul className="divide-y">
                  {upcoming.map((h) => (
                    <li key={String(h.id)} className="py-2.5">
                      <p className="truncate text-sm font-medium">{String(h.title)}</p>
                      <p className="text-xs text-muted-foreground">
                        {pickStr(h, "subject.name")} · {f.relative(h.dueDate)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title={t("family.sdash.recentMarks")} action={<Button asChild variant="ghost" size="sm"><Link href="/student/results">{t("common.viewAll")}</Link></Button>}>
              {marks.length === 0 ? (
                <EmptyState compact title={t("family.results.noMarks")} />
              ) : (
                <ul className="divide-y">
                  {marks.map((m) => (
                    <li key={String(m.id)} className="flex items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{pickStr(m, "subject.name")}</p>
                        <p className="truncate text-xs text-muted-foreground">{m.exam ? pickStr(m, "exam.name") : tx(`enums.examType.${m.examType}`)}</p>
                      </div>
                      <span className="text-sm font-semibold ltr-nums">
                        {String(m.obtainedMarks)}/{String(m.totalMarks)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title={t("family.sdash.readyReports")}>
              {reports.length === 0 ? (
                <EmptyState compact icon={<FileText className="h-7 w-7" />} />
              ) : (
                <ul className="divide-y">
                  {reports.map((r) => (
                    <li key={String(r.id)} className="py-2.5">
                      <p className="text-sm font-medium">{tx(`enums.reportType.${r.reportType}`)}</p>
                      <p className="text-xs text-muted-foreground">
                        {fullName(r.teacher as Rec)} · {f.date(r.completedAt)}
                      </p>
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
