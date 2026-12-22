"use client";

import { Wallet } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { FeesView } from "@/components/learner/FeesView";
import { ParentChildPage } from "@/components/learner/ParentChildPage";

export default function ParentFees() {
  const { t } = useI18n();
  return (
    <ParentChildPage icon={<Wallet />} title={t("family.fees.title")} description={t("family.fees.sub")}>
      {(c) => <FeesView path={E.parent.childFees(c.id)} />}
    </ParentChildPage>
  );
}
