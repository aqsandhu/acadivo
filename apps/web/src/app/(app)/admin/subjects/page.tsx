"use client";

import { useState, type FormEvent } from "react";
import { BookOpen, Pencil, Plus, Trash2, UserPlus } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses, useSubjects, useTeachersList } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { compact, currentAcademicYear } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toaster";

export default function SubjectsPage() {
  const { t } = useI18n();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const subjects = useSubjects();
  const [classFilter, setClassFilter] = useState("");
  const assignments = useApi<unknown>(E.schoolAdmin.assignments, { classId: classFilter || undefined });
  const { classOptions } = useClasses();
  const [edit, setEdit] = useState<Rec | null | undefined>(undefined);
  const [assign, setAssign] = useState(false);

  const remove = async (path: string, label: string, refresh: string) => {
    if (!(await confirm({ title: t("common.confirmDelete"), body: label, danger: true, confirmLabel: t("common.delete") }))) return;
    try {
      await api.delete(path);
      toast.success(t("common.deletedOk"));
      invalidate(refresh);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="page-container">
      <PageHeader
        icon={<BookOpen />}
        title={t("school.structure.subjectsTitle")}
        description={t("school.structure.subjectsSub")}
        actions={
          <>
            <Button variant="outline" onClick={() => setAssign(true)}>
              <UserPlus /> {t("school.structure.assign")}
            </Button>
            <Button onClick={() => setEdit(null)}>
              <Plus /> {t("school.structure.addSubject")}
            </Button>
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <DataTable
            rows={subjects.data ? subjects.subjects : undefined}
            loading={subjects.loading}
            error={subjects.error}
            onRetry={() => void subjects.reload()}
            rowKey={(r) => String(r.id)}
            columns={[
              { key: "name", header: t("common.name"), primary: true, cell: (r) => <span className="font-medium">{String(r.name)}</span> },
              { key: "code", header: t("school.structure.code"), cell: (r) => <Badge tone="outline">{String(r.code ?? "")}</Badge> },
              {
                key: "actions",
                header: "",
                align: "end",
                cell: (r) => (
                  <div className="flex justify-end">
                    <Button size="icon-sm" variant="ghost" aria-label={t("common.edit")} onClick={() => setEdit(r)}>
                      <Pencil />
                    </Button>
                    <Button size="icon-sm" variant="ghost" aria-label={t("common.delete")} onClick={() => void remove(E.schoolAdmin.subject(String(r.id)), String(r.name), E.schoolAdmin.subjects)}>
                      <Trash2 />
                    </Button>
                  </div>
                ),
              },
            ]}
          />
        </div>
        <Panel
          className="lg:col-span-3"
          title={t("school.structure.assignments")}
          action={
            <div className="w-44">
              <Select aria-label={t("common.class")} value={classFilter} onChange={(e) => setClassFilter(e.target.value)} options={classOptions} placeholder={t("school.people.allClasses")} className="h-9" />
            </div>
          }
          bodyClassName="p-0"
        >
          <DataTable
            className="rounded-none border-0 shadow-none"
            rows={assignments.data ? asList<Rec>(assignments.data) : undefined}
            loading={assignments.loading}
            error={assignments.error}
            onRetry={() => void assignments.reload()}
            rowKey={(r) => String(r.id)}
            columns={[
              { key: "subject", header: t("common.subject"), primary: true, cell: (r) => pickStr(r, "subject.name") },
              { key: "class", header: t("common.class"), cell: (r) => `${pickStr(r, "class.name")} – ${pickStr(r, "section.name")}` },
              { key: "teacher", header: t("common.teacher"), cell: (r) => fullName((r.teacher?.user ?? r.teacher) as Rec) },
              {
                key: "actions",
                header: "",
                align: "end",
                cell: (r) => (
                  <Button size="icon-sm" variant="ghost" aria-label={t("common.delete")} onClick={() => void remove(E.schoolAdmin.assignment(String(r.id)), pickStr(r, "subject.name"), E.schoolAdmin.assignments)}>
                    <Trash2 />
                  </Button>
                ),
              },
            ]}
          />
        </Panel>
      </div>
      {edit !== undefined && <SubjectForm subject={edit} onClose={() => setEdit(undefined)} />}
      {assign && <AssignForm onClose={() => setAssign(false)} />}
      {dialog}
    </div>
  );
}

function SubjectForm({ subject, onClose }: { subject: Rec | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [form, setForm] = useState({ name: String(subject?.name ?? ""), code: String(subject?.code ?? ""), description: String(subject?.description ?? ""), creditHours: String(subject?.creditHours ?? "") });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation(
    () => {
      const body = compact({ ...form, creditHours: form.creditHours ? Number(form.creditHours) : undefined });
      return subject ? api.patch(E.schoolAdmin.subject(String(subject.id)), body) : api.post(E.schoolAdmin.subjects, body);
    },
    {
      onSuccess: () => {
        toast.success(t("common.savedOk"));
        invalidate(E.schoolAdmin.subjects);
        onClose();
      },
    }
  );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={subject ? t("school.structure.editSubject") : t("school.structure.addSubject")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="subject-form" loading={m.pending}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="subject-form" className="space-y-4" noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); void m.run(); }}>
        <FormError message={m.error?.message} />
        <FormGrid>
          <Field label={t("common.name")} error={m.fieldErrors.name}>
            <Input value={form.name} onChange={set("name")} placeholder="Mathematics" />
          </Field>
          <Field label={t("school.structure.code")} error={m.fieldErrors.code}>
            <Input value={form.code} onChange={set("code")} placeholder="MATH" className="uppercase" />
          </Field>
          <Field label={t("school.structure.creditHours")} optional>
            <Input type="number" min={0} value={form.creditHours} onChange={set("creditHours")} />
          </Field>
          <Field label={t("common.description")} optional>
            <Input value={form.description} onChange={set("description")} />
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}

function AssignForm({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { classOptions, sectionsOf } = useClasses();
  const { subjectOptions } = useSubjects();
  const { teacherOptions } = useTeachersList();
  const [form, setForm] = useState({ teacherId: "", subjectId: "", classId: "", sectionId: "", academicYear: currentAcademicYear() });
  const m = useMutation(() => api.post(E.schoolAdmin.assignments, form), {
    onSuccess: () => {
      toast.success(t("school.structure.assigned"));
      invalidate(E.schoolAdmin.assignments);
      setForm((p) => ({ ...p, sectionId: "" }));
    },
  });
  const fe = m.fieldErrors;
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("school.structure.assign")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.close")}
          </Button>
          <Button loading={m.pending} disabled={!form.teacherId || !form.subjectId || !form.sectionId} onClick={() => void m.run()}>
            {t("school.structure.assign")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={m.error?.message} />
        <FormGrid>
          <Field label={t("common.teacher")} error={fe.teacherId}>
            <Select value={form.teacherId} onChange={(e) => setForm((p) => ({ ...p, teacherId: e.target.value }))} options={teacherOptions} placeholder={t("common.selectTeacher")} />
          </Field>
          <Field label={t("common.subject")} error={fe.subjectId}>
            <Select value={form.subjectId} onChange={(e) => setForm((p) => ({ ...p, subjectId: e.target.value }))} options={subjectOptions} placeholder={t("common.selectSubject")} />
          </Field>
          <Field label={t("common.class")} error={fe.classId}>
            <Select value={form.classId} onChange={(e) => setForm((p) => ({ ...p, classId: e.target.value, sectionId: "" }))} options={classOptions} placeholder={t("common.selectClass")} />
          </Field>
          <Field label={t("common.section")} error={fe.sectionId}>
            <Select value={form.sectionId} onChange={(e) => setForm((p) => ({ ...p, sectionId: e.target.value }))} options={sectionsOf(form.classId)} placeholder={t("common.selectSection")} disabled={!form.classId} />
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}
