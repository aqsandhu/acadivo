/**
 * @file src/utils/idGenerator.ts
 * @description Human-readable, race-safe user IDs.
 *
 *   ROLE-SCHOOLCODE-NNNN   e.g. STD-LHR001-0123, TCH-LHR001-0045, PRN-LHR001-0001, ADM-LHR001-0002
 *   Parent of a student:   same number, PRT prefix  (STD-LHR001-0123 → PRT-LHR001-0123)
 *   Super admin:           SA-NNNN                  e.g. SA-0001
 *   Super cashier:         SC-NNNN                  e.g. SC-0001
 *   Platform owner:        may carry a chosen login name instead (OWNER_LOGIN_NAME, e.g. AQSandhu)
 *   Van driver:            DRV-LHR001-0003 (own counter)
 *   School cashier:        CSH-LHR001-0001 (own counter)
 *   Alumnus:               the former student ID with ALM (STD-LHR001-0123 → ALM-LHR001-0123)
 *
 * Numbers come from a per-tenant per-role counter row (IdCounter) incremented atomically with
 * INSERT … ON CONFLICT DO UPDATE … RETURNING, which takes a row lock — never from count().
 * Pass the transaction client when creating the user in the same transaction.
 */

import { Prisma, PrismaClient, UserRole } from "@prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;

export const ROLE_PREFIX: Record<UserRole, string> = {
  SUPER_ADMIN: "SA",
  PRINCIPAL: "PRN",
  ADMIN: "ADM",
  TEACHER: "TCH",
  STUDENT: "STD",
  PARENT: "PRT",
  DRIVER: "DRV",
  ALUMNI: "ALM",
  CASHIER: "CSH",
  SUPER_CASHIER: "SC",
};

/** Accounts of the platform itself (SYSTEM tenant): PREFIX-NNNN, no school code. */
const PLATFORM_ROLES: readonly UserRole[] = ["SUPER_ADMIN", "SUPER_CASHIER"];

export const PREFIX_ROLE: Record<string, UserRole> = Object.fromEntries(
  Object.entries(ROLE_PREFIX).map(([role, prefix]) => [prefix, role as UserRole])
) as Record<string, UserRole>;

export const PLATFORM_SCOPE = "PLATFORM";
const PAD = 4;

/** Upper-case, strip anything that is not A-Z / 0-9. */
export function normalizeSchoolCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Canonical form for user input: trimmed, upper-case. */
export function normalizeUniqueId(id: string): string {
  return id.trim().toUpperCase();
}

export function formatUniqueId(role: UserRole, schoolCode: string | null, seq: number): string {
  const num = String(seq).padStart(PAD, "0");
  if (PLATFORM_ROLES.includes(role)) return `${ROLE_PREFIX[role]}-${num}`;
  return `${ROLE_PREFIX[role]}-${normalizeSchoolCode(schoolCode ?? "")}-${num}`;
}

export interface ParsedUniqueId {
  prefix: string;
  role: UserRole;
  schoolCode: string | null;
  number: number;
}

/** Parse an ID; returns null when it is not in a valid format. */
export function parseUniqueId(raw: string): ParsedUniqueId | null {
  const id = normalizeUniqueId(raw);
  let m = /^(SA|SC)-(\d{4,})$/.exec(id);
  if (m) return { prefix: m[1], role: PREFIX_ROLE[m[1]], schoolCode: null, number: Number(m[2]) };
  m = /^(STD|TCH|PRN|ADM|PRT|DRV|ALM|CSH)-([A-Z0-9]+)-(\d{4,})$/.exec(id);
  if (!m) return null;
  return { prefix: m[1], role: PREFIX_ROLE[m[1]], schoolCode: m[2], number: Number(m[3]) };
}

export function isValidUniqueId(raw: string): boolean {
  return parseUniqueId(raw) !== null;
}

/**
 * A chosen login name (platform owner only): a letter, then letters, digits or dots; 4–30 characters.
 * It can never look like another identifier: every generated ID has a hyphen, every email an "@",
 * and every phone number starts with a digit or "+".
 */
const LOGIN_NAME_RE = /^[A-Za-z][A-Za-z0-9.]{3,29}$/;

export function isLoginName(raw: string): boolean {
  return LOGIN_NAME_RE.test(raw.trim());
}

/**
 * Where-clause for the account behind a typed login ID, in any letter case. Generated IDs are
 * stored in capitals; a login name keeps the owner's own capitals, so it is compared without case.
 * (No LIKE wildcard can reach the comparison: isLoginName allows letters, digits and dots only.)
 */
export function whereLoginId(raw: string): Prisma.UserWhereInput {
  if (isLoginName(raw)) return { role: "SUPER_ADMIN", uniqueId: { equals: raw.trim(), mode: "insensitive" } };
  return { uniqueId: normalizeUniqueId(raw) };
}

