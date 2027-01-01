/**
 * @file src/modules/school-admin/people.service.ts
 * @description Teachers, students, parents and administration staff of one school.
 * Every query is scoped to the actor's tenant; ids from the URL are always re-checked
 * against that tenant (no cross-school access).
 *
 * IDs are generated on create (utils/idGenerator). A new parent gets the child's ID with
 * STD → PRT. A sibling links to the existing parent (matched by CNIC, phone or explicit ID).
 */

import { AuditAction, AuditSeverity, ParentRelation, Prisma, UserRole } from "@prisma/client";
import { prisma } from "../../config/database";
import { ApiError } from "../../utils/ApiError";
import { generateUniqueId, parentIdFromStudentId, parseUniqueId, normalizeUniqueId } from "../../utils/idGenerator";
import { audit } from "../auth/auth.audit";
import { sendSms } from "../auth/auth.messaging";
import { initialCredentials } from "../auth/initialCredentials";
import { revokeAllForUser } from "../auth/token.service";
import { cnicLookupHash, maskCnic, maskPhone, normalizePkPhone, protectCnic, revealCnic } from "../auth/identity.utils";
import { sendNotification } from "./notify.adapter";
import { tpl } from "../../i18n/notificationTemplates";
import type { ListQuery } from "./school-admin.validator";
import { ON_ROLL } from "../../lib/onRoll";

type Tx = Prisma.TransactionClient;

export interface Actor {
  id: string;
  tenantId: string;
  role: string;
  ipAddress?: string;
  userAgent?: string;
}

// ────────────────────────────────────────────────
// Shared helpers
// ────────────────────────────────────────────────

export async function getSchool(tenantId: string) {
  const t = await prisma.tenant.findFirst({
    where: { id: tenantId },
    select: { id: true, code: true, name: true, maxTeachers: true, maxStudents: true },
  });
  if (!t) throw ApiError.notFound("School not found", "SCHOOL_NOT_FOUND");
  return t;
}

interface PersonInput {
  firstName: string;
  lastName?: string;
  email?: string;
  phone?: string;
  cnic?: string;
  gender?: "MALE" | "FEMALE" | "OTHER";
  dateOfBirth?: Date;
  address?: string;
  city?: string;
  password?: string;
}

function requirePhone(phone: string | undefined): string {
  const p = normalizePkPhone(phone);
  if (!p) throw ApiError.badRequest("A valid Pakistani mobile number is required", "INVALID_PHONE");
  return p;
}

async function assertEmailFree(db: Tx | typeof prisma, tenantId: string, email: string | undefined | null, exceptUserId?: string) {
  if (!email) return;
  const clash = await db.user.findFirst({
    where: { tenantId, email: email.toLowerCase(), ...(exceptUserId ? { NOT: { id: exceptUserId } } : {}) },
    select: { id: true },
  });
  if (clash) throw ApiError.conflict("This email is already used by another account in your school", "EMAIL_EXISTS");
}

function userCreateData(
  tenantId: string,
  role: UserRole,
  uniqueId: string,
  p: PersonInput,
  phone: string,
  creds: { passwordHash: string; passwordSetupRequired: boolean; mustChangePassword?: boolean },
  actorId: string
): Prisma.UserUncheckedCreateInput {
  const { cnic, cnicHash } = protectCnic(p.cnic);
  return {
    uniqueId,
    tenantId,
    role,
    firstName: p.firstName.trim(),
    lastName: (p.lastName ?? "").trim(),
    email: p.email ? p.email.toLowerCase() : null,
    phone,
    cnic,
    cnicHash,
    gender: p.gender ?? null,
    dateOfBirth: p.dateOfBirth ?? null,
    address: p.address ?? null,
    city: p.city ?? null,
    ...creds,
    createdBy: actorId,
  };
}

function userUpdateData(p: Partial<PersonInput>, actorId: string): Prisma.UserUncheckedUpdateInput {
  const data: Prisma.UserUncheckedUpdateInput = { updatedBy: actorId };
  if (p.firstName !== undefined) data.firstName = p.firstName.trim();
  if (p.lastName !== undefined) data.lastName = (p.lastName ?? "").trim();
  if (p.email !== undefined) data.email = p.email ? p.email.toLowerCase() : null;
  if (p.phone !== undefined) data.phone = requirePhone(p.phone);
  if (p.cnic !== undefined) Object.assign(data, protectCnic(p.cnic));
  if (p.gender !== undefined) data.gender = p.gender;
  if (p.dateOfBirth !== undefined) data.dateOfBirth = p.dateOfBirth;
  if (p.address !== undefined) data.address = p.address;
  if (p.city !== undefined) data.city = p.city;
  return data;
}

