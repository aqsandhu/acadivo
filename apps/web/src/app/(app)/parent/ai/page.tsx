"use client";

import { Heart, MessageCircleQuestion, Sparkles } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { ParentChildPage } from "@/components/learner/ParentChildPage";
import { StudentAiPlanCard } from "@/components/feature/ai/StudentAiPlan";

/** Parent: buy (or see) the optional AI study helper for the selected child. */
export default function ParentAiPage() {
  const { t } = useI18n();
  return (
    <ParentChildPage
      narrow
      icon={<Sparkles />}
      title={t("ai.plan.title")}
      description={t("ai.plan.pageSub")}
    >
      {(child) => (
        <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
          <div className="space-y-4">
            <StudentAiPlanCard studentId={child.id} childName={child.firstName || child.name} />
            <p className="flex items-start gap-2 px-1 text-sm text-muted-foreground">
              <Heart className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
              {t("ai.billing.freeBanner")}
            </p>
          </div>
          <ol className="surface space-y-3 p-4 sm:p-5" aria-label={t("ai.plan.howTitle")}>
            <li className="font-display text-sm font-semibold text-muted-foreground">{t("ai.plan.howTitle")}</li>
            {[t("ai.plan.how1"), t("ai.plan.how2"), t("ai.plan.how3")].map((x, i) => (
              <li key={i} className="flex items-start gap-3 text-sm">
                <span aria-hidden className="num-block flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-area-violet/[.14] text-xs font-semibold text-area-violet">
                  {i + 1}
                </span>
                <span className="pt-0.5">{x}</span>
              </li>
            ))}
          </ol>
          {/* What a child would actually ask: plain examples, clearly marked, no made-up answers. */}
          <section className="surface space-y-3 p-4 sm:p-5 lg:col-start-2" aria-label={t("ai.plan.examplesTitle")}>
            <h2 className="font-display text-sm font-semibold text-muted-foreground">{t("ai.plan.examplesTitle")}</h2>
            {[t("ai.plan.example1"), t("ai.plan.example2")].map((x, i) => (
              <div key={i} className="flex items-start gap-3">
                <span aria-hidden className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-area-violet/[.14] text-area-violet">
                  <MessageCircleQuestion className="h-4 w-4" />
                </span>
                <p className="min-w-0 rounded-2xl rounded-ss-md bg-area-violet/[.07] px-3.5 py-2.5 text-[15px]">
                  <span className="mb-0.5 block text-xs font-medium text-area-violet">{t("ai.plan.example")}</span>
                  {x}
                </p>
              </div>
            ))}
            <p className="text-sm text-muted-foreground">{t("ai.plan.examplesNote")}</p>
          </section>
        </div>
      )}
    </ParentChildPage>
  );
}
