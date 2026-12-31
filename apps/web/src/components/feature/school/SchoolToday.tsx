"use client";

/**
 * "The school today": the band under the daily jobs on the principal's and the administration's
 * home screen, and the one source of truth for today's attendance (the attendance page reads the
 * same hook, so the two can never disagree).
 */
import Link from "next/link";
import { useMemo } from "react";
import { CalendarCheck, ChevronRight, HandCoins, Megaphone, Pin, Wallet } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn, todayISODate } from "@/lib/utils";
import { ProgressRing, type ChartTone } from "@/components/charts/charts";
import { shortClassLabel } from "@/components/feature/ClassSectionPicker";
import { AreaIcon } from "@/components/ui/area-icon";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { shown } from "@/lib/i18n/names";
import { readSchoolDay } from "@/lib/school-day";

const DAY_CODES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

/** The school's working days as weekday numbers (0 = Sunday). Monday to Friday until the settings say otherwise. */
export function useSchoolDays(): number[] {
  const q = useApi<Rec>(E.schoolAdmin.settings);
  return useMemo(() => {
    const raw = String((q.data?.school_days as Rec | undefined)?.value ?? "");
    const days = raw
      .split(",")
      .map((c) => DAY_CODES.indexOf(c.trim().toUpperCase()))
      .filter((n) => n >= 0);
    return days.length ? days : [1, 2, 3, 4, 5];
  }, [q.data]);
}

/** Weekday in Pakistan, whatever the device clock says. */
export function pkWeekday(now: Date = new Date()): number {
  return new Date(`${todayISODate(now)}T12:00:00Z`).getUTCDay();
}

export interface SectionToday {
  classId: string;
  sectionId: string;
  className: string;
  sectionName: string;
  short: string;
  marked: boolean;
  /** Students with a record today. */
  records: number;
  absent: number;
  /** Present or late (students on leave are in neither `present` nor `absent`). */
  present: number;
  /** Percent present; only meaningful when `marked`. */
  rate: number;
}

/**
 * Students present (or late) in one section's row of the attendance report.
 * Older answers have no `attended`: then the percentage gives it, so "on leave" is never counted as present.
 */
export function presentCount(row: Rec | undefined, records: number): number {
  if (!row || records <= 0) return 0;
  if (typeof row.attended === "number") return row.attended;
  const rate = pickNum(row, "attendancePercentage", "rate");
  return Math.round((rate / 100) * records);
}

export const rateTone = (rate: number): ChartTone => (rate < 75 ? "danger" : rate < 90 ? "warning" : "success");

/**
 * Today's attendance, section by section, for principal and administration alike.
 * A section counts as "marked" once it has at least one record today.
 */
export function useTodayAttendance() {
  const today = todayISODate();
  const { classes, initialLoading: classesLoading } = useClasses();
  const q = useApi<Rec>(E.schoolAdmin.reportAttendance, { from: `${today}T00:00:00.000Z`, to: `${today}T23:59:59.000Z` });
  const schoolDays = useSchoolDays();
  // The API's own answer for today (working days AND dated holidays); both home screens load this already.
  const dash = useApi<Rec>(E.schoolAdmin.dashboard);
  // Class names are shown in the screen's language: rebuild them when it changes.
  const { locale } = useI18n();
  return useMemo(() => {
    const rows = asList<Rec>(q.data?.bySection ?? q.data?.byClass);
    const by = new Map(rows.map((r) => [String(r.sectionId), r]));
    // A section with no students has no register: a new school is not told "3 classes not marked".
    const sections: SectionToday[] = classes.flatMap((c) =>
      c.sections.filter((s) => s.students !== 0 || by.has(s.id)).map((s) => {
        const r = by.get(s.id);
        const records = pickNum(r, "records", "total");
        return {
          classId: c.id,
          sectionId: s.id,
          className: c.name,
          sectionName: s.name,
          short: shortClassLabel(c.name, s.name, locale),
          marked: records > 0,
          records,
          absent: pickNum(r, "absences", "byStatus.ABSENT"),
          present: presentCount(r, records),
          rate: pickNum(r, "attendancePercentage", "rate"),
        };
      })
    );
    const marked = sections.filter((s) => s.marked);
    const records = marked.reduce((n, s) => n + s.records, 0);
    const absent = marked.reduce((n, s) => n + s.absent, 0);
    const present = marked.reduce((n, s) => n + s.present, 0);
    // Same rule as every other role. Until it arrives (or if it was cached before midnight) the weekly
    // working days answer, exactly as before holidays existed.
    const api = readSchoolDay(dash.data);
    const fromApi = api && api.date === today ? api : null;
    return {
      loading: classesLoading || q.initialLoading,
      error: q.error && !q.data ? q.error : undefined,
      sections,
      notMarked: sections.filter((s) => !s.marked),
      markedCount: marked.length,
      records,
      absent,
      present,
      /** Percent present among the students marked so far; null while nothing is marked. */
      rate: marked.length ? pickNum(q.data, "overall.attendancePercentage", "overall.rate") : null,
      schoolDay: fromApi ? fromApi.isSchoolDay : schoolDays.includes(pkWeekday()),
      /** The holiday today falls in ("Eid-ul-Fitr"), when there is one. */
      holidayName: fromApi?.holidayName ?? null,
    };
  }, [classes, classesLoading, q.data, q.error, q.initialLoading, schoolDays, locale, dash.data, today]);
}