const userPublicSelect = {
  id: true,
  uniqueId: true,
  role: true,
  firstName: true,
  lastName: true,
  email: true,
  phone: true,
  cnic: true,
  gender: true,
  dateOfBirth: true,
  address: true,
  city: true,
  avatar: true,
  isActive: true,
  isVerified: true,
  passwordSetupRequired: true,
  twoFactorEnabled: true,
  lastLoginAt: true,
  lockUntil: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

type PublicUser = Prisma.UserGetPayload<{ select: typeof userPublicSelect }>;

/**
 * Shape a user row for admin screens. The full CNIC / B-Form is only revealed on single-record
 * (detail) responses; list responses carry the masked value only (`full = false`), so a page of
 * 100 people never ships 100 identity numbers to the browser.
 */
export function presentUser(u: PublicUser, full = true) {
  const { cnic, lockUntil, ...rest } = u;
  return {
    ...rest,
    fullName: `${u.firstName} ${u.lastName}`.trim(),
    cnic: full ? revealCnic(cnic) : null,
    cnicMasked: maskCnic(cnic),
    isLocked: !!lockUntil && lockUntil > new Date(),
  };
}

function statusWhere(status: ListQuery["status"]): Prisma.UserWhereInput {
  if (status === "active") return { isActive: true };
  if (status === "inactive") return { isActive: false };
  return {};
}

function searchWhere(search?: string): Prisma.UserWhereInput {
  if (!search) return {};
  const s = search.trim();
  const phone = normalizePkPhone(s);
  // "Ahmed Butt": every word must match a name or the ID (a full name is how people search).
  const words = s.split(/\s+/).filter(Boolean).slice(0, 4);
  const byWords: Prisma.UserWhereInput[] =
    words.length > 1
      ? [
          {
            AND: words.map((w) => ({
              OR: [{ firstName: { contains: w, mode: "insensitive" as const } }, { lastName: { contains: w, mode: "insensitive" as const } }, { uniqueId: { contains: w.toUpperCase() } }],
            })),
          },
        ]
      : [];
  return {
    OR: [
      ...byWords,
      { firstName: { contains: s, mode: "insensitive" } },
      { lastName: { contains: s, mode: "insensitive" } },
      { uniqueId: { contains: s.toUpperCase() } },
      { email: { contains: s, mode: "insensitive" } },
      ...(phone ? [{ phone }] : [{ phone: { contains: s } }]),
      ...(cnicLookupHash(s) ? [{ cnicHash: cnicLookupHash(s) as string }] : []),
    ],
  };
}

function userOrder(q: ListQuery): Prisma.UserOrderByWithRelationInput[] {
  if (q.sortBy === "name") return [{ firstName: q.sortOrder }, { lastName: q.sortOrder }];
  if (q.sortBy === "uniqueId") return [{ uniqueId: q.sortOrder }];
  return [{ createdAt: q.sortOrder }];
}

export function pageMeta(page: number, limit: number, total: number) {
  return { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

async function welcomeSms(phone: string | null, text: string) {
  if (!phone) return;
  await sendSms(phone, text);
}

function firstLoginHint(uniqueId: string) {
  return `Open the Acadivo app or website, choose "First time here?", enter ${uniqueId} and set your password with the code we text you.`;
}

const GIVEN_PASSWORD_HINT = "Log in with this ID and the password given by your school.";

async function loadUserInTenant(tenantId: string, id: string, role?: UserRole | UserRole[]) {
  const user = await prisma.user.findFirst({
    where: { id, tenantId, ...(role ? { role: Array.isArray(role) ? { in: role } : role } : {}) },
    select: userPublicSelect,
  });
  if (!user) throw ApiError.notFound("Record not found in your school", "NOT_FOUND");
  return user;
}

// ────────────────────────────────────────────────
// Generic account actions (any user in the school)
// ────────────────────────────────────────────────

const MANAGEABLE_ROLES: UserRole[] = ["TEACHER", "STUDENT", "PARENT", "ADMIN", "DRIVER", "ALUMNI", "CASHIER"];

function assertCanManage(actor: Actor, target: { role: UserRole; id: string }) {
  if (target.id === actor.id) throw ApiError.badRequest("You cannot change your own account status here", "SELF_ACTION");
  if (!MANAGEABLE_ROLES.includes(target.role)) {
    throw ApiError.forbidden("This account can only be managed by the platform administrator", "NOT_MANAGEABLE");
  }
  if (target.role === "ADMIN" && actor.role !== "PRINCIPAL") {
    throw ApiError.forbidden("Only the principal can manage administration staff accounts", "PRINCIPAL_ONLY");
  }
}

export async function setUserActive(actor: Actor, userId: string, active: boolean) {
  const user = await loadUserInTenant(actor.tenantId, userId);
  assertCanManage(actor, user);
  // Same rule as the cash office's own account page: cash in an open drawer is counted first.
  if (!active && user.role === "CASHIER" && (await prisma.cashSession.findUnique({ where: { openKey: user.id }, select: { id: true } }))) {
    throw ApiError.conflict("This cashier's drawer is still open. It has to be counted and closed first.", "DRAWER_STILL_OPEN");
  }
  await prisma.user.update({ where: { id: user.id }, data: { isActive: active, updatedBy: actor.id } });
  if (!active) await revokeAllForUser(user.id, "deactivated");
  await audit({
    tenantId: actor.tenantId,
    userId: actor.id,
    action: active ? AuditAction.ACTIVATE : AuditAction.SUSPEND,
    entityType: "User",
    entityId: user.id,
    event: active ? "USER_ACTIVATED" : "USER_DEACTIVATED",
    severity: AuditSeverity.MEDIUM,
    meta: { role: user.role, uniqueId: user.uniqueId },
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
  });
  return { id: user.id, uniqueId: user.uniqueId, isActive: active };
}

export async function getUserForAction(actor: Actor, userId: string) {
  const user = await loadUserInTenant(actor.tenantId, userId);
  assertCanManage(actor, user);
  return user;
}

// ────────────────────────────────────────────────
// "Are you sure?" checks before a person is saved
// ────────────────────────────────────────────────

export interface PeopleCheckInput {
  kind: "TEACHER" | "STUDENT";
  phone?: string;
  cnic?: string;
  bForm?: string;
  sectionId?: string;
  /** The person being edited (never compared with themselves). */
  exceptId?: string;
}

export type PeopleWarning =
  | { code: "SAME_PHONE" | "SAME_CNIC" | "SAME_BFORM"; person: { id: string; uniqueId: string; fullName: string; isActive: boolean } }
  | { code: "SECTION_FULL" | "CLASS_FULL"; className: string; sectionName: string | null; count: number; capacity: number };

/**
 * What the office should know before saving: the same person may already be there (a second teacher
 * with this mobile number, a second student with this B-Form number), or the class is full. These are
 * warnings, not rules: two teachers can share a phone and a school may squeeze in one more child, so
 * the save itself never refuses them.
 */
export async function checkPerson(actor: Actor, input: PeopleCheckInput): Promise<{ warnings: PeopleWarning[] }> {
  const { tenantId } = actor;
  const warnings: PeopleWarning[] = [];
  const same = async (code: "SAME_PHONE" | "SAME_CNIC" | "SAME_BFORM", where: Prisma.UserWhereInput) => {
    const u = await prisma.user.findFirst({
      where: { tenantId, role: input.kind, ...where, ...(input.exceptId ? { NOT: { id: input.exceptId } } : {}) },
      select: { id: true, uniqueId: true, firstName: true, lastName: true, isActive: true },
      orderBy: [{ isActive: "desc" }, { createdAt: "asc" }],
    });
    if (u) warnings.push({ code, person: { id: u.id, uniqueId: u.uniqueId, fullName: `${u.firstName} ${u.lastName}`.trim(), isActive: u.isActive } });
  };
  // A student's phone is usually the parent's, shared by brothers and sisters: only teachers are compared.
  const phone = input.kind === "TEACHER" ? normalizePkPhone(input.phone) : null;
  if (phone) await same("SAME_PHONE", { phone });
  const number = input.kind === "STUDENT" ? (input.bForm ?? input.cnic) : input.cnic;
  const hash = number ? cnicLookupHash(number) : null;
  if (hash) await same(input.kind === "STUDENT" ? "SAME_BFORM" : "SAME_CNIC", { cnicHash: hash });

  if (input.kind === "STUDENT" && input.sectionId) {
    const section = await prisma.section.findFirst({
      where: { id: input.sectionId, tenantId },
      select: { id: true, name: true, capacity: true, classId: true, class: { select: { name: true, capacity: true, sections: { where: { isDeleted: false }, select: { capacity: true } } } } },
    });
    const now = input.exceptId ? await prisma.student.findFirst({ where: { userId: input.exceptId, tenantId }, select: { sectionId: true, classId: true } }) : null;
    if (section && now?.sectionId !== section.id) {
      const [inSection, inClass] = await Promise.all([
        prisma.student.count({ where: { tenantId, sectionId: section.id, ...ON_ROLL } }),
        prisma.student.count({ where: { tenantId, classId: section.classId, ...ON_ROLL } }),
      ]);
      // A class is made with one number that every section starts with, so the class holds at least what its sections hold together.
      const classRoom = Math.max(section.class.capacity, section.class.sections.reduce((n, s) => n + s.capacity, 0));
      if (inSection >= section.capacity) warnings.push({ code: "SECTION_FULL", className: section.class.name, sectionName: section.name, count: inSection, capacity: section.capacity });
      else if (now?.classId !== section.classId && inClass >= classRoom) warnings.push({ code: "CLASS_FULL", className: section.class.name, sectionName: null, count: inClass, capacity: classRoom });
    }
  }
  return { warnings };
}

// ────────────────────────────────────────────────
// Teachers
// ────────────────────────────────────────────────

const teacherInclude = {
  user: { select: userPublicSelect },
  assignedClass: { select: { id: true, name: true } },
  assignedSection: { select: { id: true, name: true, classId: true } },
  subjects: {
    where: { isActive: true },
    include: {
      subject: { select: { id: true, name: true, code: true } },
      class: { select: { id: true, name: true } },
      section: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.TeacherInclude;

function presentTeacher(t: Prisma.TeacherGetPayload<{ include: typeof teacherInclude }>, full = true) {
  const { user, ...rest } = t;
  return { ...presentUser(user, full), teacher: { ...rest, salary: rest.salary ? Number(rest.salary) : null } };
}

export interface TeacherInput extends PersonInput {
  employeeId?: string;
  qualifications?: string;
  specialization?: string;
  experience?: number;
  salary?: number;
  joiningDate?: Date;
  bio?: string;
  sendWelcomeSms?: boolean;
  status?: "ACTIVE" | "ON_LEAVE" | "RESIGNED" | "SUSPENDED";
}

export async function createTeacher(actor: Actor, input: TeacherInput) {
  const school = await getSchool(actor.tenantId);
  const active = await prisma.teacher.count({ where: { tenantId: school.id, user: { isActive: true } } });
  if (active >= school.maxTeachers) {
    throw ApiError.forbidden(`Your plan allows ${school.maxTeachers} active teachers. Please upgrade the subscription.`, "PLAN_LIMIT_REACHED");
  }
  const phone = requirePhone(input.phone);
  await assertEmailFree(prisma, school.id, input.email);
  const { fields: creds, temporaryPassword } = await initialCredentials(input.password);

  const created = await prisma.$transaction(async (tx) => {
    const uniqueId = await generateUniqueId(tx, { role: "TEACHER", tenantId: school.id, schoolCode: school.code });
    const user = await tx.user.create({ data: userCreateData(school.id, "TEACHER", uniqueId, input, phone, creds, actor.id) });
    await tx.teacher.create({
      data: {
        userId: user.id,
        tenantId: school.id,
        employeeId: input.employeeId ?? null,
        qualifications: input.qualifications ?? null,
        specialization: input.specialization ?? null,
        experience: input.experience ?? null,
        salary: input.salary ?? null,
        joiningDate: input.joiningDate ?? null,
        bio: input.bio ?? null,
        createdBy: actor.id,
      },
    });
    return user;
  });

  await audit({ tenantId: school.id, userId: actor.id, action: AuditAction.CREATE, entityType: "Teacher", entityId: created.id, event: "TEACHER_CREATED", meta: { uniqueId: created.uniqueId } });
  if (input.sendWelcomeSms !== false) {
    await welcomeSms(phone, `Welcome to Acadivo, ${school.name}. Your teacher ID is ${created.uniqueId}. ${creds.passwordSetupRequired ? firstLoginHint(created.uniqueId) : GIVEN_PASSWORD_HINT}`);
  }
  // Shown once: only when this server cannot text a code (see initialCredentials).
  return { ...(await getTeacher(actor, created.id)), temporaryPassword };
}

export async function listTeachers(actor: Actor, q: ListQuery) {
  const where: Prisma.TeacherWhereInput = {
    tenantId: actor.tenantId,
    user: { ...statusWhere(q.status), ...searchWhere(q.search) },
    ...(q.classId || q.sectionId
      ? {
          OR: [
            { subjects: { some: { isActive: true, ...(q.classId ? { classId: q.classId } : {}), ...(q.sectionId ? { sectionId: q.sectionId } : {}) } } },
            ...(q.sectionId ? [{ assignedSectionId: q.sectionId }] : [{ assignedClassId: q.classId }]),
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.teacher.findMany({
      where,
      include: teacherInclude,
      orderBy: { user: userOrder(q)[0] },
      skip: (q.page - 1) * q.limit,
      take: q.limit,
    }),
    prisma.teacher.count({ where }),
  ]);
  return { items: rows.map((r) => presentTeacher(r, false)), meta: pageMeta(q.page, q.limit, total) };
}

export async function getTeacher(actor: Actor, id: string) {
  const t = await prisma.teacher.findFirst({ where: { userId: id, tenantId: actor.tenantId }, include: teacherInclude });
  if (!t) throw ApiError.notFound("Teacher not found in your school", "TEACHER_NOT_FOUND");
  return presentTeacher(t);
}

export async function updateTeacher(actor: Actor, id: string, input: Partial<TeacherInput>) {
  await getTeacher(actor, id); // tenant check
  await assertEmailFree(prisma, actor.tenantId, input.email, id);
  const teacherData: Prisma.TeacherUncheckedUpdateInput = { updatedBy: actor.id };
  for (const k of ["employeeId", "qualifications", "specialization", "experience", "salary", "joiningDate", "bio", "status"] as const) {
    if (input[k] !== undefined) (teacherData as Record<string, unknown>)[k] = input[k];
  }
  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: userUpdateData(input, actor.id) }),
    prisma.teacher.update({ where: { userId: id }, data: teacherData }),
  ]);
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.UPDATE, entityType: "Teacher", entityId: id, event: "TEACHER_UPDATED", meta: { fields: Object.keys(input) } });
  return getTeacher(actor, id);
}

// ────────────────────────────────────────────────
// Administration staff (ADM-…)
// ────────────────────────────────────────────────

export interface StaffInput extends PersonInput {
  department?: string;
  joiningDate?: Date;
  sendWelcomeSms?: boolean;
}

const staffInclude = { user: { select: userPublicSelect } } satisfies Prisma.SchoolAdminInclude;

export async function createStaff(actor: Actor, input: StaffInput) {
  if (actor.role !== "PRINCIPAL") throw ApiError.forbidden("Only the principal can create administration accounts", "PRINCIPAL_ONLY");
  const school = await getSchool(actor.tenantId);
  const phone = requirePhone(input.phone);
  await assertEmailFree(prisma, school.id, input.email);
  const { fields: creds, temporaryPassword } = await initialCredentials(input.password);
  const user = await prisma.$transaction(async (tx) => {
    const uniqueId = await generateUniqueId(tx, { role: "ADMIN", tenantId: school.id, schoolCode: school.code });
    const u = await tx.user.create({ data: userCreateData(school.id, "ADMIN", uniqueId, input, phone, creds, actor.id) });
    await tx.schoolAdmin.create({
      data: { userId: u.id, tenantId: school.id, department: input.department ?? null, joiningDate: input.joiningDate ?? null, createdBy: actor.id },
    });
    return u;
  });
  await audit({ tenantId: school.id, userId: actor.id, action: AuditAction.CREATE, entityType: "SchoolAdmin", entityId: user.id, event: "ADMIN_CREATED", severity: AuditSeverity.MEDIUM, meta: { uniqueId: user.uniqueId } });
  if (input.sendWelcomeSms !== false) {
    await welcomeSms(phone, `Welcome to Acadivo, ${school.name}. Your administration ID is ${user.uniqueId}. ${creds.passwordSetupRequired ? firstLoginHint(user.uniqueId) : GIVEN_PASSWORD_HINT}`);
  }
  return { ...(await getStaff(actor, user.id)), temporaryPassword };
}

export async function listStaff(actor: Actor, q: ListQuery) {
  const where: Prisma.SchoolAdminWhereInput = { tenantId: actor.tenantId, user: { ...statusWhere(q.status), ...searchWhere(q.search) } };
  const [rows, total] = await Promise.all([
    prisma.schoolAdmin.findMany({ where, include: staffInclude, orderBy: { user: userOrder(q)[0] }, skip: (q.page - 1) * q.limit, take: q.limit }),
    prisma.schoolAdmin.count({ where }),
  ]);
  return { items: rows.map(({ user, ...rest }) => ({ ...presentUser(user, false), admin: rest })), meta: pageMeta(q.page, q.limit, total) };
}

export async function getStaff(actor: Actor, id: string) {
  const a = await prisma.schoolAdmin.findFirst({ where: { userId: id, tenantId: actor.tenantId }, include: staffInclude });
  if (!a) throw ApiError.notFound("Staff member not found in your school", "STAFF_NOT_FOUND");
  const { user, ...rest } = a;
  return { ...presentUser(user), admin: rest };
}

export async function updateStaff(actor: Actor, id: string, input: Partial<StaffInput>) {
  if (actor.role !== "PRINCIPAL") throw ApiError.forbidden("Only the principal can edit administration accounts", "PRINCIPAL_ONLY");
  await getStaff(actor, id);
  await assertEmailFree(prisma, actor.tenantId, input.email, id);
  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: userUpdateData(input, actor.id) }),
    prisma.schoolAdmin.update({
      where: { userId: id },
      data: {
        updatedBy: actor.id,
        ...(input.department !== undefined ? { department: input.department } : {}),
        ...(input.joiningDate !== undefined ? { joiningDate: input.joiningDate } : {}),
      },
    }),
  ]);
  return getStaff(actor, id);
}

