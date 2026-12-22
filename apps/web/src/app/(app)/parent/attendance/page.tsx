"use client";

import { CalendarCheck } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { AttendanceView } from "@/components/learner/AttendanceView";
import { ParentChildPage } from "@/components/learner/ParentChildPage";

export default function ParentAttendance() {
  const { t } = useI18n();
  return (
    <ParentChildPage icon={<CalendarCheck />} title={t("classroom.attendance.childAttendance")} description={t("classroom.attendance.monthSub")}>
      {(c) => <AttendanceView path={E.parent.childAttendance(c.id)} />}
    </ParentChildPage>
  );
}
