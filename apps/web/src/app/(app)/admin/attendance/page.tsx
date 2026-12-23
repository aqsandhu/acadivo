"use client";

import { CalendarCheck } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { AttendanceReport } from "@/components/feature/SchoolReports";
import { PageHeader } from "@/components/ui/page-header";

export default function AdminAttendance() {
  const { t } = useI18n();
  return (
    <div className="page-container">
      <PageHeader icon={<CalendarCheck />} title={t("school.reports.attendance")} description={t("school.reports.attendanceSubtitle")} />
      <AttendanceReport path={E.schoolAdmin.reportAttendance} />
    </div>
  );
}
