import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Initials for avatars: "Ayesha Khan" -> "AK". Only words that start with a letter or digit
 * count, and anything in brackets is a note, not the name:
 * "Dummy College Karachi (edited)" -> "DK", never "D(".
 */
export function initials(name?: string | null): string {
  if (!name) return "?";
  const plain = name.replace(/[([{（][^)\]}）]*[)\]}）]?/g, " ");
  const words = (s: string) => s.trim().split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+/u, "")).filter(Boolean);
  let parts = words(plain);
  if (parts.length === 0) parts = words(name);
  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1]?.[0] ?? "" : "";
  return (first + last).toUpperCase();
}

/**
 * The short mark on a class card: the class number ("5" for "Class 5"), else the grade the school
 * set for it ("3" for "Dummy Class 3" with grade 3), else null (the card shows a school icon).
 * Never the first letters of the name: "Dum" says nothing and was clipped.
 */
export function classBadge(name?: string | null, grade?: string | number | null): string | null {
  const own = /^(?:class|grade|year|جماعت|کلاس)?\s*(\d{1,2})(?:st|nd|rd|th)?$/i.exec(String(name ?? "").trim());
  if (own) return own[1]!;
  const g = /^(?:class|grade|year)?\s*(\d{1,2})$/i.exec(String(grade ?? "").trim());
  return g ? g[1]! : null;
}

/** Build a query string, skipping empty values. */
export function toQuery(params?: Record<string, unknown>): string {
  if (!params) return "";
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

// ── Dates typed into forms are Pakistan time (UTC+5, no daylight saving) ──
// Every date/time the app shows is PKT (lib/i18n/format), so what a user types must be read the
// same way, whatever zone the device or the server is set to.
const PKT_OFFSET_MS = 5 * 3600_000;
const pad2 = (n: number) => String(n).padStart(2, "0");

/** Wall-clock parts of `d` in Pakistan time. */
function pktParts(d: Date) {
  const p = new Date(d.getTime() + PKT_OFFSET_MS);
  return { y: p.getUTCFullYear(), m: p.getUTCMonth() + 1, d: p.getUTCDate(), h: p.getUTCHours(), min: p.getUTCMinutes() };
}

/** Today's date as yyyy-mm-dd in Pakistan time. */
export function todayISODate(now: Date = new Date()): string {
  const p = pktParts(now);
  return `${p.y}-${pad2(p.m)}-${pad2(p.d)}`;
}

/** yyyy-mm-dd (date input) or yyyy-mm-ddThh:mm (datetime-local) in PKT → ISO datetime for the API. */
export function dateInputToISO(value?: string): string | undefined {
  if (!value) return undefined;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(value.trim());
  if (!m) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  const utc = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) - PKT_OFFSET_MS;
  return new Date(utc).toISOString();
}

/** Date + time inputs (PKT) → ISO. */
export function pktToISO(date: string, time: string): string {
  return dateInputToISO(`${date}T${time}`) ?? new Date(NaN).toISOString();
}

/** ISO datetime -> yyyy-mm-dd (PKT) for <input type="date">. */
export function isoToDateInput(value?: string | null | Date): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return todayISODate(d);
}

/** ISO datetime -> hh:mm (PKT) for <input type="time">. */
export function isoToTimeInput(value?: string | null | Date): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const p = pktParts(d);
  return `${pad2(p.h)}:${pad2(p.min)}`;
}

/** ISO datetime -> yyyy-mm-ddThh:mm (PKT) for <input type="datetime-local">. */
export function isoToDateTimeInput(value?: string | null | Date): string {
  const date = isoToDateInput(value);
  return date ? `${date}T${isoToTimeInput(value)}` : "";
}

/** Current academic year in Pakistan (session starts in April): "2026-2027". */
export function currentAcademicYear(now = new Date()): string {
  const { y, m } = pktParts(now);
  return m >= 4 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}

export function toNumber(v: unknown, fallback = 0): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : fallback;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

/** Remove keys whose value is "" / undefined so optional API fields are omitted. */
export function compact<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === "" || v === null) continue;
    out[k] = v;
  }
  return out as Partial<T>;
}

/** First API field error for a field or any of its children (e.g. "attachments.0.url" for "attachments"). */
export function fieldErrorUnder(fe: Record<string, string>, field: string): string | undefined {
  if (fe[field]) return fe[field];
  const key = Object.keys(fe).find((k) => k.startsWith(`${field}.`) || k.startsWith(`${field}[`));
  return key ? fe[key] : undefined;
}

/** Link fields accept only plain http(s) URLs (the API refuses javascript:, data: and the like). */
export function isHttpUrl(v: string): boolean {
  return /^https?:\/\/[^\s"'<>\\]+$/i.test(v.trim());
}
