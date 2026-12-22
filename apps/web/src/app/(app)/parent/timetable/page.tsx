"use client";

import { CalendarDays } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { ParentChildPage } from "@/components/learner/ParentChildPage";
import { TimetableView } from "@/components/learner/TimetableView";

export default function ParentTimetable() {
  const { t } = useI18n();
  return (
    <ParentChildPage icon={<CalendarDays />} title={t("classroom.timetable.title")} description={t("classroom.timetable.childSub")}>
      {(c) => <TimetableView path={E.parent.childTimetable(c.id)} />}
    </ParentChildPage>
  );
}
