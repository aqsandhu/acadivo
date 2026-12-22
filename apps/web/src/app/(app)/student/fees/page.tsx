"use client";

import { Wallet } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { FeesView } from "@/components/learner/FeesView";
import { PageHeader } from "@/components/ui/page-header";

export default function StudentFees() {
  const { t } = useI18n();
  return (
    <div className="page-container">
      <PageHeader icon={<Wallet />} title={t("family.fees.title")} description={t("family.fees.sub")} />
      <FeesView path={E.student.fees} />
    </div>
  );
}
