"use client";
/** A student's month of attendance: summary, calendar and notes. Used by students and parents. */
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useApi } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { DonutChart } from "@/components/charts/charts";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";

const CELL: Record<string, string> = {
  // *-foreground pairs pass WCAG AA in both themes (white on amber / light dark-mode colours did not).
  PRESENT: "bg-success text-success-foreground",
  ABSENT: "bg-destructive text-destructive-foreground",
  LATE: "bg-warning text-warning-foreground",
  LEAVE: "bg-info text-info-foreground",
  EXCUSED: "bg-info/70 text-info-foreground",
  HALF_DAY: "bg-warning/60 text-warning-foreground",
};

function monthKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function AttendanceView({ path }: { path: string }) {
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const month = monthKey(cursor);
  const q = useApi<Rec>(path, { month });
  const records = useMemo(() => asList<Rec>(q.data?.records), [q.data]);
  const sum = (q.data?.summary ?? {}) as Rec;
  const isCurrent = month === monthKey(new Date());

  const byDay = useMemo(() => {
    const m = new Map<number, Rec>();
    for (const r of records) {
      const d = new Date(String(r.date));
      const day = d.getUTCDate();
      const prev = m.get(day);
      // Prefer the day-level record (period 0 / none) over subject-period rows.
      const isDaily = (x: Rec) => x.periodNumber == null || Number(x.periodNumber) === 0;
      if (!prev || (!isDaily(prev) && isDaily(r))) m.set(day, r);
    }
    return m;
  }, [records]);

  const daysInMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
  const firstDow = cursor.getDay(); // 0 = Sunday
  // CLDR's "narrow" Urdu weekdays are Latin letters (S M T …), so Urdu shows the day names.
  const weekdayNames = useMemo(() => {
    const base = new Date(2024, 0, 7); // a Sunday
    return Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale === "ur" ? "ur-PK" : "en-PK", { weekday: locale === "ur" ? "short" : "narrow" }).format(new Date(base.getTime() + i * 86400000)));
  }, [locale]);
  const monthLabel = new Intl.DateTimeFormat(locale === "ur" ? "ur-PK" : "en-PK", { month: "long", year: "numeric" }).format(cursor);

  const donut = [
    { label: tx("enums.attendance.PRESENT"), value: pickNum(sum, "present"), color: "hsl(var(--success))" },
    { label: tx("enums.attendance.ABSENT"), value: pickNum(sum, "absent"), color: "hsl(var(--destructive))" },
    { label: tx("enums.attendance.LATE"), value: pickNum(sum, "late"), color: "hsl(var(--warning))" },
    { label: tx("enums.attendance.LEAVE"), value: pickNum(sum, "leave") + pickNum(sum, "excused"), color: "hsl(var(--info))" },
  ];
  const notes = records.filter((r) => r.status !== "PRESENT" || r.remarks);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <Button variant="outline" size="icon" aria-label={t("common.previous")} onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}>
          <ChevronLeft className="rtl:rotate-180" />
        </Button>
        <p className="text-lg font-semibold" aria-live="polite">
          {monthLabel}
        </p>
        <Button variant="outline" size="icon" aria-label={t("common.next")} disabled={isCurrent} onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}>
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
        <div className="grid gap-6 lg:grid-cols-5">
          <Panel className="lg:col-span-2" title={t("classroom.attendance.rate")}>
            <DonutChart data={donut} center={f.percent(pickNum(sum, "percentage"))} centerLabel={t("classroom.attendance.rate")} format={f.number} />
            <p className="mt-3 text-center text-sm text-muted-foreground">
              {t("classroom.attendance.days")}: <b className="ltr-nums">{f.number(pickNum(sum, "total"))}</b>
            </p>
          </Panel>
          <Panel className="lg:col-span-3" title={monthLabel}>
            <div className="grid grid-cols-7 gap-1.5 text-center" role="grid" aria-label={monthLabel}>
              {weekdayNames.map((w, i) => (
                <div key={i} className="truncate pb-1 text-xs font-semibold text-muted-foreground" role="columnheader">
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
                return (
                  <div
                    key={day}
                    role="gridcell"
                    title={status ? tx(`enums.attendance.${status}`) : undefined}
                    aria-label={`${day}${status ? ` – ${tx(`enums.attendance.${status}`)}` : ""}`}
                    className={cn(
                      "flex aspect-square items-center justify-center rounded-lg text-sm font-medium ltr-nums",
                      status ? CELL[status] ?? "bg-muted" : isSunday ? "text-muted-foreground/50" : "bg-muted/40 text-muted-foreground"
                    )}
                  >
                    {day}
                  </div>
                );
              })}
            </div>
            <div className="mt-4 flex flex-wrap gap-3 text-xs">
              {["PRESENT", "ABSENT", "LATE", "LEAVE"].map((s) => (
                <span key={s} className="flex items-center gap-1.5">
                  <span className={cn("h-3 w-3 rounded", CELL[s])} aria-hidden /> {tx(`enums.attendance.${s}`)}
                </span>
              ))}
            </div>
          </Panel>
        </div>
      )}
      {!q.initialLoading && q.data && (
        <Panel title={t("common.remarks")}>
          {notes.length === 0 ? (
            <EmptyState compact title={t("common.noData")} />
          ) : (
            <ul className="divide-y">
              {notes.map((r) => (
                <li key={String(r.id)} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="font-medium">{f.longDay(r.date)}</p>
                    {(r.remarks || r.subject) && (
                      <p className="truncate text-sm text-muted-foreground">
                        {r.subject ? `${(r.subject as Rec).name} · ` : ""}
                        {String(r.remarks ?? "")}
                      </p>
                    )}
                  </div>
                  <Badge tone={toneFor(String(r.status))}>{tx(`enums.attendance.${r.status}`)}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </div>
  );
}
