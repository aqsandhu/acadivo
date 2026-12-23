"use client";

import { Activity } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { TeacherActivity } from "@/components/feature/SchoolReports";
import { PageHeader } from "@/components/ui/page-header";

export default function AdminTeacherActivity() {
  const { t } = useI18n();
  return (
    <div className="page-container">
      <PageHeader icon={<Activity />} title={t("nav.teacherActivity")} description={t("school.reports.activitySubtitle")} />
      <TeacherActivity path={E.schoolAdmin.reportTeacherActivity} />
    </div>
  );
}
