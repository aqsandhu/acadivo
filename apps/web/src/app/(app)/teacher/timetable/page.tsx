"use client";

import { CalendarDays } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { TimetableView } from "@/components/learner/TimetableView";
import { PageHeader } from "@/components/ui/page-header";

/** Weekly schedule of the signed-in teacher: what is on now, then the whole week. */
export default function MyTimetable() {
  const { t } = useI18n();
  return (
    <div className="page-container">
      <PageHeader icon={<CalendarDays />} title={t("classroom.timetable.title")} description={t("classroom.timetable.mySub")} />
      <TimetableView path={E.timetable.me} show="class" />
    </div>
  );
}
