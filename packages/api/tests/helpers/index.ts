/**
 * Shared test helpers for API suites.
 *
 *   import { app, request, loginAs, createTenant, createUser } from "../helpers";
 *
 *   const { token, user, tenant } = await loginAs("TEACHER");
 *   await request(app).get("/api/v1/users/me").set("Authorization", `Bearer ${token}`);
 *
 * Everything is created in the test database with unique codes/ids, so suites never collide
 * even when the database is not reset between them.
 */
import "../setup/env";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import request from "supertest";
import type { Tenant, User, UserRole, Prisma } from "@prisma/client";
import { prisma } from "../../src/lib/prisma";
import { signToken } from "../../src/utils/jwt";
import { generateUniqueId, parentIdFromStudentId } from "../../src/utils/idGenerator";
import { truncateAll } from "../setup/db";

export { request, prisma };

/** The full Express app (all routers mounted exactly like production). Loaded lazily. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cachedApp: any;
export function getApp() {
  if (!cachedApp) cachedApp = require("../../src/app").app;
  return cachedApp;
}
/** Convenience proxy so suites can write `request(app)`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const app: any = (req: unknown, res: unknown, next: unknown) => getApp()(req, res, next);

export const TEST_PASSWORD = "Test@12345";
let cachedHash: string | null = null;
async function passwordHash(password = TEST_PASSWORD): Promise<string> {
  if (password !== TEST_PASSWORD) return bcrypt.hash(password, 4);
  if (!cachedHash) cachedHash = await bcrypt.hash(TEST_PASSWORD, 4);
  return cachedHash;
}

const rnd = (n = 6) => crypto.randomBytes(n).toString("hex").toUpperCase().slice(0, n);
let tenantSeq = Math.floor(Math.random() * 30_000_000);
const tenantCode = () => `T${(tenantSeq++).toString(36).toUpperCase().padStart(5, "0")}`; // never the same twice in a run
let phoneSeq = Math.floor(Math.random() * 800000);
export const uniquePhone = () => `+92300${String(1000000 + (phoneSeq++ % 8999999)).padStart(7, "0")}`;

/** Empty the whole test database. */
export const resetDb = truncateAll;

// ── Tenants ──────────────────────────────────────

export async function createTenant(overrides: Partial<Prisma.TenantUncheckedCreateInput> = {}): Promise<Tenant> {
  const code = overrides.code ?? tenantCode();
  return prisma.tenant.create({
    data: {
      name: `Test School ${code}`,
      code,
      type: "SCHOOL",
      city: "Lahore",
      address: "1 Test Road, Lahore",
      phone: "+924200000000",
      email: `office@${code.toLowerCase()}.test`,
      status: "ACTIVE",
      subscriptionPlan: "STANDARD",
      maxTeachers: 100,
      maxStudents: 1000,
      ...overrides,
    },
  });
}

/** The internal tenant super admins belong to. */
export async function systemTenant(): Promise<Tenant> {
  return prisma.tenant.upsert({
    where: { code: "SYSTEM" },
    update: {},
    create: { name: "Acadivo Platform", code: "SYSTEM", type: "SCHOOL", city: "Islamabad", address: "HQ", phone: "+925100000000", email: "platform@acadivo.test", status: "ACTIVE" },
  });
}

export async function createClassWithSection(tenantId: string, opts: { className?: string; grade?: string; sectionName?: string } = {}) {
  const cls = await prisma.class.create({ data: { tenantId, name: opts.className ?? `Class ${rnd(3)}`, grade: opts.grade ?? "5", academicYear: "2026-2027" } });
  const section = await prisma.section.create({ data: { tenantId, classId: cls.id, name: opts.sectionName ?? "A" } });
  return { class: cls, section };
}

// ── Users ────────────────────────────────────────

export interface CreateUserOptions extends Partial<Omit<Prisma.UserUncheckedCreateInput, "role" | "tenantId" | "passwordHash">> {
  tenant?: Tenant;
  tenantId?: string;
  password?: string;
  /** STUDENT: class/section to enrol in (created when omitted). */
  classId?: string;
  sectionId?: string;
  rollNumber?: string;
  /** PARENT: link to this student (the parent gets PRT-<same number> as ID). */
  childId?: string;
}

/**
 * Create a user of the given role with its role profile row (Teacher, Student, Parent …).
 * A tenant is created when none is given; SUPER_ADMIN always lives in the SYSTEM tenant.
 */
