"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Ban, CalendarClock, CircleCheck, Pencil, PlayCircle, Plus, Trash2, Trophy } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses, useSubjects } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn, currentAcademicYear, isoToDateInput } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { AreaIcon } from "@/components/ui/area-icon";
import { ChipGroup } from "@/components/ui/chips";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { NeedFirst } from "@/components/feature/school/SchoolSetup";
import { MenuItem, MenuSeparator, RowMenu } from "@/components/feature/school/RowMenu";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toaster";
import { shown } from "@/lib/i18n/names";
import { DateField } from "@/components/ui/date-field";

const TYPES = ["QUIZ", "MIDTERM", "FINAL", "ASSIGNMENT", "PROJECT", "PRACTICAL", "ORAL"] as const;
const TERMS = ["FIRST", "SECOND", "THIRD", "FINAL"] as const;
const STATUSES = ["SCHEDULED", "ONGOING", "COMPLETED", "CANCELLED"] as const;
const STATUS_CLASS: Record<string, string> = {
  SCHEDULED: "bg-info/10 text-info",
  ONGOING: "bg-warning/15 text-warning",
  COMPLETED: "bg-success/10 text-success",
  CANCELLED: "bg-destructive/10 text-destructive",
};

const STATUS_ICON: Record<string, ReactNode> = { SCHEDULED: <CalendarClock />, ONGOING: <PlayCircle />, COMPLETED: <CircleCheck /> };

