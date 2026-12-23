"use client";

import { Video } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { LiveClassBoard, LiveOverview } from "@/components/feature/live/LiveParts";
import { PageHeader } from "@/components/ui/page-header";

export default function StaffLiveClasses() {
  const { t } = useI18n();
  return (
    <div className="page-container space-y-6">
      <PageHeader icon={<Video />} title={t("live.title")} description={t("live.subStaff")} className="mb-0" />
      <LiveOverview />
      <LiveClassBoard manage upsell={false} />
    </div>
  );
}
