"use client";
/** Words for dates near today: "Due tomorrow", "2 days late", "Yesterday". Used by students and parents. */
import { useMemo } from "react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";

const DAY = 86_400_000;
const pkDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" });

/** Calendar day in Pakistan as a UTC timestamp at midnight (schools are in Pakistan). */
function dayStamp(v: unknown): number | null {
  if (v == null || v === "") return null;
  const d = v instanceof Date ? v : new Date(String(v));
  if (Number.isNaN(d.getTime())) return null;
  const [y, m, dd] = pkDay.format(d).split("-").map(Number);
  return Date.UTC(y ?? 1970, (m ?? 1) - 1, dd ?? 1);
}

/** Whole calendar days from today to `v`: 0 = today, 1 = tomorrow, -2 = two days ago. */
export function daysFromToday(v: unknown, now: Date = new Date()): number | null {
  const a = dayStamp(v);
  const b = dayStamp(now);
  return a == null || b == null ? null : Math.round((a - b) / DAY);
}

export type DueTone = "late" | "today" | "soon" | "later";

export interface DueWords {
  text: string;
  tone: DueTone;
  days: number | null;
}

/** Tailwind text colour for a due tone (late is red, today and tomorrow amber, the rest quiet). */
export const DUE_TEXT: Record<DueTone, string> = {
  late: "text-[hsl(var(--destructive-ink))]",
  today: "text-[hsl(var(--warning-ink))]",
  soon: "text-[hsl(var(--warning-ink))]",
  later: "text-muted-foreground",
};

export function useDueWords() {
  const { t } = useI18n();
  const f = useFormat();
  return useMemo(
    () =>
      (v: unknown): DueWords => {
        const n = daysFromToday(v);
        if (n == null) return { text: "—", tone: "later", days: null };
        if (n < -1) return { text: t("family.due.daysLate", { n: f.number(-n) }), tone: "late", days: n };
        if (n === -1) return { text: t("family.due.yesterday"), tone: "late", days: n };
        if (n === 0) return { text: t("family.due.today"), tone: "today", days: n };
        if (n === 1) return { text: t("family.due.tomorrow"), tone: "soon", days: n };
        if (n <= 6) return { text: t("family.due.inDays", { n: f.number(n) }), tone: "later", days: n };
        return { text: t("family.due.on", { date: f.dayMonth(v) }), tone: "later", days: n };
      },
    [t, f]
  );
}
