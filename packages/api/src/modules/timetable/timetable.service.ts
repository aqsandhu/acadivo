// ═══════════════════════════════════════════════
// Timetable Service — school timetable (periods × days per class/section),
// clash detection (section slot, teacher, room), role-scoped views and
// change notifications to affected teachers, students and parents.
// dayOfWeek: 0 = Sunday … 6 = Saturday. Times are "HH:MM" (24h, school local time).
// ═══════════════════════════════════════════════

import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { logger } from "../../utils/logger";
import {
  Actor,
  assertClassSection,
  assertStudentAccess,
  assertSubject,
  fullName,
  getParentUserIds,
  getSectionStudentIds,
  getTeacherSections,
  isStaff,
  scopedStudentIds,
} from "../academic-common/access";
import { academicNotify } from "../academic-common/notify";
import { tpl, renderTemplate, NotificationTemplateKey } from "../../i18n/notificationTemplates";
import { normalizeLang } from "../../i18n/lang";
import { dataWithTemplate } from "../../services/notification.service";

export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export interface ScheduleInput {
  classId: string;
  sectionId: string;
  subjectId: string;
  teacherId: string;
  dayOfWeek: number;
  periodNumber: number;
  startTime: string;
  endTime: string;
  roomNumber?: string | null;
  academicYear?: string;
}

export interface Clash {
  type: "SECTION_SLOT" | "TEACHER_BUSY" | "ROOM_BUSY";
  message: string;
  scheduleId: string | null; // null when the clash is with another entry in the same request
  dayOfWeek: number;
  periodNumber: number;
  startTime: string;
  endTime: string;
}

const scheduleInclude = {
  class: { select: { id: true, name: true } },
  section: { select: { id: true, name: true } },
  subject: { select: { id: true, name: true, code: true } },
  teacher: { select: { userId: true, user: { select: { firstName: true, lastName: true } } } },
} satisfies Prisma.ClassScheduleInclude;

type ScheduleRow = Prisma.ClassScheduleGetPayload<{ include: typeof scheduleInclude }>;

function toMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

function overlaps(a: { startTime: string; endTime: string }, b: { startTime: string; endTime: string }): boolean {
  return toMinutes(a.startTime) < toMinutes(b.endTime) && toMinutes(b.startTime) < toMinutes(a.endTime);
}

function normRoom(r?: string | null): string | null {
  const v = (r ?? "").trim().toLowerCase();
  return v ? v : null;
}

function present(row: ScheduleRow) {
  return {
    id: row.id,
    classId: row.classId,
    sectionId: row.sectionId,
    subjectId: row.subjectId,
    teacherId: row.teacherId,
    dayOfWeek: row.dayOfWeek,
    dayName: DAY_NAMES[row.dayOfWeek],
    periodNumber: row.periodNumber,
    startTime: row.startTime,
    endTime: row.endTime,
    roomNumber: row.roomNumber,
    academicYear: row.academicYear,
    class: row.class,
    section: row.section,
    subject: row.subject,
    teacher: { id: row.teacher.userId, name: fullName(row.teacher.user) },
  };
}

/** Entries + the same entries grouped by day (Mon..Sat first, Sunday last). */
function shape(rows: ScheduleRow[]) {
  const entries = rows.map(present).sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.periodNumber - b.periodNumber || a.startTime.localeCompare(b.startTime));
  const order = [1, 2, 3, 4, 5, 6, 0];
  const days = order
    .map((d) => ({ dayOfWeek: d, dayName: DAY_NAMES[d], periods: entries.filter((e) => e.dayOfWeek === d) }))
    .filter((d) => d.periods.length > 0);
  return { entries, days };
}

async function validateRefs(tenantId: string, e: ScheduleInput): Promise<{ academicYear: string; warnings: string[] }> {
  if (toMinutes(e.startTime) >= toMinutes(e.endTime)) throw ApiError.badRequest("The period must end after it starts", "INVALID_TIME");
  const { cls } = await assertClassSection(tenantId, e.classId, e.sectionId);
  await assertSubject(tenantId, e.subjectId);
  const teacher = await prisma.teacher.findFirst({ where: { userId: e.teacherId, tenantId, isDeleted: false }, select: { userId: true, status: true } });
  if (!teacher) throw ApiError.notFound("Teacher not found", "TEACHER_NOT_FOUND");
  const warnings: string[] = [];
  if (teacher.status !== "ACTIVE") warnings.push("Teacher is not active");
  const assigned = await prisma.teacherSubject.findFirst({
    where: { tenantId, teacherId: e.teacherId, subjectId: e.subjectId, classId: e.classId, sectionId: e.sectionId, isActive: true },
    select: { id: true },
  });
  if (!assigned) warnings.push("Teacher is not assigned to this subject for this section (assign the subject so the teacher can mark homework/marks)");
  return { academicYear: e.academicYear ?? cls.academicYear, warnings };
}

