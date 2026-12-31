// ═══════════════════════════════════════════════
// Parent-teacher meetings (free feature).
//
//  - Teachers publish their own availability slots; principal/admin can create a school-wide
//    PTM day that generates slots for every (or chosen) teacher in one go.
//  - A parent books one slot per child with a teacher of that child; at most one active
//    booking per child + teacher + PTM event, one booking per slot. Both rules are enforced by
//    unique keys in the database, so two parents clicking at the same moment cannot both win.
//  - Parents can cancel / reschedule until `cancelCutoffHours` before the meeting
//    (event setting, default PTM_CANCEL_CUTOFF_HOURS = 6). Teachers and management can cancel any time
//    before it starts (the parent is told).
//  - Reminders: a day before (bookings made more than a day ahead) and an hour before
//    (cron: sendPtmReminders). Online meetings get a Jitsi room; the join link is handed out
//    only to the parent and the teacher around the meeting time.
//  - After the meeting the teacher marks it completed / no-show and may leave notes,
//    optionally visible to the parent.
// ═══════════════════════════════════════════════

import { Prisma, PtmBooking, PtmEvent, PtmSlot } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { Actor, fullName, getParentChildIds, getTeacherSections, isStaff, pageParams, teachesSection } from "../academic-common/access";
import { academicNotify } from "../academic-common/notify";
import { tpl } from "../../i18n/notificationTemplates";
import { dateFromKey, keyOf, schoolDateKey, schoolDayStart } from "../academic-common/dates";
import { getUserIdsByRoles } from "../../services/notification.service";
import { buildJoin, formatSchoolDateTime, intEnv, isSafeMeetingUrl, JoinInfo, newRoomName } from "../live-class/meeting";

const MIN = 60000;
const HOUR = 3600000;
const DAY = 86400000;

export const ptmConfig = () => ({
  cancelCutoffHours: intEnv("PTM_CANCEL_CUTOFF_HOURS", 6, 0, 168),
  bookingCloseMinutes: intEnv("PTM_BOOKING_CLOSE_MINUTES", 30, 0, 1440),
  joinEarlyMinutes: intEnv("PTM_JOIN_EARLY_MINUTES", 10, 0, 120),
});

// ── Time helpers ──

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
function minutesOf(hhmm: string): number {
  const m = TIME_RE.exec(hhmm);
  if (!m) throw ApiError.badRequest(`Invalid time '${hhmm}', expected HH:mm`, "INVALID_TIME");
  return Number(m[1]) * 60 + Number(m[2]);
}
/** Instant of HH:mm on a school calendar day. */
export function schoolInstant(dateKey: string, hhmm: string): Date {
  return new Date(schoolDayStart(dateKey).getTime() + minutesOf(hhmm) * MIN);
}

const overlaps = (a: { startAt: Date; endAt: Date }, b: { startAt: Date; endAt: Date }) => a.startAt < b.endAt && b.startAt < a.endAt;

// ── Lookups ──

async function teacherNames(tenantId: string, ids: string[]) {
  const users = await prisma.user.findMany({ where: { tenantId, id: { in: [...new Set(ids)] } }, select: { id: true, firstName: true, lastName: true } });
  return new Map(users.map((u) => [u.id, fullName(u)]));
}

async function loadEvent(actor: Actor, id: string) {
  const ev = await prisma.ptmEvent.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!ev) throw ApiError.notFound("PTM not found", "PTM_EVENT_NOT_FOUND");
  return ev;
}

async function loadSlot(actor: Actor, id: string) {
  const slot = await prisma.ptmSlot.findFirst({ where: { id, tenantId: actor.tenantId }, include: { event: true } });
  if (!slot) throw ApiError.notFound("Slot not found", "PTM_SLOT_NOT_FOUND");
  return slot;
}

async function loadBooking(actor: Actor, id: string) {
  const b = await prisma.ptmBooking.findFirst({ where: { id, tenantId: actor.tenantId }, include: { slot: true, event: true } });
  if (!b) throw ApiError.notFound("Booking not found", "PTM_BOOKING_NOT_FOUND");
  return b;
}

/** Teachers who teach a student (class teacher of the section + subject teachers), with subjects. */
export async function teachersOfStudent(tenantId: string, studentId: string) {
  const st = await prisma.student.findFirst({ where: { userId: studentId, tenantId, isDeleted: false }, select: { classId: true, sectionId: true } });
  if (!st) throw ApiError.notFound("Student not found", "STUDENT_NOT_FOUND");
  const [classTeachers, subjectRows] = await Promise.all([
    prisma.teacher.findMany({
      where: { tenantId, isDeleted: false, assignedClassId: st.classId, OR: [{ assignedSectionId: st.sectionId }, { assignedSectionId: null }] },
      select: { userId: true },
    }),
    prisma.teacherSubject.findMany({
      where: { tenantId, classId: st.classId, sectionId: st.sectionId, isActive: true, isDeleted: false },
      select: { teacherId: true, subject: { select: { id: true, name: true } } },
    }),
  ]);
  const map = new Map<string, { teacherId: string; isClassTeacher: boolean; subjects: Array<{ id: string; name: string }> }>();
  for (const t of classTeachers) map.set(t.userId, { teacherId: t.userId, isClassTeacher: true, subjects: [] });
  for (const r of subjectRows) {
    const e = map.get(r.teacherId) ?? { teacherId: r.teacherId, isClassTeacher: false, subjects: [] };
    if (!e.subjects.some((s) => s.id === r.subject.id)) e.subjects.push(r.subject);
    map.set(r.teacherId, e);
  }
  return { student: st, teachers: [...map.values()] };
}

async function assertParentOf(actor: Actor, studentId: string) {
  const kids = await getParentChildIds(actor.tenantId, actor.userId);
  if (!kids.includes(studentId)) throw ApiError.forbidden("You can only book meetings for your own children", "NOT_OWNER");
}

const slotView = <E extends Record<string, unknown>>(s: PtmSlot & { event?: PtmEvent | null }, names: Map<string, string>, extra: E) => ({
  id: s.id,
  eventId: s.eventId,
  eventTitle: s.event?.title ?? null,
  teacherId: s.teacherId,
  teacherName: names.get(s.teacherId) ?? "",
  startAt: s.startAt,
  endAt: s.endAt,
  durationMinutes: Math.round((s.endAt.getTime() - s.startAt.getTime()) / MIN),
  mode: s.mode,
  location: s.location,
  hasExternalLink: !!s.externalUrl,
  status: s.status,
  ...extra,
});

