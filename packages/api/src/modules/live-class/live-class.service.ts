// ═══════════════════════════════════════════════
// Online classes / live sessions (premium feature ONLINE_CLASSES).
//
//  - A teacher schedules a live class for a class/section + subject they teach (class teachers
//    for any subject of their own section), optionally weekly for N weeks (one series).
//  - Video: Jitsi Meet room (random name, see meeting.ts) or an external https link.
//  - Students of the section and their parents are notified on scheduling, on changes and
//    LIVE_CLASS_REMINDER_MINUTES (default 10) before the start (cron: sendLiveClassReminders).
//  - The join link is handed out only to allowed users and only inside the join window.
//  - Joining records attendance automatically (PRESENT / LATE); the teacher can correct it.
// ═══════════════════════════════════════════════

import { LiveAttendanceStatus, LiveClass, LiveClassStatus, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import {
  Actor,
  assertClassSection,
  assertSubject,
  fullName,
  getParentChildIds,
  getParentUserIds,
  getSectionStudentIds,
  getTeacherSections,
  isStaff,
  pageParams,
  teachesSection,
  teachesSubject,
} from "../academic-common/access";
import { academicNotify } from "../academic-common/notify";
import { tpl, TemplateRef } from "../../i18n/notificationTemplates";
import { schoolDayBounds } from "../academic-common/dates";
import { buildJoin, formatSchoolDateTime, intEnv, isSafeMeetingUrl, JoinInfo, newRoomName } from "./meeting";

const MIN = 60000;
const DAY = 86400000;

export const liveConfig = () => ({
  joinEarlyMinutes: intEnv("LIVE_CLASS_JOIN_EARLY_MINUTES", 10, 0, 120),
  teacherEarlyMinutes: intEnv("LIVE_CLASS_TEACHER_EARLY_MINUTES", 30, 0, 240),
  lateAfterMinutes: intEnv("LIVE_CLASS_LATE_AFTER_MINUTES", 10, 0, 240),
  reminderMinutes: intEnv("LIVE_CLASS_REMINDER_MINUTES", 10, 1, 240),
  maxDurationMinutes: intEnv("LIVE_CLASS_MAX_DURATION_MINUTES", 240, 15, 720),
});

export interface CreateLiveClassInput {
  classId: string;
  sectionId: string;
  subjectId: string;
  title: string;
  description?: string | null;
  startAt: string;
  endAt: string;
  provider?: "JITSI" | "EXTERNAL";
  externalUrl?: string | null;
  /** Repeat weekly: total number of weekly occurrences (1 = no repeat). */
  repeatWeeks?: number;
}

export interface UpdateLiveClassInput {
  title?: string;
  description?: string | null;
  startAt?: string;
  endAt?: string;
  provider?: "JITSI" | "EXTERNAL";
  externalUrl?: string | null;
  recordingUrl?: string | null;
  applyToSeries?: boolean;
}

export interface ListQuery {
  page?: number;
  limit?: number;
  from?: string;
  to?: string;
  status?: LiveClassStatus;
  when?: "upcoming" | "past" | "today" | "all";
  classId?: string;
  sectionId?: string;
  subjectId?: string;
  teacherId?: string;
  studentId?: string;
}

// ── Helpers ──

/** Effective status: a scheduled/live class whose end has passed counts as ended. */
export function effectiveStatus(lc: Pick<LiveClass, "status" | "endAt" | "startAt">, now = new Date()): LiveClassStatus {
  if (lc.status === "CANCELLED" || lc.status === "ENDED") return lc.status;
  if (lc.endAt.getTime() <= now.getTime()) return "ENDED";
  if (lc.status === "LIVE" || lc.startAt.getTime() <= now.getTime()) return "LIVE";
  return "SCHEDULED";
}

function parseInstant(v: string, field: string): Date {
  const d = new Date(v);
  if (isNaN(d.getTime())) throw ApiError.badRequest(`Invalid ${field}`, "INVALID_DATE");
  return d;
}

function checkTimes(startAt: Date, endAt: Date, allowPast = false) {
  const { maxDurationMinutes } = liveConfig();
  if (endAt.getTime() <= startAt.getTime()) throw ApiError.badRequest("End time must be after the start time", "INVALID_TIME_RANGE");
  if (endAt.getTime() - startAt.getTime() > maxDurationMinutes * MIN) throw ApiError.badRequest(`A live class can last at most ${maxDurationMinutes} minutes`, "DURATION_TOO_LONG");
  if (endAt.getTime() - startAt.getTime() < 5 * MIN) throw ApiError.badRequest("A live class must last at least 5 minutes", "DURATION_TOO_SHORT");
  if (!allowPast && startAt.getTime() < Date.now() - 5 * MIN) throw ApiError.badRequest("Start time is in the past", "START_IN_PAST");
  if (startAt.getTime() > Date.now() + 366 * DAY) throw ApiError.badRequest("Start time is too far ahead (max one year)", "START_TOO_FAR");
}

/** Teacher may run a live class for this subject in this section (subject teacher or class teacher of the section). */
async function assertTeaches(actor: Actor, classId: string, sectionId: string, subjectId: string) {
  const sections = await getTeacherSections(actor.tenantId, actor.userId);
  const isClassTeacher = sections.some((s) => s.isClassTeacher && s.sectionId === sectionId);
  if (!isClassTeacher && !teachesSubject(sections, classId, sectionId, subjectId)) {
    throw ApiError.forbidden("You can only schedule live classes for subjects you teach in your assigned classes", "NOT_ASSIGNED");
  }
}

/** No overlapping (non-cancelled) live class for the same teacher or the same section. */
async function assertNoClash(tenantId: string, teacherId: string, sectionId: string, slots: Array<{ startAt: Date; endAt: Date }>, excludeIds: string[] = []) {
  for (const s of slots) {
    const clash = await prisma.liveClass.findFirst({
      where: {
        tenantId,
        id: excludeIds.length ? { notIn: excludeIds } : undefined,
        status: { in: ["SCHEDULED", "LIVE"] },
        startAt: { lt: s.endAt },
        endAt: { gt: s.startAt },
        OR: [{ tenantId, teacherId }, { tenantId, sectionId }],
      },
      select: { id: true, title: true, startAt: true, teacherId: true },
    });
    if (clash) {
      const who = clash.teacherId === teacherId ? "You already have" : "This section already has";
      throw new ApiError(`${who} a live class at that time ("${clash.title}", ${formatSchoolDateTime(clash.startAt)})`, 409, true, "LIVE_CLASS_CONFLICT", { conflictId: clash.id });
    }
  }
}

async function loadLiveClass(actor: Actor, id: string) {
  const lc = await prisma.liveClass.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!lc) throw ApiError.notFound("Live class not found", "LIVE_CLASS_NOT_FOUND");
  return lc;
}