/**
 * Clashes for proposed entries: against existing active rows (minus excluded ids)
 * and against each other.
 */
export async function findClashes(tenantId: string, proposed: Array<ScheduleInput & { academicYear: string }>, excludeIds: string[] = []): Promise<Array<{ index: number; clashes: Clash[] }>> {
  if (proposed.length === 0) return [];
  const years = [...new Set(proposed.map((p) => p.academicYear))];
  const days = [...new Set(proposed.map((p) => p.dayOfWeek))];
  const existing = await prisma.classSchedule.findMany({
    where: {
      tenantId,
      isActive: true,
      isDeleted: false,
      academicYear: { in: years },
      dayOfWeek: { in: days },
      ...(excludeIds.length ? { id: { notIn: excludeIds } } : {}),
      OR: [
        { sectionId: { in: [...new Set(proposed.map((p) => p.sectionId))] } },
        { teacherId: { in: [...new Set(proposed.map((p) => p.teacherId))] } },
        { roomNumber: { not: null } },
      ],
    },
    include: scheduleInclude,
  });

  type Candidate = { row: { sectionId: string; teacherId: string; roomNumber?: string | null; academicYear: string; dayOfWeek: number; periodNumber: number; startTime: string; endTime: string }; id: string | null; label: string; j: number };
  const fromDb: Candidate[] = existing.map((r) => ({
    row: r,
    id: r.id,
    label: `${r.class.name}-${r.section.name} ${r.subject.name} (${fullName(r.teacher.user)})`,
    j: -1,
  }));
  const fromRequest: Candidate[] = proposed.map((q, j) => ({ row: q, id: null, label: `entry #${j + 1}`, j }));

  const out: Array<{ index: number; clashes: Clash[] }> = [];
  proposed.forEach((p, index) => {
    const clashes: Clash[] = [];
    for (const c of [...fromDb, ...fromRequest.filter((x) => x.j !== index)]) {
      const o = c.row;
      if (o.academicYear !== p.academicYear || o.dayOfWeek !== p.dayOfWeek) continue;
      const timeClash = overlaps(p, o);
      const base = { scheduleId: c.id, dayOfWeek: o.dayOfWeek, periodNumber: o.periodNumber, startTime: o.startTime, endTime: o.endTime };
      if (o.sectionId === p.sectionId && (o.periodNumber === p.periodNumber || timeClash)) {
        clashes.push({ ...base, type: "SECTION_SLOT", message: `${DAY_NAMES[p.dayOfWeek]} period ${o.periodNumber} is already taken for this section by ${c.label}` });
      } else if (timeClash && o.teacherId === p.teacherId) {
        clashes.push({ ...base, type: "TEACHER_BUSY", message: `Teacher already has ${c.label} on ${DAY_NAMES[p.dayOfWeek]} ${o.startTime}-${o.endTime}` });
      } else if (timeClash && normRoom(o.roomNumber) && normRoom(o.roomNumber) === normRoom(p.roomNumber)) {
        clashes.push({ ...base, type: "ROOM_BUSY", message: `Room ${p.roomNumber} is booked for ${c.label} on ${DAY_NAMES[p.dayOfWeek]} ${o.startTime}-${o.endTime}` });
      }
    }
    if (clashes.length) out.push({ index, clashes });
  });
  return out;
}

function throwClashes(found: Array<{ index: number; clashes: Clash[] }>) {
  const details: Record<string, string[]> = {};
  for (const f of found) details[`entries.${f.index}`] = f.clashes.map((c) => `${c.type}: ${c.message}`);
  const err = new ApiError("Timetable clash detected", 409, true, "TIMETABLE_CLASH", details);
  (err as any).clashes = found;
  throw err;
}

// ── Notifications ──

