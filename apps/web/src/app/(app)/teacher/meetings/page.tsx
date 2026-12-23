"use client";

import { Handshake } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { TeacherMeetings } from "@/components/feature/ptm/PtmParts";
import { PageHeader } from "@/components/ui/page-header";

export default function TeacherMeetingsPage() {
  const { t } = useI18n();
  return (
    <div className="page-container">
      <PageHeader icon={<Handshake />} title={t("ptm.title")} description={t("ptm.subTeacher")} />
      <TeacherMeetings />
    </div>
  );
}
