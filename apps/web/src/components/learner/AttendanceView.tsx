"use client";
/** A student's attendance: today's answer first, then the month as a ring and a calm calendar. Used by students and parents. */
import { useMemo, useState, type ReactNode } from "react";
import { CalendarHeart, Check, ChevronLeft, ChevronRight, Clock3, Sun, X } from "lucide-react";
import { useApi } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { dayAtNoon, restDayToday } from "@/lib/school-day";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { ProgressRing } from "@/components/charts/charts";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { ErrorState, ListSkeleton } from "@/components/ui/states";
import { shown } from "@/lib/i18n/names";

/** Soft tints: a normal day stays quiet, only the exceptions carry stronger colour. */
const CELL: Record<string, string> = {
  PRESENT: "bg-success/[.11] text-[hsl(var(--success-ink))]",
  ABSENT: "bg-destructive/[.16] text-[hsl(var(--destructive-ink))] font-semibold",
  LATE: "bg-warning/25 text-[hsl(var(--warning-ink))] font-semibold",
  LEAVE: "bg-info/[.14] text-[hsl(var(--info-ink))]",
  EXCUSED: "bg-info/[.14] text-[hsl(var(--info-ink))]",
  HALF_DAY: "bg-warning/25 text-[hsl(var(--warning-ink))] font-semibold",
};
const DOT: Record<string, string> = {
  PRESENT: "bg-success",
  ABSENT: "bg-destructive",
  LATE: "bg-warning",
  LEAVE: "bg-info",
  EXCUSED: "bg-info",
  HALF_DAY: "bg-warning",
};
const TODAY_LOOK: Record<string, { box: string; dot: string; icon: ReactNode }> = {
  PRESENT: { box: "border-success/25 bg-success/[.09]", dot: "bg-success text-success-foreground", icon: <Check strokeWidth={3} /> },
  LATE: { box: "border-warning/30 bg-warning/[.12]", dot: "bg-warning text-warning-foreground", icon: <Clock3 strokeWidth={2.5} /> },
  HALF_DAY: { box: "border-warning/30 bg-warning/[.12]", dot: "bg-warning text-warning-foreground", icon: <Clock3 strokeWidth={2.5} /> },
  ABSENT: { box: "border-destructive/25 bg-destructive/[.08]", dot: "bg-destructive text-destructive-foreground", icon: <X strokeWidth={3} /> },
  LEAVE: { box: "border-info/25 bg-info/[.09]", dot: "bg-info text-info-foreground", icon: <CalendarHeart strokeWidth={2.25} /> },
  EXCUSED: { box: "border-info/25 bg-info/[.09]", dot: "bg-info text-info-foreground", icon: <CalendarHeart strokeWidth={2.25} /> },
};

function monthKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

const isDaily = (x: Rec) => x.periodNumber == null || Number(x.periodNumber) === 0;

/** One record per day of the month; the day-level record wins over subject-period rows. */
function byDayOf(records: Rec[]) {
  const m = new Map<number, Rec>();
  for (const r of records) {
    const day = new Date(String(r.date)).getUTCDate();
    const prev = m.get(day);
    if (!prev || (!isDaily(prev) && isDaily(r))) m.set(day, r);
  }
  return m;
}