/** Changes for the same class(es) within this time reach a person as ONE unread notice (O2). */
export const TIMETABLE_NOTICE_WINDOW_MS = 30 * 60 * 1000;

async function notifyChange(actor: Actor, sections: Array<{ classId: string; sectionId: string }>, teacherIds: string[], change: { key: NotificationTemplateKey; params: Record<string, unknown> }) {
  const uniqSections = [...new Map(sections.map((s) => [s.sectionId, s])).values()];
  const studentIds: string[] = [];
  for (const s of uniqSections) studentIds.push(...(await getSectionStudentIds(actor.tenantId, s.classId, s.sectionId)));
  const parentIds = await getParentUserIds(actor.tenantId, studentIds);
  const names = await prisma.section.findMany({ where: { id: { in: uniqSections.map((s) => s.sectionId) } }, select: { name: true, class: { select: { name: true } } } });
  const label = names.map((n) => `${n.class.name}-${n.name}`).join(", ");
  const userIds = [...new Set([...teacherIds, ...studentIds, ...parentIds])].filter(Boolean);
  const sectionIds = uniqSections.map((s) => s.sectionId).sort();
  const sectionKey = sectionIds.join(",");

  // Building a timetable is many small saves. Whoever still has an unread "Timetable updated" for
  // the same class from the last half hour gets that one refreshed (new time, "n changes") instead
  // of one more notice per period.
  const refreshed = new Set<string>();
  try {
    const recent = await prisma.notification.findMany({
      where: { tenantId: actor.tenantId, userId: { in: userIds }, type: "TIMETABLE_CHANGE", isRead: false, isDeleted: false, createdAt: { gte: new Date(Date.now() - TIMETABLE_NOTICE_WINDOW_MS) } },
      orderBy: { createdAt: "desc" },
      select: { id: true, userId: true, data: true },
    });
    const langs = new Map<string, string | null>();
    if (recent.length) {
      for (const u of await prisma.user.findMany({ where: { id: { in: [...new Set(recent.map((r) => r.userId))] } }, select: { id: true, language: true } })) langs.set(u.id, u.language);
    }
    for (const n of recent) {
      if (refreshed.has(n.userId)) continue;
      const d = (n.data ?? {}) as Record<string, unknown>;
      const ids = Array.isArray(d.sectionIds) ? (d.sectionIds as unknown[]).map(String).sort().join(",") : "";
      if (d.kind !== "timetable" || ids !== sectionKey) continue;
      const count = (typeof d.changes === "number" && d.changes > 0 ? d.changes : 1) + 1;
      const template = tpl("timetable.changedSeveral", { sections: label, count });
      const text = renderTemplate(template, normalizeLang(langs.get(n.userId)));
      await prisma.notification.update({
        where: { id: n.id },
        data: {
          title: text.title,
          body: text.body,
          createdAt: new Date(),
          senderId: actor.userId,
          data: JSON.parse(JSON.stringify(dataWithTemplate({ kind: "timetable", sectionIds, changes: count }, template))),
        },
      });
      refreshed.add(n.userId);
    }
  } catch (err: any) {
    logger.error(`[timetable] could not refresh the unread notice: ${err?.message}`);
  }

  const fresh = userIds.filter((id) => !refreshed.has(id));
  const sent = await academicNotify({
    tenantId: actor.tenantId,
    userIds: fresh,
    template: tpl(change.key, { sections: label, ...change.params }),
    type: "TIMETABLE_CHANGE",
    senderId: actor.userId,
    data: { kind: "timetable", sectionIds, changes: 1 },
  });
  return sent + refreshed.size;
}

// ── Write ──

export async function checkClashes(actor: Actor, input: ScheduleInput & { excludeId?: string }) {
  const { academicYear, warnings } = await validateRefs(actor.tenantId, input);
  const found = await findClashes(actor.tenantId, [{ ...input, academicYear }], input.excludeId ? [input.excludeId] : []);
  return { ok: found.length === 0, clashes: found[0]?.clashes ?? [], warnings };
}

