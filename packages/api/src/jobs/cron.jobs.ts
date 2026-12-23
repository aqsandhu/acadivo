/**
 * @file src/jobs/cron.jobs.ts
 * @description Background jobs (node-cron, school time: CRON_TIMEZONE / SCHOOL_TIMEZONE, default Asia/Karachi).
 *
 *   08:00 daily      fee reminders        → in-app + push to parent(s) and student
 *   18:30 daily      absence alerts       → parent alert after 3 consecutive absent school days
 *   23:30 daily      attendance summary   → refresh the current month's per-student summary
 *   01:00 on the 1st attendance summary   → finalise last month + tell parents
 *   09:00 daily      subscription expiry  → warn principal/admin 7, 3 and 1 day(s) before
 *   02:00 daily      database backup      → pg_dump into BACKUP_DIR (skipped when not configured)
 *   03:30 Sunday     housekeeping         → remove dead device tokens
 *   00:15 daily      subscriptions-expire → mark ended school subscriptions EXPIRED
 *   every 15 min     ads-dispatch         → send the notification of scheduled ads whose start time came
 *   hourly (:05)     ads-expire           → mark ads past their end date EXPIRED
 *   hourly (:10)     notices-archive      → archive notices (announcements) past their expiry
 *   every 10 min     transport-stale-trips    → close van trips with no GPS update (driver forgot to end)
 *   03:40 daily      transport-track-retention → delete GPS points older than TRANSPORT_TRACK_RETENTION_DAYS
 *   every minute     live-class-reminders → students/parents/teacher LIVE_CLASS_REMINDER_MINUTES before a live class
 *   every 5 min      ptm-reminders        → parent + teacher a day and an hour before a booked PTM meeting
 *   07:30 daily      library-reminders    → books due tomorrow / overdue (every 3 days) + expire uncollected reservations
 *
 * Domain rules live with their modules: fee reminders, the 3-day absence check and the monthly
 * summary call the attendance / fee services (the same code the on-demand endpoints use), once
 * per active school. This file owns scheduling, locking, the cross-school loop, backups and
 * housekeeping.
 *
 * Jobs are not started under NODE_ENV=test or when CRON_ENABLED=false. Each run takes a lock
 * (Redis when available) so several API instances never run the same job twice. The job
 * functions are exported so they can be run on demand and unit-tested.
 */

import cron, { ScheduledTask } from "node-cron";
import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { prisma } from "../lib/prisma";
import { redis } from "../config/redis";
import { env } from "../config/env";
import { logger } from "../utils/logger";
import { notify } from "../services/notification.service";
import { cleanupStaleTokens } from "../services/push.service";
import { checkConsecutiveAbsences, DAILY_PERIOD, generateMonthlyAttendanceSummary as generateTenantMonthlySummary } from "../modules/attendance/attendance.service";
import { sendFeeDueReminders } from "../modules/fee/fee.service";
import { dateFromKey, schoolDateKey, schoolDayStart } from "../modules/academic-common/dates";
import { expireDueSubscriptions } from "../modules/super-admin/subscriptions.service";
import { dispatchScheduledAdNotifications, expireEndedAds } from "../modules/advertisement/advertisement.service";
import { archiveExpiredAnnouncements } from "../modules/school-admin/noticeboard.service";
import { closeStaleTrips, purgeOldTracks } from "../modules/transport/transport.trips";
import { sendLiveClassReminders } from "../modules/live-class/live-class.service";
import { sendPtmReminders } from "../modules/ptm/ptm.service";
import { sendLibraryReminders } from "../modules/library/library.service";

// ── Date helpers (Pakistan calendar days, stored as UTC midnight) ──

const DAY_MS = 86400000;

/** Today's calendar date in the school time zone (SCHOOL_TIMEZONE, default Asia/Karachi) as a UTC-midnight Date. */
export function pkToday(now: Date = new Date()): Date {
  return dateFromKey(schoolDateKey(now));
}

