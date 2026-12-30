/**
 * Shared fixtures for the academic test suites (attendance, homework, timetable,
 * exam, mark, result, fee). Must be imported FIRST in each test file: it points
 * Prisma at the acadivo_test database before anything else loads.
 */
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgresql://postgres@localhost:5432/acadivo_test?schema=public";
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "test_access_secret_for_academic_suites_0123456789";
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || "test_refresh_secret_for_academic_suites_0123456789";
process.env.JWT_RESET_SECRET = process.env.JWT_RESET_SECRET || "test_reset_secret_for_academic_suites_0123456789";

import express from "express";
import { randomUUID } from "crypto";
import { prisma } from "../../src/lib/prisma";
import { signToken } from "../../src/utils/jwt";
import { globalErrorHandler } from "../../src/middleware/errorHandler";
import { localizeErrorResponses } from "../../src/middleware/localizeErrors";
import attendanceRoutes from "../../src/modules/attendance/attendance.routes";
import homeworkRoutes from "../../src/modules/homework/homework.routes";
import timetableRoutes from "../../src/modules/timetable/timetable.routes";
import examRoutes from "../../src/modules/exam/exam.routes";
import markRoutes from "../../src/modules/mark/mark.routes";
import resultRoutes from "../../src/modules/result/result.routes";
import feeRoutes from "../../src/modules/fee/fee.routes";
import { notifyLog } from "../../src/modules/academic-common/notify";

export { prisma, notifyLog };

export function buildApp() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use(localizeErrorResponses); // as in src/app.ts: errors in the reader's language
  app.use("/api/v1/attendance", attendanceRoutes);
  app.use("/api/v1/homework", homeworkRoutes);
  app.use("/api/v1/timetable", timetableRoutes);
  app.use("/api/v1/exams", examRoutes);
  app.use("/api/v1/marks", markRoutes);
  app.use("/api/v1/result", resultRoutes);
  app.use("/api/v1/fee", feeRoutes);
  app.use(globalErrorHandler);
  return app;
}

type Role = "SUPER_ADMIN" | "PRINCIPAL" | "ADMIN" | "TEACHER" | "STUDENT" | "PARENT";

export interface FUser {
  id: string;
  uniqueId: string;
  role: Role;
  token: string;
}

function rnd(n = 6) {
  return randomUUID().replace(/-/g, "").slice(0, n).toUpperCase();
}

let bootstrapUserId: string | null = null;

