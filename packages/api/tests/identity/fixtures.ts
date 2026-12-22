/**
 * Fixtures for the identity suites (auth.*, id.*, school-admin.*).
 * Import FIRST in each test file: it points Prisma at acadivo_test before anything loads.
 * Each suite creates its own school(s) with a random code, so suites can run in parallel
 * with other teams' tests on the shared test database.
 */
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgresql://postgres@localhost:5432/acadivo_test?schema=public";
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "test_access_secret_identity_suites_0123456789abcdef";
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || "test_refresh_secret_identity_suites_0123456789abcdef";
process.env.JWT_RESET_SECRET = process.env.JWT_RESET_SECRET || "test_reset_secret_identity_suites_0123456789abcdef";

import express from "express";
import { randomUUID } from "crypto";
import bcrypt from "bcryptjs";
import { UserRole } from "@prisma/client";
import { prisma } from "../../src/lib/prisma";
import { signToken } from "../../src/utils/jwt";
import { globalErrorHandler } from "../../src/middleware/errorHandler";
import authRoutes from "../../src/modules/auth/auth.routes";
import schoolAdminRoutes from "../../src/modules/school-admin/school-admin.routes";
import { testOutbox } from "../../src/modules/auth/auth.messaging";
import { generateUniqueId } from "../../src/utils/idGenerator";

export { prisma, testOutbox };

export function buildApp() {
  const app = express();
  app.set("trust proxy", false);
  app.use(express.json({ limit: "1mb" }));
  app.use("/api/v1/auth", authRoutes);
  app.use("/api/v1/school-admin", schoolAdminRoutes);
  app.use(globalErrorHandler);
  return app;
}

export function rnd(n = 6) {
  return randomUUID().replace(/-/g, "").slice(0, n).toUpperCase();
}

/** Unique, valid Pakistani mobile in local format (03XXXXXXXXX). */
export function randomPhone(): string {
  const digits = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10)).join("");
  return `03${digits}`;
}

/** Valid 13-digit CNIC (dashed). */
export function randomCnic(): string {
  const d = Array.from({ length: 13 }, () => Math.floor(Math.random() * 10)).join("");
  return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`;
}

let creatorId: string | null = null;

/** Tenant.createdBy needs a User and User.tenantId needs a Tenant: bootstrap once with FK checks off. */
async function bootstrapCreator(): Promise<string> {
  if (creatorId) return creatorId;
  const existing = await prisma.user.findFirst({ select: { id: true } });
  if (existing) return (creatorId = existing.id);
  const tenantId = randomUUID();
  const userId = randomUUID();
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
    await tx.$executeRawUnsafe(
      `INSERT INTO "User" (id, "uniqueId", email, "passwordHash", role, "tenantId", "firstName", "lastName", phone, "updatedAt") VALUES ($1, $2, $3, 'x', 'SUPER_ADMIN', $4, 'Test', 'Root', '+923000000000', now())`,
      userId, `SA-9${rnd(3).replace(/\D/g, "1")}`, `root-${rnd()}@test.pk`, tenantId
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO "Tenant" (id, name, code, type, city, address, phone, email, "createdBy", "updatedAt") VALUES ($1, 'Test System', $2, 'SCHOOL', 'Islamabad', 'n/a', '0', 'sys@test.pk', $3, now())`,
      tenantId, `SYS${rnd(5)}`, userId
    );
  });
  return (creatorId = userId);
}

export interface TUser {
  id: string;
  uniqueId: string;
  role: UserRole;
  tenantId: string;
  token: string;
  password: string;
  phone: string;
}

export interface TSchool {
  id: string;
  code: string;
  name: string;
}