export async function createSchedule(actor: Actor, input: ScheduleInput) {
  const { academicYear, warnings } = await validateRefs(actor.tenantId, input);
  const entry = { ...input, academicYear, roomNumber: input.roomNumber?.trim() || null };
  const found = await findClashes(actor.tenantId, [entry]);
  if (found.length) throwClashes(found);
  // A deactivated row may still hold the unique (class, section, day, period, year) slot: reuse it.
  const stale = await prisma.classSchedule.findFirst({
    where: { classId: entry.classId, sectionId: entry.sectionId, dayOfWeek: entry.dayOfWeek, periodNumber: entry.periodNumber, academicYear, OR: [{ isActive: false }, { isDeleted: true }] },
    select: { id: true },
  });
  const data = {
    tenantId: actor.tenantId,
    classId: entry.classId,
    sectionId: entry.sectionId,
    subjectId: entry.subjectId,
    teacherId: entry.teacherId,
    dayOfWeek: entry.dayOfWeek,
    periodNumber: entry.periodNumber,
    startTime: entry.startTime,
    endTime: entry.endTime,
    roomNumber: entry.roomNumber,
    academicYear,
    isActive: true,
    isDeleted: false,
    deletedAt: null,
  };
  const row = stale
    ? await prisma.classSchedule.update({ where: { id: stale.id }, data: { ...data, updatedBy: actor.userId }, include: scheduleInclude })
    : await prisma.classSchedule.create({ data: { ...data, createdBy: actor.userId }, include: scheduleInclude });
  const subjectName = row.subject.name;
  const notified = await notifyChange(actor, [row], [row.teacherId], { key: "timetable.periodAdded", params: { subject: subjectName, day: row.dayOfWeek, period: row.periodNumber, start: row.startTime, end: row.endTime } });
  return { schedule: present(row), warnings, notified };
}

export async function updateSchedule(actor: Actor, id: string, patch: Partial<ScheduleInput>) {
  const current = await prisma.classSchedule.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false, isActive: true }, include: scheduleInclude });
  if (!current) throw ApiError.notFound("Timetable entry not found", "SCHEDULE_NOT_FOUND");
  const merged: ScheduleInput = {
    classId: patch.classId ?? current.classId,
    sectionId: patch.sectionId ?? current.sectionId,
    subjectId: patch.subjectId ?? current.subjectId,
    teacherId: patch.teacherId ?? current.teacherId,
    dayOfWeek: patch.dayOfWeek ?? current.dayOfWeek,
    periodNumber: patch.periodNumber ?? current.periodNumber,
    startTime: patch.startTime ?? current.startTime,
    endTime: patch.endTime ?? current.endTime,
    roomNumber: patch.roomNumber !== undefined ? patch.roomNumber?.trim() || null : current.roomNumber,
    academicYear: patch.academicYear ?? current.academicYear,
  };
  const { academicYear, warnings } = await validateRefs(actor.tenantId, merged);
  const found = await findClashes(actor.tenantId, [{ ...merged, academicYear }], [id]);
  if (found.length) throwClashes(found);
  const row = await prisma.classSchedule.update({
    where: { id },
    data: { ...merged, academicYear, updatedBy: actor.userId },
    include: scheduleInclude,
  });
  const notified = await notifyChange(
    actor,
    [current, row],
    [current.teacherId, row.teacherId],
    { key: "timetable.periodChanged", params: { subject: row.subject.name, day: row.dayOfWeek, period: row.periodNumber, start: row.startTime, end: row.endTime, room: row.roomNumber ?? null, teacher: fullName(row.teacher.user) } }
  );
  return { schedule: present(row), previous: present(current), warnings, notified };
}

export async function deleteSchedule(actor: Actor, id: string) {
  const current = await prisma.classSchedule.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false }, include: scheduleInclude });
  if (!current) throw ApiError.notFound("Timetable entry not found", "SCHEDULE_NOT_FOUND");
  await prisma.classSchedule.delete({ where: { id } });
  const notified = await notifyChange(actor, [current], [current.teacherId], { key: "timetable.periodRemoved", params: { subject: current.subject.name, day: current.dayOfWeek, period: current.periodNumber } });
  return { id, deleted: true, notified };
}

/**
 * Create many entries at once. mode "replace" swaps out the whole timetable of every
 * section mentioned (for that academic year); "append" adds to it. All-or-nothing.
 */