/** Which of the actor's children (parents) / self (students) a class is for; throws when the actor may not see it. */
async function assertCanView(actor: Actor, lc: LiveClass): Promise<string[]> {
  switch (actor.role) {
    case "TEACHER": {
      if (lc.teacherId === actor.userId) return [];
      const sections = await getTeacherSections(actor.tenantId, actor.userId);
      if (!teachesSection(sections, lc.classId, lc.sectionId)) throw ApiError.forbidden("Not your class", "NOT_ASSIGNED");
      return [];
    }
    case "STUDENT": {
      const st = await prisma.student.findFirst({ where: { userId: actor.userId, tenantId: actor.tenantId, isDeleted: false }, select: { sectionId: true } });
      if (!st || st.sectionId !== lc.sectionId) throw ApiError.forbidden("This live class is not for your class", "NOT_OWNER");
      return [actor.userId];
    }
    case "PARENT": {
      const children = await getParentChildIds(actor.tenantId, actor.userId);
      const inSection = await prisma.student.findMany({ where: { tenantId: actor.tenantId, userId: { in: children }, sectionId: lc.sectionId, isDeleted: false }, select: { userId: true } });
      if (inSection.length === 0) throw ApiError.forbidden("This live class is not for your child's class", "NOT_OWNER");
      return inSection.map((s) => s.userId);
    }
    default:
      return [];
  }
}

function assertCanManage(actor: Actor, lc: LiveClass) {
  if (isStaff(actor)) return;
  if (actor.role === "TEACHER" && lc.teacherId === actor.userId) return;
  throw ApiError.forbidden("Only the teacher of this live class (or school management) can do this", "NOT_OWNER");
}

/** Names for display: teacher, class, section, subject. */
async function decorate(tenantId: string, items: LiveClass[], extras?: Map<string, unknown>) {
  const ids = (k: keyof LiveClass) => [...new Set(items.map((i) => i[k] as string))];
  const [teachers, classes, sections, subjects] = await Promise.all([
    prisma.user.findMany({ where: { tenantId, id: { in: ids("teacherId") } }, select: { id: true, firstName: true, lastName: true } }),
    prisma.class.findMany({ where: { tenantId, id: { in: ids("classId") } }, select: { id: true, name: true } }),
    prisma.section.findMany({ where: { tenantId, id: { in: ids("sectionId") } }, select: { id: true, name: true } }),
    prisma.subject.findMany({ where: { tenantId, id: { in: ids("subjectId") } }, select: { id: true, name: true, code: true } }),
  ]);
  const by = <T extends { id: string }>(xs: T[]) => new Map(xs.map((x) => [x.id, x]));
  const T = by(teachers), C = by(classes), S = by(sections), J = by(subjects);
  const now = new Date();
  return items.map((lc) => ({
    id: lc.id,
    title: lc.title,
    description: lc.description,
    startAt: lc.startAt,
    endAt: lc.endAt,
    provider: lc.provider,
    status: effectiveStatus(lc, now),
    storedStatus: lc.status,
    seriesId: lc.seriesId,
    recordingUrl: lc.recordingUrl,
    cancelReason: lc.cancelReason,
    startedAt: lc.startedAt,
    endedAt: lc.endedAt,
    classId: lc.classId,
    sectionId: lc.sectionId,
    subjectId: lc.subjectId,
    teacherId: lc.teacherId,
    teacher: { id: lc.teacherId, name: fullName(T.get(lc.teacherId)) },
    class: C.get(lc.classId) ?? null,
    section: S.get(lc.sectionId) ?? null,
    subject: J.get(lc.subjectId) ?? null,
    joinOpensAt: new Date(lc.startAt.getTime() - liveConfig().joinEarlyMinutes * MIN),
    /** When the teacher can start (and staff can observe): clients hide "Start class" until then. */
    startOpensAt: new Date(lc.startAt.getTime() - liveConfig().teacherEarlyMinutes * MIN),
    ...(extras?.has(lc.id) ? (extras.get(lc.id) as object) : {}),
  }));
}

