/**
 * Student AI daily limit (owner's decision, 2026-12-23).
 *
 * The student plan has NO monthly check count. Each student may run up to `dailySoftLimit` checks a
 * day on the plan's model; after that checks are NOT blocked — they continue on the cheaper fallback
 * model. Only the abuse ceiling `dailyHardCap` answers 429 AI_QUOTA_EXCEEDED. The day is the calendar
 * day in SCHOOL_TIMEZONE (Asia/Karachi), so the count starts again at midnight Pakistan time.
 *
 * The counter is one row per student per day, changed by a single INSERT … ON CONFLICT DO UPDATE …
 * WHERE checks < cap statement, so parallel checks can never pass the cap or lose a count.
 */
import { prisma } from "../../lib/prisma";
import { schoolDateKey, schoolDayBounds } from "../academic-common/dates";

export interface StudentDailyLimits {
  dailySoftLimit: number;
  dailyHardCap: number;
}

/** The student's daily status as shown to clients. `remaining` is a deprecated alias for old clients. */
export interface StudentDailyStatus {
  usedToday: number;
  dailyLimit: number;
  /** True when today's soft limit is used up: further checks today run on the fallback model. */
  onFallbackModel: boolean;
  /** Next midnight in the school time zone (when `usedToday` starts again at 0). */
  resetsAt: Date;
  /** @deprecated max(0, dailyLimit - usedToday). */
  remaining: number;
}

/** Day key (YYYY-MM-DD, school time zone) of an instant and the instant that day ends. */
export function studentAiDay(now: Date = new Date()): { day: string; resetsAt: Date } {
  const day = schoolDateKey(now);
  return { day, resetsAt: schoolDayBounds(day).end };
}

export async function usedToday(studentId: string, now: Date = new Date()): Promise<number> {
  const { day } = studentAiDay(now);
  const row = await prisma.studentAiDailyUsage.findUnique({ where: { studentId_day: { studentId, day } }, select: { checks: true } });
  return row?.checks ?? 0;
}

export function dailyStatus(used: number, limits: StudentDailyLimits, now: Date = new Date()): StudentDailyStatus {
  const { resetsAt } = studentAiDay(now);
  return { usedToday: used, dailyLimit: limits.dailySoftLimit, onFallbackModel: used >= limits.dailySoftLimit, resetsAt, remaining: Math.max(0, limits.dailySoftLimit - used) };
}

export async function studentDailyStatus(studentId: string, limits: StudentDailyLimits, now: Date = new Date()): Promise<StudentDailyStatus> {
  return dailyStatus(await usedToday(studentId, now), limits, now);
}

export type Reservation =
  | { ok: true; day: string; resetsAt: Date; /** position of this check today, 1-based */ n: number; fallback: boolean }
  | { ok: false; day: string; resetsAt: Date };

/**
 * Atomically take one check of today. Over the hard cap → `{ ok: false }`. A check whose position is
 * past the soft limit runs on the fallback model (`fallback: true`). Call `releaseStudentCheck` when
 * the AI call does not succeed, so only successful checks are counted.
 */
export async function reserveStudentCheck(tenantId: string, studentId: string, limits: StudentDailyLimits, now: Date = new Date()): Promise<Reservation> {
  const { day, resetsAt } = studentAiDay(now);
  const soft = Math.max(1, Math.floor(limits.dailySoftLimit));
  const cap = Math.max(soft, Math.floor(limits.dailyHardCap));
  const rows = await prisma.$queryRaw<{ checks: number }[]>`
    INSERT INTO "StudentAiDailyUsage" ("id", "tenantId", "studentId", "day", "checks", "fallbackChecks", "createdAt", "updatedAt")
    VALUES (gen_random_uuid()::text, ${tenantId}, ${studentId}, ${day}, 1, CASE WHEN 1 > ${soft}::int THEN 1 ELSE 0 END, NOW(), NOW())
    ON CONFLICT ("studentId", "day") DO UPDATE SET
      "checks" = "StudentAiDailyUsage"."checks" + 1,
      "fallbackChecks" = "StudentAiDailyUsage"."fallbackChecks" + CASE WHEN "StudentAiDailyUsage"."checks" + 1 > ${soft}::int THEN 1 ELSE 0 END,
      "updatedAt" = NOW()
    WHERE "StudentAiDailyUsage"."checks" < ${cap}::int
    RETURNING "checks"`;
  if (!rows.length) return { ok: false, day, resetsAt };
  const n = Number(rows[0].checks);
  return { ok: true, day, resetsAt, n, fallback: n > soft };
}

/** Give back a reserved check (the AI call failed or its output was blocked). */
export async function releaseStudentCheck(studentId: string, r: Extract<Reservation, { ok: true }>): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "StudentAiDailyUsage" SET
      "checks" = GREATEST(0, "checks" - 1),
      "fallbackChecks" = GREATEST(0, "fallbackChecks" - ${r.fallback ? 1 : 0}::int),
      "updatedAt" = NOW()
    WHERE "studentId" = ${studentId} AND "day" = ${r.day} AND "checks" > 0`;
}