// ────────────────────────────────────────────────
// Parents (resolution, creation, linking)
// ────────────────────────────────────────────────

export interface ParentInput {
  firstName: string;
  lastName?: string;
  phone: string;
  cnic?: string;
  email?: string;
  relation?: ParentRelation;
  occupation?: string;
  address?: string;
  city?: string;
  gender?: "MALE" | "FEMALE" | "OTHER";
}

/** Find an existing parent in this school by user id, PRT-… ID, CNIC or phone. */
export async function findExistingParent(
  db: Tx | typeof prisma,
  tenantId: string,
  by: { ref?: string; cnic?: string; phone?: string }
): Promise<{ id: string; uniqueId: string } | null> {
  const select = { id: true, uniqueId: true } as const;
  if (by.ref) {
    const ref = by.ref.trim();
    const isUuid = /^[0-9a-f-]{36}$/i.test(ref);
    const asId = normalizeUniqueId(ref);
    const p = await db.user.findFirst({
      where: { tenantId, role: "PARENT", ...(isUuid ? { id: ref } : { uniqueId: asId }) },
      select,
    });
    if (p) return p;
    const phone = normalizePkPhone(ref);
    if (phone) return findExistingParent(db, tenantId, { phone });
    if (cnicLookupHash(ref)) return findExistingParent(db, tenantId, { cnic: ref });
    return null;
  }
  if (by.cnic) {
    const h = cnicLookupHash(by.cnic);
    if (h) {
      const p = await db.user.findFirst({ where: { tenantId, role: "PARENT", cnicHash: h }, select, orderBy: { createdAt: "asc" } });
      if (p) return p;
    }
  }
  if (by.phone) {
    const phone = normalizePkPhone(by.phone);
    if (phone) {
      const p = await db.user.findFirst({ where: { tenantId, role: "PARENT", phone }, select, orderBy: { createdAt: "asc" } });
      if (p) return p;
    }
  }
  return null;
}

