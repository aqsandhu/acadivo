/**
 * Small helpers that read API records defensively. The API returns
 * Prisma records with nested relations (user, class, section …); these
 * helpers give pages one way to get names, lists and numbers out of them.
 */
import { shown } from "@/lib/i18n/names";
import type { Rec } from "./types";

/** Return an array from `data` whether it is an array or wraps one. */
export function asList<T = Rec>(data: unknown, ...keys: string[]): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object") {
    const obj = data as Rec;
    for (const k of [...keys, "items", "data", "results", "rows", "list", "records"]) {
      if (Array.isArray(obj[k])) return obj[k] as T[];
    }
  }
  return [];
}

export function fullName(r?: Rec | null): string {
  if (!r) return "";
  const u = (r.user as Rec | undefined) ?? r;
  const name = [u.firstName, u.lastName].filter(Boolean).join(" ").trim();
  return name || String(u.name ?? u.fullName ?? u.uniqueId ?? "");
}

export function uniqueIdOf(r?: Rec | null): string {
  if (!r) return "";
  return String(r.uniqueId ?? r.user?.uniqueId ?? "");
}

/** User id of a person record (Student/Teacher/Parent PK is userId). */
export function userIdOf(r?: Rec | null): string {
  if (!r) return "";
  return String(r.userId ?? r.user?.id ?? r.id ?? "");
}

export function classLabel(r?: Rec | null): string {
  if (!r) return "";
  const cls = (r.class as Rec | undefined)?.name ?? r.className ?? "";
  const sec = (r.section as Rec | undefined)?.name ?? r.sectionName ?? "";
  // For the screen only: "Class 5 – A" reads "کلاس 5 – A" in Urdu.
  return shown.clsSec(cls, sec);
}

export function num(v: unknown, fallback = 0): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : fallback;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  if (v && typeof v === "object" && "toString" in (v as object)) {
    const n = Number(String(v));
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

/** Read a number from several candidate keys. */
export function pickNum(obj: Rec | null | undefined, ...keys: string[]): number {
  if (!obj) return 0;
  for (const k of keys) {
    const parts = k.split(".");
    let cur: unknown = obj;
    for (const p of parts) cur = cur && typeof cur === "object" ? (cur as Rec)[p] : undefined;
    if (cur !== undefined && cur !== null) return num(cur);
  }
  return 0;
}

export function pickStr(obj: Rec | null | undefined, ...keys: string[]): string {
  if (!obj) return "";
  for (const k of keys) {
    const parts = k.split(".");
    let cur: unknown = obj;
    for (const p of parts) cur = cur && typeof cur === "object" ? (cur as Rec)[p] : undefined;
    if (cur !== undefined && cur !== null && cur !== "") return String(cur);
  }
  return "";
}

export function percent(part: number, total: number): number {
  if (!total) return 0;
  return Math.round((part / total) * 1000) / 10;
}