export async function bulkSchedules(actor: Actor, input: { entries: ScheduleInput[]; mode: "append" | "replace" }) {
  const prepared: Array<ScheduleInput & { academicYear: string }> = [];
  const warnings: Array<{ index: number; warnings: string[] }> = [];
  for (let i = 0; i < input.entries.length; i++) {
    const e = input.entries[i];
    const v = await validateRefs(actor.tenantId, e);
    prepared.push({ ...e, academicYear: v.academicYear, roomNumber: e.roomNumber?.trim() || null });
    if (v.warnings.length) warnings.push({ index: i, warnings: v.warnings });
  }
  let replaceIds: string[] = [];
  if (input.mode === "replace") {
    const keys = [...new Map(prepared.map((p) => [`${p.sectionId}|${p.academicYear}`, p])).values()];
    const rows = await prisma.classSchedule.findMany({
      where: { tenantId: actor.tenantId, OR: keys.map((k) => ({ sectionId: k.sectionId, academicYear: k.academicYear })) },
      select: { id: true, teacherId: true },
    });
    replaceIds = rows.map((r) => r.id);
  }
  const found = await findClashes(actor.tenantId, prepared, replaceIds);
  if (found.length) throwClashes(found);

  const oldTeachers = replaceIds.length
    ? (await prisma.classSchedule.findMany({ where: { id: { in: replaceIds } }, select: { teacherId: true } })).map((r) => r.teacherId)
    : [];
  // Clear stale rows occupying the same unique slots, then insert.
  const created = await prisma.$transaction(async (tx) => {
    if (replaceIds.length) await tx.classSchedule.deleteMany({ where: { id: { in: replaceIds } } });
    await tx.classSchedule.deleteMany({
      where: {
        tenantId: actor.tenantId,
        OR: [{ isActive: false }, { isDeleted: true }],
        AND: [{ OR: prepared.map((p) => ({ classId: p.classId, sectionId: p.sectionId, dayOfWeek: p.dayOfWeek, periodNumber: p.periodNumber, academicYear: p.academicYear })) }],
      },
    });
    const rows = [];
    for (const p of prepared) {
      rows.push(
        await tx.classSchedule.create({
          data: {
            tenantId: actor.tenantId,
            classId: p.classId,
            sectionId: p.sectionId,
            subjectId: p.subjectId,
            teacherId: p.teacherId,
            dayOfWeek: p.dayOfWeek,
            periodNumber: p.periodNumber,
            startTime: p.startTime,
            endTime: p.endTime,
            roomNumber: p.roomNumber,
            academicYear: p.academicYear,
            createdBy: actor.userId,
          },
          include: scheduleInclude,
        })
      );
    }
    return rows;
  });
  const notified = await notifyChange(actor, prepared, [...prepared.map((p) => p.teacherId), ...oldTeachers], input.mode === "replace" ? { key: "timetable.published", params: {} } : { key: "timetable.periodsAdded", params: { count: created.length } });
  return { created: created.length, replaced: replaceIds.length, entries: created.map(present), warnings, notified };
}

// ── Read ──

export interface TimetableFilters {
  classId?: string;
  sectionId?: string;
  teacherId?: string;
  dayOfWeek?: number;
  academicYear?: string;
  studentId?: string;
}

async function query(tenantId: string, where: Prisma.ClassScheduleWhereInput) {
  return prisma.classSchedule.findMany({
    where: { tenantId, isActive: true, isDeleted: false, ...where },
    include: scheduleInclude,
    orderBy: [{ dayOfWeek: "asc" }, { periodNumber: "asc" }],
  });
}