async function createParentAccount(
  tx: Tx,
  actor: Actor,
  school: { id: string; code: string },
  input: ParentInput,
  preferredUniqueId: string | null,
  password?: string
) {
  const phone = requirePhone(input.phone);
  await assertEmailFree(tx, school.id, input.email);
  let uniqueId = preferredUniqueId;
  if (uniqueId) {
    const taken = await tx.$queryRaw<Array<{ n: number }>>`SELECT 1 AS n FROM "User" WHERE "uniqueId" = ${uniqueId} LIMIT 1`;
    if (taken.length) uniqueId = null;
  }
  if (!uniqueId) uniqueId = await generateUniqueId(tx, { role: "PARENT", tenantId: school.id, schoolCode: school.code });
  const { fields, temporaryPassword } = await initialCredentials(password);
  const user = await tx.user.create({ data: userCreateData(school.id, "PARENT", uniqueId, input, phone, fields, actor.id) });
  await tx.parent.create({
    data: { userId: user.id, tenantId: school.id, occupation: input.occupation ?? null, createdBy: actor.id },
  });
  return { id: user.id, uniqueId: user.uniqueId, phone, temporaryPassword, passwordSetupRequired: fields.passwordSetupRequired };
}

async function linkStudentParent(tx: Tx, actor: Actor, studentId: string, parentId: string, relation: ParentRelation, isPrimary: boolean) {
  const existing = await tx.studentParent.findFirst({ where: { studentId, parentId } });
  if (existing && !existing.isDeleted) throw ApiError.conflict("This parent is already linked to the student", "ALREADY_LINKED");
  if (existing) {
    return tx.studentParent.update({
      where: { id: existing.id },
      data: { isDeleted: false, deletedAt: null, relation, isPrimary, updatedBy: actor.id },
    });
  }
  return tx.studentParent.create({
    data: { studentId, parentId, relation, isPrimary, tenantId: actor.tenantId, isEmergencyContact: isPrimary, createdBy: actor.id },
  });
}