async function notifySection(lc: { tenantId: string; classId: string; sectionId: string; id: string; teacherId: string }, template: TemplateRef, extraData: Record<string, unknown> = {}, includeTeacher = false) {
  const students = await getSectionStudentIds(lc.tenantId, lc.classId, lc.sectionId);
  const parents = await getParentUserIds(lc.tenantId, students);
  return academicNotify({
    tenantId: lc.tenantId,
    userIds: [...students, ...parents, ...(includeTeacher ? [lc.teacherId] : [])],
    template,
    type: "TIMETABLE_CHANGE",
    priority: "HIGH",
    data: { kind: "live_class", liveClassId: lc.id, ...extraData },
  });
}

// ── Create ──

export async function createLiveClass(actor: Actor, input: CreateLiveClassInput) {
  if (actor.role !== "TEACHER") throw ApiError.forbidden("Only teachers can schedule live classes", "RBAC_FORBIDDEN");
  await assertClassSection(actor.tenantId, input.classId, input.sectionId);
  const subject = await assertSubject(actor.tenantId, input.subjectId);
  await assertTeaches(actor, input.classId, input.sectionId, input.subjectId);

  const provider = input.provider ?? (input.externalUrl ? "EXTERNAL" : "JITSI");
  if (provider === "EXTERNAL" && !isSafeMeetingUrl(input.externalUrl)) throw ApiError.badRequest("An external meeting needs an https link", "INVALID_MEETING_URL");

  const startAt = parseInstant(input.startAt, "startAt");
  const endAt = parseInstant(input.endAt, "endAt");
  checkTimes(startAt, endAt);
  const weeks = Math.max(1, Math.min(26, input.repeatWeeks ?? 1));
  const slots = Array.from({ length: weeks }, (_, i) => ({ startAt: new Date(startAt.getTime() + i * 7 * DAY), endAt: new Date(endAt.getTime() + i * 7 * DAY) }));
  await assertNoClash(actor.tenantId, actor.userId, input.sectionId, slots);

  const seriesId = weeks > 1 ? newRoomName("series-") : null;
  const rows = await prisma.$transaction(
    slots.map((s) =>
      prisma.liveClass.create({
        data: {
          tenantId: actor.tenantId,
          teacherId: actor.userId,
          classId: input.classId,
          sectionId: input.sectionId,
          subjectId: input.subjectId,
          title: input.title,
          description: input.description ?? null,
          startAt: s.startAt,
          endAt: s.endAt,
          provider,
          roomName: provider === "JITSI" ? newRoomName() : null,
          externalUrl: provider === "EXTERNAL" ? input.externalUrl! : null,
          seriesId,
        },
      })
    )
  );
  const first = rows[0];
  const notified = await notifySection(first, tpl("liveClass.scheduled", { subject: subject.name, title: input.title, startAt: first.startAt, weeks }), { seriesId });
  const [view] = await decorate(actor.tenantId, [first]);
  return { ...view, occurrences: rows.length, occurrenceIds: rows.map((r) => r.id), notified };
}

// ── Read ──

