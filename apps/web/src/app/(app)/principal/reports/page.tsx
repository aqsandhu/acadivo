"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { BarChart3 } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { AcademicReport, AttendanceReport, FeeDefaulters, ReportRequestsOverview, TeacherActivity } from "@/components/feature/SchoolReports";
import { PageHeader } from "@/components/ui/page-header";
import { Tabs } from "@/components/ui/tabs";

type Tab = "attendance" | "academic" | "fees" | "activity" | "requests";

function Inner() {
  const { t } = useI18n();
  const router = useRouter();
  const initial = (useSearchParams()?.get("tab") as Tab | null) ?? "attendance";
  const [tab, setTab] = useState<Tab>(initial);
  return (
    <div className="page-container">
      <PageHeader icon={<BarChart3 />} title={t("school.reports.title")} description={t("school.reports.subtitle")} />
      <Tabs
        className="mb-6"
        value={tab}
        onChange={(v) => {
          setTab(v);
          router.replace(`/principal/reports?tab=${v}`);
        }}
        items={[
          { value: "attendance", label: t("school.reports.attendance") },
          { value: "academic", label: t("school.reports.academic") },
          { value: "fees", label: t("school.reports.fees") },
          { value: "activity", label: t("school.reports.activity") },
          { value: "requests", label: t("school.reports.requests") },
        ]}
      />
      {/* Same figures as the Attendance page and the administration: one source, so the two can never disagree. */}
      {tab === "attendance" && <AttendanceReport path={E.schoolAdmin.reportAttendance} />}
      {tab === "academic" && <AcademicReport />}
      {tab === "fees" && <FeeDefaulters />}
      {tab === "activity" && <TeacherActivity path={E.schoolAdmin.reportTeacherActivity} />}
      {tab === "requests" && <ReportRequestsOverview />}
    </div>
  );
}

export default function PrincipalReports() {
  return (
    <Suspense>
      <Inner />
    </Suspense>
  );
}