// ────────────────────────────────────────────────
// Students
// ────────────────────────────────────────────────

export interface StudentInput extends PersonInput {
  bForm?: string;
  classId: string;
  sectionId: string;
  rollNumber?: string;
  admissionNumber?: string;
  admissionDate?: Date;
  bloodGroup?: string;
  medicalNotes?: string;
  parent?: ParentInput;
  existingParentId?: string;
  sendWelcomeSms?: boolean;
  status?: "ACTIVE" | "INACTIVE" | "GRADUATED" | "TRANSFERRED" | "SUSPENDED";
}

async function assertClassSection(tenantId: string, classId: string, sectionId: string) {
  const section = await prisma.section.findFirst({ where: { id: sectionId, tenantId, classId }, select: { id: true } });
  if (!section) throw ApiError.badRequest("Class / section not found in your school", "INVALID_CLASS_SECTION");
}

const studentInclude = {
  user: { select: userPublicSelect },
  class: { select: { id: true, name: true, grade: true, academicYear: true } },
  section: { select: { id: true, name: true } },
  parentLinks: {
    where: { isDeleted: false },
    include: { parent: { include: { user: { select: userPublicSelect } } } },
    orderBy: { createdAt: "asc" },
  },
} satisfies Prisma.StudentInclude;

function presentStudent(s: Prisma.StudentGetPayload<{ include: typeof studentInclude }>, full = true) {
  const { user, parentLinks, ...rest } = s;
  const u = presentUser(user, full);
  return {
    ...u,
    bForm: u.cnic,
    student: rest,
    parents: parentLinks.map((l) => ({
      ...presentUser(l.parent.user, full),
      relation: l.relation,
      isPrimary: l.isPrimary,
      occupation: l.parent.occupation,
    })),
  };
}

