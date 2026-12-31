/**
 * @file src/modules/school-admin/structure.service.ts
 * @description Classes, sections, subjects, class-teacher and subject-teacher assignment,
 * and per-school settings. All tenant-scoped. (Timetable lives in the timetable module.)
 */

import { AuditAction, Prisma, SettingCategory } from "@prisma/client";
import { prisma } from "../../config/database";
import { ApiError } from "../../utils/ApiError";
import { audit } from "../auth/auth.audit";
import type { Actor } from "./people.service";
import { isOwnPublicLogo } from "../academic-common/branding";
import { schoolYearMonth } from "../academic-common/dates";
import { ON_ROLL } from "../../lib/onRoll";

/** Explicit isDeleted filter that matches deleted and live rows (opt out of the soft-delete read filter). */
const INCLUDE_DELETED: Prisma.BoolFilter = {};

export function currentAcademicYear(d = new Date()): string {
  // Pakistani sessions usually start in April (schools) / August-September (colleges).
  const { year, month } = schoolYearMonth(d);
  const y = month >= 4 ? year : year - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}

// ────────────────────────────────────────────────
// Classes
// ────────────────────────────────────────────────

const classInclude = {
  sections: {
    where: { isDeleted: false },
    orderBy: { name: "asc" },
    include: {
      _count: { select: { students: { where: ON_ROLL } } },
      sectionTeachers: { where: { isClassTeacher: true }, select: { userId: true, user: { select: { uniqueId: true, firstName: true, lastName: true } } } },
    },
  },
  _count: { select: { students: { where: ON_ROLL } } },
} satisfies Prisma.ClassInclude;

function presentClass(c: Prisma.ClassGetPayload<{ include: typeof classInclude }>) {
  const { _count, sections, ...rest } = c;
  return {
    ...rest,
    studentCount: _count.students,
    sections: sections.map(({ _count: sc, sectionTeachers, ...s }) => ({
      ...s,
      studentCount: sc.students,
      classTeacher: sectionTeachers[0]
        ? { id: sectionTeachers[0].userId, uniqueId: sectionTeachers[0].user.uniqueId, fullName: `${sectionTeachers[0].user.firstName} ${sectionTeachers[0].user.lastName}`.trim() }
        : null,
    })),
  };
}

export async function createClass(actor: Actor, input: { name: string; grade?: string; academicYear: string; roomNumber?: string; capacity?: number; sections?: string[] }) {
  const dup = await prisma.class.findFirst({ where: { tenantId: actor.tenantId, name: input.name, academicYear: input.academicYear } });
  if (dup) throw ApiError.conflict("A class with this name already exists for this academic year", "CLASS_EXISTS");
  const sections = Array.from(new Set((input.sections ?? []).map((s) => s.trim().toUpperCase())));
  const created = await prisma.class.create({
    data: {
      tenantId: actor.tenantId,
      name: input.name,
      grade: input.grade?.trim() || input.name.slice(0, 20),
      academicYear: input.academicYear,
      roomNumber: input.roomNumber ?? null,
      capacity: input.capacity ?? 30,
      createdBy: actor.id,
      sections: sections.length
        ? { create: sections.map((name) => ({ tenantId: actor.tenantId, name, capacity: input.capacity ?? 30, createdBy: actor.id })) }
        : undefined,
    },
  });
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.CREATE, entityType: "Class", entityId: created.id, event: "CLASS_CREATED" });
  return getClass(actor, created.id);
}

export async function listClasses(actor: Actor, q: { academicYear?: string; includeInactive?: boolean }) {
  const rows = await prisma.class.findMany({
    where: { tenantId: actor.tenantId, ...(q.academicYear ? { academicYear: q.academicYear } : {}), ...(q.includeInactive ? {} : { isActive: true }) },
    include: classInclude,
    orderBy: [{ grade: "asc" }, { name: "asc" }],
  });
  // grade is text, so the database puts "10" before "5": order it the way people count.
  const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  rows.sort((a, b) => natural(a.grade ?? "", b.grade ?? "") || natural(a.name, b.name));
  return rows.map(presentClass);
}