/** Role-scoped timetable: teacher → own schedule; student → own class; parent → child's; staff → filters. */
export async function getTimetable(actor: Actor, f: TimetableFilters) {
  const where: Prisma.ClassScheduleWhereInput = {};
  if (f.dayOfWeek !== undefined) where.dayOfWeek = f.dayOfWeek;
  if (f.academicYear) where.academicYear = f.academicYear;

  if (actor.role === "TEACHER") {
    if (f.teacherId && f.teacherId !== actor.userId) throw ApiError.forbidden("Teachers can only view their own schedule", "NOT_OWNER");
    if (f.sectionId) {
      // a teacher may view the full timetable of a section they teach
      const sections = await getTeacherSections(actor.tenantId, actor.userId);
      if (!sections.some((s) => s.sectionId === f.sectionId)) throw ApiError.forbidden("Not your class", "NOT_ASSIGNED");
      where.sectionId = f.sectionId;
    } else {
      where.teacherId = actor.userId;
    }
    return { scope: f.sectionId ? "section" : "teacher", ...shape(await query(actor.tenantId, where)) };
  }

  if (actor.role === "STUDENT" || actor.role === "PARENT") {
    const ids = (await scopedStudentIds(actor, f.studentId)) ?? [];
    if (actor.role === "PARENT" && !f.studentId && ids.length > 1) {
      const children = [];
      for (const id of ids) children.push({ studentId: id, ...(await getStudentTimetable(actor, id, f)) });
      return { scope: "children", children };
    }
    if (!ids[0]) return { scope: "student", entries: [], days: [] };
    return { scope: "student", ...(await getStudentTimetable(actor, ids[0], f)) };
  }

  if (f.classId) where.classId = f.classId;
  if (f.sectionId) where.sectionId = f.sectionId;
  if (f.teacherId) where.teacherId = f.teacherId;
  if (f.studentId) {
    const st = await assertStudentAccess(actor, f.studentId);
    where.sectionId = st.sectionId;
  }
  return { scope: "school", ...shape(await query(actor.tenantId, where)) };
}

export async function getStudentTimetable(actor: Actor, studentId: string, f: TimetableFilters = {}) {
  const st = await assertStudentAccess(actor, studentId);
  const where: Prisma.ClassScheduleWhereInput = { classId: st.classId, sectionId: st.sectionId };
  if (f.dayOfWeek !== undefined) where.dayOfWeek = f.dayOfWeek;
  if (f.academicYear) where.academicYear = f.academicYear;
  return shape(await query(actor.tenantId, where));
}

export async function getTeacherTimetable(actor: Actor, teacherId: string, f: TimetableFilters = {}) {
  if (actor.role === "TEACHER" && teacherId !== actor.userId) throw ApiError.forbidden("Teachers can only view their own schedule", "NOT_OWNER");
  if (actor.role !== "TEACHER" && !isStaff(actor)) throw ApiError.forbidden("Not allowed", "RBAC_FORBIDDEN");
  const teacher = await prisma.teacher.findFirst({ where: { userId: teacherId, tenantId: actor.tenantId }, select: { userId: true, user: { select: { firstName: true, lastName: true } } } });
  if (!teacher) throw ApiError.notFound("Teacher not found", "TEACHER_NOT_FOUND");
  const where: Prisma.ClassScheduleWhereInput = { teacherId };
  if (f.dayOfWeek !== undefined) where.dayOfWeek = f.dayOfWeek;
  if (f.academicYear) where.academicYear = f.academicYear;
  const shaped = shape(await query(actor.tenantId, where));
  const weeklyPeriods = shaped.entries.length;
  return { teacher: { id: teacher.userId, name: fullName(teacher.user) }, weeklyPeriods, ...shaped };
}

/** All existing clashes in the school's timetable (data entered before checks existed, imports …). */
export async function auditClashes(actor: Actor, academicYear?: string) {
  const rows = await query(actor.tenantId, academicYear ? { academicYear } : {});
  const issues: Array<{ a: string; b: string; type: Clash["type"]; dayOfWeek: number; message: string }> = [];
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i];
      const b = rows[j];
      if (a.academicYear !== b.academicYear || a.dayOfWeek !== b.dayOfWeek || !overlaps(a, b)) continue;
      if (a.teacherId === b.teacherId) issues.push({ a: a.id, b: b.id, type: "TEACHER_BUSY", dayOfWeek: a.dayOfWeek, message: `${fullName(a.teacher.user)} double-booked on ${DAY_NAMES[a.dayOfWeek]} ${a.startTime}` });
      else if (normRoom(a.roomNumber) && normRoom(a.roomNumber) === normRoom(b.roomNumber)) issues.push({ a: a.id, b: b.id, type: "ROOM_BUSY", dayOfWeek: a.dayOfWeek, message: `Room ${a.roomNumber} double-booked on ${DAY_NAMES[a.dayOfWeek]} ${a.startTime}` });
      else if (a.sectionId === b.sectionId) issues.push({ a: a.id, b: b.id, type: "SECTION_SLOT", dayOfWeek: a.dayOfWeek, message: `${a.class.name}-${a.section.name} has overlapping periods on ${DAY_NAMES[a.dayOfWeek]}` });
    }
  }
  return { total: issues.length, issues };
}