export async function createStudent(actor: Actor, input: StudentInput) {
  const school = await getSchool(actor.tenantId);
  const active = await prisma.student.count({ where: { tenantId: school.id, user: { isActive: true } } });
  if (active >= school.maxStudents) {
    throw ApiError.forbidden(`Your plan allows ${school.maxStudents} active students. Please upgrade the subscription.`, "PLAN_LIMIT_REACHED");
  }
  await assertClassSection(school.id, input.classId, input.sectionId);
  await assertEmailFree(prisma, school.id, input.email);
  if (input.rollNumber) {
    const clash = await prisma.student.findFirst({ where: { tenantId: school.id, rollNumber: input.rollNumber }, select: { userId: true } });
    if (clash) throw ApiError.conflict("This roll number is already used in your school", "ROLL_NUMBER_EXISTS");
  }
  const { fields: studentCreds, temporaryPassword } = await initialCredentials(input.password);

  const result = await prisma.$transaction(async (tx) => {
    // 1. Resolve parent (existing sibling account or new)
    let parent: { id: string; uniqueId: string; phone?: string; temporaryPassword?: string | null; passwordSetupRequired?: boolean } | null = null;
    let parentIsNew = false;
    if (input.existingParentId) {
      parent = await findExistingParent(tx, school.id, { ref: input.existingParentId });
      if (!parent) throw ApiError.notFound("Parent account not found in your school", "PARENT_NOT_FOUND");
    } else if (input.parent) {
      parent = await findExistingParent(tx, school.id, { cnic: input.parent.cnic, phone: input.parent.phone });
    }

    // 2. Student
    const uniqueId = await generateUniqueId(tx, { role: "STUDENT", tenantId: school.id, schoolCode: school.code });
    const parentPhone = input.parent ? normalizePkPhone(input.parent.phone) : null;
    let studentPhone = normalizePkPhone(input.phone) ?? parentPhone;
    if (!studentPhone && parent) {
      const p = await tx.user.findFirst({ where: { id: parent.id }, select: { phone: true } });
      studentPhone = normalizePkPhone(p?.phone);
    }
    if (!studentPhone) throw ApiError.badRequest("A phone number (student's or parent's) is required", "INVALID_PHONE");
    const user = await tx.user.create({
      data: userCreateData(school.id, "STUDENT", uniqueId, { ...input, cnic: input.bForm ?? input.cnic }, studentPhone, studentCreds, actor.id),
    });
    await tx.student.create({
      data: {
        userId: user.id,
        tenantId: school.id,
        classId: input.classId,
        sectionId: input.sectionId,
        rollNumber: input.rollNumber ?? uniqueId.split("-")[2],
        admissionNumber: input.admissionNumber ?? null,
        admissionDate: input.admissionDate ?? new Date(),
        bloodGroup: input.bloodGroup ?? null,
        medicalNotes: input.medicalNotes ?? null,
        createdBy: actor.id,
      },
    });

    // 3. New parent gets the same number with PRT
    if (!parent && input.parent) {
      parent = await createParentAccount(tx, actor, school, input.parent, parentIdFromStudentId(uniqueId));
      parentIsNew = true;
    }
    if (!parent) throw ApiError.badRequest("Parent details are required", "PARENT_REQUIRED");
    const relation = input.parent?.relation ?? "FATHER";
    await linkStudentParent(tx, actor, user.id, parent.id, relation, true);
    return { user, parent, parentIsNew };
  }, { timeout: 20000 });

  await audit({
    tenantId: school.id,
    userId: actor.id,
    action: AuditAction.CREATE,
    entityType: "Student",
    entityId: result.user.id,
    event: "STUDENT_CREATED",
    meta: { uniqueId: result.user.uniqueId, parentUniqueId: result.parent.uniqueId, siblingLinked: !result.parentIsNew },
  });

  const childName = `${result.user.firstName} ${result.user.lastName}`.trim();
  if (input.sendWelcomeSms !== false) {
    const parentUser = await prisma.user.findFirst({ where: { id: result.parent.id }, select: { phone: true, passwordSetupRequired: true } });
    const phone = normalizePkPhone(parentUser?.phone);
    if (result.parentIsNew) {
      await welcomeSms(phone, `${school.name}: ${childName} has been registered on Acadivo. Student ID: ${result.user.uniqueId}. Your parent ID: ${result.parent.uniqueId}. ${result.parent.passwordSetupRequired ? firstLoginHint(result.parent.uniqueId) : GIVEN_PASSWORD_HINT}`);
    } else {
      await welcomeSms(phone, `${school.name}: ${childName} (ID ${result.user.uniqueId}) has been added to your Acadivo account. Log in with your parent ID ${result.parent.uniqueId} to see all your children.`);
    }
  }
  if (!result.parentIsNew) {
    await sendNotification({
      tenantId: school.id,
      userIds: [result.parent.id],
      template: tpl("people.childLinked", { child: childName, uniqueId: result.user.uniqueId }),
      type: "ANNOUNCEMENT",
      senderId: actor.id,
      data: { kind: "CHILD_LINKED", studentId: result.user.id },
    });
  }

  const student = await getStudent(actor, result.user.id);
  return {
    ...student,
    credentials: {
      studentId: result.user.uniqueId,
      parentId: result.parent.uniqueId,
      parentIsNew: result.parentIsNew,
      passwordSetupRequired: studentCreds.passwordSetupRequired,
      // Shown once: only when this server cannot text a code (see initialCredentials).
      studentPassword: temporaryPassword,
      parentPassword: result.parent.temporaryPassword ?? null,
    },
  };
}

export async function listStudents(actor: Actor, q: ListQuery) {
  const where: Prisma.StudentWhereInput = {
    tenantId: actor.tenantId,
    ...(q.classId ? { classId: q.classId } : {}),
    ...(q.sectionId ? { sectionId: q.sectionId } : {}),
    // Former students who were moved to the alumni network (role ALUMNI) are listed under Alumni.
    user: { role: "STUDENT", ...statusWhere(q.status), ...searchWhere(q.search) },
  };
  const orderBy: Prisma.StudentOrderByWithRelationInput =
    q.sortBy === "rollNumber" ? { rollNumber: q.sortOrder } : { user: userOrder(q)[0] };
  const [rows, total] = await Promise.all([
    prisma.student.findMany({ where, include: studentInclude, orderBy, skip: (q.page - 1) * q.limit, take: q.limit }),
    prisma.student.count({ where }),
  ]);
  return { items: rows.map((r) => presentStudent(r, false)), meta: pageMeta(q.page, q.limit, total) };
}

