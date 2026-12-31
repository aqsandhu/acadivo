/** Accounts that belong to the platform (internal SYSTEM tenant), not to a school. */
export function isPlatformRole(role: string | null | undefined): boolean {
  return role === "SUPER_ADMIN" || role === "SUPER_CASHIER";
}
