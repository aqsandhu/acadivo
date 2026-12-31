// ─────────────────────────────────────────────
// Grading formula — set by each school's administration (GradingScheme).
// No hard-coded grades anywhere else: every grade comes from gradeFor().
// Default scheme = the common Pakistani board scheme (A1 … F, pass at 33%).
// ─────────────────────────────────────────────

import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";

export interface GradeBand {
  grade: string;
  minPercentage: number;
  maxPercentage: number;
  gpa: number;
  remarks?: string;
}

export interface ActiveScheme {
  id: string | null; // null = built-in default (school has not set its own yet)
  name: string;
  grades: GradeBand[];
  passPercentage: number;
  requirePassInEachSubject: boolean;
}

export const PAKISTANI_DEFAULT_GRADES: GradeBand[] = [
  { grade: "A1", minPercentage: 80, maxPercentage: 100, gpa: 4.0, remarks: "Exceptional" },
  { grade: "A", minPercentage: 70, maxPercentage: 79.99, gpa: 3.5, remarks: "Excellent" },
  { grade: "B", minPercentage: 60, maxPercentage: 69.99, gpa: 3.0, remarks: "Very Good" },
  { grade: "C", minPercentage: 50, maxPercentage: 59.99, gpa: 2.5, remarks: "Good" },
  { grade: "D", minPercentage: 40, maxPercentage: 49.99, gpa: 2.0, remarks: "Fair" },
  { grade: "E", minPercentage: 33, maxPercentage: 39.99, gpa: 1.0, remarks: "Satisfactory" },
  { grade: "F", minPercentage: 0, maxPercentage: 32.99, gpa: 0.0, remarks: "Fail" },
];

export const DEFAULT_SCHEME: ActiveScheme = {
  id: null,
  name: "Pakistani Board (default)",
  grades: PAKISTANI_DEFAULT_GRADES,
  passPercentage: 33,
  requirePassInEachSubject: true,
};

export const gradeBandSchema = z
  .object({
    grade: z.string().trim().min(1).max(20),
    minPercentage: z.number().min(0).max(100),
    maxPercentage: z.number().min(0).max(100),
    gpa: z.number().min(0).max(10).default(0),
    remarks: z.string().trim().max(60).optional(),
  })
  .refine((b) => b.maxPercentage >= b.minPercentage, { message: "maxPercentage must be >= minPercentage" });

/** Bands must not overlap, must leave no gap and must cover 0% to 100% (so every percentage gets a grade). */
export function validateBands(bands: GradeBand[]): string | null {
  const sorted = [...bands].sort((a, b) => a.minPercentage - b.minPercentage);
  if (sorted.length === 0) return "At least one grade band is required";
  if (sorted[0].minPercentage > 0) return "Grade bands must start at 0%";
  const names = new Set<string>();
  for (let i = 0; i < sorted.length; i++) {
    if (names.has(sorted[i].grade)) return `Duplicate grade '${sorted[i].grade}'`;
    names.add(sorted[i].grade);
    if (i > 0 && sorted[i].minPercentage <= sorted[i - 1].maxPercentage) {
      return `Grade bands '${sorted[i - 1].grade}' and '${sorted[i].grade}' overlap`;
    }
    // A hole between two bands (F ends at 32.99, D starts at 40) leaves those marks with no grade at all.
    // Up to one whole mark apart is the same band edge written in whole numbers (79 then 80).
    if (i > 0 && sorted[i].minPercentage - sorted[i - 1].maxPercentage > 1) {
      return `Grade bands '${sorted[i - 1].grade}' and '${sorted[i].grade}' leave a gap`;
    }
  }
  if (sorted[sorted.length - 1].maxPercentage < 100) return "Grade bands must reach 100%";
  return null;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function percentageOf(obtained: number, total: number): number {
  if (!total || total <= 0) return 0;
  return round2((obtained / total) * 100);
}

/** Grade for a percentage: the band with the highest minPercentage that the percentage reaches. */
export function gradeFor(scheme: ActiveScheme, percentage: number): GradeBand {
  const sorted = [...scheme.grades].sort((a, b) => b.minPercentage - a.minPercentage);
  for (const band of sorted) if (percentage >= band.minPercentage) return band;
  return sorted[sorted.length - 1];
}

export function isPass(scheme: ActiveScheme, percentage: number): boolean {
  return percentage >= scheme.passPercentage;
}

function parseGrades(raw: unknown): GradeBand[] {
  if (!Array.isArray(raw)) return PAKISTANI_DEFAULT_GRADES;
  const out: GradeBand[] = [];
  for (const r of raw as any[]) {
    if (r && typeof r.grade === "string" && typeof r.minPercentage === "number") {
      out.push({
        grade: r.grade,
        minPercentage: Number(r.minPercentage),
        maxPercentage: Number(r.maxPercentage ?? 100),
        gpa: Number(r.gpa ?? 0),
        remarks: r.remarks ?? undefined,
      });
    }
  }
  return out.length ? out : PAKISTANI_DEFAULT_GRADES;
}

export function toActiveScheme(row: {
  id: string;
  name: string;
  grades: unknown;
  passPercentage: number;
  requirePassInEachSubject: boolean;
}): ActiveScheme {
  return {
    id: row.id,
    name: row.name,
    grades: parseGrades(row.grades),
    passPercentage: row.passPercentage,
    requirePassInEachSubject: row.requirePassInEachSubject,
  };
}

/**
 * The scheme in force for a tenant: its default scheme for the academic year,
 * else its default scheme, else its newest scheme, else the built-in Pakistani default.
 */
export async function getActiveScheme(tenantId: string, academicYear?: string): Promise<ActiveScheme> {
  const base = { tenantId, isDeleted: false };
  const row =
    (academicYear ? await prisma.gradingScheme.findFirst({ where: { ...base, isDefault: true, academicYear }, orderBy: { updatedAt: "desc" } }) : null) ??
    (await prisma.gradingScheme.findFirst({ where: { ...base, isDefault: true }, orderBy: { updatedAt: "desc" } })) ??
    (await prisma.gradingScheme.findFirst({ where: base, orderBy: { updatedAt: "desc" } }));
  return row ? toActiveScheme(row) : DEFAULT_SCHEME;
}

export async function getSchemeById(tenantId: string, id: string): Promise<ActiveScheme> {
  const row = await prisma.gradingScheme.findFirst({ where: { id, tenantId, isDeleted: false } });
  if (!row) throw ApiError.notFound("Grading scheme not found", "GRADING_SCHEME_NOT_FOUND");
  return toActiveScheme(row);
}