// ── PTM days (events) ──

export interface CreateEventInput {
  title: string;
  description?: string | null;
  date: string;
  startTime: string;
  endTime: string;
  slotMinutes: number;
  breakMinutes?: number;
  mode?: "IN_PERSON" | "ONLINE";
  location?: string | null;
  teacherIds?: string[];
  cancelCutoffHours?: number;
  notify?: boolean;
}

export async function createEvent(actor: Actor, input: CreateEventInput) {
  if (!isStaff(actor)) throw ApiError.forbidden("Only the principal or administration can create a PTM day", "RBAC_FORBIDDEN");
  const date = dateFromKey(input.date);
  if (input.date < schoolDateKey()) throw ApiError.badRequest("The PTM date is in the past", "DATE_IN_PAST");
  if (date.getTime() > Date.now() + 366 * DAY) throw ApiError.badRequest("The PTM date is too far ahead", "DATE_TOO_FAR");
  const first = schoolInstant(input.date, input.startTime);
  const last = schoolInstant(input.date, input.endTime);
  if (last <= first) throw ApiError.badRequest("End time must be after start time", "INVALID_TIME_RANGE");
  const step = (input.slotMinutes + (input.breakMinutes ?? 0)) * MIN;
  const times: Array<{ startAt: Date; endAt: Date }> = [];
  for (let t = first.getTime(); t + input.slotMinutes * MIN <= last.getTime() && times.length < 96; t += step) {
    times.push({ startAt: new Date(t), endAt: new Date(t + input.slotMinutes * MIN) });
  }
  if (times.length === 0) throw ApiError.badRequest("No slot fits between the start and end time", "NO_SLOTS");

  let teacherIds = input.teacherIds?.length ? [...new Set(input.teacherIds)] : null;
  const teachers = await prisma.teacher.findMany({
    where: { tenantId: actor.tenantId, isDeleted: false, status: "ACTIVE", user: { isActive: true }, ...(teacherIds ? { userId: { in: teacherIds } } : {}) },
    select: { userId: true },
  });
  if (teacherIds && teachers.length !== teacherIds.length) throw ApiError.badRequest("Some teachers were not found in this school", "TEACHER_NOT_FOUND");
  teacherIds = teachers.map((t) => t.userId);
  if (teacherIds.length === 0) throw ApiError.badRequest("No active teachers to create slots for", "NO_TEACHERS");
  if (teacherIds.length * times.length > 5000) throw ApiError.badRequest("Too many slots in one PTM day (max 5000)", "TOO_MANY_SLOTS");

  // Skip a teacher's slot that overlaps one they already published.
  const existing = await prisma.ptmSlot.findMany({
    where: { tenantId: actor.tenantId, teacherId: { in: teacherIds }, status: "OPEN", startAt: { lt: last }, endAt: { gt: first } },
    select: { teacherId: true, startAt: true, endAt: true },
  });
  const mode = input.mode ?? "IN_PERSON";
  const event = await prisma.ptmEvent.create({
    data: {
      tenantId: actor.tenantId,
      title: input.title,
      description: input.description ?? null,
      date,
      scope: "SCHOOL",
      createdBy: actor.userId,
      cancelCutoffHours: input.cancelCutoffHours ?? ptmConfig().cancelCutoffHours,
    },
  });
  const data: Prisma.PtmSlotCreateManyInput[] = [];
  let skipped = 0;
  for (const teacherId of teacherIds) {
    for (const t of times) {
      if (existing.some((e) => e.teacherId === teacherId && overlaps(e, t))) {
        skipped++;
        continue;
      }
      data.push({ tenantId: actor.tenantId, eventId: event.id, teacherId, startAt: t.startAt, endAt: t.endAt, mode, location: input.location ?? null, roomName: mode === "ONLINE" ? newRoomName("AcadivoPTM") : null, createdBy: actor.userId });
    }
  }
  const created = await prisma.ptmSlot.createMany({ data });

  let notified = 0;
  if (input.notify !== false) {
    const recipients = await getUserIdsByRoles(actor.tenantId, ["PARENT", "TEACHER"]);
    notified = await academicNotify({
      tenantId: actor.tenantId,
      userIds: recipients,
      template: tpl("ptm.eventCreated", { title: input.title, firstAt: first, lastAt: last }),
      type: "TIMETABLE_CHANGE",
      data: { kind: "ptm_event", eventId: event.id },
      senderId: actor.userId,
    });
  }
  return { ...(await eventView(actor, event)), slotsCreated: created.count, slotsSkipped: skipped, teachers: teacherIds.length, notified };
}

async function eventView(actor: Actor, ev: PtmEvent) {
  const [slots, booked] = await Promise.all([
    prisma.ptmSlot.count({ where: { tenantId: actor.tenantId, eventId: ev.id, status: "OPEN" } }),
    prisma.ptmBooking.count({ where: { tenantId: actor.tenantId, eventId: ev.id, status: { in: ["BOOKED", "COMPLETED", "NO_SHOW"] } } }),
  ]);
  const range = await prisma.ptmSlot.aggregate({ where: { tenantId: actor.tenantId, eventId: ev.id, status: "OPEN" }, _min: { startAt: true }, _max: { endAt: true } });
  return {
    id: ev.id,
    title: ev.title,
    description: ev.description,
    date: keyOf(ev.date),
    scope: ev.scope,
    status: ev.status,
    cancelCutoffHours: ev.cancelCutoffHours,
    startsAt: range._min.startAt,
    endsAt: range._max.endAt,
    slots,
    booked,
    createdAt: ev.createdAt,
  };
}