export function ExamsManager() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { classOptions, data: classesLoaded } = useClasses();
  const [classId, setClassId] = useState("");
  const [page, setPage] = useState(1);
  const q = useApi<unknown>(E.exams.list, { classId: classId || undefined, page, limit: 60 });
  const [edit, setEdit] = useState<Rec | null | undefined>(undefined);
  const rows = q.data ? asList<Rec>(q.data) : undefined;

  const setStatus = async (r: Rec, status: string) => {
    if (status === "CANCELLED" && !(await confirm({ title: t("school.exams.cancelAsk"), body: String(r.name), danger: true, confirmLabel: t("school.exams.markAs", { status: tx("enums.examStatus.CANCELLED") }) }))) return;
    try {
      await api.patch(E.exams.status(String(r.id)), { status });
      toast.success(t("school.exams.statusSaved", { name: String(r.name), status: tx(`enums.examStatus.${status}`) }));
      invalidate(E.exams.list);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const remove = async (r: Rec) => {
    if (!(await confirm({ title: t("common.confirmDelete"), body: String(r.name), danger: true, confirmLabel: t("common.delete") }))) return;
    try {
      await api.delete(E.exams.one(String(r.id)));
      toast.success(t("common.deletedOk"));
      invalidate(E.exams.list);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  // One card per class and exam round ("Class 5 · Mid-term · First term"), its papers inside.
  const groups = useMemo(() => {
    const map = new Map<string, { key: string; className: string; type: string; term: string; rows: Rec[] }>();
    for (const r of rows ?? []) {
      const key = [r.classId ?? r.class?.id, r.type, r.term ?? "", r.academicYear ?? ""].join("|");
      if (!map.has(key)) map.set(key, { key, className: pickStr(r, "class.name"), type: String(r.type), term: String(r.term ?? ""), rows: [] });
      map.get(key)!.rows.push(r);
    }
    return [...map.values()];
  }, [rows]);
  const classChips = [{ value: "", label: t("school.people.allClasses") }, ...classOptions];

  return (
    <div className="page-container">
      <PageHeader
        icon={<Trophy />}
        title={t("classroom.marks.examsTitle")}
        description={t("classroom.marks.examsSub")}
        actions={
          <Button onClick={() => setEdit(null)}>
            <Plus /> {t("classroom.marks.addExam")}
          </Button>
        }
      />
      {classOptions.length > 0 &&
        (classOptions.length <= 8 ? (
          <ChipGroup single className="mb-5" label={t("common.class")} value={[classId]} onChange={(v) => { setClassId(v[0] ?? ""); setPage(1); }} options={classChips} />
        ) : (
          <div className="mb-5 w-full sm:w-56">
            <Select aria-label={t("common.class")} className="h-10" value={classId} onChange={(e) => { setClassId(e.target.value); setPage(1); }} options={classOptions} placeholder={t("school.people.allClasses")} />
          </div>
        ))}
      {!rows && q.error ? (
        <div className="surface p-5">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : !rows ? (
        <div className="surface p-5">
          <ListSkeleton rows={6} />
        </div>
      ) : rows.length === 0 ? (
        <div className="surface p-5">
          {classesLoaded && classOptions.length === 0 ? (
            <NeedFirst body={t("setup.needClassExam")} links={[{ to: "classes", label: t("setup.goClasses") }]} />
          ) : (
          <EmptyState
            title={t("school.exams.none")}
            description={t("school.exams.noneBody")}
            action={
              <Button onClick={() => setEdit(null)}>
                <Plus /> {t("classroom.marks.addExam")}
              </Button>
            }
          />
          )}
        </div>
      ) : (
        <div className="grid items-start gap-5 xl:grid-cols-2" data-testid="exam-groups">
          {groups.map((g) => {
            const dates = g.rows.map((r) => String(r.startDate ?? "")).filter(Boolean).sort();
            const done = g.rows.filter((r) => r.status === "COMPLETED").length;
            return (
              <section key={g.key} className="surface overflow-hidden" aria-label={`${shown.cls(g.className)} — ${tx(`enums.examType.${g.type}`)}`}>
                <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-area-violet/[.06] px-4 py-3 sm:px-5">
                  <AreaIcon area="violet" size={40}>
                    <Trophy />
                  </AreaIcon>
                  <div className="min-w-0 flex-1">
                    <h2 className="text-base font-semibold leading-tight">
                      {shown.cls(g.className)} · {tx(`enums.examType.${g.type}`)}
                    </h2>
                    <p className="text-sm text-muted-foreground">
                      {[g.term ? tx(`classroom.terms.${g.term}`) : "", dates.length ? (dates[0] === dates[dates.length - 1] ? f.date(dates[0]) : `${f.date(dates[0])} – ${f.date(dates[dates.length - 1])}`) : ""].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <span className="text-sm text-muted-foreground">{t("school.exams.papersDone", { done, n: g.rows.length })}</span>
                </header>
                <ul className="divide-y">
                  {g.rows.map((r) => {
                    const subject = r.subject ? shown.subject(pickStr(r, "subject.name")) : t("classroom.marks.allSubjects");
                    const entered = pickNum(r, "_count.marks");
                    return (
                      <li key={String(r.id)} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5" data-testid="exam-row">
                        <button type="button" onClick={() => setEdit(r)} className="min-w-0 flex-1 basis-56 rounded-lg text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${t("common.edit")} — ${String(r.name)}`}>
                          <span className="block font-medium [overflow-wrap:anywhere]">{shown.exam(r.name)}</span>
                          <span className="block text-sm text-muted-foreground">
                            <bdi>{subject}</bdi> · <bdi className="whitespace-nowrap">{f.date(r.startDate)}</bdi> · {t("school.exams.outOf", { n: String(r.maxMarks) })}
                            {entered > 0 ? ` · ${t("school.exams.entered", { n: f.number(entered) })}` : ""}
                          </span>
                        </button>
                        <span className={cn("rounded-full px-2.5 py-1 text-xs font-semibold", STATUS_CLASS[String(r.status)] ?? "bg-muted")} data-testid="exam-status">
                          {tx(`enums.examStatus.${r.status}`)}
                        </span>
                        <div className="flex items-center">
                          <Button size="sm" variant="ghost" onClick={() => setEdit(r)}>
                            <Pencil /> {t("common.edit")}
                          </Button>
                          <RowMenu words label={`${t("common.more")} — ${String(r.name)}`}>
                            {STATUSES.filter((x) => x !== r.status && x !== "CANCELLED").map((x) => (
                              <MenuItem key={x} icon={STATUS_ICON[x]} onSelect={() => void setStatus(r, x)}>
                                {t("school.exams.markAs", { status: tx(`enums.examStatus.${x}`) })}
                              </MenuItem>
                            ))}
                            <MenuSeparator />
                            {r.status !== "CANCELLED" && (
                              <MenuItem icon={<Ban />} danger onSelect={() => void setStatus(r, "CANCELLED")}>
                                {t("school.exams.markAs", { status: tx("enums.examStatus.CANCELLED") })}
                              </MenuItem>
                            )}
                            <MenuItem icon={<Trash2 />} danger onSelect={() => void remove(r)}>
                              {t("common.delete")}
                            </MenuItem>
                          </RowMenu>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      {q.meta && q.meta.totalPages > 1 && (
        <div className="surface mt-5">
          <Pagination page={q.meta.page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />
        </div>
      )}
      {edit !== undefined && <ExamForm exam={edit} onClose={() => setEdit(undefined)} />}
      {dialog}
    </div>
  );
}

function ExamForm({ exam, onClose }: { exam: Rec | null; onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const { classOptions } = useClasses();
  const { subjectOptions } = useSubjects();
  const [form, setForm] = useState({
    name: String(exam?.name ?? ""),
    type: String(exam?.type ?? "MIDTERM"),
    term: String(exam?.term ?? ""),
    classId: String(exam?.classId ?? exam?.class?.id ?? ""),
    subjectId: String(exam?.subjectId ?? ""),
    startDate: isoToDateInput(exam?.startDate as string | undefined),
    endDate: isoToDateInput(exam?.endDate as string | undefined),
    maxMarks: String(exam?.maxMarks ?? 100),
    passingMarks: String(exam?.passingMarks ?? 33),
    weightage: exam?.weightage != null ? String(exam.weightage) : "",
    academicYear: String(exam?.academicYear ?? currentAcademicYear()),
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation(
    () => {
      const body = {
        name: form.name.trim(),
        type: form.type,
        term: form.term || null,
        classId: form.classId,
        subjectId: form.subjectId || null,
        startDate: form.startDate,
        endDate: form.endDate || null,
        maxMarks: Number(form.maxMarks),
        passingMarks: form.passingMarks ? Number(form.passingMarks) : undefined,
        weightage: form.weightage ? Number(form.weightage) : null,
        academicYear: form.academicYear || undefined,
      };
      return exam ? api.put(E.exams.one(String(exam.id)), body) : api.post(E.exams.list, body);
    },
    {
      onSuccess: () => {
        toast.success(t("common.savedOk"));
        invalidate(E.exams.list);
        onClose();
      },
    }
  );
  const [checked, setChecked] = useState(false);
  const fe = { ...m.fieldErrors };
  const need = { name: form.name.trim().length < 2, classId: !form.classId, startDate: !form.startDate, maxMarks: !Number(form.maxMarks) };
  if (checked) {
    if (need.name) fe.name ??= t("school.exams.needName");
    if (need.classId) fe.classId ??= t("school.exams.needClass");
    if (need.startDate) fe.startDate ??= t("school.exams.needDate");
    if (need.maxMarks) fe.maxMarks ??= t("school.exams.needMax");
  }
  const trySave = () => {
    if (Object.values(need).some(Boolean)) return setChecked(true);
    void m.run();
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={exam ? t("classroom.marks.editExam") : t("classroom.marks.addExam")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={trySave} loading={m.pending}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t("classroom.marks.examName")} error={fe.name}>
          <Input value={form.name} maxLength={120} onChange={set("name")} placeholder="Mid-term 2026" />
        </Field>
        <FormGrid cols={3}>
          <Field label={t("classroom.marks.examType")} error={fe.type}>
            <Select value={form.type} onChange={set("type")} options={TYPES.map((v) => ({ value: v, label: tx(`enums.examType.${v}`) }))} />
          </Field>
          <Field label={t("classroom.marks.term")} optional error={fe.term}>
            <Select value={form.term} onChange={set("term")} options={TERMS.map((v) => ({ value: v, label: tx(`classroom.terms.${v}`) }))} placeholder={t("common.none")} />
          </Field>
          <Field label={t("common.academicYear")} error={fe.academicYear}>
            <Input value={form.academicYear} onChange={set("academicYear")} placeholder="2026-2027" />
          </Field>
          <Field label={t("common.class")} error={fe.classId}>
            <Select value={form.classId} onChange={set("classId")} options={classOptions} placeholder={t("common.selectClass")} />
          </Field>
          <Field label={t("common.subject")} optional error={fe.subjectId}>
            <Select value={form.subjectId} onChange={set("subjectId")} options={subjectOptions} placeholder={t("classroom.marks.allSubjects")} />
          </Field>
          <Field label={t("classroom.marks.weightage")} optional error={fe.weightage}>
            <Input type="number" min={0} max={100} value={form.weightage} onChange={set("weightage")} />
          </Field>
          <Field label={t("classroom.marks.startDate")} error={fe.startDate}>
            <DateField value={form.startDate} onChange={set("startDate")} />
          </Field>
          <Field label={t("classroom.marks.endDate")} optional error={fe.endDate}>
            <DateField value={form.endDate} onChange={set("endDate")} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("classroom.homework.maxMarks")} error={fe.maxMarks}>
              <Input type="number" min={1} max={1000} value={form.maxMarks} onChange={set("maxMarks")} />
            </Field>
            <Field label={t("classroom.marks.passingMarks")} error={fe.passingMarks}>
              <Input type="number" min={0} max={1000} value={form.passingMarks} onChange={set("passingMarks")} />
            </Field>
          </div>
        </FormGrid>
        <FormError message={m.error && !Object.keys(fe).length ? m.error.message : undefined} />
      </div>
    </Modal>
  );
}
