"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CalendarCheck, CheckCheck, Lock, MessageSquarePlus, Save } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn, todayISODate } from "@/lib/utils";
import { ClassSectionPicker, type ClassSel } from "@/components/feature/ClassSectionPicker";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";

const STATUSES = ["PRESENT", "ABSENT", "LATE", "LEAVE"] as const;
type Status = (typeof STATUSES)[number] | "HALF_DAY" | "EXCUSED";

const STATUS_STYLE: Record<string, string> = {
  PRESENT: "data-[on=true]:bg-success data-[on=true]:text-success-foreground data-[on=true]:border-success",
  ABSENT: "data-[on=true]:bg-destructive data-[on=true]:text-destructive-foreground data-[on=true]:border-destructive",
  LATE: "data-[on=true]:bg-warning data-[on=true]:text-warning-foreground data-[on=true]:border-warning",
  LEAVE: "data-[on=true]:bg-info data-[on=true]:text-info-foreground data-[on=true]:border-info",
};

interface Row {
  studentId: string;
  status: Status | "";
  remarks: string;
}

export default function TeacherAttendance() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const sp = useSearchParams();
  const [sel, setSel] = useState<ClassSel>({ classId: sp.get("classId") ?? "", sectionId: sp.get("sectionId") ?? "" });
  const [date, setDate] = useState(todayISODate());
  const sheet = useApi<Rec>(sel.classId && sel.sectionId ? E.attendance.classSheet : null, { classId: sel.classId, sectionId: sel.sectionId, date });
  const students = useMemo(() => asList<Rec>(sheet.data?.students), [sheet.data]);
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [openRemark, setOpenRemark] = useState<string | null>(null);

  const editable = sheet.data?.editable !== false;
  // A day nobody has marked yet starts with everyone Present (the usual case): the teacher only
  // changes the exceptions. Nothing is stored until Save, and the page says so.
  const freshDay = !!sheet.data && !sheet.data.isMarked && editable;
  useEffect(() => {
    const next: Record<string, Row> = {};
    for (const s of students) next[String(s.studentId)] = { studentId: String(s.studentId), status: (s.status as Status) || (freshDay ? "PRESENT" : ""), remarks: String(s.remarks ?? "") };
    setRows(next);
  }, [students, freshDay]);

  const changed = students.filter((s) => {
    const r = rows[String(s.studentId)];
    return r && (r.status !== (s.status ?? "") || r.remarks !== String(s.remarks ?? ""));
  }).length;
  const counts = STATUSES.map((st) => ({ st, n: Object.values(rows).filter((r) => r.status === st).length }));
  const unmarked = Object.values(rows).filter((r) => !r.status).length;

  const setStatus = (id: string, status: Status) => setRows((p) => ({ ...p, [id]: { ...p[id]!, status } }));
  const allPresent = () => setRows((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, { ...v, status: v.status || "PRESENT" }])));

  const save = useMutation(
    () =>
      api.post(E.attendance.mark, {
        classId: sel.classId,
        sectionId: sel.sectionId,
        date,
        records: Object.values(rows)
          .filter((r) => r.status)
          .map((r) => ({ studentId: r.studentId, status: r.status, remarks: r.remarks.trim() || undefined })),
      }),
    {
      onSuccess: () => {
        toast.success(t("classroom.attendance.savedCount", { n: Object.values(rows).filter((r) => r.status).length }));
        invalidate(E.attendance.classSheet, E.teacher.dashboard);
      },
    }
  );

  return (
    <div className="page-container pb-28">
      <PageHeader icon={<CalendarCheck />} title={t("classroom.attendance.title")} description={t("classroom.attendance.sub")} />
      <div className="surface mb-4 grid gap-3 p-4 sm:grid-cols-3">
        <ClassSectionPicker value={sel} onChange={setSel} compact />
        <Field label={t("common.date")}>
          <Input type="date" className="h-10" value={date} max={todayISODate()} onChange={(e) => setDate(e.target.value || todayISODate())} />
        </Field>
      </div>

      {!sel.classId || !sel.sectionId ? (
        <div className="surface">
          <EmptyState icon={<CalendarCheck className="h-7 w-7" />} title={t("classroom.attendance.pickClass")} />
        </div>
      ) : sheet.initialLoading ? (
        <div className="surface p-4">
          <ListSkeleton rows={8} />
        </div>
      ) : sheet.error && !sheet.data ? (
        <div className="surface">
          <ErrorState error={sheet.error} onRetry={() => void sheet.reload()} />
        </div>
      ) : students.length === 0 ? (
        <div className="surface">
          <EmptyState title={t("classroom.attendance.noStudents")} />
        </div>
      ) : (
        <>
          {sheet.data?.isMarked && editable && <p className="mb-3 rounded-lg bg-info/10 px-3 py-2 text-sm text-info">{t("classroom.attendance.alreadyMarked")}</p>}
          {freshDay && (
            <p className="mb-3 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="status" data-testid="attendance-not-saved">
              {t("classroom.attendance.defaultPresent")}
            </p>
          )}
          {!editable && (
            <p className="mb-3 flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
              <Lock className="h-4 w-4" /> {t("classroom.attendance.locked")}
            </p>
          )}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2 text-sm" aria-live="polite">
              {counts.map(({ st, n }) => (
                <span key={st} className="rounded-full bg-muted px-2.5 py-1">
                  {tx(`enums.attendance.${st}`)}: <b className="ltr-nums">{f.number(n)}</b>
                </span>
              ))}
              {unmarked > 0 && <span className="rounded-full bg-warning/15 px-2.5 py-1 text-warning">— <b className="ltr-nums">{f.number(unmarked)}</b></span>}
            </div>
            {editable && unmarked > 0 && (
              <Button variant="outline" size="sm" onClick={allPresent}>
                <CheckCheck /> {t("classroom.attendance.allPresent")}
              </Button>
            )}
          </div>
          <ul className="surface divide-y">
            {students.map((s) => {
              const id = String(s.studentId);
              const r = rows[id];
              return (
                <li key={id} className="p-3 sm:px-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <span className="w-8 shrink-0 text-center text-sm font-semibold text-muted-foreground ltr-nums">{String(s.rollNumber ?? "")}</span>
                      <Avatar name={String(s.name)} src={s.avatar as string | undefined} size={34} />
                      <div className="min-w-0">
                        <p className="truncate font-medium">{String(s.name)}</p>
                        <p className="text-xs text-muted-foreground ltr-nums">{String(s.uniqueId ?? "")}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5" role="radiogroup" aria-label={String(s.name)}>
                      {STATUSES.map((st) => (
                        <button
                          key={st}
                          type="button"
                          role="radio"
                          aria-checked={r?.status === st}
                          data-on={r?.status === st}
                          disabled={!editable}
                          onClick={() => setStatus(id, st)}
                          className={cn(
                            "h-10 min-w-[3.25rem] flex-1 rounded-lg border px-2 text-xs font-semibold transition-colors hover:bg-muted disabled:opacity-60 sm:flex-none",
                            STATUS_STYLE[st]
                          )}
                        >
                          {tx(`enums.attendance.${st}`)}
                        </button>
                      ))}
                      {editable && (
                        <Button size="icon-sm" variant="ghost" aria-label={t("classroom.attendance.addRemark")} aria-expanded={openRemark === id} onClick={() => setOpenRemark(openRemark === id ? null : id)}>
                          <MessageSquarePlus className={cn(r?.remarks && "text-primary")} />
                        </Button>
                      )}
                    </div>
                  </div>
                  {(openRemark === id || (!editable && r?.remarks)) && (
                    <Input
                      className="mt-2 h-10"
                      placeholder={t("classroom.attendance.addRemark")}
                      aria-label={t("classroom.attendance.addRemark")}
                      value={r?.remarks ?? ""}
                      disabled={!editable}
                      maxLength={500}
                      onChange={(e) => setRows((p) => ({ ...p, [id]: { ...p[id]!, remarks: e.target.value } }))}
                    />
                  )}
                </li>
              );
            })}
          </ul>
          <FormError message={save.error?.message} />
          {editable && (
            <div data-toast-avoid className="fixed inset-x-0 bottom-16 z-30 border-t bg-card/95 p-3 backdrop-blur lg:bottom-0 lg:start-[264px] no-print">
              <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  {freshDay ? (
                    <span className="font-medium text-warning">{t("classroom.attendance.notSavedYet")}</span>
                  ) : changed > 0 ? (
                    t("classroom.attendance.unsaved", { n: f.number(changed) })
                  ) : (
                    f.longDay(`${date}T12:00:00`)
                  )}
                </p>
                <Button onClick={() => void save.run()} loading={save.pending} disabled={Object.values(rows).every((r) => !r.status)}>
                  <Save /> {t("classroom.attendance.saveAttendance")}
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