export async function getClass(actor: Actor, id: string) {
  const c = await prisma.class.findFirst({ where: { id, tenantId: actor.tenantId }, include: classInclude });
  if (!c) throw ApiError.notFound("Class not found in your school", "CLASS_NOT_FOUND");
  return presentClass(c);
}

export async function updateClass(actor: Actor, id: string, input: Partial<{ name: string; grade: string; academicYear: string; roomNumber: string; capacity: number; isActive: boolean }>) {
  await getClass(actor, id);
  await prisma.class.update({ where: { id }, data: { ...input, updatedBy: actor.id } });
  return getClass(actor, id);
}

export async function deleteClass(actor: Actor, id: string) {
  const c = await getClass(actor, id);
  if (c.studentCount > 0) throw ApiError.conflict("Move or remove the students of this class first", "CLASS_HAS_STUDENTS");
  await prisma.$transaction([
    prisma.section.deleteMany({ where: { classId: id, tenantId: actor.tenantId } }),
    prisma.class.delete({ where: { id } }),
  ]);
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.DELETE, entityType: "Class", entityId: id, event: "CLASS_DELETED" });
  return { deleted: true };
}

// ────────────────────────────────────────────────
// Sections
// ────────────────────────────────────────────────

async function loadSection(actor: Actor, id: string) {
  const s = await prisma.section.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!s) throw ApiError.notFound("Section not found in your school", "SECTION_NOT_FOUND");
  return s;
}

export async function createSection(actor: Actor, input: { classId: string; name: string; capacity?: number; roomNumber?: string }) {
  await getClass(actor, input.classId);
  const name = input.name.trim().toUpperCase();
  const dup = await prisma.section.findFirst({ where: { tenantId: actor.tenantId, classId: input.classId, name, isDeleted: INCLUDE_DELETED } });
  if (dup && !dup.isDeleted) throw ApiError.conflict("This section already exists in the class", "SECTION_EXISTS");
  const section = dup
    ? await prisma.section.update({ where: { id: dup.id }, data: { isDeleted: false, deletedAt: null, isActive: true, capacity: input.capacity ?? dup.capacity, roomNumber: input.roomNumber ?? dup.roomNumber, updatedBy: actor.id } })
    : await prisma.section.create({
        data: { tenantId: actor.tenantId, classId: input.classId, name, capacity: input.capacity ?? 30, roomNumber: input.roomNumber ?? null, createdBy: actor.id },
      });
  return section;
}

export async function listSections(actor: Actor, q: { classId?: string }) {
  return prisma.section.findMany({
    where: { tenantId: actor.tenantId, ...(q.classId ? { classId: q.classId } : {}) },
    include: { class: { select: { id: true, name: true, academicYear: true, grade: true } } },
    orderBy: [{ class: { grade: "asc" } }, { name: "asc" }],
  }).then((rows) => {
    const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
    return rows.sort((a, b) => natural(a.class.grade, b.class.grade) || natural(a.class.name, b.class.name) || natural(a.name, b.name));
  });
}

export async function updateSection(actor: Actor, id: string, input: Partial<{ name: string; capacity: number; roomNumber: string | null; isActive: boolean }>) {
  const section = await loadSection(actor, id);
  const name = input.name?.trim().toUpperCase();
  if (name && name !== section.name) {
    const dup = await prisma.section.findFirst({ where: { tenantId: actor.tenantId, classId: section.classId, name, id: { not: id } }, select: { id: true } });
    if (dup) throw ApiError.conflict("This class already has a section with this name", "SECTION_EXISTS");
  }
  return prisma.section.update({
    where: { id },
    data: { ...input, ...(input.name ? { name: input.name.trim().toUpperCase() } : {}), updatedBy: actor.id },
  });
}

export async function deleteSection(actor: Actor, id: string) {
  await loadSection(actor, id);
  const students = await prisma.student.count({ where: { sectionId: id, tenantId: actor.tenantId, user: { isActive: true } } });
  if (students > 0) throw ApiError.conflict("Move or remove the students of this section first", "SECTION_HAS_STUDENTS");
  await prisma.section.delete({ where: { id } });
  return { deleted: true };
}