export async function createUser(role: UserRole, options: CreateUserOptions = {}): Promise<User & { tenant: Tenant }> {
  const { tenant: givenTenant, tenantId: givenTenantId, password, classId, sectionId, rollNumber, childId, ...fields } = options;
  const tenant =
    role === "SUPER_ADMIN"
      ? await systemTenant()
      : givenTenant ?? (givenTenantId ? await prisma.tenant.findUniqueOrThrow({ where: { id: givenTenantId } }) : await createTenant());

  let uniqueId = fields.uniqueId;
  if (!uniqueId && role === "PARENT" && childId) {
    const child = await prisma.user.findUniqueOrThrow({ where: { id: childId }, select: { uniqueId: true } });
    const candidate = parentIdFromStudentId(child.uniqueId);
    if (!(await prisma.user.findUnique({ where: { uniqueId: candidate }, select: { id: true } }))) uniqueId = candidate;
  }
  if (!uniqueId) uniqueId = await generateUniqueId(prisma, { role, tenantId: tenant.id, schoolCode: tenant.code });

  const user = await prisma.user.create({
    data: {
      firstName: "Test",
      lastName: role.charAt(0) + role.slice(1).toLowerCase(),
      email: `${uniqueId.toLowerCase()}@example.test`,
      phone: uniquePhone(),
      isActive: true,
      isVerified: true,
      ...fields,
      uniqueId,
      role,
      tenantId: tenant.id,
      passwordHash: await passwordHash(password),
    },
  });

  switch (role) {
    case "SUPER_ADMIN":
      await prisma.superAdminProfile.create({ data: { userId: user.id, isOwner: true } });
      break;
    case "PRINCIPAL":
      await prisma.principal.create({ data: { userId: user.id, tenantId: tenant.id } });
      break;
    case "ADMIN":
      await prisma.schoolAdmin.create({ data: { userId: user.id, tenantId: tenant.id } });
      break;
    case "TEACHER":
      await prisma.teacher.create({ data: { userId: user.id, tenantId: tenant.id } });
      break;
    case "STUDENT": {
      let cId = classId;
      let sId = sectionId;
      if (!cId || !sId) {
        const made = await createClassWithSection(tenant.id);
        cId = made.class.id;
        sId = made.section.id;
      }
      await prisma.student.create({ data: { userId: user.id, tenantId: tenant.id, rollNumber: rollNumber ?? rnd(6), classId: cId, sectionId: sId } });
      break;
    }
    case "PARENT":
      await prisma.parent.create({ data: { userId: user.id, tenantId: tenant.id } });
      if (childId) await linkParent(user.id, childId, tenant.id);
      break;
    case "DRIVER":
      await prisma.driver.create({ data: { userId: user.id, tenantId: tenant.id } });
      break;
    case "ALUMNI":
      await prisma.alumniProfile.create({ data: { userId: user.id, tenantId: tenant.id, batchYear: 2024, formerStudentId: uniqueId.replace(/^ALM-/, "STD-") } });
      break;
  }
  return { ...user, tenant };
}

export async function linkParent(parentId: string, studentId: string, tenantId: string, isPrimary = true) {
  return prisma.studentParent.create({ data: { parentId, studentId, tenantId, relation: "FATHER", isPrimary } });
}

// ── Auth ─────────────────────────────────────────

/** A valid access token for an existing user (same shape the login endpoint issues). */
export function tokenFor(user: Pick<User, "id" | "role" | "tenantId" | "uniqueId">): string {
  return signToken({ userId: user.id, role: user.role, tenantId: user.tenantId, uniqueId: user.uniqueId, type: "access" });
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export interface Session {
  token: string;
  /** Ready-to-use header object: `.set(session.auth)`. */
  auth: { Authorization: string };
  user: User & { tenant: Tenant };
  tenant: Tenant;
}

/** Create a user with the role (or reuse `options.user`) and return a signed-in session. */
export async function loginAs(role: UserRole, options: CreateUserOptions & { user?: User & { tenant: Tenant } } = {}): Promise<Session> {
  const { user: existing, ...rest } = options;
  const user = existing ?? (await createUser(role, rest));
  const token = tokenFor(user);
  return { token, auth: bearer(token), user, tenant: user.tenant };
}

/** Sign in through the real POST /api/v1/auth/login endpoint (exercises the auth module). */
export async function loginViaApi(uniqueId: string, password = TEST_PASSWORD) {
  const res = await request(getApp()).post("/api/v1/auth/login").send({ uniqueId, password });
  return { res, token: res.body?.data?.tokens?.accessToken as string | undefined };
}
