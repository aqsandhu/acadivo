"use client";
import { useEffect, useMemo, useState } from "react";
import { CalendarDays, Clock, Printer } from "lucide-react";
import { useApi } from "@/lib/api/hooks";
import { pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { pktToISO, todayISODate } from "@/lib/utils";
import { normalizeEntries, subjectArea, TimetableGrid } from "@/components/feature/TimetableGrid";
import { AreaIcon } from "@/components/ui/area-icon";
import { Button } from "@/components/ui/button";
import { AsyncBlock, EmptyState, ListSkeleton } from "@/components/ui/states";
import { shown } from "@/lib/i18n/names";

const SCHOOL_DAYS = [1, 2, 3, 4, 5, 6];
const minutes = (hhmm: unknown) => {
  const [h, m] = String(hhmm ?? "").split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/**
 * The answer most people open the timetable for, in one card: what is on now, what comes next,
 * or when the next school day starts.
 */
export function TodayStrip({ entries, show }: { entries: Rec[]; show: "teacher" | "class" }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  // Read the clock after mount (and every minute) so server and browser render the same first frame.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const sorted = useMemo(() => [...entries].sort((a, b) => minutes(a.startTime) - minutes(b.startTime)), [entries]);
  if (!now || entries.length === 0) return null;
  const today = now.getDay();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const todays = sorted.filter((e) => Number(e.dayOfWeek) === today);
  const current = todays.find((e) => nowMin >= minutes(e.startTime) && nowMin < minutes(e.endTime));
  const next = todays.find((e) => minutes(e.startTime) > nowMin);
  // First period of the next school day that has any.
  const start = SCHOOL_DAYS.includes(today) ? SCHOOL_DAYS.indexOf(today) : -1;
  const later = SCHOOL_DAYS.map((_, i) => SCHOOL_DAYS[(start + 1 + i) % SCHOOL_DAYS.length]!).find((d) => sorted.some((e) => Number(e.dayOfWeek) === d));
  const first = later != null && !current && !next ? sorted.find((e) => Number(e.dayOfWeek) === later) : undefined;
  const main = current ?? next ?? first;
  if (!main) return null;
  const clock = (hhmm: unknown) => f.time(pktToISO(todayISODate(), String(hhmm).slice(0, 5)));
  const who = (e: Rec) =>
    show === "teacher"
      ? pickStr(e, "teacher.name") || [e.teacher?.user?.firstName ?? e.teacher?.firstName, e.teacher?.user?.lastName ?? e.teacher?.lastName].filter(Boolean).join(" ")
      : pickStr(e, "class.name")
        ? shown.clsSec(pickStr(e, "class.name"), pickStr(e, "section.name") || undefined)
        : pickStr(e, "section.name");
  const label = current ? t("classroom.timetable.now") : next ? t("classroom.timetable.next") : t("classroom.timetable.startsWith", { day: tx(`enums.day.${later}`) });
  const lead = !current && !next ? (todays.length ? t("classroom.timetable.doneToday") : t("classroom.timetable.noneToday")) : null;
  return (
    <div className="surface relative mb-4 overflow-hidden border-area-indigo/35 bg-area-indigo/[.06] p-4 sm:p-5 no-print" data-testid="timetable-today">
      {lead && <p className="mb-3 text-sm font-medium text-muted-foreground">{lead}</p>}
      <div className="flex items-center gap-3.5">
        <AreaIcon area={subjectArea(pickStr(main, "subject.name", "subjectId"))} solid size={48} className="shrink-0">
          {current ? <Clock aria-hidden /> : <CalendarDays aria-hidden />}
        </AreaIcon>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-area-indigo">
            {current && <span className="h-2 w-2 animate-pulse rounded-full bg-area-indigo motion-reduce:animate-none" aria-hidden />}
            {label}
          </p>
          <p className="font-display text-lg font-semibold leading-snug">
            <bdi>{shown.subject(pickStr(main, "subject.name"))}</bdi>
          </p>
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            <bdi className="font-medium text-foreground">
              {clock(main.startTime)} – {clock(main.endTime)}
            </bdi>
            {who(main) && <bdi>{who(main)}</bdi>}
            {main.roomNumber ? (
              <bdi>
                {t("classroom.timetable.room")} {String(main.roomNumber)}
              </bdi>
            ) : null}
          </p>
        </div>
        {todays.length > 0 && (current || next) && (
          <p className="hidden shrink-0 rounded-full bg-card px-3 py-1.5 text-xs font-semibold text-area-indigo sm:block">{t("classroom.timetable.countToday", { n: todays.length })}</p>
        )}
      </div>
      {current && next && (
        <p className="mt-3 flex flex-wrap items-center gap-x-2 border-t border-area-indigo/20 pt-3 text-sm">
          <span className="text-muted-foreground">{t("classroom.timetable.then")}</span>
          <span className="font-semibold" dir="auto">
            {shown.subject(pickStr(next, "subject.name"))}
          </span>
          <bdi className="text-muted-foreground">{clock(next.startTime)}</bdi>
        </p>
      )}
    </div>
  );
}

/** Today's answer first, then the whole week. */
export function TimetableBody({ data, show }: { data: unknown; show: "teacher" | "class" }) {
  const { t } = useI18n();
  const entries = normalizeEntries(data);
  if (entries.length === 0) return <EmptyState className="surface" area="indigo" title={t("classroom.timetable.empty")} description={t("classroom.timetable.emptyHint")} />;
  return (
    <>
      <TodayStrip entries={entries} show={show} />
      <div className="mb-2 flex items-center justify-between gap-3 no-print">
        <h2 className="ps-1 font-display text-sm font-semibold text-muted-foreground">{t("classroom.timetable.week")}</h2>
        <Button variant="ghost" size="sm" onClick={() => window.print()}>
          <Printer /> {t("classroom.timetable.print")}
        </Button>
      </div>
      <TimetableGrid entries={entries} show={show} />
    </>
  );
}

/** A student's weekly class timetable (student or parent view). */
export function TimetableView({ path, show = "teacher" }: { path: string; show?: "teacher" | "class" }) {
  const q = useApi<unknown>(path);
  return (
    <AsyncBlock state={q} skeleton={<div className="surface p-4"><ListSkeleton rows={6} /></div>}>
      {(d) => <TimetableBody data={d} show={show} />}
    </AsyncBlock>
  );
}