export async function getStudent(actor: Actor, id: string) {
  const s = await prisma.student.findFirst({ where: { userId: id, tenantId: actor.tenantId }, include: studentInclude });
  if (!s) throw ApiError.notFound("Student not found in your school", "STUDENT_NOT_FOUND");
  return presentStudent(s);
}

export async function updateStudent(actor: Actor, id: string, input: Partial<StudentInput>) {
  const current = await getStudent(actor, id);
  const classId = input.classId ?? current.student.classId;
  const sectionId = input.sectionId ?? current.student.sectionId;
  if (input.classId || input.sectionId) await assertClassSection(actor.tenantId, classId, sectionId);
  await assertEmailFree(prisma, actor.tenantId, input.email, id);
  if (input.rollNumber && input.rollNumber !== current.student.rollNumber) {
    const clash = await prisma.student.findFirst({ where: { tenantId: actor.tenantId, rollNumber: input.rollNumber, NOT: { userId: id } } });
    if (clash) throw ApiError.conflict("This roll number is already used in your school", "ROLL_NUMBER_EXISTS");
  }
  const studentData: Prisma.StudentUncheckedUpdateInput = { updatedBy: actor.id, classId, sectionId };
  for (const k of ["rollNumber", "admissionNumber", "bloodGroup", "medicalNotes", "status"] as const) {
    if (input[k] !== undefined) (studentData as Record<string, unknown>)[k] = input[k];
  }
  const userInput: Partial<PersonInput> = { ...input };
  delete userInput.password;
  if (input.bForm !== undefined) userInput.cnic = input.bForm;
  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: userUpdateData(userInput, actor.id) }),
    prisma.student.update({ where: { userId: id }, data: studentData }),
  ]);
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.UPDATE, entityType: "Student", entityId: id, event: "STUDENT_UPDATED", meta: { fields: Object.keys(input) } });
  return getStudent(actor, id);
}

/** Link another parent/guardian (or a sibling's existing parent account) to a student. */
export async function linkParent(
  actor: Actor,
  studentId: string,
  input: { existingParentId?: string; phone?: string; cnic?: string; parent?: ParentInput; relation?: ParentRelation; isPrimary?: boolean },
  password?: string
) {
  const student = await getStudent(actor, studentId);
  const school = await getSchool(actor.tenantId);
  const res = await prisma.$transaction(async (tx) => {
    let parent: { id: string; uniqueId: string; temporaryPassword?: string | null; passwordSetupRequired?: boolean } | null = null;
    let isNew = false;
    if (input.existingParentId || input.phone || input.cnic) {
      parent = await findExistingParent(tx, school.id, { ref: input.existingParentId, phone: input.phone, cnic: input.cnic });
      if (!parent && !input.parent) throw ApiError.notFound("No parent account matches in your school", "PARENT_NOT_FOUND");
    }
    if (!parent && input.parent) {
      parent = await findExistingParent(tx, school.id, { cnic: input.parent.cnic, phone: input.parent.phone });
      if (!parent) {
        const preferred = student.parents.length === 0 ? parentIdFromStudentId(student.uniqueId) : null;
        parent = await createParentAccount(tx, actor, school, input.parent, preferred, password);
        isNew = true;
      }
    }
    if (!parent) throw ApiError.badRequest("Parent details are required", "PARENT_REQUIRED");
    const isPrimary = input.isPrimary ?? student.parents.length === 0;
    if (isPrimary) await tx.studentParent.updateMany({ where: { studentId, isDeleted: false }, data: { isPrimary: false } });
    await linkStudentParent(tx, actor, studentId, parent.id, input.relation ?? input.parent?.relation ?? "GUARDIAN", isPrimary);
    return { parent, isNew };
  });
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.UPDATE, entityType: "StudentParent", entityId: studentId, event: "PARENT_LINKED", meta: { parentUniqueId: res.parent.uniqueId, isNew: res.isNew } });
  if (!res.isNew) {
    await sendNotification({
      tenantId: actor.tenantId,
      userIds: [res.parent.id],
      template: tpl("people.childLinked", { child: student.fullName, uniqueId: student.uniqueId }),
      type: "ANNOUNCEMENT",
      senderId: actor.id,
      data: { kind: "CHILD_LINKED", studentId },
    });
  } else {
    const p = await prisma.user.findFirst({ where: { id: res.parent.id }, select: { phone: true } });
    await welcomeSms(normalizePkPhone(p?.phone), `${school.name}: you have been added as a parent of ${student.fullName} on Acadivo. Your parent ID: ${res.parent.uniqueId}. ${res.parent.passwordSetupRequired ? firstLoginHint(res.parent.uniqueId) : GIVEN_PASSWORD_HINT}`);
  }
  return { ...(await getStudent(actor, studentId)), linkedParent: { id: res.parent.id, uniqueId: res.parent.uniqueId, temporaryPassword: res.parent.temporaryPassword ?? null, isNew: res.isNew } };
}

export async function unlinkParent(actor: Actor, studentId: string, parentId: string) {
  const student = await getStudent(actor, studentId);
  const link = await prisma.studentParent.findFirst({ where: { studentId, parentId, tenantId: actor.tenantId, isDeleted: false } });
  if (!link) throw ApiError.notFound("This parent is not linked to the student", "LINK_NOT_FOUND");
  if (student.parents.length <= 1) {
    throw ApiError.conflict("A student must keep at least one parent / guardian", "LAST_PARENT");
  }
  await prisma.studentParent.delete({ where: { id: link.id } });
  if (link.isPrimary) {
    const next = await prisma.studentParent.findFirst({ where: { studentId, isDeleted: false }, orderBy: { createdAt: "asc" } });
    if (next) await prisma.studentParent.update({ where: { id: next.id }, data: { isPrimary: true } });
  }
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.UPDATE, entityType: "StudentParent", entityId: studentId, event: "PARENT_UNLINKED", meta: { parentId } });
  return getStudent(actor, studentId);
}