export async function listLiveClasses(actor: Actor, q: ListQuery) {
  const { page, limit, skip } = pageParams(q, 20);
  const and: Prisma.LiveClassWhereInput[] = [];
  const now = new Date();
  const childrenBySection = new Map<string, string[]>();

  if (actor.role === "STUDENT") {
    const st = await prisma.student.findFirst({ where: { userId: actor.userId, tenantId: actor.tenantId, isDeleted: false }, select: { sectionId: true } });
    if (!st) return { items: [], total: 0, page, limit };
    and.push({ sectionId: st.sectionId });
  } else if (actor.role === "PARENT") {
    let children = await getParentChildIds(actor.tenantId, actor.userId);
    if (q.studentId) {
      if (!children.includes(q.studentId)) throw ApiError.forbidden("You can only view your own children's classes", "NOT_OWNER");
      children = [q.studentId];
    }
    const kids = await prisma.student.findMany({ where: { tenantId: actor.tenantId, userId: { in: children }, isDeleted: false }, select: { userId: true, sectionId: true } });
    if (kids.length === 0) return { items: [], total: 0, page, limit };
    for (const k of kids) childrenBySection.set(k.sectionId, [...(childrenBySection.get(k.sectionId) ?? []), k.userId]);
    and.push({ sectionId: { in: [...childrenBySection.keys()] } });
  } else if (actor.role === "TEACHER") {
    const sections = await getTeacherSections(actor.tenantId, actor.userId);
    and.push({ OR: [{ teacherId: actor.userId }, { sectionId: { in: [...new Set(sections.map((s) => s.sectionId))] } }] });
  }
  if (q.studentId && actor.role !== "PARENT" && actor.role !== "STUDENT") {
    const st = await prisma.student.findFirst({ where: { userId: q.studentId, tenantId: actor.tenantId }, select: { sectionId: true } });
    if (!st) throw ApiError.notFound("Student not found", "STUDENT_NOT_FOUND");
    and.push({ sectionId: st.sectionId });
  }
  if (q.teacherId) and.push({ teacherId: q.teacherId });
  if (q.classId) and.push({ classId: q.classId });
  if (q.sectionId) and.push({ sectionId: q.sectionId });
  if (q.subjectId) and.push({ subjectId: q.subjectId });
  if (q.status) and.push({ status: q.status });
  if (q.from) and.push({ startAt: { gte: parseInstant(q.from, "from") } });
  if (q.to) and.push({ startAt: { lte: parseInstant(q.to, "to") } });

  let order: Prisma.SortOrder = "asc";
  switch (q.when ?? "upcoming") {
    case "upcoming":
      and.push({ endAt: { gt: now }, status: { in: ["SCHEDULED", "LIVE"] } });
      break;
    case "past":
      and.push({ OR: [{ endAt: { lte: now } }, { status: { in: ["ENDED", "CANCELLED"] } }] });
      order = "desc";
      break;
    case "today":
      and.push({ startAt: { gte: schoolDayBounds().start, lt: schoolDayBounds().end } });
      break;
    default:
      order = "desc";
  }

  const where: Prisma.LiveClassWhereInput = { tenantId: actor.tenantId, AND: and };
  const [rows, total] = await Promise.all([
    prisma.liveClass.findMany({ where, orderBy: { startAt: order }, skip, take: limit }),
    prisma.liveClass.count({ where }),
  ]);

  // Students / parents: own attendance per class
  const extras = new Map<string, unknown>();
  if ((actor.role === "STUDENT" || actor.role === "PARENT") && rows.length) {
    const studentIds = actor.role === "STUDENT" ? [actor.userId] : [...childrenBySection.values()].flat();
    const att = await prisma.liveClassAttendance.findMany({ where: { tenantId: actor.tenantId, liveClassId: { in: rows.map((r) => r.id) }, studentId: { in: studentIds } } });
    const kidNames = actor.role === "PARENT" ? await prisma.user.findMany({ where: { tenantId: actor.tenantId, id: { in: studentIds } }, select: { id: true, firstName: true, lastName: true } }) : [];
    for (const r of rows) {
      const forIds = actor.role === "STUDENT" ? [actor.userId] : childrenBySection.get(r.sectionId) ?? [];
      extras.set(r.id, {
        forStudents: actor.role === "PARENT" ? forIds.map((id) => ({ id, name: fullName(kidNames.find((k) => k.id === id)) })) : undefined,
        myAttendance: forIds.map((id) => {
          const a = att.find((x) => x.liveClassId === r.id && x.studentId === id);
          return { studentId: id, status: a?.status ?? (effectiveStatus(r) === "ENDED" ? "ABSENT" : null), firstJoinedAt: a?.firstJoinedAt ?? null };
        }),
      });
    }
  }
  return { items: await decorate(actor.tenantId, rows, extras), total, page, limit };
}

export async function getLiveClass(actor: Actor, id: string) {
  const lc = await loadLiveClass(actor, id);
  const forIds = await assertCanView(actor, lc);
  const [view] = await decorate(actor.tenantId, [lc]);
  const extra: Record<string, unknown> = {};
  if (forIds.length) {
    const att = await prisma.liveClassAttendance.findMany({ where: { tenantId: actor.tenantId, liveClassId: lc.id, studentId: { in: forIds } } });
    const names = await prisma.user.findMany({ where: { tenantId: actor.tenantId, id: { in: forIds } }, select: { id: true, firstName: true, lastName: true } });
    extra.myAttendance = forIds.map((sid) => {
      const a = att.find((x) => x.studentId === sid);
      return { studentId: sid, name: fullName(names.find((n) => n.id === sid)), status: a?.status ?? (view.status === "ENDED" ? "ABSENT" : null), firstJoinedAt: a?.firstJoinedAt ?? null };
    });
  }
  if (lc.seriesId) {
    extra.seriesCount = await prisma.liveClass.count({ where: { tenantId: actor.tenantId, seriesId: lc.seriesId, status: { not: "CANCELLED" } } });
  }
  extra.canManage = isStaff(actor) || (actor.role === "TEACHER" && lc.teacherId === actor.userId);
  return { ...view, ...extra };
}

// ── Update / cancel / end ──

