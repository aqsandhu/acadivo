"use client";
/** Canteen page for every role: the counter for staff / canteen managers, ordering + wallet for families. */
import { UtensilsCrossed } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, ListSkeleton } from "@/components/ui/states";
import { ParentChildPage } from "@/components/learner/ParentChildPage";
import { CanteenFamily } from "./CanteenFamily";
import { CanteenStaffTabs } from "./CanteenStaff";

export function CanteenHub({ role }: { role: "PRINCIPAL" | "ADMIN" | "TEACHER" | "STUDENT" }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const access = useApi<Rec>(E.canteen.access);
  const canManage = !!access.data?.canManage;
  return (
    <div className="page-container">
      <PageHeader icon={<UtensilsCrossed />} title={t("canteen.title")} description={role === "STUDENT" ? t("canteen.subFamily") : t("canteen.subStaff")} />
      {access.initialLoading ? (
        <div className="surface p-4">
          <ListSkeleton rows={4} />
        </div>
      ) : role === "STUDENT" ? (
        user ? <CanteenFamily studentId={String(user.id)} isStudent /> : null
      ) : canManage ? (
        <CanteenStaffTabs canAdminister={!!access.data?.canAdminister} />
      ) : (
        <div className="surface">
          <EmptyState icon={<UtensilsCrossed className="h-7 w-7" />} title={t("canteen.notManager")} description={t("canteen.notManagerSub")} />
        </div>
      )}
    </div>
  );
}

export function ParentCanteen() {
  const { t } = useI18n();
  return (
    <ParentChildPage icon={<UtensilsCrossed />} title={t("canteen.title")} description={t("canteen.subFamily")}>
      {(c) => <CanteenFamily studentId={c.id} studentName={c.name} />}
    </ParentChildPage>
  );
}