/** STD-LHR001-0123 → PRT-LHR001-0123. Throws if the input is not a student ID. */
export function parentIdFromStudentId(studentId: string): string {
  const parsed = parseUniqueId(studentId);
  if (!parsed || parsed.role !== "STUDENT") {
    throw new Error(`Not a student ID: ${studentId}`);
  }
  return `PRT-${parsed.schoolCode}-${normalizeUniqueId(studentId).split("-")[2]}`;
}

/** STD-LHR001-0123 → ALM-LHR001-0123 (and back with `alumniToStudentId`). Throws if the input is not a student ID. */
export function alumniIdFromStudentId(studentId: string): string {
  const parsed = parseUniqueId(studentId);
  if (!parsed || parsed.role !== "STUDENT") throw new Error(`Not a student ID: ${studentId}`);
  return `ALM-${parsed.schoolCode}-${normalizeUniqueId(studentId).split("-")[2]}`;
}

export function studentIdFromAlumniId(alumniId: string): string {
  const parsed = parseUniqueId(alumniId);
  if (!parsed || parsed.role !== "ALUMNI") throw new Error(`Not an alumni ID: ${alumniId}`);
  return `STD-${parsed.schoolCode}-${normalizeUniqueId(alumniId).split("-")[2]}`;
}

/** PRT-LHR001-0123 → STD-LHR001-0123. */
export function studentIdFromParentId(parentId: string): string {
  const parsed = parseUniqueId(parentId);
  if (!parsed || parsed.role !== "PARENT") throw new Error(`Not a parent ID: ${parentId}`);
  return `STD-${parsed.schoolCode}-${normalizeUniqueId(parentId).split("-")[2]}`;
}

/**
 * Atomically reserve the next number for (scope, prefix).
 * Safe under concurrency: the upsert locks the counter row until the surrounding
 * transaction commits.
 */
export async function nextSequence(db: Db, scope: string, prefix: string): Promise<number> {
  const rows = await db.$queryRaw<Array<{ lastValue: number }>>`
    INSERT INTO "IdCounter" ("id", "scope", "prefix", "lastValue", "createdAt", "updatedAt")
    VALUES (gen_random_uuid()::text, ${scope}, ${prefix}, 1, NOW(), NOW())
    ON CONFLICT ("scope", "prefix")
    DO UPDATE SET "lastValue" = "IdCounter"."lastValue" + 1, "updatedAt" = NOW()
    RETURNING "lastValue"`;
  return Number(rows[0].lastValue);
}

export interface GenerateIdOptions {
  role: UserRole;
  /** Tenant id (ignored for SUPER_ADMIN). */
  tenantId?: string | null;
  /** School code, e.g. "LHR001" (ignored for SUPER_ADMIN). */
  schoolCode?: string | null;
}

/**
 * Generate the next free ID for a role in a tenant.
 * PARENT IDs are normally derived from the child's student ID (see parentIdFromStudentId);
 * calling this for PARENT reserves a number from the STD sequence so a standalone parent
 * never collides with a future student/parent pair.
 */
export async function generateUniqueId(db: Db, opts: GenerateIdOptions): Promise<string> {
  const { role } = opts;
  if (PLATFORM_ROLES.includes(role)) {
    for (let i = 0; i < 1000; i++) {
      const id = formatUniqueId(role, null, await nextSequence(db, PLATFORM_SCOPE, ROLE_PREFIX[role]));
      if (!(await idTaken(db, id))) return id;
    }
    throw new Error("Could not allocate a platform account ID");
  }
  if (!opts.tenantId || !opts.schoolCode) {
    throw new Error("tenantId and schoolCode are required to generate a school user ID");
  }
  // Students and parents share the STD number space (parent = same number with PRT).
  const seqPrefix = role === "PARENT" ? "STD" : ROLE_PREFIX[role];
  // Skip numbers already used by legacy rows (data created before the counter existed).
  for (let i = 0; i < 1000; i++) {
    const seq = await nextSequence(db, opts.tenantId, seqPrefix);
    const id = formatUniqueId(role, opts.schoolCode, seq);
    const twin = role === "STUDENT" ? formatUniqueId("PARENT", opts.schoolCode, seq)
      : role === "PARENT" ? formatUniqueId("STUDENT", opts.schoolCode, seq) : null;
    if (!(await idTaken(db, id)) && !(twin && (await idTaken(db, twin)))) return id;
  }
  throw new Error("Could not allocate a unique ID");
}

async function idTaken(db: Db, uniqueId: string): Promise<boolean> {
  const rows = await db.$queryRaw<Array<{ n: number }>>`
    SELECT 1 AS n FROM "User" WHERE "uniqueId" = ${uniqueId} LIMIT 1`;
  return rows.length > 0;
}
