"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2, Trophy } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses, useSubjects } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { currentAcademicYear, isoToDateInput } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toaster";

const TYPES = ["QUIZ", "MIDTERM", "FINAL", "ASSIGNMENT", "PROJECT", "PRACTICAL", "ORAL"] as const;
const TERMS = ["FIRST", "SECOND", "THIRD", "FINAL"] as const;
const STATUSES = ["SCHEDULED", "ONGOING", "COMPLETED", "CANCELLED"] as const;
const STATUS_CLASS: Record<string, string> = {
  SCHEDULED: "bg-info/10 text-info",
  ONGOING: "bg-warning/15 text-warning",
  COMPLETED: "bg-success/10 text-success",
  CANCELLED: "bg-destructive/10 text-destructive",
};

export default function AdminExams() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { classOptions } = useClasses();
  const [classId, setClassId] = useState("");
  const [page, setPage] = useState(1);
  const q = useApi<unknown>(E.exams.list, { classId: classId || undefined, page, limit: 20 });
  const [edit, setEdit] = useState<Rec | null | undefined>(undefined);

  const setStatus = async (r: Rec, status: string) => {
    try {
      await api.patch(E.exams.status(String(r.id)), { status });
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

  return (
    <div className="page-container">
      <PageHeader
        icon={<Trophy />}
        title={t("classroom.marks.examsTitle")}
        description={t("classroom.marks.examsSub")}
        actions={
          <>
            <div className="w-44">
              <Select aria-label={t("common.class")} className="h-10" value={classId} onChange={(e) => { setClassId(e.target.value); setPage(1); }} options={classOptions} placeholder={t("school.people.allClasses")} />
            </div>
            <Button onClick={() => setEdit(null)}>
              <Plus /> {t("classroom.marks.addExam")}
            </Button>
          </>
        }
      />
      <DataTable
        rows={q.data ? asList<Rec>(q.data) : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.id)}
        columns={[
          {
            key: "name",
            header: t("classroom.marks.examName"),
            primary: true,
            cell: (r) => (
              <div>
                <p className="font-medium">{String(r.name)}</p>
                <p className="text-xs text-muted-foreground">
                  {tx(`enums.examType.${r.type}`)}
                  {r.term ? ` · ${tx(`classroom.terms.${r.term}`)}` : ""}
                </p>
              </div>
            ),
          },
          { key: "class", header: t("common.class"), cell: (r) => pickStr(r, "class.name") },
          { key: "subject", header: t("common.subject"), cell: (r) => (r.subject ? pickStr(r, "subject.name") : t("classroom.marks.allSubjects")) },
          { key: "date", header: t("classroom.marks.startDate"), mobileHidden: true, cell: (r) => f.date(r.startDate) },
          { key: "max", header: t("classroom.homework.maxMarks"), mobileHidden: true, cell: (r) => <span className="ltr-nums">{String(r.maxMarks)}</span> },
          { key: "entered", header: t("classroom.marks.marksEntered"), mobileHidden: true, cell: (r) => <span className="ltr-nums">{f.number(pickNum(r, "_count.marks"))}</span> },
          {
            key: "status",
            header: t("common.status"),
            cell: (r) => (
              <select
                aria-label={t("common.status")}
                className={`cursor-pointer rounded-full border-0 px-2.5 py-1 text-xs font-semibold focus:ring-2 focus:ring-ring ${STATUS_CLASS[String(r.status)] ?? "bg-muted"}`}
                value={String(r.status)}
                onChange={(e) => void setStatus(r, e.target.value)}
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {tx(`enums.examStatus.${s}`)}
                  </option>
                ))}
              </select>
            ),
          },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => (
              <div className="flex justify-end">
                <Button size="icon-sm" variant="ghost" aria-label={t("common.edit")} onClick={() => setEdit(r)}>
                  <Pencil />
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label={t("common.delete")} onClick={() => void remove(r)}>
                  <Trash2 />
                </Button>
              </div>
            ),
          },
        ]}
      />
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
  const fe = m.fieldErrors;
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
          <Button onClick={() => void m.run()} loading={m.pending} disabled={form.name.trim().length < 2 || !form.classId || !form.startDate || !Number(form.maxMarks)}>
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
            <Input type="date" value={form.startDate} onChange={set("startDate")} />
          </Field>
          <Field label={t("classroom.marks.endDate")} optional error={fe.endDate}>
            <Input type="date" value={form.endDate} onChange={set("endDate")} />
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
