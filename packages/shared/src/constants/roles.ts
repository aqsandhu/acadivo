/**
 * Roles and Acadivo ID formats (canonical; mirrors the Prisma enum UserRole).
 */

/** Exact role strings sent by the API (`user.role`). */
export const ROLES = {
  SUPER_ADMIN: "SUPER_ADMIN",
  PRINCIPAL: "PRINCIPAL",
  /** School/college administration. */
  ADMIN: "ADMIN",
  TEACHER: "TEACHER",
  STUDENT: "STUDENT",
  PARENT: "PARENT",
  /** School van driver: transport endpoints and own profile only. */
  DRIVER: "DRIVER",
  /** Former student (graduated / left): alumni network only. */
  ALUMNI: "ALUMNI",
  /** School cashier: that school's money only. */
  CASHIER: "CASHIER",
  /** Platform cashier: only the money for plans bought from Acadivo. */
  SUPER_CASHIER: "SUPER_CASHIER",
} as const;

export type Role = (typeof ROLES)[keyof typeof ROLES];

export const ALL_ROLES: readonly Role[] = [
  ROLES.SUPER_ADMIN,
  ROLES.PRINCIPAL,
  ROLES.ADMIN,
  ROLES.TEACHER,
  ROLES.STUDENT,
  ROLES.PARENT,
  ROLES.DRIVER,
  ROLES.ALUMNI,
  ROLES.CASHIER,
  ROLES.SUPER_CASHIER,
];

/** Roles that manage a school (can message/notify anyone in their school). */
export const SCHOOL_STAFF_ROLES: readonly Role[] = [ROLES.PRINCIPAL, ROLES.ADMIN];

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ALL_ROLES as readonly string[]).includes(value);
}

/**
 * Prefix of each role's login ID.
 * School users: `PREFIX-SCHOOLCODE-NNNN` (e.g. STD-LHR001-0123).
 * Super admin: `SA-NNNN` (e.g. SA-0001). Super cashier: `SC-NNNN`.
 * A parent's ID is their child's student ID with STD replaced by PRT.
 */
export const ID_PREFIXES = {
  STUDENT: "STD",
  TEACHER: "TCH",
  PRINCIPAL: "PRN",
  ADMIN: "ADM",
  PARENT: "PRT",
  SUPER_ADMIN: "SA",
  DRIVER: "DRV",
  ALUMNI: "ALM",
  CASHIER: "CSH",
  SUPER_CASHIER: "SC",
} as const satisfies Record<Role, string>;

export type IdPrefix = (typeof ID_PREFIXES)[keyof typeof ID_PREFIXES];

const PREFIX_TO_ROLE: Record<string, Role> = Object.fromEntries(
  (Object.entries(ID_PREFIXES) as [Role, string][]).map(([role, prefix]) => [prefix, role])
) as Record<string, Role>;

/** School user ID, e.g. STD-LHR001-0123. School code: letters/digits, 2–20 chars. */
export const SCHOOL_USER_ID_REGEX = /^(STD|TCH|PRN|ADM|PRT|DRV|ALM|CSH)-([A-Z0-9]{2,20})-(\d{4,})$/;
/** Super admin ID, e.g. SA-0001. */
export const SUPER_ADMIN_ID_REGEX = /^SA-(\d{4,})$/;
/** Super cashier ID, e.g. SC-0001. */
export const SUPER_CASHIER_ID_REGEX = /^SC-(\d{4,})$/;

export interface ParsedAcadivoId {
  role: Role;
  prefix: IdPrefix;
  /** null for platform accounts (super admin, super cashier). */
  schoolCode: string | null;
  serial: string;
}

/** Parse an Acadivo login ID (case-insensitive, surrounding spaces ignored). Returns null if invalid. */
export function parseAcadivoId(raw: string): ParsedAcadivoId | null {
  if (typeof raw !== "string") return null;
  const id = raw.trim().toUpperCase();
  const sa = SUPER_ADMIN_ID_REGEX.exec(id);
  if (sa) return { role: ROLES.SUPER_ADMIN, prefix: ID_PREFIXES.SUPER_ADMIN, schoolCode: null, serial: sa[1] };
  const sc = SUPER_CASHIER_ID_REGEX.exec(id);
  if (sc) return { role: ROLES.SUPER_CASHIER, prefix: ID_PREFIXES.SUPER_CASHIER, schoolCode: null, serial: sc[1] };
  const m = SCHOOL_USER_ID_REGEX.exec(id);
  if (!m) return null;
  const prefix = m[1] as IdPrefix;
  return { role: PREFIX_TO_ROLE[prefix], prefix, schoolCode: m[2], serial: m[3] };
}

/** Role implied by an ID's prefix, or null. */
export function roleFromId(id: string): Role | null {
  return parseAcadivoId(id)?.role ?? null;
}

/** Build a school user ID: buildAcadivoId("STUDENT", "LHR001", 123) → "STD-LHR001-0123". */
export function buildAcadivoId(role: Exclude<Role, "SUPER_ADMIN" | "SUPER_CASHIER">, schoolCode: string, serial: number): string {
  if (!Number.isInteger(serial) || serial < 0) throw new Error("serial must be a non-negative integer");
  return `${ID_PREFIXES[role]}-${schoolCode.trim().toUpperCase()}-${String(serial).padStart(4, "0")}`;
}

/** Parent ID for a student ID: STD-LHR001-0123 → PRT-LHR001-0123. Returns null if not a student ID. */
export function parentIdFromStudentId(studentId: string): string | null {
  const parsed = parseAcadivoId(studentId);
  if (!parsed || parsed.role !== ROLES.STUDENT) return null;
  return `${ID_PREFIXES.PARENT}-${parsed.schoolCode}-${parsed.serial}`;
}

/** Alumni ID of a former student: STD-LHR001-0123 → ALM-LHR001-0123. Returns null if not a student ID. */
export function alumniIdFromStudentId(studentId: string): string | null {
  const parsed = parseAcadivoId(studentId);
  if (!parsed || parsed.role !== ROLES.STUDENT) return null;
  return `${ID_PREFIXES.ALUMNI}-${parsed.schoolCode}-${parsed.serial}`;
}
