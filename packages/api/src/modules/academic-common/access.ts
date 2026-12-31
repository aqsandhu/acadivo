// ─────────────────────────────────────────────
// Academic access helpers: who is acting, and what they may see.
// Every academic query goes through these so tenant + ownership rules
// live in one place:
//   STUDENT  → only self
//   PARENT   → only own linked children
//   TEACHER  → only classes/sections they are assigned to (class teacher or subject teacher)
//   PRINCIPAL / ADMIN → whole school (own tenant)
//   CASHIER → whole school, in the fee module only (their routes admit them nowhere else)
//   SUPER_ADMIN → any tenant (must pass ?tenantId= for tenant-scoped data)
// ─────────────────────────────────────────────

import { Request } from "express";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";

export type Role = "SUPER_ADMIN" | "PRINCIPAL" | "ADMIN" | "TEACHER" | "STUDENT" | "PARENT" | "CASHIER";

export interface Actor {
  userId: string;
  role: Role;
  tenantId: string;
}

export const STAFF_ROLES: Role[] = ["PRINCIPAL", "ADMIN", "SUPER_ADMIN"];

export function isStaff(actor: Actor): boolean {
  return STAFF_ROLES.includes(actor.role);
}

/** Build the acting user from req.user. SUPER_ADMIN may target a tenant with ?tenantId= or body.tenantId. */
export function getActor(req: Request): Actor {
  const u = req.user;
  if (!u) throw ApiError.unauthorized("Authentication required", "AUTH_REQUIRED");
  const userId = (u.userId || u.id) as string;
  const role = u.role as Role;
  let tenantId = u.tenantId as string | null;
  if (role === "SUPER_ADMIN") {
    const q = (req.query?.tenantId as string | undefined) || (req.body && typeof req.body === "object" ? (req.body as any).tenantId : undefined);
    tenantId = q || tenantId;
  }
  if (!tenantId) throw ApiError.badRequest("tenantId is required for this request", "TENANT_REQUIRED");
  return { userId, role, tenantId };
}

// ── Parent ↔ child ──

export async function getParentChildIds(tenantId: string, parentId: string): Promise<string[]> {
  const links = await prisma.studentParent.findMany({
    where: { tenantId, parentId, isDeleted: false },
    select: { studentId: true },
  });
  return links.map((l) => l.studentId);
}

export async function getParentUserIds(tenantId: string, studentIds: string[]): Promise<string[]> {
  if (studentIds.length === 0) return [];
  const links = await prisma.studentParent.findMany({
    where: { tenantId, studentId: { in: studentIds }, isDeleted: false },
    select: { parentId: true },
  });
  return [...new Set(links.map((l) => l.parentId))];
}

/** Map studentId → parent user ids. */
export async function getParentsByStudent(tenantId: string, studentIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (studentIds.length === 0) return map;
  const links = await prisma.studentParent.findMany({
    where: { tenantId, studentId: { in: studentIds }, isDeleted: false },
    select: { parentId: true, studentId: true },
  });
  for (const l of links) {
    const arr = map.get(l.studentId) ?? [];
    arr.push(l.parentId);
    map.set(l.studentId, arr);
  }
  return map;
}

// ── Teacher assignments ──

export interface TeacherSection {
  classId: string;
  sectionId: string;
  subjectId: string | null; // null = class-teacher assignment (all subjects for attendance)
  isClassTeacher: boolean;
}

/** All class/section(/subject) pairs a teacher is assigned to in the tenant. */
export async function getTeacherSections(tenantId: string, teacherId: string): Promise<TeacherSection[]> {
  const teacher = await prisma.teacher.findFirst({
    where: { userId: teacherId, tenantId, isDeleted: false },
    select: { assignedClassId: true, assignedSectionId: true },
  });
  if (!teacher) return [];
  const out: TeacherSection[] = [];
  if (teacher.assignedClassId) {
    if (teacher.assignedSectionId) {
      out.push({ classId: teacher.assignedClassId, sectionId: teacher.assignedSectionId, subjectId: null, isClassTeacher: true });
    } else {
      const sections = await prisma.section.findMany({
        where: { tenantId, classId: teacher.assignedClassId, isDeleted: false },
        select: { id: true },
      });
      for (const s of sections) out.push({ classId: teacher.assignedClassId, sectionId: s.id, subjectId: null, isClassTeacher: true });
    }
  }
  const subjects = await prisma.teacherSubject.findMany({
    where: { tenantId, teacherId, isActive: true, isDeleted: false },
    select: { classId: true, sectionId: true, subjectId: true },
  });
  for (const ts of subjects) out.push({ classId: ts.classId, sectionId: ts.sectionId, subjectId: ts.subjectId, isClassTeacher: false });
  return out;
}

export function teachesSection(sections: TeacherSection[], classId: string, sectionId: string): boolean {
  return sections.some((s) => s.classId === classId && s.sectionId === sectionId);
}

