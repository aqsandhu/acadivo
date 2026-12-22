// ─────────────────────────────────────────────
// Shared access/relationship helpers for the people modules
// (teacher, student, parent, qa, communication, report).
//
// Every helper is tenant-scoped. Ownership rules:
//  • a student sees only self
//  • a parent sees only linked children (StudentParent)
//  • a teacher sees only classes/sections assigned to them
//    (TeacherSubject, class-teacher assignment, or timetable entries)
// ─────────────────────────────────────────────

import { NextFunction, Request, RequestHandler, Response } from "express";
import { authMiddleware } from "../../middleware/auth";
import { Prisma, UserRole } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { SCHOOL_TIMEZONE } from "../academic-common/dates";

export interface Actor {
  userId: string;
  role: UserRole;
  tenantId: string;
}

/** Current authenticated actor; every people endpoint requires a tenant. */
export function actorOf(req: Request): Actor {
  const u = req.user;
  if (!u) throw ApiError.unauthorized("Authentication required", "AUTH_REQUIRED");
  const userId = u.userId || u.id;
  if (!u.tenantId) throw ApiError.forbidden("User is not associated with a school", "TENANT_MISSING");
  return { userId, role: u.role as UserRole, tenantId: u.tenantId };
}

// ── Pagination ─────────────────────────────────

export interface PageQuery {
  page: number;
  limit: number;
  skip: number;
}

export function pageOf(query: Record<string, unknown>, defaultLimit = 20, maxLimit = 100): PageQuery {
  const page = Math.max(1, parseInt(String(query.page ?? "1"), 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, parseInt(String(query.limit ?? defaultLimit), 10) || defaultLimit));
  return { page, limit, skip: (page - 1) * limit };
}

export function pageMeta(p: PageQuery, total: number) {
  return { page: p.page, limit: p.limit, total, totalPages: Math.max(1, Math.ceil(total / p.limit)) };
}

// ── Dates (Pakistan time) ───────────────────────

export const SCHOOL_TZ = SCHOOL_TIMEZONE;

/** Day of week (0=Sunday) and YYYY-MM-DD for "now" in the school time zone. */
export function todayInSchoolTz(now = new Date()): { dayOfWeek: number; isoDate: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: SCHOOL_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return { dayOfWeek: days.indexOf(get("weekday")), isoDate: `${get("year")}-${get("month")}-${get("day")}` };
}

/** UTC range [start, end) covering a YYYY-MM month (attendance dates are stored as dates). */
export function monthRange(month?: string): { start: Date; end: Date; month: string } {
  let y: number;
  let m: number;
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    [y, m] = month.split("-").map(Number);
  } else {
    const { isoDate } = todayInSchoolTz();
    [y, m] = isoDate.split("-").map(Number);
  }
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 1));
  return { start, end, month: `${y}-${String(m).padStart(2, "0")}` };
}

// ── Profiles ───────────────────────────────────

export const userBrief = {
  id: true,
  uniqueId: true,
  firstName: true,
  lastName: true,
  avatar: true,
  role: true,
} satisfies Prisma.UserSelect;

export async function getStudentProfile(studentId: string, tenantId: string) {
  const student = await prisma.student.findFirst({
    where: { userId: studentId, tenantId, isDeleted: false },
    include: {
      user: { select: { ...userBrief, email: true, phone: true, gender: true, dateOfBirth: true, address: true, city: true } },
      class: { select: { id: true, name: true, grade: true, academicYear: true } },
      section: { select: { id: true, name: true } },
    },
  });
  if (!student) throw ApiError.notFound("Student profile not found", "STUDENT_NOT_FOUND");
  return student;
}

// ── Teacher scope ──────────────────────────────

export interface TeachingScope {
  classId: string;
  sectionId: string | null; // null = every section of the class (class teacher without a section)
  subjectId: string | null;
}

