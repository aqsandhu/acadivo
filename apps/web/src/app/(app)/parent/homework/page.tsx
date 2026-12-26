"use client";

import { BookOpenCheck } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { HomeworkView } from "@/components/learner/HomeworkView";
import { ParentChildPage } from "@/components/learner/ParentChildPage";

export default function ParentHomework() {
  const { t } = useI18n();
  return (
    <ParentChildPage narrow icon={<BookOpenCheck />} title={t("classroom.homework.title")} description={t("classroom.homework.parentSub")}>
      {(c) => <HomeworkView path={E.parent.childHomework(c.id)} />}
    </ParentChildPage>
  );
}