export function teachesSubject(sections: TeacherSection[], classId: string, sectionId: string, subjectId: string): boolean {
  return sections.some((s) => s.classId === classId && s.sectionId === sectionId && s.subjectId === subjectId);
}

/** Distinct sectionIds a teacher can see. */
export function sectionIdsOf(sections: TeacherSection[]): string[] {
  return [...new Set(sections.map((s) => s.sectionId))];
}

/** Verify a class + section exist in the tenant and belong together. */
export async function assertClassSection(tenantId: string, classId: string, sectionId?: string | null) {
  const cls = await prisma.class.findFirst({ where: { id: classId, tenantId, isDeleted: false }, select: { id: true, name: true, academicYear: true } });
  if (!cls) throw ApiError.notFound("Class not found", "CLASS_NOT_FOUND");
  let section: { id: string; name: string } | null = null;
  if (sectionId) {
    section = await prisma.section.findFirst({ where: { id: sectionId, classId, tenantId, isDeleted: false }, select: { id: true, name: true } });
    if (!section) throw ApiError.notFound("Section not found in this class", "SECTION_NOT_FOUND");
  }
  return { cls, section };
}

export async function assertSubject(tenantId: string, subjectId: string) {
  const subject = await prisma.subject.findFirst({ where: { id: subjectId, tenantId, isDeleted: false }, select: { id: true, name: true, code: true } });
  if (!subject) throw ApiError.notFound("Subject not found", "SUBJECT_NOT_FOUND");
  return subject;
}

// ── Student access ──

export interface StudentBasic {
  userId: string;
  tenantId: string;
  classId: string;
  sectionId: string;
  rollNumber: string;
}

/**
 * Make sure the actor may see this student's academic data. Returns the student.
 * Throws 404 when the student is not in the tenant, 403 when the actor may not see them.
 */
export async function assertStudentAccess(actor: Actor, studentId: string): Promise<StudentBasic> {
  const student = await prisma.student.findFirst({
    where: { userId: studentId, tenantId: actor.tenantId, isDeleted: false },
    select: { userId: true, tenantId: true, classId: true, sectionId: true, rollNumber: true },
  });
  if (!student) throw ApiError.notFound("Student not found", "STUDENT_NOT_FOUND");
  switch (actor.role) {
    case "STUDENT":
      if (studentId !== actor.userId) throw ApiError.forbidden("You can only view your own records", "NOT_OWNER");
      break;
    case "PARENT": {
      const children = await getParentChildIds(actor.tenantId, actor.userId);
      if (!children.includes(studentId)) throw ApiError.forbidden("You can only view your own children's records", "NOT_OWNER");
      break;
    }
    case "TEACHER": {
      const sections = await getTeacherSections(actor.tenantId, actor.userId);
      if (!teachesSection(sections, student.classId, student.sectionId)) {
        throw ApiError.forbidden("This student is not in a class you teach", "NOT_ASSIGNED");
      }
      break;
    }
    default:
      break; // staff, cashier
  }
  return student;
}

/**
 * Students the actor may list. Returns null for staff (= no restriction) or a list of ids.
 * For parents, an optional requested child narrows the list (403 if not theirs).
 */
export async function scopedStudentIds(actor: Actor, requestedStudentId?: string): Promise<string[] | null> {
  if (actor.role === "STUDENT") {
    if (requestedStudentId && requestedStudentId !== actor.userId) throw ApiError.forbidden("You can only view your own records", "NOT_OWNER");
    return [actor.userId];
  }
  if (actor.role === "PARENT") {
    const children = await getParentChildIds(actor.tenantId, actor.userId);
    if (requestedStudentId) {
      if (!children.includes(requestedStudentId)) throw ApiError.forbidden("You can only view your own children's records", "NOT_OWNER");
      return [requestedStudentId];
    }
    return children;
  }
  if (requestedStudentId) {
    await assertStudentAccess(actor, requestedStudentId);
    return [requestedStudentId];
  }
  return null;
}

/** Active students of a section (or whole class when sectionId omitted). */
export async function getSectionStudentIds(tenantId: string, classId: string, sectionId?: string | null): Promise<string[]> {
  const students = await prisma.student.findMany({
    where: { tenantId, classId, ...(sectionId ? { sectionId } : {}), isDeleted: false, status: "ACTIVE" },
    select: { userId: true },
  });
  return students.map((s) => s.userId);
}

export function fullName(u?: { firstName?: string | null; lastName?: string | null } | null): string {
  if (!u) return "";
  return `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim();
}

/** Parse page/limit from query with sane bounds. */
export function pageParams(query: any, defaultLimit = 20): { page: number; limit: number; skip: number } {
  const page = Math.max(1, parseInt(String(query?.page ?? "1"), 10) || 1);
  const rawLimit = parseInt(String(query?.limit ?? query?.pageSize ?? defaultLimit), 10) || defaultLimit;
  const limit = Math.min(200, Math.max(1, rawLimit));
  return { page, limit, skip: (page - 1) * limit };
}

export function pageMeta(page: number, limit: number, total: number) {
  return { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}
