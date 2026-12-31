"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthProvider";
import { hasPermission, type SuperAdminPermission } from "@/lib/auth/roles";
import { loadSuperAdminAccess } from "@/lib/auth/superAdminAccess";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { NAV } from "@/components/layout/nav";
import { Button } from "@/components/ui/button";
import { EmptyState, Spinner } from "@/components/ui/states";

/** Which permission each super-admin section needs (from the menu definition). */
function permissionFor(pathname: string): SuperAdminPermission | undefined {
  let best: { href: string; permission?: SuperAdminPermission } | undefined;
  for (const group of NAV.SUPER_ADMIN)
    for (const item of group.items) {
      if (item.href === "/super-admin" || !item.permission) continue;
      if ((pathname === item.href || pathname.startsWith(`${item.href}/`)) && (!best || item.href.length > best.href.length)) best = item;
    }
  return best?.permission;
}

/**
 * Loads this super admin's granular permissions so the menu shows only what they may use,
 * and shows a clear "no access" screen when a section is opened directly without permission.
 */
export default function SuperAdminLayout({ children }: { children: ReactNode }) {
  const { user, updateUser } = useAuth();
  const { t } = useI18n();
  const pathname = usePathname() ?? "";
  // Set when the permission lookup failed: show the pages anyway (the API still enforces access).
  const [lookupFailed, setLookupFailed] = useState(false);
  useEffect(() => {
    if (user?.role !== "SUPER_ADMIN") return;
    // The shell asks too (for the menu on every page): the two share one request.
    void loadSuperAdminAccess(user.id)
      .then((access) => updateUser(access))
      .catch(() => setLookupFailed(true));
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // First visit of a session: wait for the permission list so no section flashes or calls the API without access.
  if (user?.role === "SUPER_ADMIN" && !Array.isArray(user.permissions) && !lookupFailed) {
    return (
      <div className="page-container flex min-h-[40vh] items-center justify-center">
        <Spinner />
      </div>
    );
  }

  const needed = permissionFor(pathname);
  if (user?.role === "SUPER_ADMIN" && Array.isArray(user.permissions) && needed && !hasPermission(user.permissions, needed)) {
    return (
      <div className="page-container">
        <div className="surface">
          <EmptyState
            icon={<ShieldAlert className="h-7 w-7" />}
            title={t("common.forbidden")}
            description={t("platform.dash.limitedAccessBody")}
            action={
              <Button asChild variant="outline">
                <Link href="/super-admin">{t("nav.dashboard")}</Link>
              </Button>
            }
          />
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