export async function listEvents(actor: Actor, q: { when?: "upcoming" | "past" | "all"; page?: number; limit?: number }) {
  const { page, limit, skip } = pageParams(q, 20);
  const today = dateFromKey(schoolDateKey());
  const where: Prisma.PtmEventWhereInput = { tenantId: actor.tenantId };
  const when = q.when ?? "upcoming";
  if (when === "upcoming") Object.assign(where, { date: { gte: today }, status: "ACTIVE" });
  // "Past" is everything that is over: days gone by AND days the school cancelled, whatever their
  // date. A cancelled day that is still ahead used to be in neither list and simply vanished.
  if (when === "past") Object.assign(where, { OR: [{ date: { lt: today } }, { status: "CANCELLED" }] });
  const [rows, total] = await Promise.all([
    prisma.ptmEvent.findMany({ where, orderBy: { date: when === "upcoming" ? "asc" : "desc" }, skip, take: limit }),
    prisma.ptmEvent.count({ where }),
  ]);
  return { items: await Promise.all(rows.map((r) => eventView(actor, r))), total, page, limit };
}

export async function getEvent(actor: Actor, id: string) {
  const ev = await loadEvent(actor, id);
  const view = await eventView(actor, ev);
  if (!isStaff(actor)) return view;
  return { ...view, report: await eventReport(actor, id) };
}

export async function updateEvent(actor: Actor, id: string, input: { title?: string; description?: string | null; cancelCutoffHours?: number }) {
  if (!isStaff(actor)) throw ApiError.forbidden("School management only", "RBAC_FORBIDDEN");
  const ev = await loadEvent(actor, id);
  if (ev.status === "CANCELLED") throw ApiError.conflict("This PTM was cancelled", "PTM_EVENT_CANCELLED");
  const updated = await prisma.ptmEvent.update({ where: { id: ev.id }, data: { title: input.title, description: input.description, cancelCutoffHours: input.cancelCutoffHours } });
  return eventView(actor, updated);
}

export async function cancelEvent(actor: Actor, id: string, reason?: string | null) {
  if (!isStaff(actor)) throw ApiError.forbidden("School management only", "RBAC_FORBIDDEN");
  const ev = await loadEvent(actor, id);
  if (ev.status === "CANCELLED") throw ApiError.conflict("Already cancelled", "PTM_EVENT_CANCELLED");
  const active = await prisma.ptmBooking.findMany({ where: { tenantId: actor.tenantId, eventId: ev.id, status: "BOOKED" }, select: { parentId: true, teacherId: true } });
  const now = new Date();
  await prisma.$transaction([
    prisma.ptmEvent.update({ where: { id: ev.id }, data: { status: "CANCELLED" } }),
    prisma.ptmSlot.updateMany({ where: { tenantId: actor.tenantId, eventId: ev.id }, data: { status: "CANCELLED" } }),
    prisma.ptmBooking.updateMany({
      where: { tenantId: actor.tenantId, eventId: ev.id, status: "BOOKED" },
      data: { status: "CANCELLED", activeSlotKey: null, activeChildKey: null, cancelledAt: now, cancelledBy: actor.userId, cancelReason: reason ?? "PTM cancelled by the school" },
    }),
  ]);
  const withBooking = [...new Set([...active.map((b) => b.parentId), ...active.map((b) => b.teacherId)])];
  let notified = await academicNotify({
    tenantId: actor.tenantId,
    userIds: withBooking,
    template: tpl("ptm.eventCancelled", { title: ev.title, date: keyOf(ev.date), reason: reason ?? null, booked: true }),
    type: "TIMETABLE_CHANGE",
    priority: "HIGH",
    data: { kind: "ptm_event", eventId: ev.id },
  });
  // Everyone who was told the day exists is told it is off, not only those who had booked.
  if (ev.date >= dateFromKey(schoolDateKey())) {
    const everyone = await getUserIdsByRoles(actor.tenantId, ["PARENT", "TEACHER"]);
    const rest = everyone.filter((id) => !withBooking.includes(id));
    if (rest.length) {
      notified += await academicNotify({
        tenantId: actor.tenantId,
        userIds: rest,
        template: tpl("ptm.eventCancelled", { title: ev.title, date: keyOf(ev.date), reason: reason ?? null, booked: false }),
        type: "TIMETABLE_CHANGE",
        data: { kind: "ptm_event", eventId: ev.id },
      });
    }
  }
  return { cancelledBookings: active.length, notified };
}

export async function eventReport(actor: Actor, id: string) {
  if (!isStaff(actor)) throw ApiError.forbidden("School management only", "RBAC_FORBIDDEN");
  const ev = await loadEvent(actor, id);
  const [slots, bookings] = await Promise.all([
    prisma.ptmSlot.findMany({ where: { tenantId: actor.tenantId, eventId: ev.id }, select: { teacherId: true, status: true } }),
    prisma.ptmBooking.findMany({ where: { tenantId: actor.tenantId, eventId: ev.id }, include: { slot: { select: { startAt: true, endAt: true, mode: true } } }, orderBy: { slot: { startAt: "asc" } } }),
  ]);
  const people = await prisma.user.findMany({
    where: { tenantId: actor.tenantId, id: { in: [...new Set([...slots.map((s) => s.teacherId), ...bookings.flatMap((b) => [b.parentId, b.studentId])])] } },
    select: { id: true, firstName: true, lastName: true, uniqueId: true },
  });
  const name = (id: string) => fullName(people.find((p) => p.id === id));
  const teachers = new Map<string, { teacherId: string; name: string; slots: number; booked: number; completed: number; noShow: number; cancelled: number }>();
  for (const s of slots) {
    const t = teachers.get(s.teacherId) ?? { teacherId: s.teacherId, name: name(s.teacherId), slots: 0, booked: 0, completed: 0, noShow: 0, cancelled: 0 };
    if (s.status === "OPEN") t.slots++;
    teachers.set(s.teacherId, t);
  }
  for (const b of bookings) {
    const t = teachers.get(b.teacherId);
    if (!t) continue;
    if (b.status === "BOOKED") t.booked++;
    if (b.status === "COMPLETED") t.completed++;
    if (b.status === "NO_SHOW") t.noShow++;
    if (b.status === "CANCELLED") t.cancelled++;
  }
  const list = [...teachers.values()].sort((a, b) => a.name.localeCompare(b.name));
  const sum = (k: "slots" | "booked" | "completed" | "noShow" | "cancelled") => list.reduce((n, t) => n + t[k], 0);
  const used = sum("booked") + sum("completed") + sum("noShow");
  return {
    totals: { teachers: list.length, slots: sum("slots"), booked: sum("booked"), completed: sum("completed"), noShow: sum("noShow"), cancelled: sum("cancelled"), utilisationPercent: sum("slots") ? Math.round((used / sum("slots")) * 1000) / 10 : 0 },
    teachers: list,
    bookings: bookings.map((b) => ({
      id: b.id,
      status: b.status,
      startAt: b.slot.startAt,
      endAt: b.slot.endAt,
      mode: b.slot.mode,
      teacherId: b.teacherId,
      teacherName: name(b.teacherId),
      parentId: b.parentId,
      parentName: name(b.parentId),
      studentId: b.studentId,
      studentName: name(b.studentId),
    })),
  };
}