/** One sentence that is true whatever the state: never "0%" when nobody has marked yet. */
export function useAttendanceHeadline(a: ReturnType<typeof useTodayAttendance>): string {
  const { t } = useI18n();
  const f = useFormat();
  if (a.markedCount === 0) return a.schoolDay ? t("school.today.noneMarked") : a.holidayName ? t("school.today.holidayToday", { name: shown.holiday(a.holidayName) }) : t("school.today.noSchoolToday");
  if (a.notMarked.length === 0) return t("school.today.allMarked", { rate: f.percent(a.rate ?? 0), absent: f.number(a.absent) });
  return t("school.today.someMarked", { rate: f.percent(a.rate ?? 0), marked: f.number(a.markedCount), total: f.number(a.sections.length) });
}

function Card({ area, icon, title, href, linkLabel, children, className }: { area: "leaf" | "marigold" | "rose"; icon: React.ReactNode; title: string; href: string; linkLabel: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("surface flex flex-col p-4 sm:p-5", className)}>
      <header className="mb-3 flex items-center gap-3">
        <AreaIcon area={area} size={40}>
          {icon}
        </AreaIcon>
        <h3 className="min-w-0 flex-1 text-[17px] font-semibold leading-tight">{title}</h3>
        <Link href={href} className="inline-flex min-h-9 shrink-0 items-center gap-0.5 rounded-full px-2 text-[13px] font-semibold text-[hsl(var(--primary-ink))] hover:bg-primary/[.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {linkLabel}
          <ChevronRight className="h-4 w-4 rtl:rotate-180" aria-hidden />
        </Link>
      </header>
      {children}
    </section>
  );
}