// ────────────────────────────────────────────────
// Parents
// ────────────────────────────────────────────────

const parentInclude = {
  user: { select: userPublicSelect },
  children: {
    where: { isDeleted: false },
    include: {
      student: {
        include: {
          user: { select: { id: true, uniqueId: true, firstName: true, lastName: true, isActive: true } },
          class: { select: { id: true, name: true } },
          section: { select: { id: true, name: true } },
        },
      },
    },
  },
} satisfies Prisma.ParentInclude;

function presentParent(p: Prisma.ParentGetPayload<{ include: typeof parentInclude }>, full = true) {
  const { user, children, ...rest } = p;
  return {
    ...presentUser(user, full),
    parent: rest,
    children: children.map((c) => ({
      id: c.student.userId,
      uniqueId: c.student.user.uniqueId,
      fullName: `${c.student.user.firstName} ${c.student.user.lastName}`.trim(),
      isActive: c.student.user.isActive,
      className: c.student.class?.name,
      sectionName: c.student.section?.name,
      rollNumber: c.student.rollNumber,
      relation: c.relation,
      isPrimary: c.isPrimary,
    })),
  };
}

export async function createParent(actor: Actor, input: ParentInput & { studentId: string; password?: string; sendWelcomeSms?: boolean }) {
  const student = await getStudent(actor, input.studentId);
  const existing = await findExistingParent(prisma, actor.tenantId, { cnic: input.cnic, phone: input.phone });
  if (existing) {
    throw ApiError.conflict(`A parent account with this phone/CNIC already exists (${existing.uniqueId}). Link it to the student instead.`, "PARENT_EXISTS");
  }
  const res = await linkParent(actor, student.id, { parent: input, relation: input.relation, isPrimary: student.parents.length === 0 }, input.password);
  return { ...(await getParent(actor, res.linkedParent.id)), temporaryPassword: res.linkedParent.temporaryPassword };
}

export async function listParents(actor: Actor, q: ListQuery) {
  const where: Prisma.ParentWhereInput = {
    tenantId: actor.tenantId,
    user: { ...statusWhere(q.status), ...searchWhere(q.search) },
    ...(q.classId || q.sectionId
      ? { children: { some: { isDeleted: false, student: { ...(q.classId ? { classId: q.classId } : {}), ...(q.sectionId ? { sectionId: q.sectionId } : {}) } } } }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.parent.findMany({ where, include: parentInclude, orderBy: { user: userOrder(q)[0] }, skip: (q.page - 1) * q.limit, take: q.limit }),
    prisma.parent.count({ where }),
  ]);
  return { items: rows.map((r) => presentParent(r, false)), meta: pageMeta(q.page, q.limit, total) };
}

export async function getParent(actor: Actor, id: string) {
  const p = await prisma.parent.findFirst({ where: { userId: id, tenantId: actor.tenantId }, include: parentInclude });
  if (!p) throw ApiError.notFound("Parent not found in your school", "PARENT_NOT_FOUND");
  return presentParent(p);
}

export async function updateParent(
  actor: Actor,
  id: string,
  input: Partial<ParentInput> & { emergencyContact?: string; emergencyRelation?: string }
) {
  await getParent(actor, id);
  await assertEmailFree(prisma, actor.tenantId, input.email, id);
  const parentData: Prisma.ParentUncheckedUpdateInput = { updatedBy: actor.id };
  if (input.occupation !== undefined) parentData.occupation = input.occupation;
  if (input.emergencyContact !== undefined) parentData.emergencyContact = normalizePkPhone(input.emergencyContact);
  if (input.emergencyRelation !== undefined) parentData.emergencyRelation = input.emergencyRelation;
  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: userUpdateData(input, actor.id) }),
    prisma.parent.update({ where: { userId: id }, data: parentData }),
  ]);
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.UPDATE, entityType: "Parent", entityId: id, event: "PARENT_UPDATED", meta: { fields: Object.keys(input) } });
  return getParent(actor, id);
}

/** Find parents for sibling linking (by phone, CNIC or PRT ID). Phone/CNIC shown masked. */
export async function lookupParents(actor: Actor, q: { phone?: string; cnic?: string; uniqueId?: string }) {
  const or: Prisma.UserWhereInput[] = [];
  const phone = normalizePkPhone(q.phone);
  if (phone) or.push({ phone });
  const h = q.cnic ? cnicLookupHash(q.cnic) : null;
  if (h) or.push({ cnicHash: h });
  if (q.uniqueId) {
    const id = normalizeUniqueId(q.uniqueId);
    const parsed = parseUniqueId(id);
    // A student ID finds that student's parents too.
    if (parsed?.role === "STUDENT") {
      const st = await prisma.user.findFirst({ where: { tenantId: actor.tenantId, uniqueId: id }, select: { id: true } });
      if (st) or.push({ parent: { children: { some: { studentId: st.id, isDeleted: false } } } });
    } else {
      or.push({ uniqueId: id });
    }
  }
  if (!or.length) return [];
  const rows = await prisma.parent.findMany({
    where: { tenantId: actor.tenantId, user: { OR: or } },
    include: parentInclude,
    take: 10,
  });
  return rows.map((r) => {
    const p = presentParent(r, false);
    return {
      id: p.id,
      uniqueId: p.uniqueId,
      fullName: p.fullName,
      maskedPhone: maskPhone(p.phone),
      cnicMasked: p.cnicMasked,
      isActive: p.isActive,
      children: p.children.map((c) => ({ id: c.id, uniqueId: c.uniqueId, fullName: c.fullName, className: c.className })),
    };
  });
}