// ── Slots ──

export interface CreateSlotsInput {
  eventId?: string | null;
  teacherId?: string;
  date: string;
  startTime: string;
  durationMinutes: number;
  count?: number;
  gapMinutes?: number;
  mode?: "IN_PERSON" | "ONLINE";
  location?: string | null;
  externalUrl?: string | null;
}

export async function createSlots(actor: Actor, input: CreateSlotsInput) {
  let teacherId = actor.userId;
  if (actor.role === "TEACHER") {
    if (input.teacherId && input.teacherId !== actor.userId) throw ApiError.forbidden("Teachers can only publish their own availability", "NOT_OWNER");
  } else if (isStaff(actor)) {
    if (!input.teacherId) throw ApiError.badRequest("teacherId is required", "TEACHER_REQUIRED");
    teacherId = input.teacherId;
  } else {
    throw ApiError.forbidden("Not allowed", "RBAC_FORBIDDEN");
  }
  const teacher = await prisma.teacher.findFirst({ where: { userId: teacherId, tenantId: actor.tenantId, isDeleted: false }, select: { userId: true } });
  if (!teacher) throw ApiError.notFound("Teacher not found", "TEACHER_NOT_FOUND");
  let event: PtmEvent | null = null;
  if (input.eventId) {
    event = await loadEvent(actor, input.eventId);
    if (event.status !== "ACTIVE") throw ApiError.conflict("This PTM was cancelled", "PTM_EVENT_CANCELLED");
    if (keyOf(event.date) !== input.date) throw ApiError.badRequest("Slots of a PTM day must be on that day", "DATE_MISMATCH");
  }
  if (input.mode !== "ONLINE" && input.externalUrl) throw ApiError.badRequest("A meeting link is only for online meetings", "INVALID_MEETING_URL");
  if (input.externalUrl && !isSafeMeetingUrl(input.externalUrl)) throw ApiError.badRequest("Meeting link must be https", "INVALID_MEETING_URL");

  const count = Math.max(1, Math.min(40, input.count ?? 1));
  const first = schoolInstant(input.date, input.startTime);
  if (first.getTime() < Date.now()) throw ApiError.badRequest("Start time is in the past", "START_IN_PAST");
  if (first.getTime() > Date.now() + 366 * DAY) throw ApiError.badRequest("Too far ahead", "START_TOO_FAR");
  const step = (input.durationMinutes + (input.gapMinutes ?? 0)) * MIN;
  const times = Array.from({ length: count }, (_, i) => ({ startAt: new Date(first.getTime() + i * step), endAt: new Date(first.getTime() + i * step + input.durationMinutes * MIN) }));
  // Every open slot in the span: with a gap between new slots, an existing one can sit in the gap
  // (no clash) while another one overlaps — checking only the first found would miss it.
  const nearby = await prisma.ptmSlot.findMany({
    where: { tenantId: actor.tenantId, teacherId, status: "OPEN", startAt: { lt: times[times.length - 1].endAt }, endAt: { gt: times[0].startAt } },
    select: { id: true, startAt: true, endAt: true },
    orderBy: { startAt: "asc" },
  });
  const clash = nearby.find((e) => times.some((t) => overlaps(t, e)));
  if (clash) {
    throw new ApiError(`Overlaps an existing slot at ${formatSchoolDateTime(clash.startAt)}`, 409, true, "PTM_SLOT_CONFLICT", { conflictId: clash.id });
  }
  const mode = input.mode ?? "IN_PERSON";
  const created = await prisma.$transaction(
    times.map((t) =>
      prisma.ptmSlot.create({
        data: {
          tenantId: actor.tenantId,
          eventId: event?.id ?? null,
          teacherId,
          startAt: t.startAt,
          endAt: t.endAt,
          mode,
          location: input.location ?? null,
          externalUrl: mode === "ONLINE" ? input.externalUrl ?? null : null,
          roomName: mode === "ONLINE" && !input.externalUrl ? newRoomName("AcadivoPTM") : null,
          createdBy: actor.userId,
        },
        include: { event: true },
      })
    )
  );
  const names = await teacherNames(actor.tenantId, [teacherId]);
  return created.map((s) => slotView(s, names, { booked: false }));
}

