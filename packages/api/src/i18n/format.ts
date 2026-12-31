/**
 * @file src/i18n/format.ts
 * @description Dates, times, months and money for notification text, in Pakistan time
 * (Asia/Karachi, UTC+5, no daylight saving) and in the reader's language.
 *
 *   en: "6 Jan 2027", "Wed 6 Jan, 4:30 PM", "January 2027", "Rs 4,500"
 *   ur: "6 جنوری 2027", "بدھ 6 جنوری، شام 4:30", "جنوری 2027", "4,500 روپے"
 *
 * Every function accepts a Date, an ISO string or a plain "YYYY-MM-DD" date (taken as that
 * calendar day), so template params survive a round trip through JSON.
 */

import type { Lang } from "./lang";

const PK_OFFSET_MS = 5 * 60 * 60 * 1000;

const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTHS_EN_SHORT = MONTHS_EN.map((m) => m.slice(0, 3));
const MONTHS_UR = ["جنوری", "فروری", "مارچ", "اپریل", "مئی", "جون", "جولائی", "اگست", "ستمبر", "اکتوبر", "نومبر", "دسمبر"];
const DAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAYS_EN_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAYS_UR = ["اتوار", "پیر", "منگل", "بدھ", "جمعرات", "جمعہ", "ہفتہ"];

export type DateLike = Date | string | number | null | undefined;

interface Parts {
  y: number;
  m: number; // 0-11
  d: number;
  wd: number; // 0 = Sunday
  h: number;
  min: number;
  dateOnly: boolean;
}

/** Calendar parts in Pakistan time, or null for an unusable value. */
function parts(value: DateLike): Parts | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-").map(Number);
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return { y, m: m - 1, d, wd, h: 0, min: 0, dateOnly: true };
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const pk = new Date(date.getTime() + PK_OFFSET_MS);
  return { y: pk.getUTCFullYear(), m: pk.getUTCMonth(), d: pk.getUTCDate(), wd: pk.getUTCDay(), h: pk.getUTCHours(), min: pk.getUTCMinutes(), dateOnly: false };
}

const pad2 = (n: number) => String(n).padStart(2, "0");

function timeOf(p: Parts, lang: Lang): string {
  const h12 = p.h % 12 === 0 ? 12 : p.h % 12;
  const hm = `${h12}:${pad2(p.min)}`;
  if (lang === "en") return `${hm} ${p.h < 12 ? "AM" : "PM"}`;
  // Pakistani Urdu names the part of the day instead of AM/PM.
  const part = p.h >= 4 && p.h < 12 ? "صبح" : p.h >= 12 && p.h < 16 ? "دوپہر" : p.h >= 16 && p.h < 20 ? "شام" : "رات";
  return `${part} ${hm}`;
}

/** "6 Jan 2027" / "6 جنوری 2027". */
export function formatDate(value: DateLike, lang: Lang): string {
  const p = parts(value);
  if (!p) return "";
  return lang === "ur" ? `${p.d} ${MONTHS_UR[p.m]} ${p.y}` : `${p.d} ${MONTHS_EN_SHORT[p.m]} ${p.y}`;
}

/** "Wed 6 Jan" / "بدھ 6 جنوری". */
export function formatDayDate(value: DateLike, lang: Lang): string {
  const p = parts(value);
  if (!p) return "";
  return lang === "ur" ? `${DAYS_UR[p.wd]} ${p.d} ${MONTHS_UR[p.m]}` : `${DAYS_EN[p.wd]} ${p.d} ${MONTHS_EN_SHORT[p.m]}`;
}

/** "4:30 PM" / "شام 4:30". */
export function formatTime(value: DateLike, lang: Lang): string {
  const p = parts(value);
  return p ? timeOf(p, lang) : "";
}

/** "Wed 6 Jan, 4:30 PM" / "بدھ 6 جنوری، شام 4:30" (a date-only value gives just the date). */
export function formatDateTime(value: DateLike, lang: Lang): string {
  const p = parts(value);
  if (!p) return "";
  if (p.dateOnly) return formatDayDate(value, lang);
  return `${formatDayDate(value, lang)}${lang === "ur" ? "، " : ", "}${timeOf(p, lang)}`;
}

/** "Wednesday" / "بدھ" for a date, or for a weekday number (0 = Sunday … 6, 7 = Sunday) or name. */
export function formatWeekday(value: DateLike | string, lang: Lang): string {
  if (typeof value === "number" && value >= 0 && value <= 7) return lang === "ur" ? DAYS_UR[value % 7] : DAYS_EN_LONG[value % 7];
  if (typeof value === "string" && !/\d/.test(value)) {
    const i = DAYS_EN_LONG.findIndex((d) => d.toLowerCase() === value.trim().toLowerCase() || d.slice(0, 3).toLowerCase() === value.trim().toLowerCase());
    if (i >= 0) return lang === "ur" ? DAYS_UR[i] : DAYS_EN_LONG[i];
    return value;
  }
  const p = parts(value as DateLike);
  if (!p) return "";
  return lang === "ur" ? DAYS_UR[p.wd] : DAYS_EN_LONG[p.wd];
}

/** "January 2027" / "جنوری 2027" for "2027-01", a date, or an ISO string. */
export function formatMonth(value: DateLike, lang: Lang): string {
  if (typeof value === "string" && /^\d{4}-\d{2}$/.test(value)) {
    const [y, m] = value.split("-").map(Number);
    return lang === "ur" ? `${MONTHS_UR[m - 1]} ${y}` : `${MONTHS_EN[m - 1]} ${y}`;
  }
  const p = parts(value);
  if (!p) return typeof value === "string" ? value : "";
  return lang === "ur" ? `${MONTHS_UR[p.m]} ${p.y}` : `${MONTHS_EN[p.m]} ${p.y}`;
}

/** "4,500" (Western digits, which Pakistani Urdu text uses too). */
export function formatNumber(value: unknown, _lang?: Lang, maxFractionDigits = 2): string {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return String(value ?? "");
  return n.toLocaleString("en-US", { maximumFractionDigits: maxFractionDigits });
}

/** "Rs 4,500" / "4,500 روپے". */
export function formatAmount(value: unknown, lang: Lang): string {
  const x = Number(value);
  // Paisa always with two digits, as on the screens and receipts: "Rs 500.50", never "Rs 500.5".
  const n = Number.isFinite(x) && Math.round(x * 100) % 100 !== 0 ? x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : formatNumber(value, lang);
  return lang === "ur" ? `${n} روپے` : `Rs ${n}`;
}

/** A formatter bound to one language (handed to notification templates). */
export interface Formatter {
  lang: Lang;
  date(v: DateLike): string;
  dayDate(v: DateLike): string;
  dateTime(v: DateLike): string;
  time(v: DateLike): string;
  weekday(v: DateLike | string): string;
  month(v: DateLike): string;
  amount(v: unknown): string;
  number(v: unknown): string;
}

export function formatterFor(lang: Lang): Formatter {
  return {
    lang,
    date: (v) => formatDate(v, lang),
    dayDate: (v) => formatDayDate(v, lang),
    dateTime: (v) => formatDateTime(v, lang),
    time: (v) => formatTime(v, lang),
    weekday: (v) => formatWeekday(v, lang),
    month: (v) => formatMonth(v, lang),
    amount: (v) => formatAmount(v, lang),
    number: (v) => formatNumber(v, lang),
  };
}
