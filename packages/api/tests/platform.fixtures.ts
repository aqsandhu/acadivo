/**
 * Shared fixtures for the PLATFORM suites (super-admin.*, advertisement.*, principal.*).
 * Import FIRST: points Prisma at acadivo_test. Builds a mini app with only the platform
 * routers so unrelated modules cannot break these tests.
 */
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgresql://postgres@localhost:5432/acadivo_test?schema=public";
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "test_access_secret_for_platform_suites_0123456789";
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || "test_refresh_secret_for_platform_suites_0123456789";
process.env.JWT_RESET_SECRET = process.env.JWT_RESET_SECRET || "test_reset_secret_for_platform_suites_0123456789";

import express from "express";
import { randomUUID } from "crypto";
import { prisma } from "../src/lib/prisma";
import { signToken } from "../src/utils/jwt";
import { globalErrorHandler } from "../src/middleware/errorHandler";
import superAdminRoutes from "../src/modules/super-admin/super-admin.routes";
import advertisementRoutes from "../src/modules/advertisement/advertisement.routes";
import principalRoutes from "../src/modules/principal/principal.routes";
import type { SuperAdminPermissionKey } from "../src/middleware/superAdminPermissions";

export { prisma };

export function buildApp() {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use("/api/v1/super-admin", superAdminRoutes);
  app.use("/api/v1/advertisement", advertisementRoutes);
  app.use("/api/v1/principal", principalRoutes);
  app.use(globalErrorHandler);
  return app;
}

type Role = "SUPER_ADMIN" | "PRINCIPAL" | "ADMIN" | "TEACHER" | "STUDENT" | "PARENT";

export interface FUser {
  id: string;
  uniqueId: string;
  role: Role;
  tenantId: string;
  token: string;
  firstName: string;
}

export const rnd = (n = 6) => randomUUID().replace(/-/g, "").slice(0, n).toUpperCase();

export function tokenFor(u: { id: string; role: string; tenantId: string; uniqueId: string }) {
  return signToken({ userId: u.id, role: u.role, tenantId: u.tenantId, uniqueId: u.uniqueId, type: "access" });
}

const auth = (u: FUser) => ({ Authorization: `Bearer ${u.token}` });
export { auth };

let platform: { tenantId: string; owner: FUser } | null = null;