export const dayKey = (d: Date): string => d.toISOString().slice(0, 10);
export const monthKey = (d: Date): string => d.toISOString().slice(0, 7);

/** [start, end) of a "YYYY-MM" month in UTC. */
export function monthRange(month: string): { start: Date; end: Date } {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) throw new Error(`Invalid month "${month}" (expected YYYY-MM)`);
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) };
}

export function previousMonth(now: Date = new Date()): string {
  const t = pkToday(now);
  return monthKey(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1)));
}

const formatDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// ── Per-school runner ────────────────────────────

/** Active schools (never the internal SYSTEM tenant). */
export async function activeTenantIds(only?: string): Promise<string[]> {
  const tenants = await prisma.tenant.findMany({
    where: only ? { id: only } : { status: "ACTIVE", isDeleted: false, code: { not: "SYSTEM" } },
    select: { id: true },
  });
  return tenants.map((t) => t.id);
}

/** Run `fn` for every active school; one school failing never stops the others. */
async function forEachTenant<T>(job: string, fn: (tenantId: string) => Promise<T>, only?: string): Promise<{ results: T[]; failed: number }> {
  const results: T[] = [];
  let failed = 0;
  for (const tenantId of await activeTenantIds(only)) {
    try {
      results.push(await fn(tenantId));
    } catch (err: any) {
      failed++;
      logger.error(`[Cron] ${job} failed for tenant ${tenantId}: ${err.message}`);
    }
  }
  return { results, failed };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

// ── Job: fee reminders ───────────────────────────

/**
 * Fee due / overdue reminders (in-app + push to the student and their parents) for every school.
 * Rules (FEE_REMINDER_DAYS_BEFORE, FEE_OVERDUE_REMINDER_EVERY_DAYS, de-duplication through
 * FeeRecord.notifiedAt, overdue status refresh) live in the fee module.
 */
export async function runFeeReminders(now: Date = new Date(), tenantId?: string): Promise<{ tenants: number; records: number; reminded: number; notifications: number; failed: number }> {
  const today = pkToday(now);
  const { results, failed } = await forEachTenant("fee-reminders", (id) => sendFeeDueReminders(id, today), tenantId);
  return {
    tenants: results.length,
    records: sum(results.map((r) => r.records)),
    reminded: sum(results.map((r) => r.reminded)),
    notifications: sum(results.map((r) => r.notifications)),
    failed,
  };
}

// ── Job: 3 consecutive absences ──────────────────

/**
 * Parent alert after N consecutive absent school days (default 3, ATTENDANCE_ABSENCE_ALERT_DAYS).
 * The attendance module creates one AttendanceAlert per streak and notifies once per streak, so
 * running this daily (and again right after attendance is marked) never repeats an alert.
 * Afterwards, alerts whose streak has ended (the student came back) are closed.
 */
export async function runAbsenceAlerts(now: Date = new Date(), tenantId?: string): Promise<{ tenants: number; checked: number; alerted: number; updated: number; resolved: number; failed: number }> {
  const today = pkToday(now);
  const { results, failed } = await forEachTenant("absence-alerts", (id) => checkConsecutiveAbsences(id, today), tenantId);
  const resolved = await resolveEndedAbsenceAlerts(now, tenantId);
  return {
    tenants: results.length,
    checked: sum(results.map((r) => r.checked)),
    alerted: sum(results.map((r) => r.alertsCreated)),
    updated: sum(results.map((r) => r.alertsUpdated)),
    resolved,
    failed,
  };
}

/** Close open absence alerts once the student has a later day that is not ABSENT. */
export async function resolveEndedAbsenceAlerts(now: Date = new Date(), tenantId?: string): Promise<number> {
  const open = await prisma.attendanceAlert.findMany({
    where: { isResolved: false, ...(tenantId ? { tenantId } : {}) },
    select: { id: true, studentId: true, startDate: true },
    take: 5000,
  });
  let resolved = 0;
  for (const a of open) {
    const back = await prisma.attendance.findFirst({
      // Daily attendance only, and never a row that was deleted (a removed "present" mark does not end the streak).
      where: { studentId: a.studentId, periodNumber: DAILY_PERIOD, isDeleted: false, date: { gt: a.startDate }, status: { not: "ABSENT" } },
      select: { id: true },
    });
    if (back) {
      await prisma.attendanceAlert.update({ where: { id: a.id }, data: { isResolved: true, resolvedAt: now } });
      resolved++;
    }
  }
  return resolved;
}

// ── Job: monthly attendance summary ──────────────

/**
 * Store each student's attendance summary for a month (idempotent) in every school and, when
 * `notifyParents` is set, send the summary to the student and parents.
 */
export async function generateMonthlyAttendanceSummary(
  month: string,
  options: { tenantId?: string; notifyParents?: boolean } = {}
): Promise<{ month: string; tenants: number; students: number; notified: number; failed: number }> {
  monthRange(month); // validates the format
  const { results, failed } = await forEachTenant(
    "attendance-summary",
    (id) => generateTenantMonthlySummary(id, month, { notify: options.notifyParents === true }),
    options.tenantId
  );
  return { month, tenants: results.length, students: sum(results.map((r) => r.students)), notified: sum(results.map((r) => r.notified)), failed };
}

// ── Job: subscription expiry warnings ────────────

export async function runSubscriptionExpiryWarnings(now: Date = new Date()): Promise<{ warned: number }> {
  const today = pkToday(now);
  let warned = 0;
  for (const daysLeft of [7, 3, 1]) {
    // subscriptionExpiry is a real instant: match the whole school day it falls on (Asia/Karachi).
    const from = schoolDayStart(dayKey(new Date(today.getTime() + daysLeft * DAY_MS)));
    const to = schoolDayStart(dayKey(new Date(today.getTime() + (daysLeft + 1) * DAY_MS)));
    const tenants = await prisma.tenant.findMany({
      where: { status: "ACTIVE", code: { not: "SYSTEM" }, subscriptionExpiry: { gte: from, lt: to } },
      select: { id: true, name: true, subscriptionExpiry: true },
    });
    for (const t of tenants) {
      try {
        await notify({
          tenantId: t.id,
          audience: { roles: ["PRINCIPAL", "ADMIN"] },
          title: "Subscription expiring soon",
          body: `${t.name}'s Acadivo subscription expires in ${daysLeft} day${daysLeft === 1 ? "" : "s"} (${formatDate(dateFromKey(schoolDateKey(t.subscriptionExpiry!)))}). Please renew to avoid interruption.`,
          type: "ANNOUNCEMENT",
          priority: daysLeft === 1 ? "URGENT" : "HIGH",
          data: { kind: "SUBSCRIPTION_EXPIRY", daysLeft },
        });
        warned++;
      } catch (err: any) {
        logger.error(`[Cron] subscription warning failed for tenant ${t.id}: ${err.message}`);
      }
    }
  }
  return { warned };
}

// ── Jobs: platform lifecycle (subscriptions, ads, notices) ──

/**
 * School subscriptions whose end date has passed become EXPIRED. Each row belongs to one school
 * and the update only touches rows whose own end date passed, so it is safe across schools.
 */
export async function runSubscriptionExpiry(now: Date = new Date()): Promise<{ expired: number }> {
  return expireDueSubscriptions(now);
}

/**
 * Ads are platform-wide (created by super admins, targeted by city / province / school / role).
 * Scheduled ads send their one notification when their start time arrives (de-duplicated by
 * Advertisement.notifiedAt); ads past their end date are marked EXPIRED.
 */
export async function runAdDispatch(now: Date = new Date()): Promise<{ ads: number; notified: number }> {
  return dispatchScheduledAdNotifications(now);
}

export async function runAdExpiry(now: Date = new Date()): Promise<{ expired: number }> {
  return expireEndedAds(now);
}

/**
 * Archive notice-board announcements past their expiry date. Runs per school so one school's
 * failure never stops the others; inactive schools are skipped (nobody can see their notices).
 */
export async function runNoticeArchive(tenantId?: string): Promise<{ tenants: number; archived: number; failed: number }> {
  const { results, failed } = await forEachTenant("notices-archive", (id) => archiveExpiredAnnouncements(id), tenantId);
  return { tenants: results.length, archived: sum(results), failed };
}

// ── Job: library due / overdue reminders (P2-B) ──

/** Books due soon / overdue (borrower + parents of students) and uncollected reservations, per school. */
export async function runLibraryReminders(tenantId?: string): Promise<{ tenants: number; dueSoon: number; overdue: number; holdsExpired: number; failed: number }> {
  const { results, failed } = await forEachTenant("library-reminders", (id) => sendLibraryReminders(id), tenantId);
  return { tenants: results.length, dueSoon: sum(results.map((r) => r.dueSoon)), overdue: sum(results.map((r) => r.overdue)), holdsExpired: sum(results.map((r) => r.holdsExpired)), failed };
}

// ── Job: database backup ─────────────────────────

/** pg_dump does not understand Prisma's `?schema=` parameter — strip the query string. */
export function pgDumpUrl(databaseUrl: string): string {
  return databaseUrl.split("?")[0];
}

export function backupFileName(now: Date = new Date()): string {
  return `acadivo_${now.toISOString().replace(/[:.]/g, "-").slice(0, 19)}.dump`;
}

export async function runDatabaseBackup(
  options: { dir?: string; databaseUrl?: string; retentionDays?: number } = {}
): Promise<{ skipped: true; reason: string } | { skipped: false; file: string; sizeBytes: number; removed: number }> {
  const dir = options.dir ?? env.BACKUP_DIR;
  const databaseUrl = options.databaseUrl ?? env.DATABASE_URL;
  if (!dir) return { skipped: true, reason: "BACKUP_DIR is not configured" };

  await fs.promises.mkdir(dir, { recursive: true });
  const file = path.join(dir, backupFileName());

  await new Promise<void>((resolve, reject) => {
    const child = spawn("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", `--file=${file}`, `--dbname=${pgDumpUrl(databaseUrl)}`], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += String(d)));
    child.on("error", (err) => reject(new Error(`pg_dump could not start: ${err.message}`)));
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`pg_dump exited with code ${code}: ${stderr.trim().slice(0, 300)}`))));
  }).catch(async (err) => {
    await fs.promises.rm(file, { force: true });
    throw err;
  });

  // Retention
  const retentionDays = options.retentionDays ?? env.BACKUP_RETENTION_DAYS;
  const cutoff = Date.now() - retentionDays * DAY_MS;
  let removed = 0;
  for (const name of await fs.promises.readdir(dir)) {
    if (!/^acadivo_.*\.dump$/.test(name)) continue;
    const full = path.join(dir, name);
    const stat = await fs.promises.stat(full);
    if (stat.mtimeMs < cutoff) {
      await fs.promises.rm(full, { force: true });
      removed++;
    }
  }
  const { size } = await fs.promises.stat(file);
  return { skipped: false, file, sizeBytes: size, removed };
}

