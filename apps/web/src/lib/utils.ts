import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Initials for avatars: "Ayesha Khan" -> "AK". */
export function initials(name?: string | null): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1]?.[0] ?? "" : "";
  return (first + last).toUpperCase();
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

/** Today's date as yyyy-mm-dd in local time. */
export function todayISODate(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Convert yyyy-mm-dd (date input) into an ISO datetime string the API accepts. */
export function dateInputToISO(value?: string): string | undefined {
  if (!value) return undefined;
  const d = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** ISO datetime -> yyyy-mm-dd for <input type="date">. */
export function isoToDateInput(value?: string | null): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Current academic year in Pakistan (session starts in April): "2026-2027". */
export function currentAcademicYear(now = new Date()): string {
  const y = now.getFullYear();
  return now.getMonth() >= 3 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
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