/** Make a teacher the class teacher of a section (null removes the current one). */
export async function setClassTeacher(actor: Actor, sectionId: string, teacherId: string | null) {
  const section = await loadSection(actor, sectionId);
  await prisma.$transaction(async (tx) => {
    const current = await tx.teacher.findMany({ where: { tenantId: actor.tenantId, assignedSectionId: sectionId, isClassTeacher: true } });
    for (const t of current) {
      await tx.teacher.update({
        where: { userId: t.userId },
        data: { isClassTeacher: false, assignedSectionId: null, assignedClassId: t.assignedClassId === section.classId ? null : t.assignedClassId },
      });
    }
    if (teacherId) {
      const teacher = await tx.teacher.findFirst({ where: { userId: teacherId, tenantId: actor.tenantId, user: { isActive: true } } });
      if (!teacher) throw ApiError.notFound("Teacher not found in your school", "TEACHER_NOT_FOUND");
      // Teacher.assignedClassId is unique (one teacher per class row); only set it when free.
      const classHolder = await tx.teacher.findFirst({ where: { assignedClassId: section.classId, NOT: { userId: teacherId } } });
      await tx.teacher.update({
        where: { userId: teacherId },
        data: {
          isClassTeacher: true,
          assignedSectionId: sectionId,
          assignedClassId: classHolder ? null : section.classId,
          updatedBy: actor.id,
        },
      });
    }
  });
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.UPDATE, entityType: "Section", entityId: sectionId, event: "CLASS_TEACHER_SET", meta: { teacherId } });
  return getClass(actor, section.classId);
}

// ────────────────────────────────────────────────
// Subjects
// ────────────────────────────────────────────────

export async function createSubject(actor: Actor, input: { name: string; code: string; description?: string; creditHours?: number }) {
  const dup = await prisma.subject.findFirst({ where: { tenantId: actor.tenantId, code: input.code, isDeleted: INCLUDE_DELETED } });
  if (dup && !dup.isDeleted) throw ApiError.conflict("A subject with this code already exists", "SUBJECT_EXISTS");
  if (dup) {
    return prisma.subject.update({
      where: { id: dup.id },
      data: { isDeleted: false, deletedAt: null, isActive: true, name: input.name, description: input.description ?? null, creditHours: input.creditHours ?? 3, updatedBy: actor.id },
    });
  }
  return prisma.subject.create({
    data: { tenantId: actor.tenantId, name: input.name, code: input.code, description: input.description ?? null, creditHours: input.creditHours ?? 3, createdBy: actor.id },
  });
}

export async function listSubjects(actor: Actor, q: { search?: string; includeInactive?: boolean }) {
  return prisma.subject.findMany({
    where: {
      tenantId: actor.tenantId,
      ...(q.includeInactive ? {} : { isActive: true }),
      ...(q.search ? { OR: [{ name: { contains: q.search, mode: "insensitive" } }, { code: { contains: q.search.toUpperCase() } }] } : {}),
    },
    orderBy: { name: "asc" },
  });
}

async function loadSubject(actor: Actor, id: string) {
  const s = await prisma.subject.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!s) throw ApiError.notFound("Subject not found in your school", "SUBJECT_NOT_FOUND");
  return s;
}

export async function updateSubject(actor: Actor, id: string, input: Partial<{ name: string; code: string; description: string; creditHours: number; isActive: boolean }>) {
  await loadSubject(actor, id);
  if (input.code) {
    const dup = await prisma.subject.findFirst({ where: { tenantId: actor.tenantId, code: input.code, NOT: { id } } });
    if (dup) throw ApiError.conflict("A subject with this code already exists", "SUBJECT_EXISTS");
  }
  return prisma.subject.update({ where: { id }, data: { ...input, updatedBy: actor.id } });
}

export async function deleteSubject(actor: Actor, id: string) {
  await loadSubject(actor, id);
  // A subject still in the timetable would stay on everyone's week as a ghost: take its periods out first.
  const periods = await prisma.classSchedule.count({ where: { tenantId: actor.tenantId, subjectId: id, isActive: true, isDeleted: false } });
  if (periods > 0) throw ApiError.conflict("This subject is in the timetable. Remove its periods first, then delete it", "SUBJECT_IN_TIMETABLE");
  await prisma.$transaction([
    prisma.teacherSubject.updateMany({ where: { subjectId: id, tenantId: actor.tenantId }, data: { isActive: false } }),
    prisma.subject.delete({ where: { id } }),
  ]);
  return { deleted: true };
}