export async function getTeacherScopes(teacherId: string, tenantId: string): Promise<TeachingScope[]> {
  const [assignments, teacher, schedules] = await Promise.all([
    prisma.teacherSubject.findMany({
      where: { teacherId, tenantId, isActive: true, isDeleted: false },
      select: { classId: true, sectionId: true, subjectId: true },
    }),
    prisma.teacher.findFirst({
      where: { userId: teacherId, tenantId, isDeleted: false },
      select: { assignedClassId: true, assignedSectionId: true },
    }),
    prisma.classSchedule.findMany({
      where: { teacherId, tenantId, isActive: true, isDeleted: false },
      select: { classId: true, sectionId: true, subjectId: true },
    }),
  ]);
  const scopes: TeachingScope[] = [...assignments, ...schedules].map((a) => ({ ...a }));
  if (teacher?.assignedClassId) {
    scopes.push({ classId: teacher.assignedClassId, sectionId: teacher.assignedSectionId ?? null, subjectId: null });
  }
  const seen = new Set<string>();
  return scopes.filter((s) => {
    const k = `${s.classId}|${s.sectionId}|${s.subjectId}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function scopeCovers(scopes: TeachingScope[], classId: string, sectionId: string): boolean {
  return scopes.some((s) => s.classId === classId && (s.sectionId === null || s.sectionId === sectionId));
}

/** Prisma filter for students inside a teacher's scope (optionally narrowed to one class/section). */
export function studentWhereForScopes(
  scopes: TeachingScope[],
  narrow?: { classId?: string; sectionId?: string }
): Prisma.StudentWhereInput {
  let list = scopes;
  if (narrow?.classId) list = list.filter((s) => s.classId === narrow.classId);
  if (narrow?.sectionId) list = list.filter((s) => s.sectionId === null || s.sectionId === narrow.sectionId);
  if (list.length === 0) return { userId: { in: [] } };
  return {
    OR: list.map((s) => ({
      classId: s.classId,
      ...(narrow?.sectionId ? { sectionId: narrow.sectionId } : s.sectionId ? { sectionId: s.sectionId } : {}),
    })),
  };
}

export async function teacherTeachesStudent(teacherId: string, studentId: string, tenantId: string): Promise<boolean> {
  const student = await prisma.student.findFirst({
    where: { userId: studentId, tenantId, isDeleted: false },
    select: { classId: true, sectionId: true },
  });
  if (!student) return false;
  const scopes = await getTeacherScopes(teacherId, tenantId);
  return scopeCovers(scopes, student.classId, student.sectionId);
}

export async function assertTeacherTeachesStudent(teacherId: string, studentId: string, tenantId: string) {
  if (!(await teacherTeachesStudent(teacherId, studentId, tenantId))) {
    throw ApiError.forbidden("This student is not in any of your classes", "NOT_YOUR_STUDENT");
  }
}

/** Teacher user ids for a student's class/section with the subjects they teach there. */
export async function getStudentTeachers(studentId: string, tenantId: string) {
  const student = await prisma.student.findFirst({
    where: { userId: studentId, tenantId, isDeleted: false },
    select: { classId: true, sectionId: true },
  });
  if (!student) throw ApiError.notFound("Student profile not found", "STUDENT_NOT_FOUND");
  const { classId, sectionId } = student;

  const [subjectLinks, schedules, classTeachers] = await Promise.all([
    prisma.teacherSubject.findMany({
      where: { tenantId, classId, sectionId, isActive: true, isDeleted: false },
      select: { teacherId: true, subject: { select: { id: true, name: true, code: true } } },
    }),
    prisma.classSchedule.findMany({
      where: { tenantId, classId, sectionId, isActive: true, isDeleted: false },
      select: { teacherId: true, subject: { select: { id: true, name: true, code: true } } },
    }),
    prisma.teacher.findMany({
      where: {
        tenantId,
        isDeleted: false,
        assignedClassId: classId,
        OR: [{ assignedSectionId: null }, { assignedSectionId: sectionId }],
      },
      select: { userId: true },
    }),
  ]);

  const map = new Map<string, { subjects: Map<string, { id: string; name: string; code: string }>; isClassTeacher: boolean }>();
  const entry = (id: string) => {
    if (!map.has(id)) map.set(id, { subjects: new Map(), isClassTeacher: false });
    return map.get(id)!;
  };
  for (const l of [...subjectLinks, ...schedules]) entry(l.teacherId).subjects.set(l.subject.id, l.subject);
  for (const t of classTeachers) entry(t.userId).isClassTeacher = true;

  const ids = Array.from(map.keys());
  if (ids.length === 0) return [];
  const users = await prisma.user.findMany({
    where: { id: { in: ids }, tenantId, isActive: true, isDeleted: false, role: "TEACHER" },
    select: userBrief,
  });
  return users
    .map((u) => ({
      ...u,
      isClassTeacher: map.get(u.id)!.isClassTeacher,
      subjects: Array.from(map.get(u.id)!.subjects.values()),
    }))
    .sort((a, b) => a.firstName.localeCompare(b.firstName));
}

// ── Parent scope ───────────────────────────────

export async function getParentChildIds(parentId: string, tenantId: string): Promise<string[]> {
  const links = await prisma.studentParent.findMany({
    where: { parentId, tenantId, isDeleted: false },
    select: { studentId: true },
  });
  return links.map((l) => l.studentId);
}

export async function assertParentOwnsChild(parentId: string, studentId: string, tenantId: string) {
  const link = await prisma.studentParent.findFirst({
    where: { parentId, studentId, tenantId, isDeleted: false },
    select: { id: true },
  });
  if (!link) throw ApiError.forbidden("You can only access your own children", "NOT_YOUR_CHILD");
}

export async function getParentIdsOfStudents(studentIds: string[], tenantId: string): Promise<string[]> {
  if (studentIds.length === 0) return [];
  const links = await prisma.studentParent.findMany({
    where: { studentId: { in: studentIds }, tenantId, isDeleted: false },
    select: { parentId: true },
  });
  return Array.from(new Set(links.map((l) => l.parentId)));
}

/** Student ids a teacher teaches (optionally narrowed). */
export async function getTeacherStudentIds(
  teacherId: string,
  tenantId: string,
  narrow?: { classId?: string; sectionId?: string }
): Promise<string[]> {
  const scopes = await getTeacherScopes(teacherId, tenantId);
  const rows = await prisma.student.findMany({
    where: { tenantId, isDeleted: false, status: "ACTIVE", ...studentWhereForScopes(scopes, narrow) },
    select: { userId: true },
  });
  return rows.map((r) => r.userId);
}

// ── Messaging rules ────────────────────────────

const STAFF: UserRole[] = ["PRINCIPAL", "ADMIN"];

/**
 * May `sender` START a direct conversation with `receiver`?
 * Replies inside an existing conversation are always allowed for its members.
 *  • Principal / Administration ↔ anyone in the school
 *  • Teacher ↔ Principal / Administration / other teachers
 *  • Teacher ↔ Student only if the teacher teaches that student
 *  • Teacher ↔ Parent only if the teacher teaches one of the parent's children
 *  • Student / Parent → own teachers and the school administration
 *  • Student ↔ Student, Parent ↔ Parent, Student ↔ Parent: not allowed
 */
export async function canStartConversation(
  sender: Actor,
  receiver: { id: string; role: UserRole; tenantId: string }
): Promise<boolean> {
  if (sender.userId === receiver.id) return false;
  if (sender.tenantId !== receiver.tenantId) return false;
  if (sender.role === "SUPER_ADMIN" || receiver.role === "SUPER_ADMIN") return false;
  if (STAFF.includes(sender.role)) return true;

  const tenantId = sender.tenantId;
  switch (sender.role) {
    case "TEACHER":
      if (STAFF.includes(receiver.role) || receiver.role === "TEACHER") return true;
      if (receiver.role === "STUDENT") return teacherTeachesStudent(sender.userId, receiver.id, tenantId);
      if (receiver.role === "PARENT") {
        const children = await getParentChildIds(receiver.id, tenantId);
        if (children.length === 0) return false;
        const scopes = await getTeacherScopes(sender.userId, tenantId);
        const count = await prisma.student.count({
          where: { userId: { in: children }, tenantId, isDeleted: false, ...studentWhereForScopes(scopes) },
        });
        return count > 0;
      }
      return false;
    case "STUDENT":
      if (STAFF.includes(receiver.role)) return true;
      if (receiver.role === "TEACHER") return teacherTeachesStudent(receiver.id, sender.userId, tenantId);
      return false;
    case "PARENT":
      if (STAFF.includes(receiver.role)) return true;
      if (receiver.role === "TEACHER") {
        const children = await getParentChildIds(sender.userId, tenantId);
        for (const c of children) if (await teacherTeachesStudent(receiver.id, c, tenantId)) return true;
        return false;
      }
      return false;
    default:
      return false;
  }
}

// ── Router helpers ─────────────────────────────

/** Authenticates only if an upstream mount has not already done so (defence in depth). */
export const ensureAuth: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  if (req.user) return next();
  return authMiddleware(req, res, next);
};

/** Wraps async handlers so rejections reach the global error handler. */
export function h(fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res)).catch(next);
  };
}
