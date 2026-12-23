"use client";

import { Video } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { LiveClassBoard } from "@/components/feature/live/LiveParts";
import { PageHeader } from "@/components/ui/page-header";

export default function StudentLiveClasses() {
  const { t } = useI18n();
  return (
    <div className="page-container">
      <PageHeader icon={<Video />} title={t("live.title")} description={t("live.subStudent")} />
      <LiveClassBoard />
    </div>
  );
}