// ────────────────────────────────────────────────
// Subject-teacher assignment
// ────────────────────────────────────────────────

const assignmentInclude = {
  teacher: { select: { userId: true, user: { select: { uniqueId: true, firstName: true, lastName: true } } } },
  subject: { select: { id: true, name: true, code: true } },
  class: { select: { id: true, name: true } },
  section: { select: { id: true, name: true } },
} satisfies Prisma.TeacherSubjectInclude;

export async function assignSubject(actor: Actor, input: { teacherId: string; subjectId: string; classId: string; sectionId: string; academicYear?: string }) {
  const [teacher, subject, section] = await Promise.all([
    prisma.teacher.findFirst({ where: { userId: input.teacherId, tenantId: actor.tenantId, user: { isActive: true } } }),
    prisma.subject.findFirst({ where: { id: input.subjectId, tenantId: actor.tenantId, isActive: true } }),
    prisma.section.findFirst({ where: { id: input.sectionId, classId: input.classId, tenantId: actor.tenantId }, include: { class: true } }),
  ]);
  if (!teacher) throw ApiError.notFound("Teacher not found in your school", "TEACHER_NOT_FOUND");
  if (!subject) throw ApiError.notFound("Subject not found in your school", "SUBJECT_NOT_FOUND");
  if (!section) throw ApiError.badRequest("Class / section not found in your school", "INVALID_CLASS_SECTION");
  const academicYear = input.academicYear ?? section.class.academicYear ?? currentAcademicYear();

  // One active teacher per subject per section: replace whoever teaches it now.
  const existing = await prisma.teacherSubject.findFirst({
    where: { tenantId: actor.tenantId, subjectId: input.subjectId, classId: input.classId, sectionId: input.sectionId, academicYear, isActive: true },
  });
  if (existing && existing.teacherId === input.teacherId) {
    return prisma.teacherSubject.findFirst({ where: { id: existing.id }, include: assignmentInclude });
  }
  const result = await prisma.$transaction(async (tx) => {
    if (existing) await tx.teacherSubject.update({ where: { id: existing.id }, data: { isActive: false, updatedBy: actor.id } });
    return tx.teacherSubject.upsert({
      where: {
        teacherId_subjectId_classId_sectionId_academicYear: {
          teacherId: input.teacherId,
          subjectId: input.subjectId,
          classId: input.classId,
          sectionId: input.sectionId,
          academicYear,
        },
      },
      create: { ...input, academicYear, tenantId: actor.tenantId, createdBy: actor.id },
      update: { isActive: true, isDeleted: false, updatedBy: actor.id },
      include: assignmentInclude,
    });
  });
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.UPDATE, entityType: "TeacherSubject", entityId: result.id, event: "SUBJECT_TEACHER_ASSIGNED", meta: { replaced: existing?.teacherId ?? null } });
  return result;
}

export async function listAssignments(actor: Actor, q: { teacherId?: string; classId?: string; sectionId?: string; subjectId?: string }) {
  const rows = await prisma.teacherSubject.findMany({
    where: { tenantId: actor.tenantId, isActive: true, ...q },
    include: { ...assignmentInclude, class: { select: { id: true, name: true, grade: true } } },
    orderBy: [{ class: { grade: "asc" } }, { section: { name: "asc" } }, { subject: { name: "asc" } }],
  });
  // Class 5 before Class 10 (grade is text in the database).
  const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  return rows.sort((a, b) => natural(a.class.grade, b.class.grade) || natural(a.class.name, b.class.name) || natural(a.section.name, b.section.name) || natural(a.subject.name, b.subject.name));
}

export async function removeAssignment(actor: Actor, id: string) {
  const a = await prisma.teacherSubject.findFirst({ where: { id, tenantId: actor.tenantId, isActive: true } });
  if (!a) throw ApiError.notFound("Assignment not found in your school", "ASSIGNMENT_NOT_FOUND");
  await prisma.teacherSubject.update({ where: { id }, data: { isActive: false, updatedBy: actor.id } });
  return { removed: true };
}

// ────────────────────────────────────────────────
// Settings
// ────────────────────────────────────────────────