async function seriesTargets(actor: Actor, lc: LiveClass, applyToSeries?: boolean): Promise<LiveClass[]> {
  if (!applyToSeries || !lc.seriesId) return [lc];
  return prisma.liveClass.findMany({
    where: { tenantId: actor.tenantId, seriesId: lc.seriesId, status: { in: ["SCHEDULED"] }, startAt: { gte: lc.startAt } },
    orderBy: { startAt: "asc" },
  });
}

export async function updateLiveClass(actor: Actor, id: string, input: UpdateLiveClassInput) {
  const lc = await loadLiveClass(actor, id);
  assertCanManage(actor, lc);
  if (lc.status === "CANCELLED") throw ApiError.conflict("This live class was cancelled", "LIVE_CLASS_CANCELLED");

  const ended = effectiveStatus(lc) === "ENDED";
  const timeChange = input.startAt !== undefined || input.endAt !== undefined;
  if (ended && (timeChange || input.provider !== undefined || input.externalUrl !== undefined)) {
    throw ApiError.conflict("This live class is over; only the title, description and recording link can change", "LIVE_CLASS_ENDED");
  }
  if (input.recordingUrl && !isSafeMeetingUrl(input.recordingUrl)) throw ApiError.badRequest("Recording link must be an https link", "INVALID_RECORDING_URL");

  const provider = input.provider ?? lc.provider;
  const externalUrl = input.externalUrl !== undefined ? input.externalUrl : lc.externalUrl;
  if (provider === "EXTERNAL" && !isSafeMeetingUrl(externalUrl)) throw ApiError.badRequest("An external meeting needs an https link", "INVALID_MEETING_URL");

  const targets = await seriesTargets(actor, lc, input.applyToSeries);
  if (!targets.some((t) => t.id === lc.id)) targets.unshift(lc);
  const shiftStart = input.startAt ? parseInstant(input.startAt, "startAt").getTime() - lc.startAt.getTime() : 0;
  const newEndBase = input.endAt ? parseInstant(input.endAt, "endAt") : null;
  const planned = targets.map((t) => {
    const startAt = new Date(t.startAt.getTime() + shiftStart);
    const endAt = newEndBase ? new Date(newEndBase.getTime() + (t.startAt.getTime() - lc.startAt.getTime())) : new Date(t.endAt.getTime() + shiftStart);
    return { t, startAt, endAt };
  });
  if (timeChange) {
    for (const p of planned) checkTimes(p.startAt, p.endAt);
    await assertNoClash(actor.tenantId, lc.teacherId, lc.sectionId, planned, planned.map((p) => p.t.id));
  }

  await prisma.$transaction(
    planned.map((p) =>
      prisma.liveClass.update({
        where: { id: p.t.id },
        data: {
          title: input.title,
          description: input.description,
          recordingUrl: p.t.id === lc.id ? input.recordingUrl : undefined,
          ...(timeChange ? { startAt: p.startAt, endAt: p.endAt, reminderSentAt: null } : {}),
          ...(input.provider !== undefined || input.externalUrl !== undefined
            ? { provider, externalUrl: provider === "EXTERNAL" ? externalUrl : null, roomName: provider === "JITSI" ? p.t.roomName ?? newRoomName() : null }
            : {}),
        },
      })
    )
  );
  const updated = await loadLiveClass(actor, id);
  const subject = await prisma.subject.findFirst({ where: { id: lc.subjectId, tenantId: actor.tenantId }, select: { name: true } });
  if (timeChange) {
    await notifySection(updated, tpl("liveClass.timeChanged", { subject: subject?.name ?? "", title: updated.title, startAt: updated.startAt, more: Math.max(0, planned.length - 1) }));
  } else if (input.recordingUrl && input.recordingUrl !== lc.recordingUrl) {
    await notifySection(updated, tpl("liveClass.recording", { subject: subject?.name ?? "", title: updated.title }));
  }
  return { ...(await getLiveClass(actor, id)), updatedCount: planned.length };
}

export async function cancelLiveClass(actor: Actor, id: string, input: { reason?: string | null; applyToSeries?: boolean }) {
  const lc = await loadLiveClass(actor, id);
  assertCanManage(actor, lc);
  if (lc.status === "CANCELLED") throw ApiError.conflict("Already cancelled", "LIVE_CLASS_CANCELLED");
  if (effectiveStatus(lc) === "ENDED") throw ApiError.conflict("This live class is already over", "LIVE_CLASS_ENDED");
  const targets = await seriesTargets(actor, lc, input.applyToSeries);
  const ids = [...new Set([lc.id, ...targets.map((t) => t.id)])];
  const res = await prisma.liveClass.updateMany({ where: { tenantId: actor.tenantId, id: { in: ids } }, data: { status: "CANCELLED", cancelReason: input.reason ?? null } });
  const subject = await prisma.subject.findFirst({ where: { id: lc.subjectId, tenantId: actor.tenantId }, select: { name: true } });
  await notifySection(lc, tpl("liveClass.cancelled", { subject: subject?.name ?? "", title: lc.title, startAt: lc.startAt, more: Math.max(0, ids.length - 1), reason: input.reason ?? null }));
  return { cancelled: res.count, ids };
}

