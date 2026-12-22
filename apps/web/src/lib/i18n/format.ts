"use client";

import { useMemo } from "react";
import { useI18n } from "./I18nProvider";
import type { Locale } from "./core";

function toDate(v: unknown): Date | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function makeFormatter(locale: Locale, t: (k: never, vars?: Record<string, string | number>) => string) {
  // Latin digits are the norm in Pakistani apps, so Urdu text keeps 0-9.
  const tag = locale === "ur" ? "ur-PK-u-nu-latn" : "en-PK";
  const dateFmt = new Intl.DateTimeFormat(tag, { day: "numeric", month: "short", year: "numeric" });
  const dateTimeFmt = new Intl.DateTimeFormat(tag, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const timeFmt = new Intl.DateTimeFormat(tag, { hour: "numeric", minute: "2-digit" });
  const weekdayFmt = new Intl.DateTimeFormat(tag, { weekday: "long", day: "numeric", month: "long" });
  const dayMonthFmt = new Intl.DateTimeFormat(tag, { day: "numeric", month: "short" });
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
    money: (n: unknown) => tt("common.currency", { amount: numFmt.format(Math.round(Number(n) || 0)) }),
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