// ── Scheduling ───────────────────────────────────

/** Run a job under a distributed lock, logging outcome and never throwing. */
export async function runLocked<T>(name: string, fn: () => Promise<T>, ttlSeconds = 1800): Promise<T | null> {
  const key = `cron:lock:${name}`;
  try {
    const got = await redis.set(key, String(process.pid), "EX", ttlSeconds, "NX");
    if (got !== "OK") {
      logger.info(`[Cron] ${name} skipped — already running on another instance`);
      return null;
    }
  } catch (err: any) {
    logger.warn(`[Cron] ${name}: lock unavailable (${err.message}) — running without it`);
  }
  const started = Date.now();
  try {
    const result = await fn();
    logger.info(`[Cron] ${name} finished in ${Date.now() - started}ms ${JSON.stringify(result)}`);
    return result;
  } catch (err: any) {
    logger.error(`[Cron] ${name} failed: ${err.message}`);
    return null;
  } finally {
    try {
      await redis.del(key);
    } catch {
      /* lock expires by TTL */
    }
  }
}

const tasks: ScheduledTask[] = [];

export interface JobDefinition {
  name: string;
  schedule: string;
  run: () => Promise<unknown>;
}

export const JOBS: JobDefinition[] = [
  { name: "fee-reminders", schedule: "0 8 * * *", run: () => runFeeReminders() },
  { name: "absence-alerts", schedule: "30 18 * * *", run: () => runAbsenceAlerts() },
  { name: "attendance-summary-current", schedule: "30 23 * * *", run: () => generateMonthlyAttendanceSummary(monthKey(pkToday())) },
  { name: "attendance-summary-monthly", schedule: "0 1 1 * *", run: () => generateMonthlyAttendanceSummary(previousMonth(), { notifyParents: true }) },
  { name: "subscription-expiry", schedule: "0 9 * * *", run: () => runSubscriptionExpiryWarnings() },
  { name: "database-backup", schedule: "0 2 * * *", run: () => runDatabaseBackup() },
  { name: "housekeeping", schedule: "30 3 * * 0", run: async () => ({ staleTokensRemoved: await cleanupStaleTokens() }) },
  { name: "subscriptions-expire", schedule: "15 0 * * *", run: () => runSubscriptionExpiry() },
  { name: "ads-dispatch", schedule: "*/15 * * * *", run: () => runAdDispatch() },
  { name: "ads-expire", schedule: "5 * * * *", run: () => runAdExpiry() },
  { name: "notices-archive", schedule: "10 * * * *", run: () => runNoticeArchive() },
  { name: "live-class-reminders", schedule: "* * * * *", run: () => sendLiveClassReminders() }, // P2-A: 10 min before + close ended classes
  { name: "ptm-reminders", schedule: "*/5 * * * *", run: () => sendPtmReminders() }, // P2-A: day before + 1 hour before
  { name: "library-reminders", schedule: "30 7 * * *", run: () => runLibraryReminders() },
  { name: "transport-stale-trips", schedule: "*/10 * * * *", run: async () => ({ closed: await closeStaleTrips() }) }, // P2-C: a van never stays "live" after the driver forgot to end the trip
  { name: "transport-track-retention", schedule: "40 3 * * *", run: async () => ({ pointsRemoved: await purgeOldTracks() }) }, // P2-C: GPS track kept TRANSPORT_TRACK_RETENTION_DAYS (30)
];

