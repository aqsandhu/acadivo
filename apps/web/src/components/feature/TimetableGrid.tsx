"use client";
/**
 * Weekly timetable. Wide screens: a grid of subject-coloured blocks with today's column lit and
 * the running period marked. Phones: day chips (today chosen) and the day's periods on a time rail.
 * Optionally editable (tap an empty slot to add, a block to edit). Prints as a clean grid.
 */
import { useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { asList, pickStr } from "@/lib/api/normalize";
import type { Area } from "@/lib/areas";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/ui/states";
import { shown } from "@/lib/i18n/names";
import { ScrollRow } from "@/components/ui/scroll-row";

/** The week as schools here read it: Monday first, Sunday last. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const MON_TO_FRI = [1, 2, 3, 4, 5];

/**
 * The days the grid shows: the school's own working days (Monday to Friday until its settings say otherwise),
 * plus any other day that already has a period, so nothing that was entered can disappear.
 */
export function gridDays(entries: Rec[], workingDays: readonly number[] = MON_TO_FRI): number[] {
  const work = workingDays.length ? workingDays : MON_TO_FRI;
  return WEEK_ORDER.filter((d) => work.includes(d) || entries.some((e) => Number(e.dayOfWeek) === d));
}
/** Hues a subject can take: the area palette, so the timetable belongs to the same family as the rest of the app. */
const SUBJECT_AREAS: Area[] = ["sky", "violet", "teal", "coral", "leaf", "indigo", "rose", "clay", "marigold", "pine"];

/** The same subject always gets the same colour, on every screen and for every viewer. */
export function subjectArea(key: string): Area {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
  return SUBJECT_AREAS[Math.abs(h) % SUBJECT_AREAS.length]!;
}

export function normalizeEntries(data: unknown): Rec[] {
  const d = data as Rec | undefined;
  if (d?.entries) return asList<Rec>(d.entries);
  if (Array.isArray(d?.days)) return asList<Rec>(d!.days).flatMap((day) => asList<Rec>(day.periods));
  if (Array.isArray(d?.children)) return asList<Rec>(asList<Rec>(d!.children)[0]?.entries);
  return asList<Rec>(data, "schedule", "timetable");
}

const minutes = (hhmm: unknown) => {
  const [h, m] = String(hhmm ?? "").split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/**
 * When period `p` runs. A period this person teaches on any day says it directly. A period that is
 * free all week has no entry, so its time is read from its neighbours: it starts when the period
 * before ends and ends when the period after starts. Unknown stays null (only the number is shown).
 */
export function periodTime(entries: Rec[], p: number): { startTime: string; endTime: string } | null {
  const of = (n: number) => entries.find((x) => Number(x.periodNumber) === n && x.startTime && x.endTime);
  const own = of(p);
  if (own) return { startTime: String(own.startTime), endTime: String(own.endTime) };
  const before = of(p - 1);
  const after = of(p + 1);
  if (!before || !after) return null;
  const startTime = String(before.endTime);
  const endTime = String(after.startTime);
  return minutes(startTime) < minutes(endTime) ? { startTime, endTime } : null;
}

export function TimetableGrid({
  entries,
  show = "teacher",
  workingDays,
  onAdd,
  onEdit,
}: {
  entries: Rec[];
  /** The school's working days (0 = Sunday). Left out: Monday to Friday. Days with a period are always shown. */
  workingDays?: readonly number[];
  /** What to print under the subject: the teacher (student/admin view) or the class (teacher view). */
  show?: "teacher" | "class";
  onAdd?: (day: number, period: number) => void;
  onEdit?: (entry: Rec) => void;
}) {
  const { t, tx } = useI18n();
  // The clock is read after mount (and every minute), so the server and the browser render the same first frame.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  const today = now ? now.getDay() : -1;
  const [picked, setPicked] = useState<number | null>(null);
  const DAYS = useMemo(() => gridDays(entries, workingDays), [entries, workingDays]);
  // Today when it is a school day with periods; on a day off, the next day that has periods (never an empty weekend).
  const day = useMemo(() => {
    if (picked !== null) return picked;
    const start = DAYS.includes(today) ? today : DAYS[0]!;
    const busy = (d: number) => entries.some((e) => Number(e.dayOfWeek) === d);
    if (busy(start) || entries.length === 0) return start;
    const order = DAYS.map((_, i) => DAYS[(DAYS.indexOf(start) + 1 + i) % DAYS.length]!);
    return order.find(busy) ?? start;
  }, [picked, today, entries, DAYS]);
  const periods = useMemo(() => {
    const max = Math.max(onAdd ? 8 : 0, ...entries.map((e) => Number(e.periodNumber) || 0));
    return Array.from({ length: max }, (_, i) => i + 1);
  }, [entries, onAdd]);
  const at = (d: number, p: number) => entries.find((e) => Number(e.dayOfWeek) === d && Number(e.periodNumber) === p);
  const slotOf = (p: number) => periodTime(entries, p);
  const nowMin = now ? now.getHours() * 60 + now.getMinutes() : -1;
  const isNow = (e: Rec) => Number(e.dayOfWeek) === today && nowMin >= minutes(e.startTime) && nowMin < minutes(e.endTime);

  if (entries.length === 0 && !onAdd) return <EmptyState title={t("classroom.timetable.empty")} />;

  const who = (e: Rec) =>
    show === "teacher"
      ? pickStr(e, "teacher.name") || [e.teacher?.user?.firstName ?? e.teacher?.firstName, e.teacher?.user?.lastName ?? e.teacher?.lastName].filter(Boolean).join(" ")
      : pickStr(e, "class.name")
        ? shown.clsSec(pickStr(e, "class.name"), pickStr(e, "section.name") || undefined)
        : pickStr(e, "section.name");

  const Block = ({ e, roomy }: { e: Rec; roomy?: boolean }) => {
    const area = subjectArea(pickStr(e, "subject.name", "subjectId"));
    const live = isNow(e);
    const body = (
      <div
        className={cn(
          "relative h-full overflow-hidden rounded-xl border border-transparent ps-3.5 pe-2.5 text-start transition print:border-border print:[print-color-adjust:exact]",
          roomy ? "min-h-[68px] py-2.5" : "min-h-[72px] py-2",
          live && "shadow-[0_0_0_2px_hsl(var(--card)),0_0_0_4px_hsl(var(--area-x))]",
          onEdit && "group-hover/edit:brightness-[.97] dark:group-hover/edit:brightness-110"
        )}
        style={{ ["--area-x" as string]: `var(--area-${area})`, background: "hsl(var(--area-x) / 0.12)" }}
      >
        <span aria-hidden className="absolute inset-y-0 start-0 w-1 rounded-full" style={{ background: "hsl(var(--area-x))" }} />
        <p className="flex items-start justify-between gap-2 text-sm font-semibold leading-snug">
          <span className="min-w-0 [overflow-wrap:anywhere]">{shown.subject(pickStr(e, "subject.name"))}</span>
          {live && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-[11px] font-semibold text-area-on" style={{ background: "hsl(var(--area-x))" }}>
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current motion-reduce:animate-none" aria-hidden />
              {t("classroom.timetable.now")}
            </span>
          )}
        </p>
        {who(e) && (
          <p className="truncate text-xs text-foreground/70" dir="auto">
            {who(e)}
          </p>
        )}
        <p className="num-block mt-0.5 text-xs text-muted-foreground">
          <bdi dir="ltr" className={cn(roomy && "sr-only")}>
            {String(e.startTime)}–{String(e.endTime)}
          </bdi>
          {e.roomNumber ? (
            <span>
              {roomy ? "" : " · "}
              {String(e.roomNumber)}
            </span>
          ) : null}
        </p>
      </div>
    );
    return onEdit ? (
      <button type="button" className="group/edit block h-full w-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => onEdit(e)}>
        {body}
      </button>
    ) : (
      body
    );
  };

  const AddSlot = ({ d, p, low }: { d: number; p: number; low?: boolean }) => (
    <button
      type="button"
      onClick={() => onAdd!(d, p)}
      className={cn(
        "flex h-full w-full items-center justify-center rounded-xl border border-dashed text-muted-foreground transition hover:border-primary hover:bg-primary/5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring print:hidden",
        low ? "min-h-11" : "min-h-[72px]"
      )}
      aria-label={`${t("classroom.timetable.addPeriod")} — ${tx(`enums.day.${d}`)} ${p}`}
    >
      <Plus className="h-4 w-4" />
    </button>
  );

  const dayEntries = periods.map((p) => ({ p, e: at(day, p) }));
  const dayHasAny = dayEntries.some((x) => x.e);

  return (
    <>
      {/* Wide screens and print */}
      <div className="hidden overflow-x-auto md:block print:block print:overflow-visible">
        <table className="w-full table-fixed border-separate border-spacing-x-1.5 border-spacing-y-1.5">
          <thead>
            <tr>
              <th className="w-[5.5rem]" />
              {DAYS.map((d) => (
                <th key={d} scope="col" className={cn("min-w-[120px] rounded-xl px-2 py-2 text-sm font-semibold", d === today ? "bg-primary text-primary-foreground print:bg-transparent print:text-foreground" : "bg-muted text-muted-foreground")}>
                  {tx(`enums.day.${d}`)}
                  {d === today && <span className="ms-1.5 text-xs font-medium opacity-80 print:hidden">· {t("classroom.timetable.today")}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {periods.map((p) => {
              const slot = slotOf(p);
              return (
                <tr key={p}>
                  <th scope="row" className="pe-1 text-start align-middle font-normal">
                    <div className="text-xs font-medium text-foreground/80">{t("classroom.timetable.period", { n: p })}</div>
                    {slot && (
                      <div className="num-block text-xs text-muted-foreground">
                        <bdi dir="ltr">
                          {String(slot.startTime)}–{String(slot.endTime)}
                        </bdi>
                      </div>
                    )}
                  </th>
                  {DAYS.map((d) => {
                    const e = at(d, p);
                    return (
                      <td key={d} className={cn("h-px rounded-xl align-top", d === today && "bg-primary/[.05] print:bg-transparent")}>
                        {e ? (
                          <Block e={e} />
                        ) : onAdd ? (
                          <AddSlot d={d} p={p} />
                        ) : (
                          <div className="flex h-full min-h-[72px] items-center justify-center rounded-xl border border-dashed border-border/70 text-xs text-muted-foreground/70">{t("classroom.timetable.free")}</div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Phones */}
      <div className="md:hidden print:hidden">
        <ScrollRow className="-mx-1 mb-4 flex snap-x gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label={t("classroom.timetable.day")}>
          {DAYS.map((d) => (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={day === d}
              onClick={() => setPicked(d)}
              className={cn(
                "relative inline-flex min-h-11 min-w-[3.25rem] shrink-0 snap-start flex-col items-center justify-center rounded-2xl px-3.5 text-sm font-medium transition-colors",
                day === d ? "bg-primary text-primary-foreground shadow-soft" : "bg-muted text-muted-foreground"
              )}
            >
              {tx(`enums.dayShort.${d}`)}
              {d === today && <span aria-hidden className={cn("absolute bottom-1 h-1 w-1 rounded-full", day === d ? "bg-primary-foreground" : "bg-primary")} />}
              {d === today && <span className="sr-only"> ({t("classroom.timetable.today")})</span>}
            </button>
          ))}
        </ScrollRow>
        {!dayHasAny && !onAdd ? (
          <p className="rounded-2xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            {tx(`enums.day.${day}`)}: {t("classroom.timetable.free")}
          </p>
        ) : (
          <ol className="relative">
            {dayEntries.map(({ p, e }) => {
              const slot = e ?? slotOf(p);
              const live = e ? isNow(e) : false;
              return (
                <li key={p} className="relative flex gap-3 pb-2.5 last:pb-0">
                  {/* Time rail */}
                  <div className="w-12 shrink-0 pt-2 text-end">
                    {slot ? (
                      <>
                        <p className={cn("text-[13px] font-semibold leading-tight ltr-nums", live && "text-primary")}>{String(slot.startTime)}</p>
                        <p className="text-xs leading-tight text-muted-foreground ltr-nums">{String(slot.endTime)}</p>
                      </>
                    ) : (
                      <p className="text-xs text-muted-foreground ltr-nums">{p}</p>
                    )}
                  </div>
                  <div className="relative flex w-3 shrink-0 justify-center" aria-hidden>
                    <span className="absolute inset-y-0 w-px bg-border" />
                    <span className={cn("relative mt-3 h-2.5 w-2.5 rounded-full border-2 border-card", live ? "bg-primary ring-4 ring-primary/20" : e ? "bg-muted-foreground/50" : "bg-border")} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="sr-only">{t("classroom.timetable.period", { n: p })}</span>
                    {e ? (
                      <Block e={e} roomy />
                    ) : onAdd ? (
                      <AddSlot d={day} p={p} low />
                    ) : (
                      <p className="flex min-h-9 items-center text-[13px] text-muted-foreground/80">{t("classroom.timetable.free")}</p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </>
  );
}
