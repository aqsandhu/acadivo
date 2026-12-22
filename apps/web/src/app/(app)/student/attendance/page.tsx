"use client";

import { CalendarCheck } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { AttendanceView } from "@/components/learner/AttendanceView";
import { PageHeader } from "@/components/ui/page-header";

export default function StudentAttendance() {
  const { t } = useI18n();
  return (
    <div className="page-container">
      <PageHeader icon={<CalendarCheck />} title={t("classroom.attendance.myAttendance")} description={t("classroom.attendance.monthSub")} />
      <AttendanceView path={E.student.attendance} />
    </div>
  );
}
