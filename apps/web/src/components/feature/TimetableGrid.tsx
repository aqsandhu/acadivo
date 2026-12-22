"use client";
/** Weekly timetable: grid on wide screens, one day at a time on phones. Optionally editable. */
import { useMemo, useState } from "react";
import { Clock, Plus } from "lucide-react";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { asList, pickStr } from "@/lib/api/normalize";
import { cn } from "@/lib/utils";
import { CHART_COLORS } from "@/components/charts/charts";
import { EmptyState } from "@/components/ui/states";

const DAYS = [1, 2, 3, 4, 5, 6];

function colorFor(key: string) {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
  return CHART_COLORS[Math.abs(h) % CHART_COLORS.length]!;
}

export function normalizeEntries(data: unknown): Rec[] {
  const d = data as Rec | undefined;
  if (d?.entries) return asList<Rec>(d.entries);
  if (Array.isArray(d?.days)) return asList<Rec>(d!.days).flatMap((day) => asList<Rec>(day.periods));
  if (Array.isArray(d?.children)) return asList<Rec>(asList<Rec>(d!.children)[0]?.entries);
  return asList<Rec>(data, "schedule", "timetable");
}

export function TimetableGrid({
  entries,
  show = "teacher",
  onAdd,
  onEdit,
}: {
  entries: Rec[];
  /** What to print under the subject: the teacher (student/admin view) or the class (teacher view). */
  show?: "teacher" | "class";
  onAdd?: (day: number, period: number) => void;
  onEdit?: (entry: Rec) => void;
}) {
  const { t, tx } = useI18n();
  const today = new Date().getDay();
  const [day, setDay] = useState(DAYS.includes(today) ? today : 1);
  const periods = useMemo(() => {
    const max = Math.max(onAdd ? 8 : 0, ...entries.map((e) => Number(e.periodNumber) || 0));
    return Array.from({ length: max }, (_, i) => i + 1);
  }, [entries, onAdd]);
  const at = (d: number, p: number) => entries.find((e) => Number(e.dayOfWeek) === d && Number(e.periodNumber) === p);
  const timeOf = (p: number) => {
    const e = entries.find((x) => Number(x.periodNumber) === p);
    return e ? `${e.startTime}–${e.endTime}` : "";
  };
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const isNow = (e: Rec) => {
    if (Number(e.dayOfWeek) !== today) return false;
    const [sh, sm] = String(e.startTime).split(":").map(Number);
    const [eh, em] = String(e.endTime).split(":").map(Number);
    return nowMin >= (sh ?? 0) * 60 + (sm ?? 0) && nowMin < (eh ?? 0) * 60 + (em ?? 0);
  };

  if (entries.length === 0 && !onAdd) return <EmptyState title={t("classroom.timetable.empty")} />;

  const Cell = ({ d, p }: { d: number; p: number }) => {
    const e = at(d, p);
    if (!e)
      return onAdd ? (
        <button type="button" onClick={() => onAdd(d, p)} className="flex h-full min-h-[72px] w-full items-center justify-center rounded-lg border border-dashed text-muted-foreground transition hover:border-primary hover:bg-primary/5 hover:text-primary" aria-label={`${t("classroom.timetable.addPeriod")} — ${tx(`enums.day.${d}`)} ${p}`}>
          <Plus className="h-4 w-4" />
        </button>
      ) : (
        <div className="flex h-full min-h-[72px] items-center justify-center rounded-lg bg-muted/30 text-xs text-muted-foreground">{t("classroom.timetable.free")}</div>
      );
    const color = colorFor(pickStr(e, "subject.name", "subjectId"));
    const body = (
      <div className="h-full min-h-[72px] rounded-lg border-s-4 bg-card p-2 text-start shadow-soft" style={{ borderInlineStartColor: color, background: `color-mix(in srgb, ${color} 9%, hsl(var(--card)))` }}>
        <p className="text-sm font-semibold leading-tight">{pickStr(e, "subject.name")}</p>
        <p className="truncate text-xs text-muted-foreground">{show === "teacher" ? pickStr(e, "teacher.name") || [e.teacher?.user?.firstName ?? e.teacher?.firstName, e.teacher?.user?.lastName ?? e.teacher?.lastName].filter(Boolean).join(" ") : `${pickStr(e, "class.name")} – ${pickStr(e, "section.name")}`}</p>
        <p className="mt-0.5 text-[11px] text-muted-foreground ltr-nums">
          {String(e.startTime)}–{String(e.endTime)}
          {e.roomNumber ? ` · ${e.roomNumber}` : ""}
        </p>
        {isNow(e) && <span className="mt-1 inline-block rounded bg-primary px-1.5 text-[10px] font-bold text-primary-foreground">{t("classroom.timetable.now")}</span>}
      </div>
    );
    return onEdit ? (
      <button type="button" className="h-full w-full" onClick={() => onEdit(e)}>
        {body}
      </button>
    ) : (
      body
    );
  };

  return (
    <>
      {/* Wide screens */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-separate border-spacing-1.5">
          <thead>
            <tr>
              <th className="w-20" />
              {DAYS.map((d) => (
                <th key={d} scope="col" className={cn("rounded-lg py-2 text-sm font-semibold", d === today ? "bg-primary text-primary-foreground" : "bg-muted")}>
                  {tx(`enums.day.${d}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {periods.map((p) => (
              <tr key={p}>
                <th scope="row" className="align-top text-xs font-medium text-muted-foreground">
                  <div className="pt-2">{t("classroom.timetable.period", { n: p })}</div>
                  <div className="text-[11px] ltr-nums">{timeOf(p)}</div>
                </th>
                {DAYS.map((d) => (
                  <td key={d} className="min-w-[120px] align-top">
                    <Cell d={d} p={p} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Phones */}
      <div className="md:hidden">
        <div className="mb-3 flex gap-1 overflow-x-auto pb-1" role="tablist">
          {DAYS.map((d) => (
            <button key={d} type="button" role="tab" aria-selected={day === d} onClick={() => setDay(d)} className={cn("shrink-0 rounded-full px-4 py-1.5 text-sm font-medium", day === d ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
              {tx(`enums.dayShort.${d}`)}
            </button>
          ))}
        </div>
        <ul className="space-y-2">
          {periods.map((p) => (
            <li key={p} className="flex gap-3">
              <div className="w-14 shrink-0 pt-2 text-xs text-muted-foreground">
                <Clock className="mb-0.5 h-3.5 w-3.5" aria-hidden />
                {p}
              </div>
              <div className="flex-1">
                <Cell d={day} p={p} />
              </div>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