export async function getSettings(actor: Actor) {
  const rows = await prisma.setting.findMany({ where: { tenantId: actor.tenantId }, orderBy: { key: "asc" } });
  return Object.fromEntries(rows.map((r) => [r.key, { value: r.value, category: r.category, description: r.description }]));
}

/** Whole-number settings and the range each may take (the same limits the settings screen shows). */
const NUMERIC_SETTING_LIMITS: Readonly<Record<string, readonly [number, number]>> = {
  late_after_minutes: [0, 120],
  absent_alert_days: [1, 30],
  passing_percentage: [0, 100],
  fee_due_day: [1, 28],
  late_fee_per_day: [0, 1_000_000],
  fee_reminder_days_before: [0, 30],
};

/** The first known setting whose value cannot be used (-5 minutes, 150 %, due day 45…), or null. */
export function firstBadSetting(entries: Array<{ key: string; value: string | number | boolean }>): string | null {
  for (const e of entries) {
    const limit = NUMERIC_SETTING_LIMITS[e.key];
    if (!limit) continue;
    const n = Number(String(e.value).trim());
    if (String(e.value).trim() === "" || !Number.isInteger(n) || n < limit[0] || n > limit[1]) return e.key;
  }
  return null;
}

export async function updateSettings(actor: Actor, entries: Array<{ key: string; value: string | number | boolean; category?: SettingCategory }>) {
  const bad = firstBadSetting(entries);
  if (bad) throw ApiError.badRequest("One of the settings has a value that cannot be used", "INVALID_SETTING", { key: bad });
  await prisma.$transaction(
    entries.map((e) =>
      prisma.setting.upsert({
        where: { tenantId_key: { tenantId: actor.tenantId, key: e.key } },
        create: { tenantId: actor.tenantId, key: e.key, value: String(e.value), category: e.category ?? "GENERAL", createdBy: actor.id },
        update: { value: String(e.value), ...(e.category ? { category: e.category } : {}), updatedBy: actor.id },
      })
    )
  );
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.UPDATE, entityType: "Setting", entityId: actor.tenantId, event: "SETTINGS_UPDATED", meta: { keys: entries.map((e) => e.key) } });
  return getSettings(actor);
}

// ────────────────────────────────────────────────
// School profile (logo, address, contact, motto) — FIX-WEB
// ────────────────────────────────────────────────

const profileSelect = { id: true, name: true, code: true, type: true, city: true, province: true, address: true, phone: true, email: true, website: true, motto: true, logo: true } as const;

export async function getSchoolProfile(actor: Actor) {
  const t = await prisma.tenant.findFirst({ where: { id: actor.tenantId, isDeleted: false }, select: profileSelect });
  if (!t) throw ApiError.notFound("School not found", "SCHOOL_NOT_FOUND");
  return t;
}

export async function updateSchoolProfile(
  actor: Actor,
  input: { address?: string; phone?: string; email?: string; website?: string | null; motto?: string | null; logo?: string | null }
) {
  if (input.logo && !isOwnPublicLogo(input.logo, actor.tenantId)) {
    throw ApiError.badRequest("Upload the logo first (Upload logo), then save", "LOGO_NOT_UPLOADED");
  }
  const blankToNull = (v: string | null | undefined) => (v === undefined ? undefined : v && v.trim() ? v.trim() : null);
  const data: Prisma.TenantUpdateInput = {
    ...(input.address !== undefined ? { address: input.address } : {}),
    ...(input.phone !== undefined ? { phone: input.phone } : {}),
    ...(input.email !== undefined ? { email: input.email } : {}),
    ...(input.website !== undefined ? { website: blankToNull(input.website) } : {}),
    ...(input.motto !== undefined ? { motto: blankToNull(input.motto) } : {}),
    ...(input.logo !== undefined ? { logo: input.logo } : {}),
    updatedByUser: { connect: { id: actor.id } },
  };
  const t = await prisma.tenant.update({ where: { id: actor.tenantId }, data, select: profileSelect });
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.UPDATE, entityType: "Tenant", entityId: actor.tenantId, event: "SCHOOL_PROFILE_UPDATED", meta: { fields: Object.keys(input) } });
  return t;
}
