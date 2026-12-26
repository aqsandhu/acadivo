"use client";

import { BookOpenCheck } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { HomeworkView } from "@/components/learner/HomeworkView";
import { PageHeader } from "@/components/ui/page-header";

export default function StudentHomework() {
  const { t } = useI18n();
  return (
    <div className="page-container max-w-5xl">
      <PageHeader icon={<BookOpenCheck />} title={t("classroom.homework.title")} description={t("classroom.homework.studentSub")} />
      <HomeworkView path={E.student.homework} canSubmit />
    </div>
  );
}
