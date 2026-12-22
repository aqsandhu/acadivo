"use client";

import { Trophy } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { ResultsView } from "@/components/learner/ResultsView";
import { PageHeader } from "@/components/ui/page-header";

export default function StudentResults() {
  const { t } = useI18n();
  return (
    <div className="page-container">
      <PageHeader icon={<Trophy />} title={t("family.results.title")} description={t("family.results.sub")} />
      <ResultsView resultsPath={E.student.results} resultPath={E.student.result} marksPath={E.student.marks} />
    </div>
  );
}