/** Today's ring and one tile per class-section; shared by the home screens and the attendance page. */
export function TodayAttendanceBody({ wide }: { wide?: boolean }) {
  const { t } = useI18n();
  const f = useFormat();
  const a = useTodayAttendance();
  const headline = useAttendanceHeadline(a);
  if (a.loading)
    return (
      <div className="space-y-3" aria-busy>
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  return (
    <div data-testid="today-attendance" className={cn(wide && "gap-6 lg:flex lg:items-center")}>
      <div className={cn("flex items-center gap-4", wide && "lg:w-[22rem] lg:shrink-0")}>
        {a.rate != null ? (
          <ProgressRing value={a.rate} size={84} thickness={9} tone={rateTone(a.rate)} label={t("school.dash.attendanceToday")}>
            <span className="font-display text-lg font-semibold">{f.percent(a.rate)}</span>
          </ProgressRing>
        ) : (
          <span className="flex h-[84px] w-[84px] shrink-0 items-center justify-center rounded-full border-[3px] border-dashed border-border text-muted-foreground" aria-hidden>
            <CalendarCheck className="h-7 w-7" />
          </span>
        )}
        <div className="min-w-0">
          <p className="font-medium leading-snug">{headline}</p>
          {a.markedCount > 0 && <p className="mt-1 text-[13px] text-muted-foreground">{t("school.today.presentOf", { present: f.number(a.present), total: f.number(a.records) })}</p>}
        </div>
      </div>
      {a.sections.length > 0 && (a.schoolDay || a.markedCount > 0) && (
        <ul className={cn("mt-4 grid grid-cols-3 gap-2", wide ? "min-w-0 flex-1 sm:grid-cols-4 lg:mt-0 lg:grid-cols-6" : "sm:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4")}>
          {a.sections.map((s) => (
            <li key={s.sectionId} className={cn("flex flex-col items-center gap-1 rounded-2xl px-1 py-2.5 text-center", s.marked ? "bg-muted/50" : "border border-dashed")}>
              {s.marked ? (
                <ProgressRing value={s.rate} size={44} thickness={5} tone={rateTone(s.rate)} label={shown.clsSec(s.className, s.sectionName)}>
                  {Math.round(s.rate)}
                </ProgressRing>
              ) : (
                // The "?" is drawn by CSS: the words below say "not marked", so it is neither read aloud nor copied.
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-warning/15 text-base font-semibold text-[hsl(var(--warning-ink))] before:content-['?']" aria-hidden data-testid="section-unmarked" />
              )}
              <bdi className="text-[13px] font-semibold leading-none ltr-nums">{s.short}</bdi>
              <span className={cn("text-[11.5px] leading-tight", s.marked ? "text-muted-foreground" : "font-medium text-[hsl(var(--warning-ink))]")}>{s.marked ? t("school.today.absentN", { n: f.number(s.absent) }) : t("school.today.notMarkedShort")}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Attendance ring by class-section. */
export function AttendanceTodayCard({ base, className }: { base: string; className?: string }) {
  const { t } = useI18n();
  return (
    <Card area="leaf" icon={<CalendarCheck />} title={t("school.dash.attendanceToday")} href={`${base}/attendance`} linkLabel={t("school.today.details")} className={className}>
      <TodayAttendanceBody />
    </Card>
  );
}

/** Money this month: one bar, collected against what is still to come. */
export function MoneyCard({ base, className }: { base: string; className?: string }) {
  const { t } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.fee.summary);
  const d = q.data;
  const month = todayISODate().slice(0, 7);
  const collected = pickNum(asList<Rec>(d?.collectionsByMonth).find((m) => String(m.month) === month), "amount");
  const outstanding = pickNum(d, "outstanding");
  const total = collected + outstanding;
  const pct = total ? Math.round((collected / total) * 100) : 0;
  const defaulters = pickNum(d, "defaulters");
  return (
    <Card area="marigold" icon={<Wallet />} title={t("school.today.moneyTitle")} href={`${base}/fees?tab=overview`} linkLabel={t("school.today.details")} className={className}>
      {q.initialLoading ? (
        <div className="space-y-3" aria-busy>
          <Skeleton className="h-8 w-1/2" />
          <Skeleton className="h-4 w-full" />
        </div>
      ) : (
        <div className="flex flex-1 flex-col" data-testid="today-money">
          <p className="text-[13px] text-muted-foreground">{t("school.dash.feesCollected")}</p>
          <p className="num-block font-display text-[28px] font-semibold leading-tight">{f.money(collected)}</p>
          <div
            role="progressbar"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={t("school.today.moneyBar")}
            className="mt-3 flex h-3.5 w-full overflow-hidden rounded-full bg-warning/25"
          >
            <div className="h-full rounded-full bg-success transition-[width] duration-700" style={{ width: `${pct}%` }} />
          </div>
          <div className="mt-2 flex justify-between gap-3 text-[13px]">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-success" aria-hidden /> {t("school.fees.collected")}
            </span>
            <span className="flex items-center gap-1.5 text-end">
              <span className="h-2.5 w-2.5 rounded-full bg-warning/60" aria-hidden /> {t("school.today.stillToCome")} <b className="num-block font-semibold">{f.money(outstanding)}</b>
            </span>
          </div>
          <div className="flex flex-wrap gap-2 pt-4">
            <Button asChild size="sm">
              <Link href={`${base}/fees?tab=collect`}>
                <HandCoins /> {t("school.fees.collect")}
              </Link>
            </Button>
            {defaulters > 0 && (
              <Button asChild size="sm" variant="outline">
                <Link href={`${base}/fees?tab=defaulters`}>{t("school.today.unpaidStudents", { n: f.number(defaulters) })}</Link>
              </Button>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

/** Latest notices; a single calm line with the first step when there are none. */
export function NoticesCard({ className }: { className?: string }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const q = useApi<unknown>(E.schoolAdmin.announcements, { limit: 4 });
  const rows = asList<Rec>(q.data, "announcements").filter((n) => !n.isArchived).slice(0, 4);
  return (
    <Card area="rose" icon={<Megaphone />} title={t("school.dash.recentNotices")} href="/notices" linkLabel={t("common.viewAll")} className={className}>
      {q.initialLoading ? (
        <div className="space-y-3" aria-busy>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-1 flex-col items-start justify-center gap-3">
          <p className="text-sm text-muted-foreground">{t("school.today.noNotices")}</p>
          <Button asChild size="sm" variant="outline">
            <Link href="/notices">
              <Megaphone /> {t("school.dash.postNotice")}
            </Link>
          </Button>
        </div>
      ) : (
        <ul className="-mx-2 divide-y">
          {rows.map((n) => (
            <li key={String(n.id)}>
              <Link href="/notices" className="flex min-h-[52px] items-center gap-2.5 rounded-xl px-2 py-2 transition-colors hover:bg-muted/50">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium leading-snug">{String(n.title ?? "")}</span>
                  <span className="block text-xs text-muted-foreground">{f.relative(n.createdAt)}</span>
                </span>
                {n.isPinned ? <Pin className="h-4 w-4 shrink-0 text-[hsl(var(--area-rose))]" aria-label={t("common.pinned")} /> : null}
                {n.priority && n.priority !== "NORMAL" ? <Badge tone={toneFor(String(n.priority))}>{tx(`enums.priority.${n.priority}`)}</Badge> : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** The whole band: attendance by class, money this month, notices. */
export function SchoolToday({ base }: { base: "/principal" | "/admin" }) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="school-today-title">
      <h2 id="school-today-title" className="mb-3 text-base font-semibold">
        {t("school.today.title")}
      </h2>
      {/* Each card is as tall as what it holds (stretched to the tallest, two of three were half empty). */}
      <div className="stagger grid gap-4 lg:grid-cols-3 lg:items-start">
        <AttendanceTodayCard base={base} />
        <MoneyCard base={base} />
        <NoticesCard />
      </div>
    </section>
  );
}
