"use client";

import { useEffect, useMemo, useState } from "react";
import { Lock, Save, Trophy } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";

interface Entry {
  obtained: string;
  absent: boolean;
  remarks: string;
}

export default function TeacherMarks() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const exams = useApi<unknown>(E.exams.list, { limit: 100 });
  const { classes } = useClasses();
  // Only exams the teacher can enter marks for: single-subject exams of a subject they teach in that class.
  const examList = asList<Rec>(exams.data).filter(
    (e) => e.status !== "CANCELLED" && (!e.subjectId || !classes.length || classes.some((c) => c.id === e.classId && (c.subjects ?? []).some((s) => s.id === e.subjectId)))
  );
  const [examId, setExamId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const exam = examList.find((e) => e.id === examId);
  const cls = classes.find((c) => c.id === exam?.classId);
  const sectionOptions = useMemo(() => (cls?.sections ?? []).map((s) => ({ value: s.id, label: s.name })), [cls]);
  const subjectOptions = useMemo(
    () =>
      exam?.subjectId
        ? [{ value: String(exam.subjectId), label: pickStr(exam, "subject.name") }]
        : (cls?.subjects ?? [])
            .filter((s) => !s.sectionId || s.sectionId === sectionId)
            .filter((s, i, a) => a.findIndex((x) => x.id === s.id) === i)
            .map((s) => ({ value: s.id, label: s.name })),
    [exam, cls, sectionId]
  );

  useEffect(() => {
    if (sectionOptions.length === 1 && !sectionId) setSectionId(sectionOptions[0]!.value);
    if (subjectOptions.length === 1 && !subjectId) setSubjectId(subjectOptions[0]!.value);
  }, [sectionOptions, subjectOptions, sectionId, subjectId]);

  const ready = !!(examId && sectionId && subjectId);
  const sheet = useApi<Rec>(ready ? E.exams.marksSheet(examId) : null, { sectionId, subjectId });
  const students = useMemo(() => asList<Rec>(sheet.data?.students), [sheet.data]);
  const max = Number(sheet.data?.exam?.maxMarks ?? exam?.maxMarks ?? 100);
  const passing = Number(sheet.data?.exam?.passingMarks ?? exam?.passingMarks ?? 0);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  useEffect(() => {
    const next: Record<string, Entry> = {};
    for (const s of students) next[String(s.studentId)] = { obtained: s.obtainedMarks != null ? String(s.obtainedMarks) : "", absent: !!s.isAbsent, remarks: String(s.remarks ?? "") };
    setEntries(next);
  }, [students]);

  const lockedIds = useMemo(() => new Set(students.filter((s) => s.locked).map((s) => String(s.studentId))), [students]);
  const invalid = Object.values(entries).some((e) => !e.absent && e.obtained !== "" && (Number(e.obtained) > max || Number(e.obtained) < 0));
  const filled = Object.values(entries).filter((e) => e.absent || e.obtained !== "").length;
  const editableFilled = Object.entries(entries).filter(([sid, e]) => !lockedIds.has(sid) && (e.absent || e.obtained !== "")).length;

  const save = useMutation(
    () =>
      api.post(E.marks.bulk, {
        examId,
        subjectId,
        sectionId,
        entries: Object.entries(entries)
          .filter(([sid, e]) => !lockedIds.has(sid) && (e.absent || e.obtained !== ""))
          .map(([studentId, e]) => ({ studentId, isAbsent: e.absent, obtainedMarks: e.absent ? null : Math.round(Number(e.obtained)), remarks: e.remarks.trim() || null })),
      }),
    {
      onSuccess: () => {
        toast.success(t("classroom.marks.savedCount", { n: editableFilled }));
        invalidate(E.exams.marksSheet(examId));
      },
    }
  );

  return (
    <div className="page-container pb-28">
      <PageHeader icon={<Trophy />} title={t("classroom.marks.title")} description={t("classroom.marks.sub")} />
      <div className="surface mb-4 grid gap-3 p-4 sm:grid-cols-3">
        <Field label={t("classroom.marks.exam")}>
          <Select
            className="h-10"
            value={examId}
            onChange={(e) => {
              setExamId(e.target.value);
              setSectionId("");
              setSubjectId("");
            }}
            options={examList.map((e) => {
              const subj = e.subject ? pickStr(e, "subject.name") : "";
              return { value: String(e.id), label: `${e.name} · ${pickStr(e, "class.name")}${subj && !String(e.name).includes(subj) ? ` · ${subj}` : ""}` };
            })}
            placeholder={exams.initialLoading ? t("common.loading") : t("classroom.marks.selectExam")}
          />
        </Field>
        <Field label={t("common.section")}>
          <Select className="h-10" value={sectionId} disabled={!examId} onChange={(e) => { setSectionId(e.target.value); if (!exam?.subjectId) setSubjectId(""); }} options={sectionOptions} placeholder={t("common.selectSection")} />
        </Field>
        <Field label={t("common.subject")}>
          <Select className="h-10" value={subjectId} disabled={!sectionId} onChange={(e) => setSubjectId(e.target.value)} options={subjectOptions} placeholder={t("common.selectSubject")} />
        </Field>
      </div>

      {!exams.initialLoading && examList.length === 0 ? (
        <div className="surface">
          <EmptyState icon={<Trophy className="h-7 w-7" />} title={t("classroom.marks.noExams")} />
        </div>
      ) : !ready ? (
        <div className="surface">
          <EmptyState icon={<Trophy className="h-7 w-7" />} title={t("classroom.marks.pickAll")} />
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
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <Badge tone="primary">{tx(`enums.examType.${sheet.data?.exam?.type ?? exam?.type}`)}</Badge>
            <Badge tone="outline">{t("classroom.marks.outOf", { n: max })}</Badge>
            {passing > 0 && (
              <Badge tone="outline">
                {t("classroom.marks.passingMarks")}: {passing}
              </Badge>
            )}
            <span className="text-muted-foreground">{t("classroom.marks.entered", { a: f.number(filled), b: f.number(students.length) })}</span>
          </div>
          {lockedIds.size > 0 && (
            <p className="mb-3 flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" /> {t("classroom.marks.lockedNote", { n: f.number(lockedIds.size) })}
            </p>
          )}
          <div className="surface overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-start text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="w-12 px-3 py-2.5 text-start">#</th>
                  <th className="px-3 py-2.5 text-start">{t("common.student")}</th>
                  <th className="w-32 px-3 py-2.5 text-start">{t("classroom.marks.obtained")}</th>
                  <th className="hidden w-24 px-3 py-2.5 text-start sm:table-cell">{t("classroom.marks.absent")}</th>
                  <th className="hidden w-20 px-3 py-2.5 text-start md:table-cell">{t("classroom.marks.grade")}</th>
                  <th className="hidden px-3 py-2.5 text-start lg:table-cell">{t("common.remarks")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {students.map((s) => {
                  const id = String(s.studentId);
                  const e = entries[id] ?? { obtained: "", absent: false, remarks: "" };
                  const bad = !e.absent && e.obtained !== "" && Number(e.obtained) > max;
                  const fail = !e.absent && e.obtained !== "" && passing > 0 && Number(e.obtained) < passing;
                  const set = (p: Partial<Entry>) => setEntries((prev) => ({ ...prev, [id]: { ...e, ...p } }));
                  const isLocked = lockedIds.has(id);
                  return (
                    <tr key={id} className={cn(e.absent && "bg-muted/30")}>
                      <td className="px-3 py-2 font-semibold text-muted-foreground ltr-nums">{String(s.rollNumber ?? "")}</td>
                      <td className="px-3 py-2">
                        <p className="font-medium">
                          {String(s.name)}
                          {isLocked && (
                            <Badge tone="neutral" className="ms-2 align-middle">
                              <Lock className="h-3 w-3" /> {t("classroom.marks.locked")}
                            </Badge>
                          )}
                        </p>
                        <label className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground sm:hidden">
                          <Checkbox checked={e.absent} disabled={isLocked} onChange={(ev) => set({ absent: ev.target.checked })} /> {t("classroom.marks.absent")}
                        </label>
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          inputMode="numeric"
                          aria-label={`${t("classroom.marks.obtained")} – ${s.name}`}
                          aria-invalid={bad}
                          className={cn("h-10 w-24 ltr-nums", fail && "text-destructive")}
                          min={0}
                          max={max}
                          disabled={e.absent || isLocked}
                          value={e.absent ? "" : e.obtained}
                          onChange={(ev) => set({ obtained: ev.target.value })}
                        />
                        {bad && <p className="mt-1 text-xs text-destructive">{t("classroom.marks.tooHigh", { n: max })}</p>}
                      </td>
                      <td className="hidden px-3 py-2 sm:table-cell">
                        <Checkbox aria-label={`${t("classroom.marks.absent")} – ${s.name}`} checked={e.absent} disabled={isLocked} onChange={(ev) => set({ absent: ev.target.checked })} />
                      </td>
                      <td className="hidden px-3 py-2 md:table-cell">{s.grade ? <Badge tone="outline"><bdi dir="ltr">{String(s.grade)}</bdi></Badge> : "—"}</td>
                      <td className="hidden px-3 py-2 lg:table-cell">
                        <Input className="h-10" aria-label={`${t("common.remarks")} – ${s.name}`} maxLength={500} disabled={isLocked} value={e.remarks} onChange={(ev) => set({ remarks: ev.target.value })} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <FormError message={save.error?.message} />
          <div data-toast-avoid className="fixed inset-x-0 bottom-16 z-30 border-t bg-card/95 p-3 backdrop-blur lg:bottom-0 lg:start-[264px] no-print">
            <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">{t("classroom.marks.entered", { a: f.number(filled), b: f.number(students.length) })}</p>
              <Button onClick={() => void save.run()} loading={save.pending} disabled={invalid || editableFilled === 0}>
                <Save /> {t("classroom.marks.saveMarks")}
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