export async function listSlots(actor: Actor, q: { teacherId?: string; studentId?: string; eventId?: string; from?: string; to?: string; available?: boolean; page?: number; limit?: number }) {
  const { page, limit, skip } = pageParams(q, 100);
  const and: Prisma.PtmSlotWhereInput[] = [];
  let showBookingDetails = isStaff(actor);
  if (actor.role === "TEACHER") {
    if (q.teacherId && q.teacherId !== actor.userId) throw ApiError.forbidden("You can only see your own slots", "NOT_OWNER");
    and.push({ teacherId: actor.userId });
    showBookingDetails = true;
  } else if (actor.role === "PARENT") {
    if (!q.studentId) throw ApiError.badRequest("Choose a child (studentId)", "STUDENT_REQUIRED");
    await assertParentOf(actor, q.studentId);
    const { teachers } = await teachersOfStudent(actor.tenantId, q.studentId);
    const allowed = teachers.map((t) => t.teacherId);
    if (q.teacherId && !allowed.includes(q.teacherId)) throw ApiError.forbidden("This teacher does not teach your child", "NOT_ASSIGNED");
    and.push({ teacherId: { in: q.teacherId ? [q.teacherId] : allowed } });
    and.push({ status: "OPEN", startAt: { gt: new Date(Date.now() + ptmConfig().bookingCloseMinutes * MIN) } });
    and.push({ OR: [{ eventId: null }, { event: { status: "ACTIVE" } }] });
  } else if (q.teacherId) {
    and.push({ teacherId: q.teacherId });
  }
  if (q.eventId) and.push({ eventId: q.eventId });
  if (q.from) and.push({ startAt: { gte: new Date(q.from) } });
  if (q.to) and.push({ startAt: { lte: new Date(q.to) } });
  if (!q.from && actor.role !== "PARENT") and.push({ endAt: { gt: new Date(Date.now() - 12 * HOUR) } });
  if (q.available) and.push({ status: "OPEN", bookings: { none: { status: "BOOKED" } } });

  const where: Prisma.PtmSlotWhereInput = { tenantId: actor.tenantId, AND: and };
  const [rows, total] = await Promise.all([
    prisma.ptmSlot.findMany({ where, orderBy: [{ startAt: "asc" }], skip, take: limit, include: { event: true, bookings: { where: { status: { in: ["BOOKED", "COMPLETED", "NO_SHOW"] } } } } }),
    prisma.ptmSlot.count({ where }),
  ]);
  const people = await teacherNames(actor.tenantId, [...rows.map((r) => r.teacherId), ...rows.flatMap((r) => r.bookings.flatMap((b) => [b.parentId, b.studentId]))]);
  const items = rows.map((r) => {
    const b = r.bookings[0];
    return slotView(r, people, {
      booked: !!b,
      booking: b && showBookingDetails ? { id: b.id, status: b.status, parentId: b.parentId, parentName: people.get(b.parentId) ?? "", studentId: b.studentId, studentName: people.get(b.studentId) ?? "", agenda: b.agenda } : undefined,
    });
  });
  return { items: actor.role === "PARENT" ? items.filter((i) => !i.booked) : items, total, page, limit };
}

export async function cancelSlot(actor: Actor, id: string, reason?: string | null) {
  const slot = await loadSlot(actor, id);
  if (!isStaff(actor) && !(actor.role === "TEACHER" && slot.teacherId === actor.userId)) throw ApiError.forbidden("Only the slot's teacher or school management can remove it", "NOT_OWNER");
  if (slot.status === "CANCELLED") throw ApiError.conflict("Already removed", "PTM_SLOT_CANCELLED");
  if (slot.startAt.getTime() < Date.now()) throw ApiError.conflict("This slot has already started", "PTM_SLOT_STARTED");
  const active = await prisma.ptmBooking.findFirst({ where: { tenantId: actor.tenantId, slotId: slot.id, status: "BOOKED" } });
  const now = new Date();
  await prisma.$transaction([
    prisma.ptmSlot.update({ where: { id: slot.id }, data: { status: "CANCELLED" } }),
    ...(active
      ? [prisma.ptmBooking.update({ where: { id: active.id }, data: { status: "CANCELLED", activeSlotKey: null, activeChildKey: null, cancelledAt: now, cancelledBy: actor.userId, cancelReason: reason ?? "The teacher is not available at this time" } })]
      : []),
  ]);
  if (active) {
    const names = await teacherNames(actor.tenantId, [slot.teacherId]);
    await academicNotify({
      tenantId: actor.tenantId,
      userIds: [active.parentId],
      template: tpl("ptm.slotCancelled", { teacher: names.get(slot.teacherId) ?? "", startAt: slot.startAt, reason: reason ?? null }),
      type: "TIMETABLE_CHANGE",
      priority: "HIGH",
      data: { kind: "ptm_booking", bookingId: active.id },
    });
  }
  return { id: slot.id, status: "CANCELLED", bookingCancelled: !!active };
}

// ── Teachers of my child ──

export async function childTeachers(actor: Actor, studentId: string) {
  if (actor.role === "PARENT") await assertParentOf(actor, studentId);
  const { teachers } = await teachersOfStudent(actor.tenantId, studentId);
  const names = await teacherNames(actor.tenantId, teachers.map((t) => t.teacherId));
  const openCounts = teachers.length
    ? await prisma.ptmSlot.groupBy({
        by: ["teacherId"],
        where: { tenantId: actor.tenantId, teacherId: { in: teachers.map((t) => t.teacherId) }, status: "OPEN", startAt: { gt: new Date(Date.now() + ptmConfig().bookingCloseMinutes * MIN) }, bookings: { none: { status: "BOOKED" } } },
        _count: { _all: true },
      })
    : [];
  const myBookings = await prisma.ptmBooking.findMany({
    where: { tenantId: actor.tenantId, studentId, status: "BOOKED", slot: { endAt: { gt: new Date() } } }, // a meeting that is over must not block the next PTM day
    include: { slot: true },
    orderBy: { slot: { startAt: "asc" } },
  });
  return teachers
    .map((t) => ({
      ...t,
      name: names.get(t.teacherId) ?? "",
      openSlots: openCounts.find((c) => c.teacherId === t.teacherId)?._count._all ?? 0,
      activeBooking: (() => {
        const b = myBookings.find((x) => x.teacherId === t.teacherId);
        return b ? { id: b.id, startAt: b.slot.startAt, endAt: b.slot.endAt, mode: b.slot.mode } : null;
      })(),
    }))
    .sort((a, b) => Number(b.isClassTeacher) - Number(a.isClassTeacher) || a.name.localeCompare(b.name));
}

// ── Bookings ──

const childKey = (eventId: string | null, studentId: string, teacherId: string) => `${eventId ?? "open"}:${studentId}:${teacherId}`;

type BookingWith = PtmBooking & { slot: PtmSlot; event: PtmEvent | null };

function cutoffHours(b: { event: PtmEvent | null }) {
  return b.event?.cancelCutoffHours ?? ptmConfig().cancelCutoffHours;
}