export function AttendanceView({ path }: { path: string }) {
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const now = useMemo(() => new Date(), []);
  const [cursor, setCursor] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1));
  const month = monthKey(cursor);
  const isCurrent = month === monthKey(now);
  const q = useApi<Rec>(path, { month });
  // Today's answer always comes from this month, whichever month is on screen below.
  const thisMonth = useApi<Rec>(path, { month: monthKey(now) });
  const records = useMemo(() => asList<Rec>(q.data?.records), [q.data]);
  const sum = (q.data?.summary ?? {}) as Rec;
  const byDay = useMemo(() => byDayOf(records), [records]);
  const todayRec = useMemo(() => byDayOf(asList<Rec>(thisMonth.data?.records)).get(now.getDate()), [thisMonth.data, now]);
  const todayStatus = todayRec ? String(todayRec.status) : "";
  const look = TODAY_LOOK[todayStatus];
  // The school's weekly rest day: "No school today", unless the school opened and marked anyway.
  const holiday = todayRec ? null : restDayToday(thisMonth.data);

  const daysInMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
  const firstDow = cursor.getDay(); // 0 = Sunday
  // CLDR's "narrow" Urdu weekdays are Latin letters (S M T …), so Urdu shows the day names.
  const weekdayNames = useMemo(() => {
    const base = new Date(2024, 0, 7); // a Sunday
    return Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale === "ur" ? "ur-PK" : "en-PK", { weekday: locale === "ur" ? "short" : "narrow" }).format(new Date(base.getTime() + i * 86400000)));
  }, [locale]);
  const monthLabel = new Intl.DateTimeFormat(locale === "ur" ? "ur-PK-u-nu-latn" : "en-PK", { month: "long", year: "numeric" }).format(cursor);

  const counts = [
    { key: "PRESENT", n: pickNum(sum, "present") },
    { key: "LATE", n: pickNum(sum, "late") + pickNum(sum, "halfDay") },
    { key: "ABSENT", n: pickNum(sum, "absent") },
    { key: "LEAVE", n: pickNum(sum, "leave") + pickNum(sum, "excused") },
  ];
  const pct = pickNum(sum, "percentage");
  const total = pickNum(sum, "total");
  const notes = records.filter((r) => r.status !== "PRESENT" || r.remarks);

  return (
    <div className="space-y-5">
      {/* The answer most people came for. */}
      <section data-testid="attendance-today" data-rest-day={holiday ? "true" : undefined} aria-live="polite" className={cn("flex items-center gap-3.5 rounded-3xl border p-4 sm:p-5", look ? look.box : "border-border bg-card shadow-soft dark:shadow-none")}>
        <span aria-hidden className={cn("flex h-14 w-14 shrink-0 items-center justify-center rounded-full [&_svg]:h-6 [&_svg]:w-6", look ? look.dot : holiday ? "bg-area-marigold/[.14] text-area-marigold" : "bg-muted text-muted-foreground")}>
          {look ? look.icon : holiday ? <Sun /> : <Clock3 />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted-foreground">{t("family.att.todayIs", { day: f.longDay(now) })}</p>
          {thisMonth.initialLoading ? (
            <div className="mt-1.5 h-7 w-32 animate-pulse rounded-lg bg-muted" />
          ) : (
            <p className="font-display text-2xl font-semibold leading-tight">{todayRec ? tx(`enums.attendance.${todayStatus}`) : holiday ? (holiday.holidayName ? t("family.home.holidayToday", { name: shown.holiday(holiday.holidayName) }) : t("family.home.noSchoolToday")) : t("family.att.notMarked")}</p>
          )}
          {todayRec?.remarks ? (
            <p className="mt-0.5 text-sm text-muted-foreground" dir="auto">{String(todayRec.remarks)}</p>
          ) : !todayRec && !thisMonth.initialLoading ? (
            <p className="mt-0.5 text-sm text-muted-foreground">{holiday ? (holiday.nextSchoolDay ? t("family.home.noSchoolTodayHint", { day: f.longDay(dayAtNoon(holiday.nextSchoolDay)) }) : null) : t("family.att.notMarkedHint")}</p>
          ) : null}
        </div>
      </section>

      <div className="flex items-center justify-between gap-2">
        <Button variant="outline" size="icon" className="rounded-full" aria-label={t("common.previous")} onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}>
          <ChevronLeft className="rtl:rotate-180" />
        </Button>
        <p className="font-display text-lg font-semibold" aria-live="polite">
          {monthLabel}
        </p>
        <Button variant="outline" size="icon" className="rounded-full" aria-label={t("common.next")} disabled={isCurrent} onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}>
          <ChevronRight className="rtl:rotate-180" />
        </Button>
      </div>

      {q.initialLoading ? (
        <div className="surface p-4">
          <ListSkeleton rows={5} />
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-5 lg:items-start">
          <section className="surface p-5 lg:col-span-2" aria-label={t("classroom.attendance.rate")}>
            <div className="flex items-center gap-4">
              <ProgressRing value={pct} size={104} thickness={10} tone={total === 0 ? "primary" : pct >= 75 ? "success" : "warning"} label={t("classroom.attendance.rate")}>
                <span className="font-display text-xl">{total > 0 ? f.percent(Math.round(pct)) : "—"}</span>
              </ProgressRing>
              <div className="min-w-0 flex-1">
                <h2 className="text-[17px] font-semibold leading-tight">{t("classroom.attendance.rate")}</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {total > 0 ? t("family.att.daysOf", { a: f.number(pickNum(sum, "present") + pickNum(sum, "late")), b: f.number(total) }) : t("family.att.noDays")}
                </p>
              </div>
            </div>
            <dl className="mt-4 grid grid-cols-4 gap-2 text-center">
              {counts.map((c) => (
                <div key={c.key} className={cn("rounded-2xl px-1 py-2.5", c.n > 0 ? CELL[c.key] : "bg-muted/50 text-muted-foreground")}>
                  <dd className="font-display text-xl font-semibold leading-none ltr-nums">{f.number(c.n)}</dd>
                  <dt className="mt-1.5 text-xs font-normal">{tx(`enums.attendance.${c.key}`)}</dt>
                </div>
              ))}
            </dl>
          </section>

          <section className="surface p-4 sm:p-5 lg:col-span-3" aria-label={monthLabel}>
            <div className="grid grid-cols-7 gap-1.5 text-center" role="grid" aria-label={monthLabel}>
              {weekdayNames.map((w, i) => (
                <div key={i} className="truncate pb-1 text-xs font-medium text-muted-foreground" role="columnheader">
                  {w}
                </div>
              ))}
              {Array.from({ length: firstDow }).map((_, i) => (
                <div key={`pad-${i}`} aria-hidden />
              ))}
              {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
                const r = byDay.get(day);
                const status = r ? String(r.status) : "";
                const isSunday = new Date(cursor.getFullYear(), cursor.getMonth(), day).getDay() === 0;
                const isToday = isCurrent && day === now.getDate();
                return (
                  <div
                    key={day}
                    role="gridcell"
                    aria-current={isToday ? "date" : undefined}
                    title={status ? tx(`enums.attendance.${status}`) : undefined}
                    aria-label={`${day}${status ? ` – ${tx(`enums.attendance.${status}`)}` : ""}${isToday ? ` – ${t("dash.today")}` : ""}`}
                    className={cn(
                      "relative flex aspect-square max-h-14 w-full items-center justify-center rounded-xl text-sm ltr-nums sm:rounded-2xl",
                      status ? CELL[status] ?? "bg-muted" : isSunday ? "text-muted-foreground/75" : "text-muted-foreground",
                      isToday && "ring-2 ring-area-marigold ring-offset-2 ring-offset-card"
                    )}
                  >
                    {day}
                    {status && status !== "PRESENT" && <span aria-hidden className={cn("absolute bottom-1 h-1 w-1 rounded-full sm:bottom-1.5", DOT[status])} />}
                  </div>
                );
              })}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3 text-[13px] text-muted-foreground">
              {["PRESENT", "LATE", "ABSENT", "LEAVE"].map((s) => (
                <span key={s} className="flex items-center gap-1.5">
                  <span className={cn("h-3.5 w-3.5 rounded-[5px]", CELL[s])} aria-hidden /> {tx(`enums.attendance.${s}`)}
                </span>
              ))}
              <span className="flex items-center gap-1.5">
                <span className="h-3.5 w-3.5 rounded-[5px] ring-2 ring-area-marigold" aria-hidden /> {t("dash.today")}
              </span>
            </div>
          </section>
        </div>
      )}

      {!q.initialLoading && q.data && notes.length > 0 && (
        <Panel title={t("family.att.notes")} bodyClassName="px-2 pb-2">
          <ul>
            {notes.map((r) => (
              <li key={String(r.id)} className="flex items-center gap-3 rounded-xl px-3 py-2.5">
                <span aria-hidden className={cn("h-2.5 w-2.5 shrink-0 rounded-full", DOT[String(r.status)] ?? "bg-muted-foreground")} />
                <div className="min-w-0 flex-1">
                  <p className="font-medium leading-snug">{f.longDay(r.date)}</p>
                  {(r.remarks || r.subject) && (
                    <p className="truncate text-[13px] text-muted-foreground" dir="auto">
                      {r.subject ? `${shown.subject((r.subject as Rec).name)}${r.remarks ? " · " : ""}` : ""}
                      {String(r.remarks ?? "")}
                    </p>
                  )}
                </div>
                <Badge tone={toneFor(String(r.status))}>{tx(`enums.attendance.${r.status}`)}</Badge>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
