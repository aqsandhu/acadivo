"use client";
/** Plan / entitlement data shared by every AI and premium UI. */
import { useMemo } from "react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import {
  normalizeEntitlements,
  normalizePlans,
  normalizeStudentAi,
  type Entitlements,
  type Plans,
  type PremiumFeature,
  type StudentAiStatus,
} from "@/lib/api/billing";
import { useAuth } from "@/lib/auth/AuthProvider";

/** Path of the Plan & billing page for roles that manage the school's plan. */
export function billingPathFor(role?: string | null): string | null {
  if (role === "PRINCIPAL") return "/principal/billing";
  if (role === "ADMIN") return "/admin/billing";
  return null;
}

/**
 * The school's entitlements. `has(feature)` is `undefined` while unknown (loading / failed), so
 * callers can choose to stay optimistic (the API still enforces every premium feature).
 */
export function useEntitlements() {
  const { user } = useAuth();
  const enabled = !!user && user.role !== "SUPER_ADMIN";
  const q = useApi<unknown>(enabled ? E.billing.entitlements : null);
  const ent: Entitlements | undefined = useMemo(
    () => (q.data ? normalizeEntitlements(q.data) : undefined),
    [q.data]
  );
  return {
    ent,
    loading: q.initialLoading,
    error: q.error,
    reload: q.reload,
    has: (f: PremiumFeature): boolean | undefined => (ent ? ent.features[f] : undefined),
  };
}

export function usePlans() {
  const q = useApi<unknown>(E.billing.plans);
  const plans: Plans | undefined = useMemo(
    () => (q.data ? normalizePlans(q.data) : undefined),
    [q.data]
  );
  return { plans, loading: q.initialLoading, error: q.error, reload: q.reload };
}

export function useStudentAi(studentId?: string) {
  const q = useApi<unknown>(E.billing.studentAi, studentId ? { studentId } : undefined);
  const status: StudentAiStatus | undefined = useMemo(
    () => (q.data ? normalizeStudentAi(q.data) : undefined),
    [q.data]
  );
  return { status, loading: q.initialLoading, error: q.error, reload: q.reload };
}