/** The SYSTEM tenant + an owner super admin (Tenant.createdBy ↔ User.tenantId bootstrap with FK checks off). */
export async function getPlatform(): Promise<{ tenantId: string; owner: FUser }> {
  if (platform) return platform;
  let tenant = await prisma.tenant.findFirst({ where: { code: "SYSTEM", isDeleted: {} } });
  let ownerId: string;
  if (!tenant) {
    const tenantId = randomUUID();
    ownerId = randomUUID();
    // Parallel suites may race to create it: the loser's transaction rolls back and re-reads.
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
      await tx.$executeRawUnsafe(
        `INSERT INTO "User" (id, "uniqueId", email, "passwordHash", role, "tenantId", "firstName", "lastName", phone, "updatedAt") VALUES ($1, $2, $3, 'x', 'SUPER_ADMIN', $4, 'Platform', 'Owner', '03000000000', now())`,
        ownerId,
        `SA-T${rnd(5)}`,
        `owner-${rnd()}@acadivo.test`,
        tenantId
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO "Tenant" (id, name, code, type, city, address, phone, email, "createdBy", status, "updatedAt") VALUES ($1, 'Acadivo Platform', 'SYSTEM', 'SCHOOL', 'Islamabad', 'n/a', '0', 'system@acadivo.test', $2, 'ACTIVE', now())`,
        tenantId,
        ownerId
      );
    }).catch(() => undefined);
    tenant = await prisma.tenant.findFirstOrThrow({ where: { code: "SYSTEM", isDeleted: {} } });
  }
  const owner = await prisma.user.create({
    data: {
      uniqueId: `SA-T${rnd(6)}`,
      email: `owner-${rnd()}@acadivo.test`,
      passwordHash: "x",
      role: "SUPER_ADMIN",
      tenantId: tenant.id,
      firstName: "Owner",
      lastName: "Test",
      phone: "03000000001",
      isVerified: true,
      superAdminProfile: { create: { isOwner: true, permissions: [] } },
    },
  });
  platform = { tenantId: tenant.id, owner: { id: owner.id, uniqueId: owner.uniqueId, role: "SUPER_ADMIN", tenantId: tenant.id, token: "", firstName: owner.firstName } };
  platform.owner.token = tokenFor(platform.owner);
  return platform;
}

/** A sub super admin with only some permissions. */
export async function makeSuperAdmin(permissions: SuperAdminPermissionKey[]): Promise<FUser> {
  const p = await getPlatform();
  const u = await prisma.user.create({
    data: {
      uniqueId: `SA-T${rnd(6)}`,
      email: `sa-${rnd()}@acadivo.test`,
      passwordHash: "x",
      role: "SUPER_ADMIN",
      tenantId: p.tenantId,
      firstName: "Sub",
      lastName: "Admin",
      phone: "03000000002",
      superAdminProfile: { create: { isOwner: false, permissions, createdById: p.owner.id } },
    },
  });
  const f: FUser = { id: u.id, uniqueId: u.uniqueId, role: "SUPER_ADMIN", tenantId: p.tenantId, token: "", firstName: u.firstName };
  f.token = tokenFor(f);
  return f;
}

export interface SchoolFixture {
  tenantId: string;
  code: string;
  city: string;
  province: string;
  principal: FUser;
  admin: FUser;
  teacher: FUser;
  teacher2: FUser;
  students: FUser[]; // [0],[1] in class A section A1; [2] in class B section B1
  parents: FUser[]; // parent of students[0], [1], [2]
  classA: string;
  sectionA1: string;
  classB: string;
  sectionB1: string;
  subjectId: string;
}

async function makeUser(tenantId: string, code: string, role: Exclude<Role, "SUPER_ADMIN">, firstName: string, lastName = "Test"): Promise<FUser> {
  const prefix = { PRINCIPAL: "PRN", ADMIN: "ADM", TEACHER: "TCH", STUDENT: "STD", PARENT: "PRT" }[role];
  const u = await prisma.user.create({
    data: {
      uniqueId: `${prefix}-${code}-${rnd(5)}`,
      email: `${role.toLowerCase()}-${rnd()}@school.test`,
      passwordHash: "x",
      role,
      tenantId,
      firstName,
      lastName,
      phone: `0300${Math.floor(1000000 + Math.random() * 8999999)}`,
      isVerified: true,
    },
  });
  const f: FUser = { id: u.id, uniqueId: u.uniqueId, role, tenantId, token: "", firstName };
  f.token = tokenFor(f);
  return f;
}

export async function createSchool(opts: { city?: string; province?: string; type?: "SCHOOL" | "COLLEGE" | "UNIVERSITY"; status?: "ACTIVE" | "SUSPENDED" | "INACTIVE" } = {}): Promise<SchoolFixture> {
  const p = await getPlatform();
  const code = `T${rnd(7)}`;
  const city = opts.city ?? "Lahore";
  const province = opts.province ?? "Punjab";
  const tenant = await prisma.tenant.create({
    data: {
      name: `Test School ${code}`,
      code,
      type: opts.type ?? "SCHOOL",
      city,
      province,
      address: "1 Test Road",
      phone: "0420000000",
      email: `${code.toLowerCase()}@school.test`,
      status: opts.status ?? "ACTIVE",
      subscriptionPlan: "BASIC",
      maxStudents: 300,
      maxTeachers: 25,
      createdBy: p.owner.id,
    },
  });
  const tenantId = tenant.id;
  const principal = await makeUser(tenantId, code, "PRINCIPAL", "Pervaiz", "Principal");
  await prisma.principal.create({ data: { userId: principal.id, tenantId } });
  const admin = await makeUser(tenantId, code, "ADMIN", "Amna", "Admin");
  await prisma.schoolAdmin.create({ data: { userId: admin.id, tenantId } });

  const classA = await prisma.class.create({ data: { tenantId, name: "Class 9", grade: "9", academicYear: "2026-2027" } });
  const classB = await prisma.class.create({ data: { tenantId, name: "Class 10", grade: "10", academicYear: "2026-2027" } });
  const sectionA1 = await prisma.section.create({ data: { tenantId, classId: classA.id, name: "A" } });
  const sectionB1 = await prisma.section.create({ data: { tenantId, classId: classB.id, name: "A" } });
  const subject = await prisma.subject.create({ data: { tenantId, name: "Mathematics", code: `MTH${rnd(3)}` } });

  const teacher = await makeUser(tenantId, code, "TEACHER", "Tariq", "Teacher");
  await prisma.teacher.create({ data: { userId: teacher.id, tenantId, isClassTeacher: true, assignedClassId: classA.id, assignedSectionId: sectionA1.id } });
  const teacher2 = await makeUser(tenantId, code, "TEACHER", "Tahira", "Teacher");
  await prisma.teacher.create({ data: { userId: teacher2.id, tenantId } });
  await prisma.teacherSubject.create({
    data: { teacherId: teacher2.id, subjectId: subject.id, classId: classB.id, sectionId: sectionB1.id, tenantId, academicYear: "2026-2027" },
  });

  const students: FUser[] = [];
  const parents: FUser[] = [];
  const placements = [
    [classA.id, sectionA1.id],
    [classA.id, sectionA1.id],
    [classB.id, sectionB1.id],
  ];
  for (let i = 0; i < placements.length; i++) {
    const s = await makeUser(tenantId, code, "STUDENT", `Student${i}`, "Khan");
    await prisma.student.create({ data: { userId: s.id, tenantId, rollNumber: `R${i}-${rnd(4)}`, classId: placements[i][0], sectionId: placements[i][1] } });
    const par = await makeUser(tenantId, code, "PARENT", `Parent${i}`, "Khan");
    await prisma.parent.create({ data: { userId: par.id, tenantId } });
    await prisma.studentParent.create({ data: { studentId: s.id, parentId: par.id, tenantId, relation: "FATHER" as any, isPrimary: true } });
    students.push(s);
    parents.push(par);
  }

  return {
    tenantId,
    code,
    city,
    province,
    principal,
    admin,
    teacher,
    teacher2,
    students,
    parents,
    classA: classA.id,
    sectionA1: sectionA1.id,
    classB: classB.id,
    sectionB1: sectionB1.id,
    subjectId: subject.id,
  };
}

export async function notificationsOf(userId: string) {
  return prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" } });
}
