"use client";

import { CalendarDays, Printer } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { normalizeEntries, TimetableGrid } from "@/components/feature/TimetableGrid";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { AsyncBlock, ListSkeleton } from "@/components/ui/states";

/** Weekly schedule for the signed-in teacher or student. */
export default function MyTimetable() {
  const { t } = useI18n();
  const q = useApi<unknown>(E.timetable.me);
  return (
    <div className="page-container">
      <PageHeader
        icon={<CalendarDays />}
        title={t("classroom.timetable.title")}
        description={t("classroom.timetable.mySub")}
        actions={
          <Button variant="outline" onClick={() => window.print()} className="no-print">
            <Printer /> {t("classroom.timetable.print")}
          </Button>
        }
      />
      <AsyncBlock state={q} skeleton={<div className="surface p-4"><ListSkeleton rows={6} /></div>}>
        {(d) => <TimetableGrid entries={normalizeEntries(d)} show="class" />}
      </AsyncBlock>
    </div>
  );
}