/** Start all cron jobs. Returns the number started (0 under test / when disabled). */
export function startCronJobs(): number {
  if (env.NODE_ENV === "test" || !env.CRON_ENABLED) {
    logger.info("[Cron] disabled (test environment or CRON_ENABLED=false)");
    return 0;
  }
  if (tasks.length > 0) return tasks.length;
  for (const job of JOBS) {
    tasks.push(cron.schedule(job.schedule, () => void runLocked(job.name, job.run), { name: job.name, timezone: env.CRON_TIMEZONE ?? env.SCHOOL_TIMEZONE }));
  }
  logger.info(`[Cron] ${tasks.length} jobs scheduled (${env.CRON_TIMEZONE ?? env.SCHOOL_TIMEZONE}): ${JOBS.map((j) => j.name).join(", ")}`);
  return tasks.length;
}

export function stopCronJobs(): void {
  for (const t of tasks.splice(0)) void t.stop();
}

/** Run one job immediately by name (admin tooling / scripts). */
export async function runJobNow(name: string): Promise<unknown> {
  const job = JOBS.find((j) => j.name === name);
  if (!job) throw new Error(`Unknown job "${name}". Available: ${JOBS.map((j) => j.name).join(", ")}`);
  return job.run();
}

// Back-compat names
export const initializeAllCronJobs = startCronJobs;