export async function endLiveClass(actor: Actor, id: string) {
  const lc = await loadLiveClass(actor, id);
  assertCanManage(actor, lc);
  if (lc.status === "CANCELLED") throw ApiError.conflict("This live class was cancelled", "LIVE_CLASS_CANCELLED");
  if (lc.status === "ENDED") throw ApiError.conflict("Already ended", "LIVE_CLASS_ENDED");
  if (Date.now() < lc.startAt.getTime() - liveConfig().teacherEarlyMinutes * MIN) throw ApiError.conflict("This live class has not started yet", "LIVE_CLASS_NOT_OPEN");
  const now = new Date();
  await prisma.liveClass.update({ where: { id: lc.id }, data: { status: "ENDED", endedAt: now, startedAt: lc.startedAt ?? now } });
  return getLiveClass(actor, id);
}

// ── Join ──

export async function joinLiveClass(actor: Actor, id: string, input: { studentId?: string }): Promise<JoinInfo & { liveClassId: string; startAt: Date; endAt: Date; attendance?: { studentId: string; status: LiveAttendanceStatus } }> {
  const lc = await loadLiveClass(actor, id);
  const cfg = liveConfig();
  const now = Date.now();
  if (lc.status === "CANCELLED") throw ApiError.conflict("This live class was cancelled", "LIVE_CLASS_CANCELLED");

  const me = await prisma.user.findFirst({ where: { id: actor.userId, tenantId: actor.tenantId }, select: { firstName: true, lastName: true } });
  let name = fullName(me) || "Guest";
  let moderator = false;
  let creditStudentId: string | null = null;
  let early = cfg.joinEarlyMinutes;
  let lateGrace = 0;

  if (actor.role === "TEACHER") {
    if (lc.teacherId !== actor.userId) throw ApiError.forbidden("Only the teacher of this class can join as teacher", "NOT_OWNER");
    moderator = true;
    early = cfg.teacherEarlyMinutes;
    lateGrace = 30;
  } else if (actor.role === "STUDENT") {
    await assertCanView(actor, lc);
    creditStudentId = actor.userId;
  } else if (actor.role === "PARENT") {
    const kids = await assertCanView(actor, lc);
    if (input.studentId && !kids.includes(input.studentId)) throw ApiError.forbidden("This live class is not for that child", "NOT_OWNER");
    if (!input.studentId && kids.length > 1) throw ApiError.badRequest("Choose which child is joining (studentId)", "STUDENT_REQUIRED");
    creditStudentId = input.studentId ?? kids[0];
    const kid = await prisma.user.findFirst({ where: { id: creditStudentId, tenantId: actor.tenantId }, select: { firstName: true, lastName: true } });
    name = fullName(kid) || name;
  } else {
    // Principal / admin observe (not moderators, not counted).
    name = `${name} (Observer)`;
    early = cfg.teacherEarlyMinutes;
  }

  if (lc.status === "ENDED") throw ApiError.conflict("This live class has ended", "LIVE_CLASS_ENDED");
  const opensAt = lc.startAt.getTime() - early * MIN;
  if (now < opensAt) throw new ApiError(`You can join from ${formatSchoolDateTime(new Date(opensAt))}`, 409, true, "LIVE_CLASS_NOT_OPEN", { opensAt: new Date(opensAt).toISOString() });
  if (now > lc.endAt.getTime() + lateGrace * MIN) throw ApiError.conflict("This live class is over", "LIVE_CLASS_ENDED");

  if (actor.role === "TEACHER" && lc.status === "SCHEDULED") {
    await prisma.liveClass.update({ where: { id: lc.id }, data: { status: "LIVE", startedAt: lc.startedAt ?? new Date() } });
  }

  let attendance: { studentId: string; status: LiveAttendanceStatus } | undefined;
  if (creditStudentId) {
    const late = now > lc.startAt.getTime() + cfg.lateAfterMinutes * MIN;
    const joinedAt = new Date();
    const existing = await prisma.liveClassAttendance.findFirst({ where: { tenantId: actor.tenantId, liveClassId: lc.id, studentId: creditStudentId } });
    const row = existing
      ? await prisma.liveClassAttendance.update({
          where: { id: existing.id },
          data: {
            lastJoinedAt: joinedAt,
            joinCount: { increment: 1 },
            firstJoinedAt: existing.firstJoinedAt ?? joinedAt,
            // a joined student marked ABSENT automatically becomes present; teacher's manual marks stay
            ...(existing.source === "AUTO" && existing.status === "ABSENT" ? { status: late ? "LATE" : "PRESENT" } : {}),
          },
        })
      : await prisma.liveClassAttendance
          .create({
            data: { tenantId: actor.tenantId, liveClassId: lc.id, studentId: creditStudentId, status: late ? "LATE" : "PRESENT", source: "AUTO", firstJoinedAt: joinedAt, lastJoinedAt: joinedAt, joinCount: 1, joinedVia: actor.role },
          })
          .catch(async (e) => {
            if (e?.code !== "P2002") throw e;
            return prisma.liveClassAttendance.update({ where: { liveClassId_studentId: { liveClassId: lc.id, studentId: creditStudentId! } }, data: { lastJoinedAt: joinedAt, joinCount: { increment: 1 } } });
          });
    attendance = { studentId: row.studentId, status: row.status };
  }

  const join = buildJoin(
    { provider: lc.provider, roomName: lc.roomName, externalUrl: lc.externalUrl },
    { id: actor.userId, name, moderator, muted: !moderator },
    new Date(lc.endAt.getTime() + 60 * MIN)
  );
  return { ...join, liveClassId: lc.id, startAt: lc.startAt, endAt: lc.endAt, attendance };
}

