"use client";

import Link from "next/link";
import { BookOpenCheck, CalendarCheck, CalendarDays, ChevronRight, FileText, GraduationCap, MessagesSquare, PenSquare, Send, Star, Sun, Trophy, Video } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { dayAtNoon, restDayToday } from "@/lib/school-day";
import { todayISODate } from "@/lib/utils";
import { Hero } from "@/components/feature/Hero";
import { NeedsYou, type NeedItem } from "@/components/feature/dashboard/NeedsYou";
import { TodayCards } from "@/components/feature/dashboard/TodayCards";
import { shortClassLabel } from "@/components/feature/ClassSectionPicker";
import { ActionTile, TileGrid } from "@/components/ui/action-tile";
import { AreaIcon } from "@/components/ui/area-icon";
import { Button } from "@/components/ui/button";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { classOnNow, Dots, pairLabel, SectionTitle } from "./_lib/parts";
import { listComma, shown } from "@/lib/i18n/names";

const MAX_ROWS = 3;

export default function TeacherDashboard() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.teacher.dashboard);
  const d = q.data;
  const loading = q.initialLoading;
  // A holiday or the weekly day off: the home says "No school today" and lists no periods as if they ran (O35).
  const restDay = restDayToday(d);
  const today = restDay ? [] : asList<Rec>(d?.today?.classes);
  const classes = asList<Rec>(d?.classes);
  const questions = asList<Rec>(d?.pendingQuestions);
  const reports = asList<Rec>(d?.pendingReportRequests);
  const grading = asList<Rec>(d?.homeworkToGrade);
  const nQuestions = pickNum(d, "stats.pendingQuestions");
  const nReports = pickNum(d, "stats.pendingReportRequests");
  const nGrade = pickNum(d, "stats.homeworkToGrade");

  // The class teacher takes the day's attendance of their own section even when their first
  // period is elsewhere. The dashboard tells this only for today's periods, so on a school day
  // the sheet of the own section is asked once.
  const own = classes.find((c) => c.isClassTeacher) ?? (d?.profile?.assignedSection ? { classId: d.profile.assignedClass?.id, sectionId: d.profile.assignedSection.id, className: d.profile.assignedClass?.name, sectionName: d.profile.assignedSection.name } : undefined);
  const ownInToday = !!own && today.some((c) => c.sectionId === own.sectionId);
  const ownSheet = useApi<Rec>(own && today.length > 0 && !ownInToday ? E.attendance.classSheet : null, { classId: own?.classId, sectionId: own?.sectionId, date: todayISODate() });

  const attendanceHref = (c: Rec) => `/teacher/attendance?classId=${c.classId}&sectionId=${c.sectionId}`;
  const needs: NeedItem[] = [];

  // 1. Attendance not taken yet today: own section first, each section once.
  const seen = new Set<string>();
  const toMark: Rec[] = [];
  if (own && !ownInToday && ownSheet.data && ownSheet.data.isMarked === false && ownSheet.data.editable !== false && asList(ownSheet.data.students).length > 0) toMark.push(own as Rec);
  for (const c of [...today].sort((a, b) => Number(b.sectionId === own?.sectionId) - Number(a.sectionId === own?.sectionId))) {
    const key = String(c.sectionId);
    if (c.attendanceMarked || seen.has(key)) continue;
    seen.add(key);
    toMark.push(c);
  }
  // On the school's rest day nobody is nagged to take attendance (the register still opens and can be marked).
  for (const c of restDayToday(d) ? [] : toMark) {
    const label = pairLabel(c);
    const isOwn = c.sectionId === own?.sectionId;
    needs.push({
      key: `att-${c.sectionId}`,
      area: "leaf",
      icon: <CalendarCheck />,
      title: t("classroom.tdash.needAttendance", { class: `\u2068${label}\u2069` }),
      hint: isOwn || c.startTime ? <Dots parts={[isOwn ? t("classroom.tdash.yourOwnClass") : "", c.startTime ? String(c.startTime) : "", shown.subject(pickStr(c, "subject.name"))]} /> : undefined,
      href: attendanceHref(c),
      action: t("classroom.tdash.markNow"),
    });
  }

  // 2. Questions waiting for an answer.
  for (const qq of questions.slice(0, MAX_ROWS)) {
    needs.push({
      key: `q-${qq.id}`,
      area: "coral",
      icon: <MessagesSquare />,
      title: <span className="line-clamp-2" dir="auto">{String(qq.title || qq.content || "")}</span>,
      hint: <Dots parts={[fullName(qq.student as Rec), pairLabel(qq), f.relative(qq.createdAt)]} />,
      href: `/teacher/questions?open=${qq.id}`,
      action: t("classroom.tdash.answer"),
    });
  }
  if (nQuestions > Math.min(questions.length, MAX_ROWS)) {
    needs.push({ key: "q-more", area: "coral", icon: <MessagesSquare />, title: t("classroom.tdash.moreQuestions", { n: nQuestions - Math.min(questions.length, MAX_ROWS) }), href: "/teacher/questions" });
  }

  // 3. Homework handed in and not checked yet, one row per homework.
  const byHomework = new Map<string, { hw: Rec; n: number }>();
  for (const s of grading) {
    const id = pickStr(s, "homework.id");
    const e = byHomework.get(id) ?? { hw: s.homework as Rec, n: 0 };
    e.n += 1;
    byHomework.set(id, e);
  }
  const hwRows = [...byHomework.entries()];
  const hwSingle = hwRows.length === 1 || nGrade <= grading.length;
  if (hwRows.length > 0 && hwSingle) {
    for (const [id, { hw, n }] of hwRows.slice(0, MAX_ROWS)) {
      needs.push({
        key: `hw-${id}`,
        area: "sky",
        icon: <BookOpenCheck />,
        title: <span dir="auto">{String(hw.title ?? "")}</span>,
        hint: <Dots parts={[pairLabel(hw), t("classroom.tdash.nToCheck", { n })]} />,
        href: `/teacher/homework/${id}`,
        action: t("classroom.homework.check"),
      });
    }
  } else if (nGrade > 0) {
    needs.push({ key: "hw-all", area: "sky", icon: <BookOpenCheck />, title: t("classroom.tdash.needHomework", { n: nGrade }), href: "/teacher/homework", action: t("classroom.homework.check") });
  }

  // 4. Reports parents asked for.
  for (const r of reports.slice(0, MAX_ROWS)) {
    const parent = fullName((r.parent as Rec)?.user as Rec);
    needs.push({
      key: `rep-${r.id}`,
      area: "violet",
      icon: <FileText />,
      title: t("classroom.tdash.needReport", { name: `\u2068${fullName((r.student as Rec)?.user as Rec)}\u2069` }),
      hint: <Dots parts={[tx(`enums.reportType.${r.reportType}`), parent ? t("classroom.tdash.askedBy", { name: `\u2068${parent}\u2069` }) : "", f.relative(r.requestedAt)]} />,
      href: `/teacher/reports?write=${r.id}`,
      action: t("classroom.tdash.write"),
    });
  }
  if (nReports > Math.min(reports.length, MAX_ROWS)) {
    needs.push({ key: "rep-more", area: "violet", icon: <FileText />, title: t("classroom.tdash.moreReports", { n: nReports - Math.min(reports.length, MAX_ROWS) }), href: "/teacher/reports" });
  }

  const now = new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit" });
  // The big buttons go to the class that is being taught right now; outside lessons, to the teacher's own class.
  const onNow = classOnNow(today, now);
  const heroClass = (onNow ?? own) as Rec | undefined;

  return (
    <div className="page-container">
      <Hero
        subtitle={t("classroom.tdash.subtitle")}
        context={
          own ? (
            <>
              <Star className="h-3.5 w-3.5 fill-current text-marigold" aria-hidden />
              {t("classroom.tdash.classTeacherOf", { class: `\u2068${pairLabel(own as Rec)}\u2069` })}
            </>
          ) : undefined
        }
        actions={
          <>
            <Button asChild>
              <Link href={heroClass ? attendanceHref(heroClass) : "/teacher/attendance"} data-testid="hero-attendance">
                <CalendarCheck /> {t("classroom.tdash.markAttendance")}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={heroClass ? `/teacher/homework?new=1&classId=${heroClass.classId}&sectionId=${heroClass.sectionId}` : "/teacher/homework?new=1"} data-testid="hero-homework">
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
        <div className="space-y-7">
          <NeedsYou loading={loading} items={needs} allDone={t("classroom.tdash.allDone")} />

          <section aria-labelledby="t-daily">
            <h2 id="t-daily" className="mb-3 font-display text-[17px] font-semibold leading-tight">
              {t("dash.dailyJobs")}
            </h2>
            <TileGrid className="sm:grid-cols-4 xl:grid-cols-8">
              <ActionTile area="leaf" icon={<CalendarCheck />} label={t("nav.attendance")} href={own ? attendanceHref(own as Rec) : "/teacher/attendance"} testId="tile-attendance" />
              <ActionTile area="sky" icon={<PenSquare />} label={t("nav.homework")} href="/teacher/homework" count={nGrade} testId="tile-homework" />
              <ActionTile area="violet" icon={<Trophy />} label={t("nav.marks")} href="/teacher/marks" testId="tile-marks" />
              <ActionTile area="coral" icon={<MessagesSquare />} label={t("classroom.tdash.tileQuestions")} href="/teacher/questions" count={nQuestions} testId="tile-questions" />
              <ActionTile area="violet" icon={<FileText />} label={t("classroom.tdash.tileReports")} href="/teacher/reports" count={nReports} testId="tile-reports" />
              <ActionTile area="indigo" icon={<CalendarDays />} label={t("nav.timetable")} href="/teacher/timetable" testId="tile-timetable" />
              <ActionTile area="teal" icon={<Video />} label={t("live.nav")} href="/teacher/live-classes" testId="tile-live" />
              <ActionTile area="coral" icon={<Send className="rtl:-scale-x-100" />} label={t("classroom.tdash.tileSend")} href="/teacher/send" testId="tile-send" />
            </TileGrid>
          </section>

          <section aria-labelledby="t-today">
            <SectionTitle
              action={
                today.length > 0 ? (
                  <Link href="/teacher/timetable" className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-[hsl(var(--primary-ink))] hover:underline">
                    {t("classroom.tdash.wholeWeek")} <ChevronRight className="h-4 w-4 rtl:rotate-180" aria-hidden />
                  </Link>
                ) : undefined
              }
            >
              <span id="t-today">{t("classroom.tdash.todayClasses")}</span>
            </SectionTitle>
            {loading ? (
              <Skeleton className="h-20 w-full rounded-2xl" />
            ) : restDay ? (
              <div className="surface flex min-h-[64px] items-center gap-3 border-area-marigold/30 bg-area-marigold/[.06] px-4 py-3" role="status" data-testid="no-school-today">
                <AreaIcon area="marigold" size={42}>
                  <Sun />
                </AreaIcon>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium leading-snug">{restDay.holidayName ? t("family.home.holidayToday", { name: shown.holiday(restDay.holidayName) }) : t("family.home.noSchoolToday")}</span>
                  {restDay.nextSchoolDay && <span className="mt-0.5 block text-[13px] text-muted-foreground">{t("family.home.noSchoolTodayHint", { day: f.longDay(dayAtNoon(restDay.nextSchoolDay)) })}</span>}
                </span>
              </div>
            ) : today.length === 0 ? (
              <Link href="/teacher/timetable" className="surface group flex min-h-[64px] items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50" data-testid="no-class-today">
                <AreaIcon area="indigo" size={42}>
                  <CalendarDays />
                </AreaIcon>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium leading-snug">{t("classroom.tdash.noClassesToday")}</span>
                  <span className="mt-0.5 block text-[13px] text-muted-foreground">{t("classroom.tdash.seeWeek")}</span>
                </span>
                <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
              </Link>
            ) : (
              <ol className="surface divide-y overflow-hidden">
                {today.map((c) => {
                  const start = String(c.startTime ?? "");
                  const end = String(c.endTime ?? "");
                  const isNow = !!start && !!end && start <= now && now < end;
                  const past = !!end && end <= now;
                  return (
                    <li key={String(c.id)}>
                      <Link href={attendanceHref(c)} className="group flex min-h-[68px] items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 sm:px-5" aria-current={isNow ? "time" : undefined}>
                        <span className={`flex w-[58px] shrink-0 flex-col items-center rounded-xl py-1.5 font-display leading-none ${isNow ? "bg-area-indigo text-area-on shadow-tile" : "bg-area-indigo/[.12] text-area-indigo dark:bg-area-indigo/[.16]"}`}>
                          <span className="text-[15px] font-semibold ltr-nums">{start}</span>
                          <span className="mt-1 text-[11px] opacity-80 ltr-nums">{end}</span>
                        </span>
                        <span className={`min-w-0 flex-1 ${past && !isNow ? "opacity-70" : ""}`}>
                          <span className="flex flex-wrap items-center gap-x-2 font-medium leading-snug">
                            <span className="font-display font-semibold ltr-nums">{pairLabel(c)}</span>
                            <span>{shown.subject(pickStr(c, "subject.name"))}</span>
                            {isNow && <span className="rounded-full bg-area-indigo/[.14] px-2 py-0.5 text-xs font-semibold text-area-indigo">{t("classroom.timetable.now")}</span>}
                          </span>
                          {c.roomNumber && (
                            <span className="mt-0.5 block text-[13px] text-muted-foreground">
                              {t("classroom.timetable.room")} <bdi>{String(c.roomNumber)}</bdi>
                            </span>
                          )}
                        </span>
                        {c.attendanceMarked ? (
                          <span className="flex shrink-0 items-center gap-1.5 text-[13px] font-medium text-[hsl(var(--success-ink))]">
                            <DrawnTick size={24} /> <span className="hidden sm:inline">{t("classroom.tdash.attendanceDone")}</span>
                          </span>
                        ) : (
                          <span className="shrink-0 rounded-full bg-area-leaf/[.12] px-3 py-1.5 text-[13px] font-semibold text-area-leaf dark:bg-area-leaf/[.16]">{t("nav.attendance")}</span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <TodayCards base="/teacher" role="TEACHER" />

          <section aria-labelledby="t-classes">
            <SectionTitle hint={!loading && classes.length > 0 ? t("classroom.tdash.classesSummary", { classes: f.number(pickNum(d, "stats.classes") || classes.length), students: f.number(pickNum(d, "stats.students")) }) : undefined}>
              <span id="t-classes">{t("classroom.tdash.myClasses")}</span>
            </SectionTitle>
            {loading ? (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-36 w-full rounded-2xl" />
                ))}
              </div>
            ) : classes.length === 0 ? (
              <p className="surface px-4 py-4 text-sm text-muted-foreground">{t("classroom.tdash.noClassesYet")}</p>
            ) : (
              <ul className="stagger grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="my-classes">
                {[...classes]
                  .sort((a, b) => Number(!!b.isClassTeacher) - Number(!!a.isClassTeacher))
                  .map((c) => {
                    const pair = `classId=${c.classId}&sectionId=${c.sectionId}`;
                    const short = shortClassLabel(String(c.className ?? ""), c.sectionName ? String(c.sectionName) : undefined);
                    const full = shown.clsSec(c.className, c.sectionName);
                    const done = today.some((x) => x.sectionId === c.sectionId && x.attendanceMarked);
                    return (
                      <li key={`${c.classId}-${c.sectionId}`} className="surface overflow-hidden">
                        <div className="flex items-center gap-3 px-4 pb-3 pt-4">
                          <span className="flex h-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-[15px] bg-area-pine px-2 font-display text-[17px] font-semibold text-area-on shadow-tile ltr-nums" aria-hidden>
                            {short}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="flex flex-wrap items-center gap-x-2 font-display font-semibold leading-snug">
                              <span>{full}</span>
                              {c.isClassTeacher && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-marigold/20 px-2 py-0.5 font-sans text-xs font-medium text-foreground">
                                  <Star className="h-3 w-3 fill-current text-marigold" aria-hidden /> {t("classroom.tdash.classTeacher")}
                                </span>
                              )}
                            </p>
                            <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground">
                              <span>{asList<Rec>(c.subjects).map((s) => shown.subject(s.name)).join(listComma())}</span>
                              <span aria-hidden>·</span>
                              <span className="inline-flex items-center gap-1">
                                <GraduationCap className="h-3.5 w-3.5" aria-hidden /> {t("classroom.tdash.studentsCount", { n: f.number(pickNum(c, "studentCount")) })}
                              </span>
                            </p>
                          </div>
                        </div>
                        <div className="grid grid-cols-3 divide-x border-t rtl:divide-x-reverse">
                          <ClassJob href={`/teacher/attendance?${pair}`} area="leaf" icon={done ? <DrawnTick size={20} /> : <CalendarCheck />} label={t("nav.attendance")} aria={`${t("nav.attendance")} – ${full}`} />
                          <ClassJob href={`/teacher/homework?new=1&${pair}`} area="sky" icon={<PenSquare />} label={t("nav.homework")} aria={`${t("classroom.tdash.giveHomework")} – ${full}`} />
                          <ClassJob href={`/teacher/marks?${pair}`} area="violet" icon={<Trophy />} label={t("nav.marks")} aria={`${t("nav.marks")} – ${full}`} />
                        </div>
                      </li>
                    );
                  })}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

const JOB_TEXT = { leaf: "text-area-leaf", sky: "text-area-sky", violet: "text-area-violet" } as const;

function ClassJob({ href, area, icon, label, aria }: { href: string; area: keyof typeof JOB_TEXT; icon: React.ReactNode; label: string; aria: string }) {
  return (
    <Link href={href} aria-label={aria} className="flex min-h-[52px] items-center justify-center gap-1.5 px-1 py-2 text-[13px] font-semibold transition-colors hover:bg-muted/60 active:bg-muted">
      <span className={`${JOB_TEXT[area]} [&_svg]:h-[18px] [&_svg]:w-[18px]`} aria-hidden>
        {icon}
      </span>
      {label}
    </Link>
  );
}
