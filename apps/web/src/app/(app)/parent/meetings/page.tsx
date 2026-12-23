"use client";

import { Handshake } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { ParentMeetings } from "@/components/feature/ptm/PtmParts";
import { ParentChildPage } from "@/components/learner/ParentChildPage";

export default function ParentMeetingsPage() {
  const { t } = useI18n();
  return (
    <ParentChildPage icon={<Handshake />} title={t("ptm.title")} description={t("ptm.subParent")}>
      {(c) => <ParentMeetings studentId={c.id} />}
    </ParentChildPage>
  );
}