async function bookingView(actor: Actor, rows: BookingWith[]) {
  const people = await prisma.user.findMany({
    where: { tenantId: actor.tenantId, id: { in: [...new Set(rows.flatMap((r) => [r.teacherId, r.parentId, r.studentId]))] } },
    select: { id: true, firstName: true, lastName: true, phone: true },
  });
  const P = new Map(people.map((p) => [p.id, p]));
  const students = await prisma.student.findMany({
    where: { tenantId: actor.tenantId, userId: { in: [...new Set(rows.map((r) => r.studentId))] } },
    select: { userId: true, rollNumber: true, class: { select: { name: true } }, section: { select: { name: true } } },
  });
  const now = Date.now();
  return rows.map((b) => {
    const st = students.find((s) => s.userId === b.studentId);
    const isParent = actor.role === "PARENT";
    const cutoff = b.slot.startAt.getTime() - cutoffHours(b) * HOUR;
    return {
      id: b.id,
      status: b.status,
      slotId: b.slotId,
      eventId: b.eventId,
      eventTitle: b.event?.title ?? null,
      startAt: b.slot.startAt,
      endAt: b.slot.endAt,
      mode: b.slot.mode,
      location: b.slot.location,
      teacherId: b.teacherId,
      teacherName: fullName(P.get(b.teacherId)),
      parentId: b.parentId,
      parentName: fullName(P.get(b.parentId)),
      parentPhone: isParent ? undefined : P.get(b.parentId)?.phone ?? null,
      studentId: b.studentId,
      studentName: fullName(P.get(b.studentId)),
      studentClass: st ? `${st.class?.name ?? ""}${st.section?.name ? ` ${st.section.name}` : ""}`.trim() : null,
      studentClassName: st?.class?.name ?? null,
      studentSectionName: st?.section?.name ?? null,
      rollNumber: st?.rollNumber ?? null,
      agenda: b.agenda,
      teacherNotes: !isParent || b.notesVisibleToParent ? b.teacherNotes : null,
      notesVisibleToParent: b.notesVisibleToParent,
      cancelledAt: b.cancelledAt,
      cancelReason: b.cancelReason,
      createdAt: b.createdAt,
      canChange: b.status === "BOOKED" && (isParent ? now < cutoff : now < b.slot.startAt.getTime()),
      changeDeadline: new Date(cutoff),
      canJoin: b.status === "BOOKED" && b.slot.mode === "ONLINE" && now >= b.slot.startAt.getTime() - ptmConfig().joinEarlyMinutes * MIN && now <= b.slot.endAt.getTime() + 15 * MIN,
    };
  });
}

async function assertCanSeeBooking(actor: Actor, b: BookingWith) {
  if (isStaff(actor)) return;
  if (actor.role === "PARENT" && b.parentId === actor.userId) return;
  if (actor.role === "TEACHER" && b.teacherId === actor.userId) return;
  throw ApiError.forbidden("Not your meeting", "NOT_OWNER");
}

export async function listBookings(actor: Actor, q: { status?: string; date?: string; from?: string; to?: string; when?: "upcoming" | "past" | "all"; eventId?: string; teacherId?: string; studentId?: string; page?: number; limit?: number }) {
  const { page, limit, skip } = pageParams(q, 50);
  const and: Prisma.PtmBookingWhereInput[] = [];
  if (actor.role === "PARENT") and.push({ parentId: actor.userId });
  else if (actor.role === "TEACHER") and.push({ teacherId: actor.userId });
  else if (q.teacherId) and.push({ teacherId: q.teacherId });
  if (q.studentId) and.push({ studentId: q.studentId });
  if (q.eventId) and.push({ eventId: q.eventId });
  if (q.status) and.push({ status: q.status as PtmBooking["status"] });
  if (q.date) and.push({ slot: { startAt: { gte: schoolDayStart(q.date), lt: new Date(schoolDayStart(q.date).getTime() + DAY) } } });
  if (q.from) and.push({ slot: { startAt: { gte: new Date(q.from) } } });
  if (q.to) and.push({ slot: { startAt: { lte: new Date(q.to) } } });
  const when = q.when ?? (q.date || q.from || q.to ? "all" : "upcoming");
  if (when === "upcoming") and.push({ slot: { endAt: { gt: new Date() } } });
  if (when === "past") and.push({ slot: { endAt: { lte: new Date() } } });
  const where: Prisma.PtmBookingWhereInput = { tenantId: actor.tenantId, AND: and };
  const [rows, total] = await Promise.all([
    prisma.ptmBooking.findMany({ where, include: { slot: true, event: true }, orderBy: { slot: { startAt: when === "past" ? "desc" : "asc" } }, skip, take: limit }),
    prisma.ptmBooking.count({ where }),
  ]);
  return { items: await bookingView(actor, rows), total, page, limit };
}

export async function getBooking(actor: Actor, id: string) {
  const b = await loadBooking(actor, id);
  await assertCanSeeBooking(actor, b);
  return (await bookingView(actor, [b]))[0];
}

/** Slot is bookable by this parent for this child: open, in the future, PTM active, teacher teaches the child. */
async function assertBookable(actor: Actor, slot: PtmSlot & { event: PtmEvent | null }, studentId: string) {
  if (slot.status !== "OPEN") throw ApiError.conflict("This time is no longer available", "PTM_SLOT_UNAVAILABLE");
  if (slot.event && slot.event.status !== "ACTIVE") throw ApiError.conflict("This PTM was cancelled", "PTM_EVENT_CANCELLED");
  if (slot.startAt.getTime() <= Date.now() + ptmConfig().bookingCloseMinutes * MIN) throw ApiError.conflict("Booking for this time has closed", "PTM_BOOKING_CLOSED");
  const { student, teachers } = await teachersOfStudent(actor.tenantId, studentId);
  if (!teachers.some((t) => t.teacherId === slot.teacherId)) {
    // Fallback: a teacher with the section on the timetable/assignment rules used elsewhere.
    const sections = await getTeacherSections(actor.tenantId, slot.teacherId);
    if (!teachesSection(sections, student.classId, student.sectionId)) throw ApiError.forbidden("This teacher does not teach your child", "NOT_ASSIGNED");
  }
}

/**
 * A parent cannot sit in two meetings at once (two children, two teachers, the same time):
 * refuse a time that overlaps another meeting the parent still has booked.
 */
async function assertParentFree(actor: Actor, slot: PtmSlot, exceptBookingId?: string) {
  const clash = await prisma.ptmBooking.findFirst({
    where: {
      tenantId: actor.tenantId,
      parentId: actor.userId,
      status: "BOOKED",
      ...(exceptBookingId ? { id: { not: exceptBookingId } } : {}),
      slot: { startAt: { lt: slot.endAt }, endAt: { gt: slot.startAt } },
    },
    select: { id: true },
  });
  if (clash) throw ApiError.conflict("You already have another meeting booked at this time. Choose a different time.", "PTM_PARENT_BUSY");
}

