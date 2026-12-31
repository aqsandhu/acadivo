"use client";

import { useState } from "react";
import { Plus, Video } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { LiveClassBoard, LiveClassForm, useLiveLocked } from "@/components/feature/live/LiveParts";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";

export default function TeacherLiveClasses() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  // No "Set up a class" button above a page that says the school has not turned online classes on.
  const locked = useLiveLocked();
  return (
    <div className="page-container">
      <PageHeader
        icon={<Video />}
        title={t("live.title")}
        description={t("live.subTeacher")}
        actions={
          locked ? undefined : <Button onClick={() => setOpen(true)}>
            <Plus /> {t("live.schedule")}
          </Button>
        }
      />
      <LiveClassBoard />
      {open && <LiveClassForm onClose={() => setOpen(false)} />}
    </div>
  );
}
