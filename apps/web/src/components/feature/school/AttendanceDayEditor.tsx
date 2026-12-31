"use client";
/**
 * Admin / principal > Attendance > "Mark or correct a day".
 * A teacher marks only on the same day; a forgotten or wrong register of an earlier school day is
 * put right here by the office: pick the class and the day, tap the same Present / Absent / Late /
 * Leave buttons the teacher has, add a reason if you like, save. Never a future day, never a day
 * the school was closed (the API refuses both as well).
 */
import { useEffect, useMemo, useState } from "react";
import { CalendarDays, CheckCheck, Lock, MessageSquarePlus, Save } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { changedIds, dayBefore, recordsToSend, startRows, type SheetRow, type SheetStudent } from "@/lib/attendance-correction";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { listComma, shown } from "@/lib/i18n/names";
import { cn, todayISODate } from "@/lib/utils";
import { ClassSectionPicker, type ClassSel } from "@/components/feature/ClassSectionPicker";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";

const STATUSES = ["PRESENT", "ABSENT", "LATE", "LEAVE"] as const;
type Quick = (typeof STATUSES)[number];
const STATUS_ON: Record<Quick, string> = {
  PRESENT: "data-[on=true]:border-success data-[on=true]:bg-success data-[on=true]:text-success-foreground",
  ABSENT: "data-[on=true]:border-destructive data-[on=true]:bg-destructive data-[on=true]:text-destructive-foreground",
  LATE: "data-[on=true]:border-warning data-[on=true]:bg-warning data-[on=true]:text-warning-foreground",
  LEAVE: "data-[on=true]:border-info data-[on=true]:bg-info data-[on=true]:text-info-foreground",
};
const STATUS_DOT: Record<Quick, string> = { PRESENT: "bg-success", LATE: "bg-warning", LEAVE: "bg-info", ABSENT: "bg-destructive" };

