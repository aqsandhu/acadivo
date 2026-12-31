"use client";
import { BellRing } from "lucide-react";
import { ComposeNotification } from "@/components/feature/ComposeNotification";
import { PageHeader } from "@/components/ui/page-header";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { NoClassesYet, useNoClasses } from "../_lib/parts";

export default function TeacherSend() {
  const { t } = useI18n();
  // A teacher reaches only the students and parents of their own classes: with no class there is nobody to send to.
  if (useNoClasses()) {
    return (
      <div className="page-container">
        <PageHeader icon={<BellRing />} title={t("comms.compose.title")} description={t("comms.compose.subtitle")} />
        <NoClassesYet />
      </div>
    );
  }
  return <ComposeNotification />;
}
