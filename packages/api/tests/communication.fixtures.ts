/**
 * Shared fixtures for the people-module suites (teacher, student, parent, qa,
 * communication, report). Import FIRST: points Prisma at acadivo_test.
 * Builds a mini app with only the people routers (auth + tenant guard like
 * src/index.ts) so unrelated modules cannot break these tests.
 */
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgresql://postgres@localhost:5432/acadivo_test?schema=public";
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "test_access_secret_for_people_suites_0123456789";
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || "test_refresh_secret_for_people_suites_0123456789";
process.env.JWT_RESET_SECRET = process.env.JWT_RESET_SECRET || "test_reset_secret_for_people_suites_0123456789";
process.env.REPORT_STORAGE_DIR = process.env.REPORT_STORAGE_DIR || require("path").join(require("os").tmpdir(), "acadivo-test-reports");

import express from "express";
import { randomUUID } from "crypto";
import { prisma } from "../src/lib/prisma";
import { signToken } from "../src/utils/jwt";
import { authMiddleware } from "../src/middleware/auth";
import { tenantGuard } from "../src/middleware/tenantGuard";
import { globalErrorHandler } from "../src/middleware/errorHandler";
import teacherRoutes from "../src/modules/teacher/teacher.routes";
import studentRoutes from "../src/modules/student/student.routes";
import parentRoutes from "../src/modules/parent/parent.routes";
import qaRoutes from "../src/modules/qa/qa.routes";
import communicationRoutes from "../src/modules/communication/communication.routes";
import reportRoutes from "../src/modules/report/report.routes";
import { todayInSchoolTz } from "../src/modules/communication/access";

export { prisma };

export function buildApp() {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  const guard = [authMiddleware, tenantGuard()];
  app.use("/api/v1/teacher", ...guard, teacherRoutes);
  app.use("/api/v1/student", ...guard, studentRoutes);
  app.use("/api/v1/parent", ...guard, parentRoutes);
  app.use("/api/v1/qa", ...guard, qaRoutes);
  app.use("/api/v1/communication", ...guard, communicationRoutes);
  app.use("/api/v1/report", ...guard, reportRoutes);
  app.use(globalErrorHandler);
  return app;
}

type Role = "SUPER_ADMIN" | "PRINCIPAL" | "ADMIN" | "TEACHER" | "STUDENT" | "PARENT";

export interface FUser {
  id: string;
  uniqueId: string;
  role: Role;
  token: string;
  firstName: string;
}

const rnd = (n = 6) => randomUUID().replace(/-/g, "").slice(0, n).toUpperCase();

let creatorId: string | null = null;

