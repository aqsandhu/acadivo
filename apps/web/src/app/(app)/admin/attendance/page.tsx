"use client";

import { useState } from "react";
import { BarChart3, CalendarCheck, PenSquare } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { AttendanceReport } from "@/components/feature/SchoolReports";
import { AttendanceDayEditor } from "@/components/feature/school/AttendanceDayEditor";
import { PageHeader } from "@/components/ui/page-header";
import { Tabs } from "@/components/ui/tabs";

type Tab = "report" | "fix";

export default function AdminAttendance() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("report");
  return (
    <div className="page-container">
      <PageHeader icon={<CalendarCheck />} title={t("school.reports.attendance")} description={t("school.reports.attendanceSubtitle")} />
      <Tabs<Tab>
        className="mb-4"
        label={t("school.reports.attendance")}
        value={tab}
        onChange={setTab}
        items={[
          { value: "report", label: t("school.attendanceFix.tabReport"), icon: <BarChart3 /> },
          { value: "fix", label: t("school.attendanceFix.tabFix"), icon: <PenSquare /> },
        ]}
      />
      {tab === "report" ? <AttendanceReport path={E.schoolAdmin.reportAttendance} /> : <AttendanceDayEditor />}
    </div>
  );
}
