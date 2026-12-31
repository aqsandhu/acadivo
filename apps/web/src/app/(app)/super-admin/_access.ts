import { hasPermission, type SuperAdminPermission } from "@/lib/auth/roles";
import { NAV } from "@/components/layout/nav";

/** Which permission each super-admin section needs (from the menu definition). */
export function permissionFor(pathname: string): SuperAdminPermission | undefined {
  let best: { href: string; permission?: SuperAdminPermission } | undefined;
  for (const group of NAV.SUPER_ADMIN)
    for (const item of group.items) {
      if (item.href === "/super-admin" || !item.permission) continue;
      if ((pathname === item.href || pathname.startsWith(`${item.href}/`)) && (!best || item.href.length > best.href.length)) best = item;
    }
  return best?.permission;
}

/**
 * One school's own page is also opened by people who may not manage schools: "Record a payment" sends a
 * plans-and-payments person there, and a users-data person follows "Open school". The API allows the same
 * three permissions for GET /schools/:id; the page itself hides what the person may not change.
 */
const SCHOOL_PAGE: readonly SuperAdminPermission[] = ["SCHOOLS_MANAGE", "SUBSCRIPTIONS_MANAGE", "USERS_DATA_VIEW"];

/** May a super admin with these permissions open this address? (null/undefined list = owner / not loaded: yes) */
export function canOpenSuperAdminPath(pathname: string, permissions: readonly string[] | null | undefined): boolean {
  if (/^\/super-admin\/schools\/[^/]+/.test(pathname)) return SCHOOL_PAGE.some((p) => hasPermission(permissions, p));
  const needed = permissionFor(pathname);
  return !needed || hasPermission(permissions, needed);
}

/**
 * The plan that stands for a tier. A super admin may add extra plans in the same tier; the tier's own plan is
 * the one with the built-in name (Free / Basic / Standard / Premium) or, if renamed, the oldest of the tier.
 * Same rule as the API (pickTierPlan), so the price shown is the price the school gets.
 */
export function tierPlan<T extends Record<string, unknown>>(plans: readonly T[], tier: string): T | undefined {
  const ofTier = plans.filter((p) => p.tier === tier);
  return (
    ofTier.find((p) => String(p.name ?? "").toLowerCase() === tier.toLowerCase()) ??
    [...ofTier].sort((a, b) => new Date(String(a.createdAt ?? 0)).getTime() - new Date(String(b.createdAt ?? 0)).getTime())[0]
  );
}
