"use client";

import { useState } from "react";
import { AlertTriangle, CalendarDays, Printer, Trash2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses, useSubjects, useTeachersList } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { currentAcademicYear } from "@/lib/utils";
import { normalizeEntries, TimetableGrid } from "@/components/feature/TimetableGrid";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/confirm";
import { useToast } from "@/components/ui/toaster";

export default function TimetableBuilder() {
  const { t } = useI18n();
  const { classOptions, sectionsOf } = useClasses();
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [edit, setEdit] = useState<Rec | null>(null);
  const q = useApi<unknown>(classId && sectionId ? E.timetable.list : null, { classId, sectionId });
  const conflicts = useApi<Rec>(E.timetable.conflicts);
  const entries = normalizeEntries(q.data);
  const issues = asList<Rec>(conflicts.data?.issues);

  return (
    <div className="page-container">
      <PageHeader
        icon={<CalendarDays />}
        title={t("classroom.timetable.title")}
        description={t("classroom.timetable.builderSub")}
        actions={
          <Button variant="outline" onClick={() => window.print()} className="no-print">
            <Printer /> {t("classroom.timetable.print")}
          </Button>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 no-print sm:max-w-md">
        <Select aria-label={t("common.class")} value={classId} onChange={(e) => { setClassId(e.target.value); setSectionId(sectionsOf(e.target.value)[0]?.value ?? ""); }} options={classOptions} placeholder={t("common.selectClass")} />
        <Select aria-label={t("common.section")} value={sectionId} onChange={(e) => setSectionId(e.target.value)} options={sectionsOf(classId)} placeholder={t("common.selectSection")} disabled={!classId} />
      </div>
      {issues.length > 0 && (
        <div className="mb-5 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm no-print">
          <p className="mb-1 flex items-center gap-2 font-semibold text-warning">
            <AlertTriangle className="h-4 w-4" /> {t("classroom.timetable.conflicts")} ({pickNum(conflicts.data, "total") || issues.length})
          </p>
          <ul className="list-inside list-disc text-muted-foreground">
            {issues.slice(0, 5).map((i, n) => (
              <li key={n}>{String(i.message ?? i.type ?? "")}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="surface p-3 sm:p-5">
        {!classId || !sectionId ? (
          <EmptyState icon={<CalendarDays className="h-7 w-7" />} title={t("classroom.timetable.pickClass")} />
        ) : q.initialLoading ? (
          <Spinner />
        ) : q.error && !q.data ? (
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        ) : (
          <TimetableGrid entries={entries} onAdd={(dayOfWeek, periodNumber) => {
            const prev = entries.filter((e) => Number(e.periodNumber) === periodNumber)[0];
            setEdit({ dayOfWeek, periodNumber, startTime: prev?.startTime ?? "", endTime: prev?.endTime ?? "" });
          }} onEdit={setEdit} />
        )}
      </div>
      {edit && <EntryForm entry={edit} classId={classId} sectionId={sectionId} onClose={() => setEdit(null)} />}
    </div>
  );
}

function EntryForm({ entry, classId, sectionId, onClose }: { entry: Rec; classId: string; sectionId: string; onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const { subjectOptions } = useSubjects();
  const { teacherOptions } = useTeachersList();
  const isNew = !entry.id;
  const [form, setForm] = useState({
    subjectId: String(entry.subjectId ?? ""),
    teacherId: String(entry.teacherId ?? entry.teacher?.id ?? ""),
    dayOfWeek: String(entry.dayOfWeek ?? 1),
    periodNumber: String(entry.periodNumber ?? 1),
    startTime: String(entry.startTime ?? "08:00"),
    endTime: String(entry.endTime ?? "08:40"),
    roomNumber: String(entry.roomNumber ?? ""),
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const body = () => ({
    classId,
    sectionId,
    subjectId: form.subjectId,
    teacherId: form.teacherId,
    dayOfWeek: Number(form.dayOfWeek),
    periodNumber: Number(form.periodNumber),
    startTime: form.startTime,
    endTime: form.endTime,
    roomNumber: form.roomNumber || null,
    academicYear: currentAcademicYear(),
  });
  const done = (msg: string) => {
    toast.success(msg);
    invalidate(E.timetable.list, E.timetable.conflicts);
    onClose();
  };
  const save = useMutation(() => (isNew ? api.post<Rec>(E.timetable.list, body()) : api.put<Rec>(E.timetable.entry(String(entry.id)), body())), {
    onSuccess: ({ data }) => {
      const warnings = asList<string>(data?.warnings);
      if (warnings.length) toast.info(t("classroom.timetable.warnings"), warnings.map(String).join(" · "));
      done(t("common.savedOk"));
    },
  });
  const del = useMutation(() => api.delete(E.timetable.entry(String(entry.id))), { onSuccess: () => done(t("common.deletedOk")) });
  const { confirm, dialog } = useConfirm();
  const fe = save.fieldErrors;
  const clashes = clashMessages(save.error?.details);
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={isNew ? t("classroom.timetable.addPeriod") : t("classroom.timetable.editPeriod")}
      footer={
        <>
          {!isNew && (
            <Button variant="ghost" className="text-destructive sm:me-auto" loading={del.pending} onClick={async () => { if (await confirm({ title: t("common.confirmDelete"), danger: true, confirmLabel: t("common.delete") })) void del.run(); }}>
              <Trash2 /> {t("common.delete")}
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={save.pending} disabled={!form.subjectId || !form.teacherId} onClick={() => void save.run()}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={save.error?.message ?? del.error?.message} />
        {dialog}
        {clashes.length > 0 && (
          <ul className="space-y-1.5 rounded-lg bg-destructive/10 p-3 text-sm text-destructive" role="alert">
            {clashes.map((c, i) => (
              <li key={i} className="flex gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span>{c}</span>
              </li>
            ))}
          </ul>
        )}
        <FormGrid>
          <Field label={t("common.subject")} error={fe.subjectId}>
            <Select value={form.subjectId} onChange={set("subjectId")} options={subjectOptions} placeholder={t("common.selectSubject")} />
          </Field>
          <Field label={t("common.teacher")} error={fe.teacherId}>
            <Select value={form.teacherId} onChange={set("teacherId")} options={teacherOptions} placeholder={t("common.selectTeacher")} />
          </Field>
          <Field label={t("classroom.timetable.day")}>
            <Select value={form.dayOfWeek} onChange={set("dayOfWeek")} options={[1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: tx(`enums.day.${d}`) }))} />
          </Field>
          <Field label={t("classroom.timetable.periodNo")} error={fe.periodNumber}>
            <Input type="number" min={0} max={20} value={form.periodNumber} onChange={set("periodNumber")} />
          </Field>
          <Field label={t("classroom.timetable.start")} error={fe.startTime}>
            <Input type="time" value={form.startTime} onChange={set("startTime")} />
          </Field>
          <Field label={t("classroom.timetable.end")} error={fe.endTime}>
            <Input type="time" value={form.endTime} onChange={set("endTime")} />
          </Field>
          <Field label={t("classroom.timetable.room")} optional>
            <Input value={form.roomNumber} onChange={set("roomNumber")} />
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}

/**
 * Clash details from the API: { clashes: [{ message }] } or { "entries.0": ["TEACHER_BUSY: …", …] }.
 * Returns readable lines without the internal code prefix.
 */
function clashMessages(details: unknown): string[] {
  if (!details || typeof details !== "object") return [];
  const d = details as Rec;
  const raw: unknown[] = Array.isArray(d.clashes) ? (d.clashes as unknown[]) : Object.values(d).flatMap((v) => (Array.isArray(v) ? v : []));
  return raw
    .map((c) => (typeof c === "string" ? c : String((c as Rec)?.message ?? (c as Rec)?.type ?? "")))
    .map((m) => m.replace(/^[A-Z_]+:\s*/, ""))
    .filter(Boolean);
}
