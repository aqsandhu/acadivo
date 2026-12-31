"use client";

import { useMemo } from "react";
import { useI18n } from "./I18nProvider";
import type { Locale } from "./core";
import { makeNames, type Names } from "./names";

/**
 * Keep a Latin run such as an academic year ("2026-2027") or a time range in left-to-right
 * order inside Urdu text: after Urdu letters, digits count as Arabic numbers and the hyphen
 * flips them ("2027-2026"). LRI … PDI isolates the run (Chromium 48+).
 */
export function ltrIsolate(v: unknown): string {
  const s = v == null ? "" : String(v);
  return s ? `\u2066${s}\u2069` : "";
}

function toDate(v: unknown): Date | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function makeFormatter(locale: Locale, t: (k: never, vars?: Record<string, string | number>) => string) {
  // Latin digits are the norm in Pakistani apps, so Urdu text keeps 0-9.
  const tag = locale === "ur" ? "ur-PK-u-nu-latn" : "en-PK";
  // Schools are in Pakistan: show every time in PKT, whatever the device clock is set to
  // (a parent abroad or a phone with the wrong zone still sees the school's 8:00 am).
  const zone = { timeZone: "Asia/Karachi" } as const;
  const dateFmt = new Intl.DateTimeFormat(tag, { ...zone, day: "numeric", month: "short", year: "numeric" });
  // CLDR's Urdu 12-hour clock prints the English "AM"/"PM"; ask for day periods instead
  // ("صبح"، "دوپہر"، "شام"، "رات") so no English is left on Urdu screens.
  const clock: Intl.DateTimeFormatOptions = locale === "ur" ? { hour: "numeric", minute: "2-digit", dayPeriod: "short" } : { hour: "numeric", minute: "2-digit" };
  const dateTimeFmt = new Intl.DateTimeFormat(tag, { ...zone, day: "numeric", month: "short", ...clock });
  const timeFmt = new Intl.DateTimeFormat(tag, { ...zone, ...clock });
  const weekdayFmt = new Intl.DateTimeFormat(tag, { ...zone, weekday: "long", day: "numeric", month: "long" });
  const dayMonthFmt = new Intl.DateTimeFormat(tag, { ...zone, day: "numeric", month: "short" });
  const numFmt = new Intl.NumberFormat("en-PK");
  const tt = t as unknown as (k: string, vars?: Record<string, string | number>) => string;

  return {
    date: (v: unknown) => {
      const d = toDate(v);
      return d ? dateFmt.format(d) : "—";
    },
    dateTime: (v: unknown) => {
      const d = toDate(v);
      return d ? dateTimeFmt.format(d) : "—";
    },
    time: (v: unknown) => {
      const d = toDate(v);
      return d ? timeFmt.format(d) : "—";
    },
    /** "12 Dec" — compact labels for charts. */
    dayMonth: (v: unknown) => {
      const d = toDate(v);
      return d ? dayMonthFmt.format(d) : "—";
    },
    longDay: (v: unknown) => {
      const d = toDate(v);
      return d ? weekdayFmt.format(d) : "—";
    },
    number: (n: unknown) => numFmt.format(Number(n) || 0),
    /**
     * One order everywhere: "Rs 4,500" in English, "4,500 روپے" in Urdu. The Urdu string is isolated
     * as a right-to-left run with the number as a left-to-right run inside it, so the order holds in
     * any container (`.ltr-nums` used to flip it to "روپے 4,500") and next to any neighbour.
     */
    money: (n: unknown) => {
      const amount = numFmt.format(Math.round(Number(n) || 0));
      return locale === "ur" ? `\u2067${tt("common.currency", { amount: ltrIsolate(amount) })}\u2069` : tt("common.currency", { amount });
    },
    percent: (n: unknown) => tt("common.percentSign", { n: Math.round((Number(n) || 0) * 10) / 10 }),
    relative: (v: unknown) => {
      const d = toDate(v);
      if (!d) return "—";
      const diff = (Date.now() - d.getTime()) / 1000;
      if (diff < 60) return tt("common.justNow");
      if (diff < 3600) return tt("common.minutesAgo", { n: Math.floor(diff / 60) });
      if (diff < 86400) return tt("common.hoursAgo", { n: Math.floor(diff / 3600) });
      if (diff < 86400 * 7) return tt("common.daysAgo", { n: Math.floor(diff / 86400) });
      return dateFmt.format(d);
    },
  };
}

export type Formatter = ReturnType<typeof makeFormatter>;

export function useFormat(): Formatter {
  const { locale, t } = useI18n();
  return useMemo(() => makeFormatter(locale, t as never), [locale, t]);
}

/** Urdu display names for classes, subjects, fee titles and exams, in the page's language. Display only. */
export function useNames(): Names {
  const { locale } = useI18n();
  return useMemo(() => makeNames(locale), [locale]);
}
