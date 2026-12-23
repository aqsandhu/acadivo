"use client";

import Link from "next/link";
import { BookOpenCheck, CalendarCheck, CheckCircle2, ClipboardList, FileText, GraduationCap, MessagesSquare, PenSquare, School } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Hero } from "@/components/feature/Hero";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { TodayCards } from "@/components/feature/dashboard/TodayCards";

export default function TeacherDashboard() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.teacher.dashboard);
  const d = q.data;
  const loading = q.initialLoading;
  const today = asList<Rec>(d?.today?.classes);
  const classes = asList<Rec>(d?.classes);
  const questions = asList<Rec>(d?.pendingQuestions);
  const reports = asList<Rec>(d?.pendingReportRequests);
  const grading = asList<Rec>(d?.homeworkToGrade);

  return (
    <div className="page-container">
      <Hero
        subtitle={t("classroom.tdash.subtitle")}
        actions={
          <>
            <Button asChild>
              <Link href="/teacher/attendance">
                <CalendarCheck /> {t("classroom.tdash.markAttendance")}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/teacher/homework?new=1">
                <PenSquare /> {t("classroom.tdash.giveHomework")}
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
            <StatCard loading={loading} icon={<School />} label={t("classroom.tdash.myClasses")} value={f.number(pickNum(d, "stats.classes"))} hint={t("classroom.tdash.studentsCount", { n: f.number(pickNum(d, "stats.students")) })} />
            <StatCard loading={loading} tone="amber" icon={<MessagesSquare />} label={t("classroom.tdash.openQuestions")} value={f.number(pickNum(d, "stats.pendingQuestions"))} href="/teacher/questions" />
            <StatCard loading={loading} tone="violet" icon={<FileText />} label={t("classroom.tdash.reportRequests")} value={f.number(pickNum(d, "stats.pendingReportRequests"))} href="/teacher/reports" />
            <StatCard loading={loading} tone="blue" icon={<BookOpenCheck />} label={t("classroom.tdash.toGrade")} value={f.number(pickNum(d, "stats.homeworkToGrade"))} href="/teacher/homework" />
          </StatGrid>
          <TodayCards base="/teacher" role="TEACHER" />

          <div className="grid gap-6 lg:grid-cols-3">
            <Panel className="lg:col-span-2" title={t("classroom.tdash.todayClasses")} action={<Button asChild variant="ghost" size="sm"><Link href="/teacher/timetable">{t("nav.timetable")}</Link></Button>}>
              {loading ? (
                <ListSkeleton rows={3} />
              ) : today.length === 0 ? (
                <EmptyState compact icon={<CalendarCheck className="h-7 w-7" />} title={t("classroom.tdash.noClassesToday")} />
              ) : (
                <ol className="space-y-2">
                  {today.map((c) => (
                    <li key={String(c.id)} className="flex flex-wrap items-center gap-3 rounded-xl border bg-background/50 p-3">
                      <div className="flex h-11 w-14 shrink-0 flex-col items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <span className="text-xs font-semibold ltr-nums">{String(c.startTime ?? "")}</span>
                        <span className="text-[10px] opacity-70 ltr-nums">{String(c.endTime ?? "")}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold">{pickStr(c, "subject.name")}</p>
                        <p className="text-sm text-muted-foreground">
                          {pickStr(c, "class.name")} – {pickStr(c, "section.name")}
                          {c.roomNumber ? ` · ${t("classroom.timetable.room")} ${c.roomNumber}` : ""}
                        </p>
                      </div>
                      {c.attendanceMarked ? (
                        <Badge tone="success">
                          <CheckCircle2 className="h-3.5 w-3.5" /> {t("classroom.tdash.attendanceDone")}
                        </Badge>
                      ) : (
                        <Button asChild size="sm" variant="soft">
                          <Link href={`/teacher/attendance?classId=${c.classId}&sectionId=${c.sectionId}`}>{t("classroom.tdash.markAttendance")}</Link>
                        </Button>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </Panel>
            <Panel title={t("classroom.tdash.myClasses")}>
              {loading ? (
                <ListSkeleton rows={3} />
              ) : classes.length === 0 ? (
                <EmptyState compact />
              ) : (
                <ul className="divide-y">
                  {classes.map((c) => (
                    <li key={`${c.classId}-${c.sectionId}`} className="flex items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate font-medium">
                          {String(c.className)} – {String(c.sectionName)}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">{asList<Rec>(c.subjects).map((s) => s.name).join(", ")}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {c.isClassTeacher && <Badge tone="primary">{t("classroom.tdash.classTeacher")}</Badge>}
                        <Badge tone="outline">
                          <GraduationCap className="h-3 w-3" /> <span className="ltr-nums">{f.number(pickNum(c, "studentCount"))}</span>
                        </Badge>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <Panel title={t("classroom.tdash.openQuestions")} action={<Button asChild variant="ghost" size="sm"><Link href="/teacher/questions">{t("common.viewAll")}</Link></Button>}>
              {questions.length === 0 ? (
                <EmptyState compact icon={<CheckCircle2 className="h-7 w-7" />} title={t("classroom.tdash.allCaughtUp")} />
              ) : (
                <ul className="divide-y">
                  {questions.map((qq) => (
                    <li key={String(qq.id)} className="py-2.5">
                      <Link href={`/teacher/questions?open=${qq.id}`} className="block hover:text-primary">
                        <p className="line-clamp-2 text-sm font-medium">{String(qq.title || qq.content || "")}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {fullName(qq.student as Rec)} · {pickStr(qq, "class.name")} · {f.relative(qq.createdAt)}
                        </p>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title={t("classroom.tdash.reportRequests")} action={<Button asChild variant="ghost" size="sm"><Link href="/teacher/reports">{t("common.viewAll")}</Link></Button>}>
              {reports.length === 0 ? (
                <EmptyState compact icon={<CheckCircle2 className="h-7 w-7" />} title={t("classroom.tdash.allCaughtUp")} />
              ) : (
                <ul className="divide-y">
                  {reports.map((r) => (
                    <li key={String(r.id)} className="py-2.5">
                      <p className="truncate text-sm font-medium">{fullName((r.student as Rec)?.user as Rec)}</p>
                      <p className="text-xs text-muted-foreground">
                        {tx(`enums.reportType.${r.reportType}`)} · {f.relative(r.requestedAt)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title={t("classroom.tdash.toGrade")} action={<Button asChild variant="ghost" size="sm"><Link href="/teacher/homework">{t("common.viewAll")}</Link></Button>}>
              {grading.length === 0 ? (
                <EmptyState compact icon={<ClipboardList className="h-7 w-7" />} title={t("classroom.tdash.allCaughtUp")} />
              ) : (
                <ul className="divide-y">
                  {grading.map((s) => (
                    <li key={String(s.id)} className="py-2.5">
                      <Link href={`/teacher/homework/${pickStr(s, "homework.id")}`} className="block hover:text-primary">
                        <p className="truncate text-sm font-medium">{pickStr(s, "homework.title")}</p>
                        <p className="text-xs text-muted-foreground">
                          {fullName((s.student as Rec)?.user as Rec)} · {f.relative(s.submittedAt)}
                        </p>
                      </Link>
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