function uniqueConflict(e: unknown): never {
  const err = e as { code?: string; meta?: { target?: string[] | string } };
  if (err?.code === "P2002") {
    const target = String(err.meta?.target ?? "");
    if (target.includes("activeChildKey")) throw ApiError.conflict("Your child already has a meeting booked with this teacher for this PTM", "PTM_ALREADY_BOOKED");
    throw ApiError.conflict("Someone just booked this time. Please choose another.", "PTM_SLOT_TAKEN");
  }
  throw e;
}

export async function createBooking(actor: Actor, input: { slotId: string; studentId: string; agenda?: string | null }) {
  if (actor.role !== "PARENT") throw ApiError.forbidden("Only parents book meetings", "RBAC_FORBIDDEN");
  await assertParentOf(actor, input.studentId);
  const slot = await loadSlot(actor, input.slotId);
  await assertBookable(actor, slot, input.studentId);
  await assertParentFree(actor, slot);
  // "One meeting per child and teacher" is about coming meetings: free the key of one that is over
  // but which the teacher never closed, or the family could never book this teacher's own times again.
  const key = childKey(slot.eventId, input.studentId, slot.teacherId);
  await prisma.ptmBooking.updateMany({ where: { tenantId: actor.tenantId, activeChildKey: key, slot: { endAt: { lte: new Date() } } }, data: { activeChildKey: null } });
  const booking = await prisma.ptmBooking
    .create({
      data: {
        tenantId: actor.tenantId,
        slotId: slot.id,
        eventId: slot.eventId,
        teacherId: slot.teacherId,
        parentId: actor.userId,
        studentId: input.studentId,
        agenda: input.agenda ?? null,
        activeSlotKey: slot.id,
        activeChildKey: key,
      },
      include: { slot: true, event: true },
    })
    .catch(uniqueConflict);
  const [view] = await bookingView(actor, [booking]);
  await academicNotify({
    tenantId: actor.tenantId,
    userIds: [slot.teacherId],
    template: tpl("ptm.booked", { parent: view.parentName, student: view.studentName, startAt: slot.startAt, agenda: input.agenda ? input.agenda.slice(0, 120) : null }),
    type: "TIMETABLE_CHANGE",
    senderId: actor.userId,
    data: { kind: "ptm_booking", bookingId: booking.id },
  });
  return view;
}

export async function cancelBooking(actor: Actor, id: string, reason?: string | null) {
  const b = await loadBooking(actor, id);
  await assertCanSeeBooking(actor, b);
  if (b.status !== "BOOKED") throw ApiError.conflict("This meeting is not active", "PTM_BOOKING_NOT_ACTIVE");
  const now = Date.now();
  if (actor.role === "PARENT" && now > b.slot.startAt.getTime() - cutoffHours(b) * HOUR) {
    throw new ApiError(`Meetings can be cancelled until ${cutoffHours(b)} hours before. Please contact the school.`, 409, true, "PTM_CUTOFF_PASSED");
  }
  if (now >= b.slot.startAt.getTime()) throw ApiError.conflict("This meeting has already started", "PTM_BOOKING_STARTED");
  await prisma.ptmBooking.update({ where: { id: b.id }, data: { status: "CANCELLED", activeSlotKey: null, activeChildKey: null, cancelledAt: new Date(), cancelledBy: actor.userId, cancelReason: reason ?? null } });
  const fresh = await loadBooking(actor, id);
  const [view] = await bookingView(actor, [fresh]);
  await academicNotify({
    tenantId: actor.tenantId,
    userIds: [actor.role === "PARENT" ? b.teacherId : b.parentId, ...(isStaff(actor) ? [b.teacherId] : [])],
    template: tpl("ptm.bookingCancelled", { student: view.studentName, startAt: b.slot.startAt, reason: reason ?? null }),
    type: "TIMETABLE_CHANGE",
    data: { kind: "ptm_booking", bookingId: b.id },
  });
  return view;
}

export async function rescheduleBooking(actor: Actor, id: string, input: { slotId: string; agenda?: string | null }) {
  if (actor.role !== "PARENT") throw ApiError.forbidden("Only the parent can move a booking", "RBAC_FORBIDDEN");
  const b = await loadBooking(actor, id);
  if (b.parentId !== actor.userId) throw ApiError.forbidden("Not your meeting", "NOT_OWNER");
  if (b.status !== "BOOKED") throw ApiError.conflict("This meeting is not active", "PTM_BOOKING_NOT_ACTIVE");
  if (Date.now() > b.slot.startAt.getTime() - cutoffHours(b) * HOUR) throw new ApiError(`Meetings can be changed until ${cutoffHours(b)} hours before`, 409, true, "PTM_CUTOFF_PASSED");
  if (input.slotId === b.slotId) throw ApiError.badRequest("That is already your time", "SAME_SLOT");
  const slot = await loadSlot(actor, input.slotId);
  if (slot.teacherId !== b.teacherId) throw ApiError.badRequest("Choose another time with the same teacher", "DIFFERENT_TEACHER");
  await assertBookable(actor, slot, b.studentId);
  await assertParentFree(actor, slot, b.id);
  await prisma.ptmBooking
    .update({
      where: { id: b.id },
      data: {
        slotId: slot.id,
        eventId: slot.eventId,
        activeSlotKey: slot.id,
        activeChildKey: childKey(slot.eventId, b.studentId, b.teacherId),
        agenda: input.agenda !== undefined ? input.agenda : undefined,
        dayReminderSentAt: null,
        hourReminderSentAt: null,
      },
    })
    .catch(uniqueConflict);
  const fresh = await loadBooking(actor, id);
  const [view] = await bookingView(actor, [fresh]);
  await academicNotify({
    tenantId: actor.tenantId,
    userIds: [b.teacherId],
    template: tpl("ptm.bookingMoved", { parent: view.parentName, student: view.studentName, fromAt: b.slot.startAt, toAt: slot.startAt }),
    type: "TIMETABLE_CHANGE",
    data: { kind: "ptm_booking", bookingId: b.id },
  });
  return view;
}