export async function createSchool(opts: { status?: "ACTIVE" | "SUSPENDED"; maxTeachers?: number; maxStudents?: number } = {}): Promise<TSchool> {
  const by = await bootstrapCreator();
  const code = `T${rnd(5)}`.replace(/[^A-Z0-9]/g, "X");
  const t = await prisma.tenant.create({
    data: {
      name: `Test School ${code}`,
      code,
      type: "SCHOOL",
      city: "Lahore",
      address: "1 Mall Road",
      phone: "0421234567",
      email: `${code.toLowerCase()}@school.pk`,
      status: opts.status ?? "ACTIVE",
      maxTeachers: opts.maxTeachers ?? 50,
      maxStudents: opts.maxStudents ?? 500,
      createdBy: by,
    },
  });
  return { id: t.id, code: t.code, name: t.name };
}

export function tokenFor(u: { id: string; role: string; tenantId: string | null; uniqueId: string }) {
  return signToken({ userId: u.id, role: u.role, tenantId: u.tenantId, uniqueId: u.uniqueId, type: "access" });
}

const hashCache = new Map<string, string>();
async function fastHash(pw: string) {
  if (!hashCache.has(pw)) hashCache.set(pw, await bcrypt.hash(pw, 4));
  return hashCache.get(pw) as string;
}

/** Create a user directly (with role profile row) — for actors in tests. */
export async function createUser(
  school: TSchool,
  role: UserRole,
  opts: { password?: string | null; phone?: string; email?: string; firstName?: string; isActive?: boolean } = {}
): Promise<TUser> {
  const password = opts.password === undefined ? "Passw0rd!" : opts.password;
  const phoneLocal = opts.phone ?? randomPhone();
  const phone = `+92${phoneLocal.slice(1)}`;
  const uniqueId = await generateUniqueId(prisma, { role, tenantId: school.id, schoolCode: school.code });
  const user = await prisma.user.create({
    data: {
      uniqueId,
      tenantId: school.id,
      role,
      firstName: opts.firstName ?? role.charAt(0) + role.slice(1).toLowerCase(),
      lastName: "Test",
      email: opts.email ?? null,
      phone,
      passwordHash: password ? await fastHash(password) : "!",
      passwordSetupRequired: !password,
      isActive: opts.isActive ?? true,
    },
  });
  if (role === "PRINCIPAL") await prisma.principal.create({ data: { userId: user.id, tenantId: school.id } });
  if (role === "ADMIN") await prisma.schoolAdmin.create({ data: { userId: user.id, tenantId: school.id } });
  if (role === "TEACHER") await prisma.teacher.create({ data: { userId: user.id, tenantId: school.id } });
  if (role === "PARENT") await prisma.parent.create({ data: { userId: user.id, tenantId: school.id } });
  return { id: user.id, uniqueId, role, tenantId: school.id, token: tokenFor(user), password: password ?? "", phone: phoneLocal };
}

export async function createClassWithSection(school: TSchool, name = `Class ${rnd(3)}`, sectionName = "A") {
  const cls = await prisma.class.create({ data: { tenantId: school.id, name, grade: "5", academicYear: "2026-27" } });
  const section = await prisma.section.create({ data: { tenantId: school.id, classId: cls.id, name: sectionName } });
  return { classId: cls.id, sectionId: section.id };
}

/** Latest 6-digit code texted to a phone (local or +92 format). */
export function lastOtpFor(phone: string): string | null {
  const e164 = phone.startsWith("+") ? phone : `+92${phone.slice(1)}`;
  for (let i = testOutbox.length - 1; i >= 0; i--) {
    const m = testOutbox[i];
    if (m.channel === "sms" && m.to === e164) {
      const match = /\b(\d{6})\b/.exec(m.body);
      if (match) return match[1];
    }
  }
  return null;
}

export function lastSmsTo(phone: string): string | null {
  const e164 = phone.startsWith("+") ? phone : `+92${phone.slice(1)}`;
  for (let i = testOutbox.length - 1; i >= 0; i--) if (testOutbox[i].channel === "sms" && testOutbox[i].to === e164) return testOutbox[i].body;
  return null;
}

export function lastResetTokenFor(email: string): string | null {
  for (let i = testOutbox.length - 1; i >= 0; i--) {
    const m = testOutbox[i];
    if (m.channel === "email" && m.to === email) return m.body.replace("reset-token:", "");
  }
  return null;
}

export async function disconnect() {
  await prisma.$disconnect();
}