/** Tenant.createdBy needs a User and User.tenantId needs a Tenant: bootstrap once with FK checks off. */
async function bootstrapCreator(): Promise<string> {
  if (bootstrapUserId) return bootstrapUserId;
  const existing = await prisma.user.findFirst({ select: { id: true } });
  if (existing) return (bootstrapUserId = existing.id);
  const tenantId = randomUUID();
  const userId = randomUUID();
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
    await tx.$executeRawUnsafe(
      `INSERT INTO "User" (id, "uniqueId", email, "passwordHash", role, "tenantId", "firstName", "lastName", phone, "updatedAt") VALUES ($1, $2, $3, 'x', 'SUPER_ADMIN', $4, 'Test', 'Root', '03000000000', now())`,
      userId, `SA-T${rnd(5)}`, `root-${rnd()}@test.pk`, tenantId
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO "Tenant" (id, name, code, type, city, address, phone, email, "createdBy", "updatedAt") VALUES ($1, 'Test System', $2, 'SCHOOL', 'Islamabad', 'n/a', '0', 'sys@test.pk', $3, now())`,
      tenantId, `SYS${rnd(5)}`, userId
    );
  });
  return (bootstrapUserId = userId);
}

export function tokenFor(u: { id: string; role: Role; tenantId: string | null; uniqueId: string }) {
  return signToken({ userId: u.id, role: u.role, tenantId: u.tenantId, uniqueId: u.uniqueId, type: "access" });
}

async function makeUser(tenantId: string, code: string, role: Role, first: string, last = "Test"): Promise<FUser> {
  const prefix = { SUPER_ADMIN: "SA", PRINCIPAL: "PRN", ADMIN: "ADM", TEACHER: "TCH", STUDENT: "STD", PARENT: "PRT" }[role];
  const uniqueId = `${prefix}-${code}-${rnd(4)}`;
  const u = await prisma.user.create({
    data: {
      uniqueId,
      email: `${uniqueId.toLowerCase()}@test.pk`,
      passwordHash: "x",
      role,
      tenantId,
      firstName: first,
      lastName: last,
      phone: "03001234567",
      isActive: true,
    },
  });
  return { id: u.id, uniqueId, role, token: tokenFor({ id: u.id, role, tenantId, uniqueId }) };
}

export interface School {
  tenantId: string;
  code: string;
  academicYear: string;
  principal: FUser;
  admin: FUser;
  classTeacher: FUser; // class teacher of class1/sectionA
  mathTeacher: FUser; // teaches Math in class1/sectionA
  otherTeacher: FUser; // not assigned anywhere
  class1: { id: string };
  sectionA: { id: string };
  sectionB: { id: string };
  math: { id: string };
  english: { id: string };
  s1: FUser; // section A
  s2: FUser; // section A
  s3: FUser; // section B
  parent1: FUser; // parent of s1
  parent3: FUser; // parent of s3
}

export async function makeSchool(): Promise<School> {
  const creator = await bootstrapCreator();
  const code = `T${rnd(5)}`;
  const academicYear = "2026-2027";
  const tenant = await prisma.tenant.create({
    data: {
      name: `Test School ${code}`,
      code,
      type: "SCHOOL",
      city: "Lahore",
      address: "1 Test Road",
      phone: "042000000",
      email: `${code.toLowerCase()}@test.pk`,
      status: "ACTIVE",
      createdBy: creator,
    },
  });
  const tenantId = tenant.id;
  const principal = await makeUser(tenantId, code, "PRINCIPAL", "Pervaiz");
  const admin = await makeUser(tenantId, code, "ADMIN", "Amna");
  const classTeacher = await makeUser(tenantId, code, "TEACHER", "Tariq");
  const mathTeacher = await makeUser(tenantId, code, "TEACHER", "Maryam");
  const otherTeacher = await makeUser(tenantId, code, "TEACHER", "Osman");

  const class1 = await prisma.class.create({ data: { tenantId, name: "Class 5", grade: "5", academicYear } });
  const sectionA = await prisma.section.create({ data: { tenantId, classId: class1.id, name: "A" } });
  const sectionB = await prisma.section.create({ data: { tenantId, classId: class1.id, name: "B" } });
  const math = await prisma.subject.create({ data: { tenantId, name: "Mathematics", code: `MTH-${code}` } });
  const english = await prisma.subject.create({ data: { tenantId, name: "English", code: `ENG-${code}` } });

  await prisma.teacher.create({ data: { userId: classTeacher.id, tenantId, isClassTeacher: true, assignedClassId: class1.id, assignedSectionId: sectionA.id } });
  await prisma.teacher.create({ data: { userId: mathTeacher.id, tenantId } });
  await prisma.teacher.create({ data: { userId: otherTeacher.id, tenantId } });
  await prisma.teacherSubject.create({ data: { tenantId, teacherId: mathTeacher.id, subjectId: math.id, classId: class1.id, sectionId: sectionA.id, academicYear } });
  await prisma.teacherSubject.create({ data: { tenantId, teacherId: classTeacher.id, subjectId: english.id, classId: class1.id, sectionId: sectionA.id, academicYear } });

  const s1 = await makeUser(tenantId, code, "STUDENT", "Sara");
  const s2 = await makeUser(tenantId, code, "STUDENT", "Bilal");
  const s3 = await makeUser(tenantId, code, "STUDENT", "Hina");
  await prisma.student.create({ data: { userId: s1.id, tenantId, rollNumber: `${code}-1`, classId: class1.id, sectionId: sectionA.id } });
  await prisma.student.create({ data: { userId: s2.id, tenantId, rollNumber: `${code}-2`, classId: class1.id, sectionId: sectionA.id } });
  await prisma.student.create({ data: { userId: s3.id, tenantId, rollNumber: `${code}-3`, classId: class1.id, sectionId: sectionB.id } });

  const parent1 = await makeUser(tenantId, code, "PARENT", "Khalid");
  const parent3 = await makeUser(tenantId, code, "PARENT", "Nadia");
  await prisma.parent.create({ data: { userId: parent1.id, tenantId } });
  await prisma.parent.create({ data: { userId: parent3.id, tenantId } });
  await prisma.studentParent.create({ data: { tenantId, studentId: s1.id, parentId: parent1.id, relation: "FATHER", isPrimary: true } });
  await prisma.studentParent.create({ data: { tenantId, studentId: s3.id, parentId: parent3.id, relation: "MOTHER", isPrimary: true } });

  return {
    tenantId, code, academicYear, principal, admin, classTeacher, mathTeacher, otherTeacher,
    class1, sectionA, sectionB, math, english, s1, s2, s3, parent1, parent3,
  };
}

/** Make a sibling of s1 (same parent) in section B. */
export async function addSibling(school: School, first = "Ali"): Promise<FUser> {
  const sib = await makeUser(school.tenantId, school.code, "STUDENT", first);
  await prisma.student.create({ data: { userId: sib.id, tenantId: school.tenantId, rollNumber: `${school.code}-${rnd(3)}`, classId: school.class1.id, sectionId: school.sectionB.id } });
  await prisma.studentParent.create({ data: { tenantId: school.tenantId, studentId: sib.id, parentId: school.parent1.id, relation: "FATHER" } });
  return sib;
}

export function auth(u: FUser) {
  return { Authorization: `Bearer ${u.token}` };
}

/** YYYY-MM-DD of today in Pakistan (UTC+5). */
export function pkToday(): string {
  return new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10);
}

export function pkDaysAgo(n: number): string {
  return new Date(Date.now() + 5 * 3600 * 1000 - n * 86400000).toISOString().slice(0, 10);
}

export async function notificationsFor(userId: string) {
  return prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" } });
}