// ── Attendance ──

async function assertCanSeeAttendance(actor: Actor, lc: LiveClass) {
  if (isStaff(actor)) return;
  if (actor.role === "TEACHER") {
    if (lc.teacherId === actor.userId) return;
    const sections = await getTeacherSections(actor.tenantId, actor.userId);
    if (sections.some((s) => s.isClassTeacher && s.sectionId === lc.sectionId)) return;
  }
  throw ApiError.forbidden("Only the teacher of this class (or school management) can see the attendance", "NOT_OWNER");
}

export async function getAttendance(actor: Actor, id: string) {
  const lc = await loadLiveClass(actor, id);
  await assertCanSeeAttendance(actor, lc);
  const students = await prisma.student.findMany({
    where: { tenantId: actor.tenantId, classId: lc.classId, sectionId: lc.sectionId, isDeleted: false, status: "ACTIVE" },
    select: { userId: true, rollNumber: true, user: { select: { firstName: true, lastName: true } } },
    orderBy: { rollNumber: "asc" },
  });
  const rows = await prisma.liveClassAttendance.findMany({ where: { tenantId: actor.tenantId, liveClassId: lc.id } });
  const status = effectiveStatus(lc);
  const list = students.map((s) => {
    const r = rows.find((x) => x.studentId === s.userId);
    return {
      studentId: s.userId,
      name: fullName(s.user),
      rollNumber: s.rollNumber,
      status: r?.status ?? (status === "ENDED" ? "ABSENT" : null),
      source: r?.source ?? null,
      firstJoinedAt: r?.firstJoinedAt ?? null,
      lastJoinedAt: r?.lastJoinedAt ?? null,
      joinCount: r?.joinCount ?? 0,
      joinedVia: r?.joinedVia ?? null,
    };
  });
  const count = (st: string) => list.filter((x) => x.status === st).length;
  const [view] = await decorate(actor.tenantId, [lc]);
  return {
    liveClass: view,
    students: list,
    summary: { total: list.length, present: count("PRESENT"), late: count("LATE"), absent: count("ABSENT"), excused: count("EXCUSED"), notJoined: list.filter((x) => !x.status).length },
  };
}

export async function markAttendance(actor: Actor, id: string, entries: Array<{ studentId: string; status: LiveAttendanceStatus }>) {
  const lc = await loadLiveClass(actor, id);
  assertCanManage(actor, lc);
  if (lc.status === "CANCELLED") throw ApiError.conflict("This live class was cancelled", "LIVE_CLASS_CANCELLED");
  if (Date.now() < lc.startAt.getTime() - liveConfig().teacherEarlyMinutes * MIN) throw ApiError.conflict("Attendance can be marked once the class starts", "LIVE_CLASS_NOT_OPEN");
  const allowed = new Set(await getSectionStudentIds(actor.tenantId, lc.classId, lc.sectionId));
  const bad = entries.filter((e) => !allowed.has(e.studentId)).map((e) => e.studentId);
  if (bad.length) throw ApiError.badRequest("Some students are not in this class", "STUDENT_NOT_IN_CLASS", { studentIds: bad });
  await prisma.$transaction(
    entries.map((e) =>
      prisma.liveClassAttendance.upsert({
        where: { liveClassId_studentId: { liveClassId: lc.id, studentId: e.studentId } },
        create: { tenantId: actor.tenantId, liveClassId: lc.id, studentId: e.studentId, status: e.status, source: "MANUAL", markedBy: actor.userId },
        update: { status: e.status, source: "MANUAL", markedBy: actor.userId },
      })
    )
  );
  return getAttendance(actor, id);
}

// ── Principal / admin overview ──