export async function updateBooking(actor: Actor, id: string, input: { status?: "COMPLETED" | "NO_SHOW"; teacherNotes?: string | null; notesVisibleToParent?: boolean }) {
  const b = await loadBooking(actor, id);
  if (!isStaff(actor) && !(actor.role === "TEACHER" && b.teacherId === actor.userId)) throw ApiError.forbidden("Only the teacher of this meeting can record its outcome", "NOT_OWNER");
  if (b.status === "CANCELLED") throw ApiError.conflict("This meeting was cancelled", "PTM_BOOKING_NOT_ACTIVE");
  if (Date.now() < b.slot.startAt.getTime()) throw ApiError.conflict("The meeting has not started yet", "PTM_NOT_STARTED");
  await prisma.ptmBooking.update({ where: { id: b.id }, data: { status: input.status, teacherNotes: input.teacherNotes, notesVisibleToParent: input.notesVisibleToParent } });
  const fresh = await loadBooking(actor, id);
  if (input.notesVisibleToParent && fresh.teacherNotes && (!b.notesVisibleToParent || b.teacherNotes !== fresh.teacherNotes)) {
    const [view] = await bookingView(actor, [fresh]);
    await academicNotify({
      tenantId: actor.tenantId,
      userIds: [b.parentId],
      template: tpl("ptm.notesShared", { teacher: view.teacherName, student: view.studentName }),
      type: "TIMETABLE_CHANGE",
      data: { kind: "ptm_booking", bookingId: b.id },
    });
  }
  return (await bookingView(actor, [fresh]))[0];
}

export async function joinBooking(actor: Actor, id: string): Promise<JoinInfo & { bookingId: string }> {
  const b = await loadBooking(actor, id);
  if (!(actor.role === "PARENT" && b.parentId === actor.userId) && !(actor.role === "TEACHER" && b.teacherId === actor.userId)) throw ApiError.forbidden("Only the parent and teacher of this meeting can join", "NOT_OWNER");
  if (b.status !== "BOOKED") throw ApiError.conflict("This meeting is not active", "PTM_BOOKING_NOT_ACTIVE");
  if (b.slot.mode !== "ONLINE") throw ApiError.badRequest("This is an in-person meeting", "PTM_NOT_ONLINE");
  const now = Date.now();
  const opensAt = b.slot.startAt.getTime() - ptmConfig().joinEarlyMinutes * MIN;
  if (now < opensAt) throw new ApiError(`You can join from ${formatSchoolDateTime(new Date(opensAt))}`, 409, true, "PTM_NOT_OPEN", { opensAt: new Date(opensAt).toISOString() });
  if (now > b.slot.endAt.getTime() + 15 * MIN) throw ApiError.conflict("This meeting time is over", "PTM_OVER");
  const me = await prisma.user.findFirst({ where: { id: actor.userId, tenantId: actor.tenantId }, select: { firstName: true, lastName: true } });
  const join = buildJoin(
    { provider: b.slot.roomName ? "JITSI" : "EXTERNAL", roomName: b.slot.roomName, externalUrl: b.slot.externalUrl },
    { id: actor.userId, name: fullName(me) || "Guest", moderator: actor.role === "TEACHER" },
    new Date(b.slot.endAt.getTime() + 30 * MIN)
  );
  return { ...join, bookingId: b.id };
}

// ── Cron: reminders ──

/**
 * A day before (only for bookings made more than a day ahead) and an hour before each booked
 * meeting, remind the parent and the teacher. Each reminder is claimed atomically, so it is sent
 * once even with several API instances. Safe to run every few minutes.
 */
export async function sendPtmReminders(now: Date = new Date()): Promise<{ dayReminders: number; hourReminders: number }> {
  const t = now.getTime();
  const dayDue = await prisma.ptmBooking.findMany({
    where: { status: "BOOKED", dayReminderSentAt: null, slot: { startAt: { gt: new Date(t + HOUR), lte: new Date(t + DAY) } } },
    include: { slot: true },
    take: 1000,
  });
  const hourDue = await prisma.ptmBooking.findMany({
    where: { status: "BOOKED", hourReminderSentAt: null, slot: { startAt: { gt: now, lte: new Date(t + HOUR) } } },
    include: { slot: true },
    take: 1000,
  });
  let day = 0;
  let hour = 0;
  const send = async (b: PtmBooking & { slot: PtmSlot }, when: "day" | "hour") => {
    const people = await prisma.user.findMany({ where: { tenantId: b.tenantId, id: { in: [b.teacherId, b.studentId, b.parentId] } }, select: { id: true, firstName: true, lastName: true } });
    const name = (id: string) => fullName(people.find((p) => p.id === id));
    await academicNotify({ tenantId: b.tenantId, userIds: [b.parentId], template: tpl("ptm.reminderParent", { when, teacher: name(b.teacherId), student: name(b.studentId), startAt: b.slot.startAt, mode: b.slot.mode, location: b.slot.location ?? null }), type: "TIMETABLE_CHANGE", data: { kind: "ptm_booking", bookingId: b.id, reminder: true } });
    await academicNotify({ tenantId: b.tenantId, userIds: [b.teacherId], template: tpl("ptm.reminderTeacher", { when, parent: name(b.parentId), student: name(b.studentId), startAt: b.slot.startAt }), type: "TIMETABLE_CHANGE", data: { kind: "ptm_booking", bookingId: b.id, reminder: true } });
  };
  for (const b of dayDue) {
    // booked within the last day → the booking itself was the notice; only the 1-hour reminder follows
    if (b.createdAt.getTime() > b.slot.startAt.getTime() - DAY) {
      await prisma.ptmBooking.updateMany({ where: { id: b.id, tenantId: b.tenantId, dayReminderSentAt: null }, data: { dayReminderSentAt: now } });
      continue;
    }
    const claimed = await prisma.ptmBooking.updateMany({ where: { id: b.id, tenantId: b.tenantId, dayReminderSentAt: null }, data: { dayReminderSentAt: now } });
    if (claimed.count === 0) continue;
    await send(b, "day");
    day++;
  }
  for (const b of hourDue) {
    const claimed = await prisma.ptmBooking.updateMany({ where: { id: b.id, tenantId: b.tenantId, hourReminderSentAt: null }, data: { hourReminderSentAt: now, dayReminderSentAt: b.dayReminderSentAt ?? now } });
    if (claimed.count === 0) continue;
    await send(b, "hour");
    hour++;
  }
  return { dayReminders: day, hourReminders: hour };
}
