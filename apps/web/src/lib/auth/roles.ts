import type { Role } from "@/lib/api/types";

export const ROLE_HOME: Record<Role, string> = {
  SUPER_ADMIN: "/super-admin",
  PRINCIPAL: "/principal",
  ADMIN: "/admin",
  TEACHER: "/teacher",
  STUDENT: "/student",
  PARENT: "/parent",
  DRIVER: "/driver",
  ALUMNI: "/alumni",
  CASHIER: "/cashier",
  SUPER_CASHIER: "/super-cashier",
};

/** First path segment owned by each role. Shared pages (/messages, …) are open to all. */
export const ROLE_PREFIX: Record<string, Role> = {
  "super-admin": "SUPER_ADMIN",
  principal: "PRINCIPAL",
  admin: "ADMIN",
  teacher: "TEACHER",
  student: "STUDENT",
  parent: "PARENT",
  driver: "DRIVER",
  alumni: "ALUMNI",
  cashier: "CASHIER",
  "super-cashier": "SUPER_CASHIER",
};

export const SHARED_PREFIXES = ["notifications", "messages", "notices", "offers", "profile", "payments"];

/**
 * Narrow roles: a van driver, an alumnus and the two cashiers only have their own area plus notifications and
 * profile. The other shared pages (messages, notices, offers, payments) are not theirs — the API
 * refuses them too.
 */
export const NARROW_ROLES: readonly Role[] = ["DRIVER", "ALUMNI", "CASHIER", "SUPER_CASHIER"];
export const NARROW_SHARED_PREFIXES = ["notifications", "profile"];
/**
 * The platform's own staff belong to no school: school chat, the school noticeboard, the offers
 * shown to schools and school payments answer them with "not allowed". They keep notifications and profile.
 */
const NO_SCHOOL_PAGES: readonly Role[] = [...NARROW_ROLES, "SUPER_ADMIN"];

/** True when a signed-in role may not open this pathname (it belongs to another area). */
export function isForeignPath(role: Role, pathname: string): boolean {
  const seg = pathname.split("/").filter(Boolean)[0] ?? "";
  const owner = ROLE_PREFIX[seg] ?? null;
  if (owner) return owner !== role;
  if (NO_SCHOOL_PAGES.includes(role)) return SHARED_PREFIXES.includes(seg) && !NARROW_SHARED_PREFIXES.includes(seg);
  return false;
}

/** Which role owns a pathname; null for shared pages. */
export function roleForPath(pathname: string): Role | null {
  const seg = pathname.split("/").filter(Boolean)[0] ?? "";
  return ROLE_PREFIX[seg] ?? null;
}

export function homeFor(role?: string | null): string {
  return (role && ROLE_HOME[role as Role]) || "/login";
}

/** Super admin granular permissions (must match packages/api middleware/superAdminPermissions.ts). */
export const SUPER_ADMIN_PERMISSIONS = [
  "SCHOOLS_MANAGE",
  "SUBSCRIPTIONS_MANAGE",
  "ANALYTICS_VIEW",
  "ANNOUNCEMENTS_SEND",
  "ADS_MANAGE",
  "USERS_DATA_VIEW",
  "SUPER_ADMINS_MANAGE",
  "AUDIT_VIEW",
] as const;
export type SuperAdminPermission = (typeof SUPER_ADMIN_PERMISSIONS)[number];

/** An owner (isOwner, or no permission list loaded yet) has every permission. */
export function hasPermission(permissions: readonly string[] | null | undefined, p: SuperAdminPermission): boolean {
  if (!permissions) return true;
  if (permissions.includes("*") || permissions.includes("OWNER")) return true;
  return permissions.includes(p);
}