export async function overview(actor: Actor, q: { from?: string; to?: string }) {
  if (!isStaff(actor)) throw ApiError.forbidden("School management only", "RBAC_FORBIDDEN");
  const now = new Date();
  const from = q.from ? parseInstant(q.from, "from") : new Date(now.getTime() - 30 * DAY);
  // Everything still to come counts (weekly series run for months): with a 14-day window the
  // cards said "Upcoming 1 · Cancelled 1" while the lists under them showed more.
  const to = q.to ? parseInstant(q.to, "to") : new Date(now.getTime() + 366 * DAY);
  const rows = await prisma.liveClass.findMany({ where: { tenantId: actor.tenantId, startAt: { gte: from, lte: to } }, orderBy: { startAt: "asc" } });
  const statuses = rows.map((r) => ({ r, s: effectiveStatus(r, now) }));
  const endedIds = statuses.filter((x) => x.s === "ENDED").map((x) => x.r.id);
  const att = endedIds.length
    ? await prisma.liveClassAttendance.groupBy({ by: ["liveClassId", "status"], where: { tenantId: actor.tenantId, liveClassId: { in: endedIds } }, _count: { _all: true } })
    : [];
  const sectionSizes = new Map<string, number>();
  const sectionIds = [...new Set(rows.map((r) => r.sectionId))];
  if (sectionIds.length) {
    const counts = await prisma.student.groupBy({ by: ["sectionId"], where: { tenantId: actor.tenantId, sectionId: { in: sectionIds }, isDeleted: false, status: "ACTIVE" }, _count: { _all: true } });
    for (const c of counts) sectionSizes.set(c.sectionId, c._count._all);
  }
  const attended = (lcId: string) => att.filter((a) => a.liveClassId === lcId && (a.status === "PRESENT" || a.status === "LATE")).reduce((n, a) => n + a._count._all, 0);

  // Per teacher
  const byTeacher = new Map<string, { teacherId: string; scheduled: number; held: number; cancelled: number; attendanceSum: number; attendanceN: number }>();
  for (const { r, s } of statuses) {
    const t = byTeacher.get(r.teacherId) ?? { teacherId: r.teacherId, scheduled: 0, held: 0, cancelled: 0, attendanceSum: 0, attendanceN: 0 };
    t.scheduled++;
    if (s === "CANCELLED") t.cancelled++;
    if (s === "ENDED") {
      t.held++;
      const size = sectionSizes.get(r.sectionId) ?? 0;
      if (size > 0) {
        t.attendanceSum += attended(r.id) / size;
        t.attendanceN++;
      }
    }
    byTeacher.set(r.teacherId, t);
  }
  const teacherNames = await prisma.user.findMany({ where: { tenantId: actor.tenantId, id: { in: [...byTeacher.keys()] } }, select: { id: true, firstName: true, lastName: true } });
  const totalHeld = statuses.filter((x) => x.s === "ENDED");
  const rates = totalHeld.map(({ r }) => ((sectionSizes.get(r.sectionId) ?? 0) > 0 ? attended(r.id) / (sectionSizes.get(r.sectionId) ?? 1) : null)).filter((x): x is number => x !== null);
  const upcoming = statuses.filter((x) => x.s === "SCHEDULED" || x.s === "LIVE").slice(0, 15).map((x) => x.r);
  return {
    range: { from, to },
    totals: {
      total: rows.length,
      liveNow: statuses.filter((x) => x.s === "LIVE").length,
      upcoming: statuses.filter((x) => x.s === "SCHEDULED").length,
      held: totalHeld.length,
      cancelled: statuses.filter((x) => x.s === "CANCELLED").length,
      averageAttendancePercent: rates.length ? Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 1000) / 10 : null,
    },
    teachers: [...byTeacher.values()].map((t) => ({
      teacherId: t.teacherId,
      name: fullName(teacherNames.find((n) => n.id === t.teacherId)),
      scheduled: t.scheduled,
      held: t.held,
      cancelled: t.cancelled,
      averageAttendancePercent: t.attendanceN ? Math.round((t.attendanceSum / t.attendanceN) * 1000) / 10 : null,
    })),
    upcoming: await decorate(actor.tenantId, upcoming),
  };
}

// ── Cron: reminders + housekeeping ──

/**
 * Remind students, parents and the teacher LIVE_CLASS_REMINDER_MINUTES before a live class
 * (once per class), and close classes that ended more than an hour ago. Safe to run every minute.
 */
export async function sendLiveClassReminders(now: Date = new Date()): Promise<{ reminded: number; notifications: number; closed: number }> {
  const { reminderMinutes } = liveConfig();
  const due = await prisma.liveClass.findMany({
    where: { status: "SCHEDULED", reminderSentAt: null, startAt: { gt: new Date(now.getTime() - 2 * MIN), lte: new Date(now.getTime() + reminderMinutes * MIN) } },
    take: 500,
  });
  let notifications = 0;
  for (const lc of due) {
    // claim it first so two instances never both send (updateMany is atomic per row)
    const claimed = await prisma.liveClass.updateMany({ where: { id: lc.id, tenantId: lc.tenantId, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (claimed.count === 0) continue;
    const subject = await prisma.subject.findFirst({ where: { id: lc.subjectId, tenantId: lc.tenantId }, select: { name: true } });
    const mins = Math.max(1, Math.round((lc.startAt.getTime() - now.getTime()) / MIN));
    notifications += await notifySection(lc, tpl("liveClass.reminder", { minutes: mins, subject: subject?.name ?? lc.title, title: lc.title, startAt: lc.startAt }), { reminder: true }, true);
  }
  const closed = await prisma.liveClass.updateMany({
    where: { tenantId: { not: "" }, status: { in: ["SCHEDULED", "LIVE"] }, endAt: { lt: new Date(now.getTime() - 60 * MIN) } },
    data: { status: "ENDED" },
  });
  return { reminded: due.length, notifications, closed: closed.count };
}
