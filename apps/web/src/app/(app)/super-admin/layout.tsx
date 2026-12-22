"use client";

import { useEffect, type ReactNode } from "react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { SUPER_ADMIN_PERMISSIONS } from "@/lib/auth/roles";

/** Loads this super admin's granular permissions so the menu shows only what they may use. */
export default function SuperAdminLayout({ children }: { children: ReactNode }) {
  const { user, updateUser } = useAuth();
  useEffect(() => {
    if (user?.role !== "SUPER_ADMIN") return;
    void api
      .get<Rec>(E.superAdmin.me)
      .then(({ data }) => {
        const perms = data?.isOwner ? [...SUPER_ADMIN_PERMISSIONS] : Array.isArray(data?.permissions) ? (data.permissions as string[]) : [];
        updateUser({ permissions: perms, isOwner: Boolean(data?.isOwner) });
      })
      .catch(() => undefined);
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return <>{children}</>;
}
