"use client";

import { Sparkles } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { ParentChildPage } from "@/components/learner/ParentChildPage";
import { StudentAiPlanCard } from "@/components/feature/ai/StudentAiPlan";

/** Parent: buy (or see) the optional AI study helper for the selected child. */
export default function ParentAiPage() {
  const { t } = useI18n();
  return (
    <ParentChildPage
      icon={<Sparkles />}
      title={t("ai.plan.title")}
      description={t("ai.plan.pageSub")}
    >
      {(child) => (
        <div className="mx-auto max-w-xl">
          <StudentAiPlanCard studentId={child.id} childName={child.firstName || child.name} />
          <p className="mt-4 text-center text-sm text-muted-foreground">
            {t("ai.billing.freeBanner")}
          </p>
        </div>
      )}
    </ParentChildPage>
  );
}
