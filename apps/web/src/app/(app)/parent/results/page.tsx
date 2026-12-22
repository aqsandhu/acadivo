"use client";

import { Trophy } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { ParentChildPage } from "@/components/learner/ParentChildPage";
import { ResultsView } from "@/components/learner/ResultsView";

export default function ParentResults() {
  const { t } = useI18n();
  return (
    <ParentChildPage icon={<Trophy />} title={t("family.results.title")} description={t("family.results.sub")}>
      {(c) => <ResultsView resultsPath={E.parent.childResults(c.id)} resultPath={(rid) => E.parent.childResult(c.id, rid)} marksPath={E.parent.childMarks(c.id)} />}
    </ParentChildPage>
  );
}
