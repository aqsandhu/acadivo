"use client";
import { Printer } from "lucide-react";
import { useApi } from "@/lib/api/hooks";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { normalizeEntries, TimetableGrid } from "@/components/feature/TimetableGrid";
import { Button } from "@/components/ui/button";
import { AsyncBlock, ListSkeleton } from "@/components/ui/states";

/** A student's weekly class timetable (student or parent view). */
export function TimetableView({ path }: { path: string }) {
  const { t } = useI18n();
  const q = useApi<unknown>(path);
  return (
    <>
      <div className="mb-3 flex justify-end no-print">
        <Button variant="outline" size="sm" onClick={() => window.print()}>
          <Printer /> {t("classroom.timetable.print")}
        </Button>
      </div>
      <AsyncBlock state={q} skeleton={<div className="surface p-4"><ListSkeleton rows={6} /></div>}>
        {(d) => <TimetableGrid entries={normalizeEntries(d)} show="teacher" />}
      </AsyncBlock>
    </>
  );
}
