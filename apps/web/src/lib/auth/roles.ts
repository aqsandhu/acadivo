import type { Role } from "@/lib/api/types";

export const ROLE_HOME: Record<Role, string> = {
  SUPER_ADMIN: "/super-admin",
  PRINCIPAL: "/principal",
  ADMIN: "/admin",
  TEACHER: "/teacher",
  STUDENT: "/student",
  PARENT: "/parent",
};

/** First path segment owned by each role. Shared pages (/messages, …) are open to all. */
export const ROLE_PREFIX: Record<string, Role> = {
  "super-admin": "SUPER_ADMIN",
  principal: "PRINCIPAL",
  admin: "ADMIN",
  teacher: "TEACHER",
  student: "STUDENT",
  parent: "PARENT",
};

export const SHARED_PREFIXES = ["notifications", "messages", "notices", "offers", "profile", "payments"];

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