/** Tenant.createdBy needs a User and User.tenantId needs a Tenant: bootstrap once with FK checks off. */
async function bootstrapCreator(): Promise<string> {
  if (creatorId) return creatorId;
  const existing = await prisma.user.findFirst({ where: { role: "SUPER_ADMIN" }, select: { id: true } });
  if (existing) return (creatorId = existing.id);
  const tenantId = randomUUID();
  const userId = randomUUID();
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
    await tx.$executeRawUnsafe(
      `INSERT INTO "User" (id, "uniqueId", email, "passwordHash", role, "tenantId", "firstName", "lastName", phone, "updatedAt") VALUES ($1, $2, $3, 'x', 'SUPER_ADMIN', $4, 'Test', 'Root', '03000000000', now())`,
      userId,
      `SA-P${rnd(5)}`,
      `root-${rnd()}@test.pk`,
      tenantId
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO "Tenant" (id, name, code, type, city, address, phone, email, "createdBy", status, "updatedAt") VALUES ($1, 'Test System', $2, 'SCHOOL', 'Islamabad', 'n/a', '0', 'sys@test.pk', $3, 'ACTIVE', now())`,
      tenantId,
      `SYS${rnd(5)}`,
      userId
    );
  });
  return (creatorId = userId);
}

export function tokenFor(u: { id: string; role: Role; tenantId: string; uniqueId: string }) {
  return signToken({ userId: u.id, role: u.role, tenantId: u.tenantId, uniqueId: u.uniqueId, type: "access" });
}

async function makeUser(tenantId: string, code: string, role: Role, first: string, last = "Khan"): Promise<FUser> {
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
  return { id: u.id, uniqueId, role, firstName: first, token: tokenFor({ id: u.id, role, tenantId, uniqueId }) };
}

export interface School {
  tenantId: string;
  code: string;
  academicYear: string;
  principal: FUser;
  admin: FUser;
  classTeacher: FUser; // class teacher of class1/A, teaches English in class1/A
  mathTeacher: FUser; // Math in class1/A and class2/A, timetable today in class1/A
  otherTeacher: FUser; // assigned nowhere
  class1: { id: string };
  class2: { id: string };
  sectionA: { id: string };
  sectionB: { id: string };
  class2A: { id: string };
  math: { id: string };
  english: { id: string };
  s1: FUser; // class1/A, parent1 (primary)
  s2: FUser; // class1/A, parent2
  s3: FUser; // class1/B, parent3
  s4: FUser; // class2/A, parent1 (sibling of s1)
  s5: FUser; // class1/A, no parent linked
  parent1: FUser;
  parent2: FUser;
  parent3: FUser;
}

export async function makeSchool(): Promise<School> {
  const creator = await bootstrapCreator();
  const code = `P${rnd(5)}`;
  const academicYear = "2026-2027";
  const tenant = await prisma.tenant.create({
    data: {
      name: `People School ${code}`,
      code,
      type: "SCHOOL",
      city: "Lahore",
      address: "1 Mall Road",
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
  const class2 = await prisma.class.create({ data: { tenantId, name: "Class 6", grade: "6", academicYear } });
  const sectionA = await prisma.section.create({ data: { tenantId, classId: class1.id, name: "A" } });
  const sectionB = await prisma.section.create({ data: { tenantId, classId: class1.id, name: "B" } });
  const class2A = await prisma.section.create({ data: { tenantId, classId: class2.id, name: "A" } });
  const math = await prisma.subject.create({ data: { tenantId, name: "Mathematics", code: `MTH-${code}` } });
  const english = await prisma.subject.create({ data: { tenantId, name: "English", code: `ENG-${code}` } });

  await prisma.teacher.create({
    data: { userId: classTeacher.id, tenantId, isClassTeacher: true, assignedClassId: class1.id, assignedSectionId: sectionA.id },
  });
  await prisma.teacher.create({ data: { userId: mathTeacher.id, tenantId } });
  await prisma.teacher.create({ data: { userId: otherTeacher.id, tenantId } });
  await prisma.teacherSubject.createMany({
    data: [
      { tenantId, teacherId: mathTeacher.id, subjectId: math.id, classId: class1.id, sectionId: sectionA.id, academicYear },
      { tenantId, teacherId: mathTeacher.id, subjectId: math.id, classId: class2.id, sectionId: class2A.id, academicYear },
      { tenantId, teacherId: classTeacher.id, subjectId: english.id, classId: class1.id, sectionId: sectionA.id, academicYear },
    ],
  });
  const { dayOfWeek } = todayInSchoolTz();
  await prisma.classSchedule.createMany({
    data: [
      { tenantId, classId: class1.id, sectionId: sectionA.id, subjectId: math.id, teacherId: mathTeacher.id, dayOfWeek, periodNumber: 1, startTime: "08:00", endTime: "08:40", academicYear },
      { tenantId, classId: class1.id, sectionId: sectionA.id, subjectId: english.id, teacherId: classTeacher.id, dayOfWeek, periodNumber: 2, startTime: "08:40", endTime: "09:20", academicYear },
      { tenantId, classId: class2.id, sectionId: class2A.id, subjectId: math.id, teacherId: mathTeacher.id, dayOfWeek: (dayOfWeek + 1) % 7, periodNumber: 3, startTime: "09:20", endTime: "10:00", academicYear },
    ],
  });

  const student = async (first: string, classId: string, sectionId: string) => {
    const u = await makeUser(tenantId, code, "STUDENT", first);
    await prisma.student.create({ data: { userId: u.id, tenantId, rollNumber: `${code}-${rnd(4)}`, classId, sectionId } });
    return u;
  };
  const s1 = await student("Sara", class1.id, sectionA.id);
  const s2 = await student("Bilal", class1.id, sectionA.id);
  const s3 = await student("Hina", class1.id, sectionB.id);
  const s4 = await student("Ali", class2.id, class2A.id);
  const s5 = await student("Zainab", class1.id, sectionA.id);

  const parent = async (first: string) => {
    const u = await makeUser(tenantId, code, "PARENT", first);
    await prisma.parent.create({ data: { userId: u.id, tenantId } });
    return u;
  };
  const parent1 = await parent("Khalid");
  const parent2 = await parent("Rubina");
  const parent3 = await parent("Nadia");
  await prisma.studentParent.createMany({
    data: [
      { tenantId, studentId: s1.id, parentId: parent1.id, relation: "FATHER", isPrimary: true },
      { tenantId, studentId: s4.id, parentId: parent1.id, relation: "FATHER", isPrimary: true },
      { tenantId, studentId: s2.id, parentId: parent2.id, relation: "MOTHER", isPrimary: true },
      { tenantId, studentId: s3.id, parentId: parent3.id, relation: "MOTHER", isPrimary: true },
    ],
  });

  return {
    tenantId, code, academicYear, principal, admin, classTeacher, mathTeacher, otherTeacher,
    class1, class2, sectionA, sectionB, class2A, math, english, s1, s2, s3, s4, s5, parent1, parent2, parent3,
  };
}

/** Attendance, homework (+submission), marks, results and fees for s1 (and a little for others). */
export async function seedAcademics(sc: School) {
  const { tenantId, academicYear } = sc;
  const today = todayInSchoolTz().isoDate;
  const dayN = (n: number) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - n);
    return d;
  };
  const statuses = ["PRESENT", "PRESENT", "LATE", "ABSENT", "PRESENT"] as const;
  await prisma.attendance.createMany({
    data: statuses.map((status, i) => ({
      tenantId, studentId: sc.s1.id, classId: sc.class1.id, sectionId: sc.sectionA.id, date: dayN(i), status, markedBy: sc.classTeacher.id,
    })),
  });
  const due = (days: number) => new Date(Date.now() + days * 86400000);
  const hwOpen = await prisma.homework.create({
    data: { tenantId, teacherId: sc.mathTeacher.id, classId: sc.class1.id, sectionId: sc.sectionA.id, subjectId: sc.math.id, title: "Fractions worksheet", description: "Q1-10", dueDate: due(3), maxMarks: 10 },
  });
  const hwDone = await prisma.homework.create({
    data: { tenantId, teacherId: sc.mathTeacher.id, classId: sc.class1.id, sectionId: sc.sectionA.id, subjectId: sc.math.id, title: "Tables 1-10", description: "Learn", dueDate: due(-1), maxMarks: 10 },
  });
  await prisma.homeworkSubmission.create({
    data: { tenantId, homeworkId: hwDone.id, studentId: sc.s1.id, submissionText: "done", submittedAt: new Date(Date.now() - 2 * 86400000), status: "SUBMITTED" },
  });
  await prisma.mark.createMany({
    data: [
      { tenantId, studentId: sc.s1.id, subjectId: sc.math.id, classId: sc.class1.id, sectionId: sc.sectionA.id, teacherId: sc.mathTeacher.id, examType: "QUIZ", totalMarks: 20, obtainedMarks: 18, percentage: 90, grade: "A+", academicYear },
      { tenantId, studentId: sc.s1.id, subjectId: sc.english.id, classId: sc.class1.id, sectionId: sc.sectionA.id, teacherId: sc.classTeacher.id, examType: "QUIZ", totalMarks: 20, obtainedMarks: 13, percentage: 65, grade: "C", academicYear },
      { tenantId, studentId: sc.s2.id, subjectId: sc.math.id, classId: sc.class1.id, sectionId: sc.sectionA.id, teacherId: sc.mathTeacher.id, examType: "QUIZ", totalMarks: 20, obtainedMarks: 10, percentage: 50, grade: "D", academicYear },
    ],
  });
  const published = await prisma.result.create({
    data: {
      tenantId, studentId: sc.s1.id, classId: sc.class1.id, sectionId: sc.sectionA.id, academicYear, term: "FIRST",
      totalMarks: 200, obtainedMarks: 160, percentage: 80, grade: "A", status: "PASS", isPublished: true, publishedAt: new Date(),
      resultDetails: {
        create: [
          { tenantId, subjectId: sc.math.id, totalMarks: 100, obtainedMarks: 90, grade: "A+" },
          { tenantId, subjectId: sc.english.id, totalMarks: 100, obtainedMarks: 70, grade: "B" },
        ],
      },
    },
  });
  const unpublished = await prisma.result.create({
    data: {
      tenantId, studentId: sc.s1.id, classId: sc.class1.id, sectionId: sc.sectionA.id, academicYear, term: "SECOND",
      totalMarks: 200, obtainedMarks: 100, percentage: 50, grade: "D", status: "PASS", isPublished: false,
    },
  });
  const s2Result = await prisma.result.create({
    data: {
      tenantId, studentId: sc.s2.id, classId: sc.class1.id, sectionId: sc.sectionA.id, academicYear, term: "FIRST",
      totalMarks: 200, obtainedMarks: 120, percentage: 60, grade: "C", status: "PASS", isPublished: true, publishedAt: new Date(),
    },
  });
  const structure = await prisma.feeStructure.create({
    data: { tenantId, name: "Monthly tuition", classId: sc.class1.id, feeType: "TUITION", amount: 5000, frequency: "MONTHLY", academicYear },
  });
  const paidRecord = await prisma.feeRecord.create({
    data: {
      tenantId, studentId: sc.s1.id, feeStructureId: structure.id, amount: 5000, finalAmount: 5000, paidAmount: 5000, balance: 0,
      status: "PAID", dueDate: due(-20), paidDate: due(-22), paymentMethod: "JAZZCASH", receiptNumber: `R-${rnd(4)}`,
    },
  });
  const partialRecord = await prisma.feeRecord.create({
    data: {
      tenantId, studentId: sc.s1.id, feeStructureId: structure.id, amount: 5000, discountAmount: 500, finalAmount: 4500, paidAmount: 2000,
      balance: 2500, status: "PARTIAL", dueDate: due(10),
    },
  });
  await prisma.feeRecord.create({
    data: { tenantId, studentId: sc.s4.id, feeStructureId: structure.id, amount: 6000, finalAmount: 6000, paidAmount: 0, balance: 6000, status: "UNPAID", dueDate: due(-3) },
  });
  return { hwOpen, hwDone, published, unpublished, s2Result, paidRecord, partialRecord };
}

export function auth(u: FUser) {
  return { Authorization: `Bearer ${u.token}` };
}

export async function notificationsFor(userId: string) {
  return prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" } });
}
