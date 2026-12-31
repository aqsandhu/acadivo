"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { SUPER_ADMIN_PERMISSIONS } from "@/lib/auth/roles";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { canOpenSuperAdminPath } from "./_access";
import { Button } from "@/components/ui/button";
import { EmptyState, Spinner } from "@/components/ui/states";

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
    void api
      .get<Rec>(E.superAdmin.me)
      .then(({ data }) => {
        const perms = data?.isOwner ? [...SUPER_ADMIN_PERMISSIONS] : Array.isArray(data?.permissions) ? (data.permissions as string[]) : [];
        updateUser({ permissions: perms, isOwner: Boolean(data?.isOwner) });
      })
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

  if (user?.role === "SUPER_ADMIN" && Array.isArray(user.permissions) && !canOpenSuperAdminPath(pathname, user.permissions)) {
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
