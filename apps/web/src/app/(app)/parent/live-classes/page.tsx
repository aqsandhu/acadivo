"use client";

import { Video } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { LiveClassBoard } from "@/components/feature/live/LiveParts";
import { ParentChildPage } from "@/components/learner/ParentChildPage";

export default function ParentLiveClasses() {
  const { t } = useI18n();
  return (
    <ParentChildPage icon={<Video />} title={t("live.title")} description={t("live.subParent")}>
      {(c) => <LiveClassBoard studentId={c.id} />}
    </ParentChildPage>
  );
}