export function AttendanceDayEditor() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const today = todayISODate();
  const [sel, setSel] = useState<ClassSel>({ classId: "", sectionId: "" });
  const [date, setDate] = useState(() => dayBefore(today));
  const [reason, setReason] = useState("");
  const [openRemark, setOpenRemark] = useState<string | null>(null);
  const future = date > today;
  const sheet = useApi<Rec>(sel.classId && sel.sectionId && !future ? E.attendance.classSheet : null, { classId: sel.classId, sectionId: sel.sectionId, date });
  const students = useMemo(
    () => asList<Rec>(sheet.data?.students).map((s) => ({ ...s, studentId: String(s.studentId), status: (s.status as string | null) ?? null, remarks: (s.remarks as string | null) ?? null })) as (Rec & SheetStudent)[],
    [sheet.data]
  );
  const editable = !future && sheet.data?.editable !== false;
  const selectedDay = sheet.data?.selectedDay as Rec | undefined;
  const closedDay = !!selectedDay && selectedDay.isSchoolDay === false && !sheet.data?.isMarked;
  const freshDay = !!sheet.data && !sheet.data.isMarked && editable;
  const [rows, setRows] = useState<Record<string, SheetRow>>({});
  useEffect(() => {
    setRows(startRows(students, freshDay));
    setOpenRemark(null);
  }, [students, freshDay]);

  const changed = changedIds(students, rows).length;
  const unmarked = Object.values(rows).filter((r) => !r.status).length;
  const dirty = freshDay || changed > 0;
  const setRow = (id: string, patch: Partial<SheetRow>) => setRows((p) => ({ ...p, [id]: { ...p[id]!, ...patch } }));

  const save = useMutation(
    () => api.post(E.attendance.mark, { classId: sel.classId, sectionId: sel.sectionId, date, records: recordsToSend(students, rows, { freshDay, reason }) }),
    {
      onSuccess: () => {
        toast.success(t("school.attendanceFix.saved", { day: f.longDay(`${date}T12:00:00`) }));
        setReason("");
        invalidate(E.attendance.classSheet, E.schoolAdmin.reportAttendance, E.principal.reportAttendance);
      },
    }
  );
  const saveError =
    save.error?.code === "NOT_A_SCHOOL_DAY"
      ? t("classroom.attendance.lockedRestDay")
      : save.error?.code === "FUTURE_DATE"
        ? t("classroom.attendance.lockedFuture")
        : save.error?.code === "NO_SECTION_TEACHER"
          ? t("school.attendanceFix.noTeacher")
          : save.error?.message;

  return (
    <div className="pb-28" data-testid="attendance-day-editor">
      <div className="surface mb-4 grid gap-4 p-4 sm:p-5">
        <p className="text-sm text-muted-foreground">{t("school.attendanceFix.intro")}</p>
        <ClassSectionPicker value={sel} onChange={setSel} autoSelect={false} />
        <div className="flex flex-wrap items-end gap-x-4 gap-y-2 border-t pt-3">
          <Field label={t("school.attendanceFix.day")} className="w-[11.5rem]">
            <DateField value={date} max={today} onChange={(e) => setDate(e.target.value || dayBefore(today))} data-testid="attendance-fix-date" />
          </Field>
          <span className="inline-flex items-center gap-2 pb-2.5 text-sm font-medium">
            <CalendarDays className="h-4 w-4 text-area-leaf" aria-hidden />
            {date === today ? `${t("common.today")}${listComma()}` : ""}
            {f.longDay(`${date}T12:00:00`)}
          </span>
        </div>
      </div>

      {future ? (
        <p className="flex items-center gap-2 rounded-2xl bg-muted px-3.5 py-2.5 text-sm text-muted-foreground" role="status">
          <Lock className="h-4 w-4 shrink-0" /> {t("classroom.attendance.lockedFuture")}
        </p>
      ) : !sel.classId || !sel.sectionId ? (
        <div className="surface">
          <EmptyState illustration="calendar" title={t("classroom.attendance.pickClass")} />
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
      ) : !editable && closedDay ? (
        <p className="flex items-center gap-2 rounded-2xl bg-muted px-3.5 py-2.5 text-sm text-muted-foreground" role="status" data-testid="attendance-fix-closed">
          <Lock className="h-4 w-4 shrink-0" />
          {selectedDay?.holidayName ? t("classroom.attendance.lockedHoliday", { name: shown.holiday(String(selectedDay.holidayName)) }) : t("classroom.attendance.lockedRestDay")}
        </p>
      ) : (
        <>
          {freshDay ? (
            <p className="mb-3 rounded-2xl border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-sm font-medium text-[hsl(var(--warning-ink))]" role="status">
              {t("school.attendanceFix.notMarked")}
            </p>
          ) : (
            <p className="mb-3 flex items-center gap-2.5 rounded-2xl bg-success/[.10] px-3.5 py-2.5 text-sm text-[hsl(var(--success-ink))]">
              <DrawnTick size={26} /> {t("school.attendanceFix.marked")}
            </p>
          )}
          {editable && unmarked > 0 && (
            <div className="mb-3 flex justify-end">
              <Button variant="outline" size="sm" onClick={() => setRows((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, { ...v, status: v.status || "PRESENT" }])))}>
                <CheckCheck /> {t("classroom.attendance.allPresent")}
              </Button>
            </div>
          )}
          <ul className="surface divide-y overflow-hidden">
            {students.map((s) => {
              const id = s.studentId;
              const r = rows[id];
              const other = r?.status && !(STATUSES as readonly string[]).includes(r.status) ? r.status : null;
              return (
                <li key={id} className={cn("p-3 transition-colors sm:px-4", r?.status === "ABSENT" && "bg-destructive/[.04]", r?.status === "LATE" && "bg-warning/[.05]", r?.status === "LEAVE" && "bg-info/[.04]")}>
                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <Avatar name={String(s.name)} src={s.avatar as string | undefined} size={38} />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium leading-snug">
                          <bdi>{String(s.name)}</bdi>
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {t("classroom.attendance.roll")} <span className="ltr-nums">{String(s.rollNumber ?? "—")}</span>
                        </p>
                      </div>
                      {other && <Badge tone="neutral">{tx(`enums.attendance.${other}`)}</Badge>}
                    </div>
                    <div className="flex items-center gap-1.5" role="radiogroup" aria-label={String(s.name)}>
                      {STATUSES.map((st) => {
                        const on = r?.status === st;
                        return (
                          <button
                            key={st}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            data-on={on}
                            disabled={!editable}
                            onClick={() => setRow(id, { status: st })}
                            className={cn(
                              "flex h-[62px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-[14px] border bg-card px-1 text-[13px] font-semibold transition duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-95 disabled:opacity-60 data-[on=true]:shadow-tile sm:h-11 sm:w-[5.75rem] sm:flex-none sm:flex-row sm:gap-1.5",
                              STATUS_ON[st]
                            )}
                          >
                            <span aria-hidden className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-display text-xs font-bold leading-none", on ? "bg-white/25" : cn("text-white opacity-80", STATUS_DOT[st]))}>
                              {t(`classroom.attendance.letter.${st}`)}
                            </span>
                            <span className="max-w-full whitespace-nowrap !leading-tight">{tx(`enums.attendance.${st}`)}</span>
                          </button>
                        );
                      })}
                      {editable && (
                        <Button size="icon-sm" variant="ghost" aria-label={t("classroom.attendance.addRemark")} aria-expanded={openRemark === id} onClick={() => setOpenRemark(openRemark === id ? null : id)}>
                          <MessageSquarePlus className={cn(r?.remarks && "text-primary")} />
                        </Button>
                      )}
                    </div>
                  </div>
                  {(openRemark === id || !!r?.remarks) && (
                    <Input className="mt-2 h-10" placeholder={t("classroom.attendance.remarkPh")} aria-label={t("classroom.attendance.addRemark")} value={r?.remarks ?? ""} disabled={!editable} maxLength={500} onChange={(e) => setRow(id, { remarks: e.target.value })} />
                  )}
                </li>
              );
            })}
          </ul>
          {editable && (
            <div className="surface mt-3 p-4">
              <Field label={t("school.attendanceFix.reason")} hint={t("school.attendanceFix.reasonHint")}>
                <Input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} data-testid="attendance-fix-reason" />
              </Field>
            </div>
          )}
          <div className="mt-3">
            <FormError message={saveError} />
          </div>
          {editable && (
            <div data-toast-avoid className="fixed inset-x-0 bottom-16 z-30 border-t bg-card/95 p-3 backdrop-blur lg:bottom-0 lg:start-[272px] no-print">
              <div className="mx-auto flex max-w-5xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <p className="text-center text-[13px] text-muted-foreground sm:text-start sm:text-sm" aria-live="polite">
                  {freshDay ? (
                    <span className="font-medium text-[hsl(var(--warning-ink))]">{t("classroom.attendance.notSavedYet")}</span>
                  ) : changed > 0 ? (
                    <span className="font-medium text-[hsl(var(--warning-ink))]">{t("classroom.attendance.unsaved", { n: f.number(changed) })}</span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5">
                      <DrawnTick size={18} /> {t("classroom.attendance.allSaved")}
                    </span>
                  )}
                </p>
                <Button
                  size="lg"
                  variant={dirty ? "default" : "outline"}
                  className="w-full sm:w-auto"
                  disabled={!dirty}
                  loading={save.pending}
                  onClick={() => {
                    if (Object.values(rows).every((r) => !r.status)) return toast.error(t("classroom.attendance.nothingMarked"));
                    void save.run();
                  }}
                  data-testid="attendance-fix-save"
                >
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
