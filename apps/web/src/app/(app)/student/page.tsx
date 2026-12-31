"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import {
  BookOpenCheck,
  CalendarCheck,
  CalendarDays,
  Check,
  ChevronRight,
  Download,
  FileText,
  Library,
  MessageCircleQuestion,
  MessagesSquare,
  Trophy,
  Video,
  Wallet,
  Sun,
} from "lucide-react";
import { downloadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { ltrIsolate, useFormat } from "@/lib/i18n/format";
import { dayAtNoon, restDayToday } from "@/lib/school-day";
import { cn } from "@/lib/utils";
import { ProgressRing } from "@/components/charts/charts";
import { Hero } from "@/components/feature/Hero";
import { NeedsYou, type NeedItem } from "@/components/feature/dashboard/NeedsYou";
import { TodayCards } from "@/components/feature/dashboard/TodayCards";
import { DUE_TEXT, useDueWords } from "@/components/learner/due";
import { SubjectBar, cheerKey } from "@/components/learner/ResultsView";
import { ActionTile, TileGrid } from "@/components/ui/action-tile";
import { AreaIcon } from "@/components/ui/area-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";
import { shown } from "@/lib/i18n/names";

const TODAY_SAYS = {
  PRESENT: "family.home.me.PRESENT",
  LATE: "family.home.me.LATE",
  HALF_DAY: "family.home.me.HALF_DAY",
  ABSENT: "family.home.me.ABSENT",
  LEAVE: "family.home.me.LEAVE",
  EXCUSED: "family.home.me.EXCUSED",
} as const;

export default function StudentDashboard() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  /** A finished report from a teacher: the student may open its PDF too. */
  const downloadReport = async (r: Rec) => {
    try {
      await downloadFile(E.report.pdf(String(r.id)), `${String(r.reportType).toLowerCase()}-report.pdf`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const dueWords = useDueWords();
  const q = useApi<Rec>(E.student.dashboard);
  const d = q.data;
  const loading = q.initialLoading;
  // A holiday or the weekly day off: no periods are listed as if they ran (O35).
  const today = restDayToday(d) ? [] : asList<Rec>(d?.today?.classes);
  const upcoming = asList<Rec>(d?.homework?.upcoming);
  const marks = asList<Rec>(d?.recentMarks);
  const reports = asList<Rec>(d?.reports);
  const latest = d?.latestResult as Rec | null | undefined;
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const toMin = (s: unknown) => {
    const [h, m] = String(s ?? "0:0").split(":").map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  const nextIdx = today.findIndex((c) => nowMin < toMin(c.startTime));
  const hwLate = pickNum(d, "homework.overdue");
  const hwTodo = pickNum(d, "homework.pending");
  // "Well done!" is praise for finished work; a new student with no homework at all gets a plain fact instead.
  const hwEver = hwTodo + hwLate + pickNum(d, "homework.submitted") > 0;
  const noBills = pickNum(d, "fees.totalBilled") === 0 && pickNum(d, "fees.outstanding") === 0;
  const attDays = pickNum(d, "attendance.total");
  const attToday = (d?.attendance as Rec | undefined)?.today as Rec | null | undefined;
  const restDay = restDayToday(d);
  const attStatus = attToday ? String(attToday.status) : "";

  const needs: NeedItem[] = [];
  if (hwLate > 0) {
    needs.push({ key: "hw-late", area: "sky", icon: <BookOpenCheck />, title: t("family.home.myHwLate", { n: f.number(hwLate) }), hint: t("family.home.myHwLateHint"), href: "/student/homework", action: t("family.hw.handIn") });
  }
  for (const h of upcoming) {
    const due = dueWords(h.dueDate);
    if (due.days != null && due.days <= 2 && needs.length < 4) {
      needs.push({
        key: `hw-${h.id}`,
        area: "sky",
        icon: <BookOpenCheck />,
        title: <bdi>{String(h.title)}</bdi>,
        hint: (
          <span className="flex flex-wrap gap-x-1.5">
            <bdi>{shown.subject(pickStr(h, "subject.name"))}</bdi>
            <span className={DUE_TEXT[due.tone]}>· {due.text}</span>
          </span>
        ),
        href: "/student/homework",
        action: t("family.hw.handIn"),
      });
    }
  }
  const pct = latest ? pickNum(latest, "percentage") : 0;

  return (
    <div className="page-container">
      <Hero
        subtitle={t("family.sdash.subtitle")}
        context={d?.profile ? <bdi>{shown.clsSec(pickStr(d, "profile.class.name"), pickStr(d, "profile.section.name"))}</bdi> : undefined}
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
          <NeedsYou items={needs} loading={loading} allDone={hwTodo > 0 ? t("family.home.myNothingUrgent") : hwEver ? t("family.home.myAllDone") : t("family.home.myNoHomeworkYet")} />

          <section aria-labelledby="today-lessons" data-testid="today-lessons">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id="today-lessons" className="text-base font-semibold">
                {t("family.sdash.todayClasses")}
              </h2>
              <Link href="/student/timetable" className="inline-flex min-h-9 items-center gap-1 text-sm font-medium text-[hsl(var(--primary-ink))] hover:underline">
                {t("family.home.fullWeek")} <ChevronRight className="h-4 w-4 rtl:rotate-180" aria-hidden />
              </Link>
            </div>
            {loading ? (
              <div className="surface p-4">
                <ListSkeleton rows={2} />
              </div>
            ) : restDay ? (
              <div className="surface flex items-center gap-3 border-area-marigold/30 bg-area-marigold/[.06] p-4" role="status" data-testid="no-school-today">
                <AreaIcon area="marigold" size={42}>
                  <Sun />
                </AreaIcon>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{restDay.holidayName ? t("family.home.holidayToday", { name: shown.holiday(restDay.holidayName) }) : t("family.home.noSchoolToday")}</span>
                  {restDay.nextSchoolDay && <span className="block text-[13px] text-muted-foreground">{t("family.home.noSchoolTodayHint", { day: f.longDay(dayAtNoon(restDay.nextSchoolDay)) })}</span>}
                </span>
              </div>
            ) : today.length === 0 ? (
              <Link href="/student/timetable" className="surface flex items-center gap-3 p-4 transition-colors hover:bg-muted/40">
                <AreaIcon area="indigo" size={42}>
                  <CalendarDays />
                </AreaIcon>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{t("family.sdash.noClasses")}</span>
                  <span className="block text-[13px] text-muted-foreground">{t("family.home.noClassesHint")}</span>
                </span>
                <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
              </Link>
            ) : (
              <ol className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
                {today.map((c, i) => {
                  const live = nowMin >= toMin(c.startTime) && nowMin < toMin(c.endTime);
                  const past = nowMin >= toMin(c.endTime);
                  const next = !live && i === nextIdx && !today.some((x) => nowMin >= toMin(x.startTime) && nowMin < toMin(x.endTime));
                  return (
                    <li
                      key={String(c.id)}
                      aria-current={live ? "true" : undefined}
                      className={cn(
                        "surface relative flex w-[156px] shrink-0 snap-start flex-col gap-1 p-3.5",
                        live && "border-area-indigo/60 bg-area-indigo/[.07] ring-2 ring-area-indigo/25",
                        past && "opacity-60"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display text-sm font-semibold ltr-nums">{String(c.startTime)}</span>
                        {live ? (
                          <Badge tone="primary" className="bg-area-indigo text-area-on">
                            {t("classroom.timetable.now")}
                          </Badge>
                        ) : next ? (
                          <Badge tone="outline">{t("family.home.next")}</Badge>
                        ) : past ? (
                          <Check className="h-4 w-4 text-success" aria-hidden />
                        ) : null}
                      </div>
                      <p className="font-display mt-1 line-clamp-2 font-semibold leading-snug" dir="auto">
                        {shown.subject(pickStr(c, "subject.name"))}
                      </p>
                      <p className="truncate text-[13px] text-muted-foreground" dir="auto">
                        {fullName((c.teacher as Rec)?.user as Rec)}
                      </p>
                      <p className="mt-auto pt-1 text-xs text-muted-foreground">
                        <span className="ltr-nums">{`${String(c.startTime)} – ${String(c.endTime)}`}</span>
                        {c.roomNumber ? ` · ${t("classroom.timetable.room")} ${ltrIsolate(c.roomNumber)}` : ""}
                      </p>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <section aria-labelledby="daily-jobs">
            <h2 id="daily-jobs" className="mb-3 text-base font-semibold">
              {t("dash.dailyJobs")}
            </h2>
            <TileGrid className="grid-cols-4 gap-2 sm:gap-3 xl:grid-cols-8">
              <ActionTile area="sky" icon={<BookOpenCheck />} label={t("nav.homework")} href="/student/homework" count={hwTodo + hwLate || undefined} />
              <ActionTile area="coral" icon={<MessagesSquare />} label={t("family.sdash.askTeacher")} href="/student/questions" />
              <ActionTile area="violet" icon={<Trophy />} label={t("nav.results")} href="/student/results" />
              <ActionTile area="leaf" icon={<CalendarCheck />} label={t("nav.attendance")} href="/student/attendance" />
              <ActionTile area="indigo" icon={<CalendarDays />} label={t("nav.timetable")} href="/student/timetable" />
              <ActionTile area="teal" icon={<Video />} label={t("live.nav")} href="/student/live-classes" />
              <ActionTile area="clay" icon={<Library />} label={t("family.home.library")} href="/student/library" />
              <ActionTile area="marigold" icon={<Wallet />} label={t("nav.fees")} href="/student/fees" />
            </TileGrid>
          </section>

          <TodayCards base="/student" role="STUDENT" />

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title={t("family.sdash.upcomingHomework")} action={<Button asChild variant="ghost" size="sm"><Link href="/student/homework">{t("common.viewAll")}</Link></Button>} bodyClassName="px-2 pb-2">
              {loading ? (
                <div className="px-3 pb-3">
                  <ListSkeleton rows={2} />
                </div>
              ) : upcoming.length === 0 ? (
                hwEver ? <Tick>{t("family.home.myAllDone")}</Tick> : <p className="px-3 pb-3 text-sm text-muted-foreground">{t("family.home.myNoHomeworkYet")}</p>
              ) : (
                <ul>
                  {upcoming.map((h) => {
                    const due = dueWords(h.dueDate);
                    return (
                      <li key={String(h.id)}>
                        <Link href={`/student/homework?open=${encodeURIComponent(String(h.id))}`} className="flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-muted/60">
                          <AreaIcon area="sky" size={40}>
                            <BookOpenCheck />
                          </AreaIcon>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium leading-snug" dir="auto">
                              {String(h.title)}
                            </span>
                            <span className="flex flex-wrap gap-x-1.5 text-[13px] text-muted-foreground">
                              <bdi>{shown.subject(pickStr(h, "subject.name"))}</bdi>
                              <span className={cn("font-medium", DUE_TEXT[due.tone])}>· {due.text}</span>
                            </span>
                          </span>
                          <span className="shrink-0 rounded-full bg-primary px-3.5 py-1.5 text-[13px] font-semibold text-primary-foreground">{t("family.hw.handIn")}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>

            <Panel title={t("family.sdash.latestResult")} action={<Button asChild variant="ghost" size="sm"><Link href="/student/results">{t("common.viewAll")}</Link></Button>}>
              {loading ? (
                <ListSkeleton rows={3} />
              ) : !latest && marks.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("family.home.noResultYet")}</p>
              ) : (
                <div className="space-y-4">
                  {latest && (
                    <Link href="/student/results" className="flex items-center gap-4 rounded-2xl bg-area-violet/[.07] p-3.5 transition-colors hover:bg-area-violet/[.11]" data-testid="latest-result">
                      <ProgressRing value={pct} size={76} thickness={7} area="violet" label={t("family.results.percentage")}>
                        <span className="font-display text-[15px]">{f.percent(Math.round(pct))}</span>
                      </ProgressRing>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-display font-semibold">{`${latest.term ? tx(`classroom.terms.${latest.term}`) : ""} ${ltrIsolate(latest.academicYear)}`.trim()}</span>
                          {latest.grade ? (
                            <Badge tone="primary" className="bg-area-violet/[.14] text-area-violet">
                              {t("family.results.grade")} <bdi dir="ltr">{String(latest.grade)}</bdi>
                            </Badge>
                          ) : null}
                        </span>
                        <span className="mt-1 block text-sm text-foreground/80">{t(cheerKey(pct, latest.status))}</span>
                      </span>
                    </Link>
                  )}
                  {marks.length > 0 && (
                    <div>
                      {/* These are the newest single papers of any test, not the subjects of the result above. */}
                      <h3 className="mb-2.5 text-sm font-semibold text-muted-foreground">{t("family.sdash.recentMarks")}</h3>
                      <ul className="space-y-3">
                        {marks.slice(0, 5).map((m) => (
                          <SubjectBar key={String(m.id)} name={shown.subject(pickStr(m, "subject.name"))} got={m.obtainedMarks} total={m.totalMarks} grade={m.grade} sub={m.examType ? tx(`enums.examType.${m.examType}`) : undefined} />
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </Panel>
          </div>

          <StatGrid cols={3}>
            <StatCard
              loading={loading}
              area="leaf"
              icon={<CalendarCheck />}
              label={t("family.sdash.attendanceMonth")}
              value={attDays > 0 ? f.percent(pickNum(d, "attendance.percentage")) : "–"}
              hint={attStatus in TODAY_SAYS ? t(TODAY_SAYS[attStatus as keyof typeof TODAY_SAYS]) : attToday ? undefined : restDay ? (restDay.holidayName ? t("family.home.holidayToday", { name: shown.holiday(restDay.holidayName) }) : t("family.home.noSchoolToday")) : t("family.home.todayNotMarked")}
              href="/student/attendance"
            />
            <StatCard
              loading={loading}
              area="coral"
              icon={<MessageCircleQuestion />}
              label={t("family.sdash.myQuestions")}
              value={f.number(pickNum(d, "questions.answered") + pickNum(d, "questions.open"))}
              hint={`${t("family.sdash.answered", { n: f.number(pickNum(d, "questions.answered")) })} · ${t("family.sdash.waiting", { n: f.number(pickNum(d, "questions.open")) })}`}
              href="/student/questions"
            />
            <StatCard loading={loading} area="marigold" icon={<Wallet />} label={t("family.sdash.feesDue")} value={f.money(pickNum(d, "fees.outstanding"))} hint={pickNum(d, "fees.outstanding") > 0 ? t("family.home.tellParents") : noBills ? t("family.home.noBillsYet") : t("family.home.feePaid")} href="/student/fees" />
          </StatGrid>

          {reports.length > 0 && (
            <Panel title={t("family.sdash.readyReports")} bodyClassName="px-2 pb-2">
              <ul>
                {reports.map((r) => (
                  <li key={String(r.id)} className="flex items-center gap-3 rounded-xl px-3 py-2.5">
                    <AreaIcon area="violet" size={40}>
                      <FileText />
                    </AreaIcon>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium leading-snug">{tx(`enums.reportType.${r.reportType}`)}</p>
                      <p className="flex flex-wrap gap-x-2 text-[13px] text-muted-foreground">
                        <bdi>{fullName(r.teacher as Rec)}</bdi>
                        <span>{f.date(r.completedAt)}</span>
                      </p>
                    </div>
                    <Button variant="outline" size="sm" className="shrink-0" onClick={() => void downloadReport(r)} data-testid="student-report-download">
                      <Download /> {t("classroom.reports.downloadPdf")}
                    </Button>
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

function Tick({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center gap-2.5 px-3 pb-3 font-medium">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-success/15 text-success" aria-hidden>
        <Check className="h-4 w-4" strokeWidth={3} />
      </span>
      {children}
    </p>
  );
}
