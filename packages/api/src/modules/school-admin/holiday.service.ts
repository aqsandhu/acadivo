/**
 * @file src/modules/school-admin/holiday.service.ts
 * @description A school's dated holidays (Eid, 23 March, winter break). Tenant-scoped; ADMIN and
 * PRINCIPAL manage them (the router checks the role). The "is there school today?" rule
 * (academic-common/school-day.ts) reads them, so every dashboard, register and attendance
 * screen shows the same rest day with the holiday's name. A holiday only informs: it never
 * blocks marking attendance.
 *
 * Rules: calendar days in the school time zone, both ends included; last day >= first day;
 * at most MAX_HOLIDAY_DAYS long; two holidays of a school never share a day (that also rules
 * out exact duplicates), so "which holiday is today" always has one answer.
 */

import { AuditAction } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { audit } from "../auth/auth.audit";
import { dateFromKey, daysBetween, keyOf } from "../academic-common/dates";
import { formatDate } from "../../i18n/format";
import type { Actor } from "./people.service";

/** Longest single holiday (summer vacation in Pakistan runs about 10 weeks). */
export const MAX_HOLIDAY_DAYS = 120;
/** Upper bound on rows per school: far above real use, stops a runaway script. */
export const MAX_HOLIDAYS_PER_SCHOOL = 300;

export interface HolidayInput {
  name: string;
  /** YYYY-MM-DD */
  startDate: string;
  /** YYYY-MM-DD; the same day when left out. */
  endDate?: string;
}

const select = { id: true, name: true, startDate: true, endDate: true, createdBy: true, createdAt: true, updatedAt: true } as const;
type Row = { id: string; name: string; startDate: Date; endDate: Date; createdBy: string | null; createdAt: Date; updatedAt: Date };

function present(r: Row) {
  return { ...r, startDate: keyOf(r.startDate), endDate: keyOf(r.endDate), days: daysBetween(r.startDate, r.endDate) + 1 };
}

function range(startKey: string, endKey: string) {
  const startDate = dateFromKey(startKey);
  const endDate = dateFromKey(endKey);
  if (endDate < startDate) throw ApiError.badRequest("The last day of a holiday cannot be before its first day", "HOLIDAY_INVALID_RANGE");
  if (daysBetween(startDate, endDate) + 1 > MAX_HOLIDAY_DAYS) throw ApiError.badRequest(`A holiday can be at most ${MAX_HOLIDAY_DAYS} days long`, "HOLIDAY_TOO_LONG");
  return { startDate, endDate };
}

/** Refuse a range that shares a day with another holiday of the same school. */
async function assertNoOverlap(tenantId: string, startDate: Date, endDate: Date, exceptId?: string) {
  const clash = await prisma.schoolHoliday.findFirst({
    where: { tenantId, startDate: { lte: endDate }, endDate: { gte: startDate }, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
    orderBy: { startDate: "asc" },
    select: { id: true, name: true, startDate: true, endDate: true },
  });
  if (!clash) return;
  const from = keyOf(clash.startDate);
  const to = keyOf(clash.endDate);
  const when = from === to ? formatDate(from, "en") : `${formatDate(from, "en")} to ${formatDate(to, "en")}`;
  throw new ApiError(`These dates overlap the holiday "${clash.name}" (${when})`, 409, true, "HOLIDAY_OVERLAP", {
    holiday: { id: clash.id, name: clash.name, startDate: from, endDate: to },
  });
}

async function load(actor: Actor, id: string) {
  const h = await prisma.schoolHoliday.findFirst({ where: { id, tenantId: actor.tenantId }, select });
  if (!h) throw ApiError.notFound("Holiday not found in your school", "HOLIDAY_NOT_FOUND");
  return h;
}

/** A school's holidays, earliest first. `from` / `to` (YYYY-MM-DD) keep those that touch the window. */
export async function listHolidays(actor: Actor, q: { from?: string; to?: string } = {}) {
  const rows = await prisma.schoolHoliday.findMany({
    where: {
      tenantId: actor.tenantId,
      ...(q.from ? { endDate: { gte: dateFromKey(q.from) } } : {}),
      ...(q.to ? { startDate: { lte: dateFromKey(q.to) } } : {}),
    },
    orderBy: [{ startDate: "asc" }, { createdAt: "asc" }],
    select,
  });
  return rows.map(present);
}

export async function createHoliday(actor: Actor, input: HolidayInput) {
  const { startDate, endDate } = range(input.startDate, input.endDate ?? input.startDate);
  const count = await prisma.schoolHoliday.count({ where: { tenantId: actor.tenantId } });
  if (count >= MAX_HOLIDAYS_PER_SCHOOL) throw ApiError.badRequest(`A school can keep at most ${MAX_HOLIDAYS_PER_SCHOOL} holidays; delete old ones first`, "HOLIDAY_LIMIT");
  await assertNoOverlap(actor.tenantId, startDate, endDate);
  const row = await prisma.schoolHoliday.create({ data: { tenantId: actor.tenantId, name: input.name, startDate, endDate, createdBy: actor.id }, select });
  await audit({
    tenantId: actor.tenantId,
    userId: actor.id,
    action: AuditAction.CREATE,
    entityType: "SchoolHoliday",
    entityId: row.id,
    event: "HOLIDAY_CREATED",
    meta: { name: row.name, startDate: keyOf(startDate), endDate: keyOf(endDate) },
  });
  return present(row);
}

export async function updateHoliday(actor: Actor, id: string, input: Partial<HolidayInput>) {
  const before = await load(actor, id);
  // Moving only the first day of a one-day holiday moves the day; otherwise the other end stays.
  const startKey = input.startDate ?? keyOf(before.startDate);
  const wasOneDay = before.startDate.getTime() === before.endDate.getTime();
  const endKey = input.endDate ?? (input.startDate && wasOneDay ? input.startDate : keyOf(before.endDate));
  const { startDate, endDate } = range(startKey, endKey);
  await assertNoOverlap(actor.tenantId, startDate, endDate, id);
  const row = await prisma.schoolHoliday.update({ where: { id }, data: { name: input.name ?? before.name, startDate, endDate, updatedBy: actor.id }, select });
  await audit({
    tenantId: actor.tenantId,
    userId: actor.id,
    action: AuditAction.UPDATE,
    entityType: "SchoolHoliday",
    entityId: id,
    event: "HOLIDAY_UPDATED",
    meta: {
      name: row.name,
      startDate: keyOf(startDate),
      endDate: keyOf(endDate),
      was: { name: before.name, startDate: keyOf(before.startDate), endDate: keyOf(before.endDate) },
    },
  });
  return present(row);
}

export async function deleteHoliday(actor: Actor, id: string) {
  const before = await load(actor, id);
  await prisma.schoolHoliday.delete({ where: { id } });
  await audit({
    tenantId: actor.tenantId,
    userId: actor.id,
    action: AuditAction.DELETE,
    entityType: "SchoolHoliday",
    entityId: id,
    event: "HOLIDAY_DELETED",
    meta: { name: before.name, startDate: keyOf(before.startDate), endDate: keyOf(before.endDate) },
  });
  return { deleted: true };
}
