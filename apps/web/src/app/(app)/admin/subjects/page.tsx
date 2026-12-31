"use client";

import { useState, type FormEvent } from "react";
import { BookOpen, Pencil, Plus, Trash2, UserMinus, UserPlus } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses, useSubjects, useTeachersList } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { compact, currentAcademicYear } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { ClassSectionPicker, type ClassSel } from "@/components/feature/ClassSectionPicker";
import { subjectArea } from "@/components/feature/TimetableGrid";
import { MenuItem, MenuSeparator, RowMenu } from "@/components/feature/school/RowMenu";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { NeedFirst } from "@/components/feature/school/SchoolSetup";
import { subjectCode } from "@/lib/school-setup";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toaster";
import { shown } from "@/lib/i18n/names";

export default function SubjectsPage() {
  const { t } = useI18n();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const subjects = useSubjects();
  const [sel, setSel] = useState<ClassSel>({ classId: "", sectionId: "" });
  const assignments = useApi<unknown>(sel.classId ? E.schoolAdmin.assignments : null, { classId: sel.classId, limit: 200 });
  const { classes, data: classesData } = useClasses();
  const noClasses = Boolean(classesData) && classes.length === 0;
  const [edit, setEdit] = useState<Rec | null | undefined>(undefined);
  const [assign, setAssign] = useState<Partial<AssignInit> | null>(null);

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

  const cls = classes.find((c) => c.id === sel.classId);
  const sectionLabel = cls ? [cls.name, cls.sections.find((x) => x.id === sel.sectionId)?.name].filter(Boolean).join(" – ") : "";
  const here = (assignments.data ? asList<Rec>(assignments.data) : []).filter((r) => !sel.sectionId || String(r.sectionId ?? r.section?.id) === sel.sectionId);
  const taught = new Set(here.map((r) => String(r.subjectId ?? r.subject?.id)));
  const open = subjects.subjects.filter((x) => !taught.has(String(x.id)));

  return (
    <div className="page-container">
      <PageHeader
        icon={<BookOpen />}
        title={t("school.structure.subjectsTitle")}
        description={t("school.structure.subjectsSub")}
        actions={
          <Button onClick={() => setEdit(null)}>
            <Plus /> {t("school.structure.addSubject")}
          </Button>
        }
      />
      <div className="grid items-start gap-6 lg:grid-cols-5">
        <Panel className="lg:col-span-2" title={t("school.structure.subjectsTitle")} description={subjects.data ? t("school.structure.subjectsCount", { n: subjects.subjects.length }) : undefined} bodyClassName="p-0">
          {subjects.error && !subjects.data ? (
            <ErrorState error={subjects.error} onRetry={() => void subjects.reload()} />
          ) : !subjects.data ? (
            <div className="p-5 pt-0">
              <ListSkeleton rows={5} />
            </div>
          ) : subjects.subjects.length === 0 ? (
            <EmptyState compact title={t("school.structure.noSubjects")} description={t("school.structure.noSubjectsBody")} action={<Button onClick={() => setEdit(null)}>{t("school.structure.addSubject")}</Button>} className="pb-6" />
          ) : (
            <ul className="divide-y border-t" data-testid="subject-list">
              {subjects.subjects.map((r) => (
                <li key={String(r.id)} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                  <AreaIcon area={subjectArea(String(r.name))} size={40}>
                    <BookOpen />
                  </AreaIcon>
                  <button type="button" onClick={() => setEdit(r)} className="min-w-0 flex-1 rounded-lg text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${t("common.edit")} — ${String(r.name)}`}>
                    <span className="block truncate font-medium">{shown.subject(r.name)}</span>
                    <span className="block text-xs text-muted-foreground">
                      <bdi className="ltr-nums">{String(r.code ?? "")}</bdi>
                      {r.creditHours ? ` · ${t("classroom.timetable.weeklyPeriods", { n: String(r.creditHours) })}` : ""}
                    </span>
                  </button>
                  <RowMenu words label={`${t("common.more")} — ${String(r.name)}`}>
                    <MenuItem icon={<Pencil />} onSelect={() => setEdit(r)}>
                      {t("school.structure.editSubject")}
                    </MenuItem>
                    <MenuItem icon={<UserPlus />} onSelect={() => setAssign({ subjectId: String(r.id), classId: sel.classId, sectionId: sel.sectionId })}>
                      {t("school.structure.assign")}
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem icon={<Trash2 />} danger onSelect={() => void remove(E.schoolAdmin.subject(String(r.id)), String(r.name), E.schoolAdmin.subjects)}>
                      {t("school.structure.deleteSubject")}
                    </MenuItem>
                  </RowMenu>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel
          className="lg:col-span-3"
          title={t("school.structure.assignments")}
          description={t("school.structure.assignmentsSub")}
          action={
            noClasses ? undefined : (
              <Button variant="outline" onClick={() => setAssign({ classId: sel.classId, sectionId: sel.sectionId })}>
                <UserPlus /> {t("school.structure.assign")}
              </Button>
            )
          }
          bodyClassName="p-0"
        >
          {!noClasses && (
            <div className="grid gap-3 px-4 pb-4 sm:px-5">
              <ClassSectionPicker compact value={sel} onChange={(v) => setSel({ classId: v.classId, sectionId: v.sectionId })} />
            </div>
          )}
          {noClasses ? (
            <NeedFirst compact className="pb-6" body={t("setup.needClassAssign")} links={[{ to: "classes", label: t("setup.goClasses") }]} />
          ) : assignments.error && !assignments.data ? (
            <ErrorState error={assignments.error} onRetry={() => void assignments.reload()} />
          ) : !sel.classId || !assignments.data ? (
            <div className="p-5 pt-0">
              <ListSkeleton rows={5} />
            </div>
          ) : (
            <>
              <ul className="divide-y border-t" aria-label={sectionLabel} data-testid="assignment-list">
                {here.map((r) => {
                  const subject = shown.subject(pickStr(r, "subject.name"));
                  const teacher = fullName((r.teacher?.user ?? r.teacher) as Rec);
                  return (
                    <li key={String(r.id)} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                      <AreaIcon area={subjectArea(subject)} size={40}>
                        <BookOpen />
                      </AreaIcon>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{subject}</p>
                        <p className="truncate text-sm text-muted-foreground">
                          {teacher}
                          {!sel.sectionId ? ` · ${shown.clsSec(pickStr(r, "class.name"), pickStr(r, "section.name"))}` : ""}
                        </p>
                      </div>
                      <RowMenu words label={`${t("common.more")} — ${subject} · ${teacher}`}>
                        <MenuItem icon={<UserMinus />} danger onSelect={() => void remove(E.schoolAdmin.assignment(String(r.id)), `${subject} · ${teacher}`, E.schoolAdmin.assignments)}>
                          {t("school.structure.removeTeacher")}
                        </MenuItem>
                      </RowMenu>
                    </li>
                  );
                })}
                {sel.sectionId &&
                  open.map((x) => (
                    <li key={String(x.id)} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] border border-dashed text-muted-foreground">
                        <BookOpen className="h-[18px] w-[18px]" aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{shown.subject(x.name)}</p>
                        <p className="text-sm text-muted-foreground">{t("school.structure.noTeacherYet")}</p>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => setAssign({ subjectId: String(x.id), classId: sel.classId, sectionId: sel.sectionId })} aria-label={`${t("school.structure.assign")} — ${String(x.name)}`}>
                        <UserPlus /> {t("school.structure.assign")}
                      </Button>
                    </li>
                  ))}
              </ul>
              {here.length === 0 && (!sel.sectionId || open.length === 0) && <EmptyState compact title={t("school.structure.noAssignments")} className="py-6" />}
            </>
          )}
        </Panel>
      </div>
      {edit !== undefined && <SubjectForm subject={edit} onClose={() => setEdit(undefined)} />}
      {assign && <AssignForm init={assign} onClose={() => setAssign(null)} />}
      {dialog}
    </div>
  );
}

interface AssignInit {
  teacherId: string;
  subjectId: string;
  classId: string;
  sectionId: string;
}

function SubjectForm({ subject, onClose }: { subject: Rec | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [form, setForm] = useState({ name: String(subject?.name ?? ""), code: String(subject?.code ?? ""), description: String(subject?.description ?? ""), creditHours: String(subject?.creditHours ?? "") });
  // The short code is made from the name until the user types their own (a clerk should not have to invent "MATH").
  const [codeTouched, setCodeTouched] = useState(Boolean(subject?.code));
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => {
    const v = e.target.value;
    if (k === "code") setCodeTouched(v !== "");
    setForm((p) => ({ ...p, [k]: v, ...(k === "name" && !codeTouched ? { code: subjectCode(v) } : {}) }));
  };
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
          <Field label={t("school.structure.code")} error={m.fieldErrors.code} hint={subject ? undefined : t("setup.codeHint")}>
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

function AssignForm({ init, onClose }: { init?: Partial<AssignInit>; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { classOptions, sectionsOf } = useClasses();
  const { subjectOptions } = useSubjects();
  const { teacherOptions, data: teachersLoaded } = useTeachersList();
  const [form, setForm] = useState({ teacherId: "", subjectId: init?.subjectId ?? "", classId: init?.classId ?? "", sectionId: init?.sectionId ?? "", academicYear: currentAcademicYear() });
  const [checked, setChecked] = useState(false);
  const m = useMutation(() => api.post(E.schoolAdmin.assignments, form), {
    onSuccess: () => {
      toast.success(t("school.structure.assigned"));
      invalidate(E.schoolAdmin.assignments);
      setChecked(false);
      // Asked for one subject in one section: that job is done. Otherwise stay open for the next section.
      if (init?.subjectId && init?.sectionId) onClose();
      else setForm((p) => ({ ...p, sectionId: "" }));
    },
  });
  const fe = { ...m.fieldErrors };
  if (checked) {
    if (!form.teacherId) fe.teacherId ??= t("school.structure.ttNeedTeacher");
    if (!form.subjectId) fe.subjectId ??= t("school.structure.ttNeedSubject");
    if (!form.classId) fe.classId ??= t("school.exams.needClass");
    else if (!form.sectionId) fe.sectionId ??= t("school.structure.needSection");
  }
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
          <Button loading={m.pending} onClick={() => (!form.teacherId || !form.subjectId || !form.sectionId ? setChecked(true) : void m.run())}>
            {t("school.structure.assign")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={m.error?.message} />
        {Boolean(teachersLoaded) && teacherOptions.length === 0 && <NeedFirst compact title={t("setup.noTeachersTitle")} body={t("setup.needTeacherAssign")} links={[{ to: "teachers?add=1", label: t("setup.goTeachers") }]} />}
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
