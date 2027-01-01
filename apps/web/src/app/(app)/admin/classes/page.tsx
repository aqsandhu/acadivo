"use client";

import { useState, type FormEvent } from "react";
import { Pencil, Plus, School, Trash2, UserCheck } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useTeachersList } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { classBadge, compact, currentAcademicYear } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { MenuItem, MenuSeparator, RowMenu } from "@/components/feature/school/RowMenu";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { NeedFirst } from "@/components/feature/school/SchoolSetup";
import { useToast } from "@/components/ui/toaster";
import { shown } from "@/lib/i18n/names";

export default function ClassesPage() {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const q = useApi<unknown>(E.schoolAdmin.classes);
  const classes = asList<Rec>(q.data, "classes");
  const [editClass, setEditClass] = useState<Rec | null | undefined>(undefined);
  /** The section form: `section` null adds one to the class. */
  const [sectionForm, setSectionForm] = useState<{ cls: Rec; section: Rec | null } | null>(null);
  const [teacherFor, setTeacherFor] = useState<Rec | null>(null);

  const remove = async (path: string, name: string) => {
    if (!(await confirm({ title: t("common.confirmDelete"), body: name, danger: true, confirmLabel: t("common.delete") }))) return;
    try {
      await api.delete(path);
      toast.success(t("common.deletedOk"));
      invalidate(E.schoolAdmin.classes);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="page-container">
      <PageHeader
        icon={<School />}
        title={t("school.structure.classesTitle")}
        description={t("school.structure.classesSub")}
        facts={
          classes.length > 0
            ? [t("school.people.factClasses", { n: classes.length }), t("school.structure.factSections", { n: classes.reduce((sum, c) => sum + asList<Rec>(c.sections).length, 0) })]
            : undefined
        }
        actions={
          <Button onClick={() => setEditClass(null)}>
            <Plus /> {t("school.structure.addClass")}
          </Button>
        }
      />
      {q.initialLoading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-48" />
          ))}
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : classes.length === 0 ? (
        <div className="surface">
          <EmptyState icon={<School className="h-7 w-7" />} title={t("school.structure.noClasses")} description={t("school.structure.noClassesBody")} action={<Button onClick={() => setEditClass(null)}>{t("school.structure.addClass")}</Button>} />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {classes.map((c) => {
            const sections = asList<Rec>(c.sections);
            return (
              <article key={String(c.id)} className="surface flex flex-col overflow-hidden" data-testid="class-card">
                <header className="flex items-center gap-3 border-b bg-area-pine/[.06] px-4 py-3.5 sm:px-5">
                  <AreaIcon area="pine" solid size={44}>
                    {classBadge(String(c.name), c.grade as string | number | null) ? <span className="font-display text-base font-semibold ltr-nums">{classBadge(String(c.name), c.grade as string | number | null)}</span> : <School aria-hidden />}
                  </AreaIcon>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-lg font-semibold leading-tight">{shown.cls(c.name)}</h2>
                    <p className="text-sm text-muted-foreground">
                      {[t("school.structure.studentsCount", { n: f.number(pickNum(c, "studentCount", "_count.students")) }), t("school.dash.sectionsCount", { n: sections.length }), c.roomNumber ? `${t("school.structure.room")} ${c.roomNumber}` : ""].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <RowMenu words label={`${t("common.more")} — ${shown.cls(c.name)}`}>
                    <MenuItem icon={<Pencil />} onSelect={() => setEditClass(c)}>
                      {t("school.structure.editClass")}
                    </MenuItem>
                    <MenuItem icon={<Plus />} onSelect={() => setSectionForm({ cls: c, section: null })}>
                      {t("school.structure.addSection")}
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem icon={<Trash2 />} danger onSelect={() => void remove(E.schoolAdmin.class(String(c.id)), String(c.name))}>
                      {t("school.structure.deleteClass")}
                    </MenuItem>
                  </RowMenu>
                </header>
                <ul className="flex-1 divide-y">
                  {sections.map((s) => {
                    const teacher = pickStr(s, "classTeacher.fullName");
                    const inside = pickNum(s, "studentCount", "_count.students");
                    const seats = pickNum(s, "capacity");
                    return (
                      <li key={String(s.id)} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-area-pine/[.12] font-display font-semibold text-area-pine dark:bg-area-pine/[.16]">{String(s.name)}</span>
                        <button type="button" onClick={() => setTeacherFor(s)} className="min-w-0 flex-1 rounded-lg text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" title={t("school.structure.setClassTeacher")}>
                          <span className="flex items-center gap-1.5 text-sm font-medium">
                            {teacher ? (
                              <span className="truncate">{teacher}</span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[hsl(var(--primary-ink))]">
                                <UserCheck className="h-4 w-4" aria-hidden /> {t("school.structure.setClassTeacher")}
                              </span>
                            )}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {teacher ? `${t("school.structure.classTeacher")} · ` : ""}
                            {seats > 0 ? t("school.structure.studentsOf", { n: f.number(inside), capacity: f.number(seats) }) : t("school.structure.studentsCount", { n: f.number(inside) })}
                            {s.roomNumber ? (
                              <>
                                {` · ${t("school.structure.room")} `}
                                <bdi>{String(s.roomNumber)}</bdi>
                              </>
                            ) : null}
                            {seats > 0 && inside >= seats && <span className="font-medium text-[hsl(var(--warning-ink))]">{` · ${t("school.structure.full")}`}</span>}
                          </span>
                        </button>
                        <RowMenu words label={`${t("common.more")} — ${c.name} – ${s.name}`}>
                          <MenuItem icon={<UserCheck />} onSelect={() => setTeacherFor(s)}>
                            {teacher ? t("school.structure.changeClassTeacher") : t("school.structure.setClassTeacher")}
                          </MenuItem>
                          <MenuItem icon={<Pencil />} onSelect={() => setSectionForm({ cls: c, section: s })}>
                            {t("school.structure.editSection")}
                          </MenuItem>
                          <MenuSeparator />
                          <MenuItem icon={<Trash2 />} danger onSelect={() => void remove(E.schoolAdmin.section(String(s.id)), `${c.name} – ${s.name}`)}>
                            {t("school.structure.deleteSection")}
                          </MenuItem>
                        </RowMenu>
                      </li>
                    );
                  })}
                </ul>
                <div className="border-t p-3">
                  <Button variant="ghost" size="sm" className="w-full text-[hsl(var(--primary-ink))]" onClick={() => setSectionForm({ cls: c, section: null })}>
                    <Plus /> {t("school.structure.addSection")}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {editClass !== undefined && <ClassForm cls={editClass} onClose={() => setEditClass(undefined)} />}
      {sectionForm && <SectionForm cls={sectionForm.cls} section={sectionForm.section} onClose={() => setSectionForm(null)} />}
      {teacherFor && <ClassTeacherForm section={teacherFor} onClose={() => setTeacherFor(null)} />}
      {dialog}
    </div>
  );
}

function ClassForm({ cls, onClose }: { cls: Rec | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [form, setForm] = useState({
    name: String(cls?.name ?? ""),
    grade: String(cls?.grade ?? ""),
    academicYear: String(cls?.academicYear ?? currentAcademicYear()),
    roomNumber: String(cls?.roomNumber ?? ""),
    capacity: String(cls?.capacity ?? "40"),
    sections: cls ? "" : "A",
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation(
    () => {
      const body = compact({ name: form.name, grade: form.grade, academicYear: form.academicYear, roomNumber: form.roomNumber, capacity: form.capacity ? Number(form.capacity) : undefined });
      if (cls) return api.patch(E.schoolAdmin.class(String(cls.id)), body);
      return api.post(E.schoolAdmin.classes, { ...body, sections: form.sections.split(",").map((s) => s.trim()).filter(Boolean) });
    },
    {
      onSuccess: () => {
        toast.success(t("common.savedOk"));
        invalidate(E.schoolAdmin.classes);
        onClose();
      },
    }
  );
  const fe = m.fieldErrors;
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={cls ? t("school.structure.editClass") : t("school.structure.addClass")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="class-form" loading={m.pending}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="class-form" className="space-y-4" noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); void m.run(); }}>
        <FormError message={m.error?.message} />
        <FormGrid>
          <Field label={t("school.structure.className")} error={fe.name}>
            <Input value={form.name} onChange={set("name")} placeholder={t("school.structure.classNamePh")} />
          </Field>
          <Field label={t("school.structure.grade")} error={fe.grade} optional>
            <Input value={form.grade} onChange={set("grade")} placeholder="5" />
          </Field>
          <Field label={t("common.academicYear")} error={fe.academicYear}>
            <Input value={form.academicYear} onChange={set("academicYear")} className="ltr-nums" />
          </Field>
          <Field label={t("school.structure.room")} optional>
            <Input value={form.roomNumber} onChange={set("roomNumber")} />
          </Field>
          <Field label={t("school.structure.capacity")} optional error={fe.capacity}>
            <Input type="number" min={1} value={form.capacity} onChange={set("capacity")} />
          </Field>
          {!cls && (
            <Field label={t("school.structure.sectionsList")} error={fe.sections}>
              <Input value={form.sections} onChange={set("sections")} placeholder="A, B, C" />
            </Field>
          )}
        </FormGrid>
      </form>
    </Modal>
  );
}

function SectionForm({ cls, section, onClose }: { cls: Rec; section: Rec | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [name, setName] = useState(String(section?.name ?? ""));
  const [room, setRoom] = useState(String(section?.roomNumber ?? ""));
  const [capacity, setCapacity] = useState(String(section?.capacity ?? cls.capacity ?? "40"));
  const [need, setNeed] = useState(false);
  const m = useMutation(() => {
    const body = compact({ name, roomNumber: room, capacity: capacity ? Number(capacity) : undefined });
    // An emptied room is sent on purpose: it clears the room.
    return section ? api.patch(E.schoolAdmin.section(String(section.id)), { ...body, roomNumber: room.trim() }) : api.post(E.schoolAdmin.classSections(String(cls.id)), body);
  }, {
    onSuccess: () => {
      toast.success(t("common.savedOk"));
      invalidate(E.schoolAdmin.classes);
      onClose();
    },
  });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={section ? `${t("school.structure.editSection")} — ${shown.clsSec(cls.name, section.name)}` : `${t("school.structure.addSection")} — ${String(cls.name)}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} onClick={() => (name.trim() ? void m.run() : setNeed(true))}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={m.error?.message} />
        <FormGrid cols={3}>
          <Field label={t("school.structure.sectionName")} error={m.fieldErrors.name ?? (need && !name.trim() ? t("school.structure.needSectionName") : undefined)}>
            <Input value={name} autoFocus onChange={(e) => setName(e.target.value)} placeholder="B" />
          </Field>
          <Field label={t("school.structure.room")} optional error={m.fieldErrors.roomNumber}>
            <Input value={room} onChange={(e) => setRoom(e.target.value)} />
          </Field>
          <Field label={t("school.structure.capacity")} optional error={m.fieldErrors.capacity}>
            <Input type="number" min={1} value={capacity} onChange={(e) => setCapacity(e.target.value)} />
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}

function ClassTeacherForm({ section, onClose }: { section: Rec; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { teacherOptions, data: teachersLoaded } = useTeachersList();
  const [teacherId, setTeacherId] = useState(pickStr(section, "classTeacher.id"));
  const m = useMutation(() => api.put(E.schoolAdmin.sectionClassTeacher(String(section.id)), { teacherId: teacherId || null }), {
    onSuccess: () => {
      toast.success(t("common.savedOk"));
      invalidate(E.schoolAdmin.classes);
      onClose();
    },
  });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("school.structure.setClassTeacher")}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} onClick={() => void m.run()}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <FormError message={m.error?.message} />
        {teachersLoaded && teacherOptions.length === 0 ? (
          // A new school: an empty list of teachers would be a dead end.
          <NeedFirst compact title={t("setup.noTeachersTitle")} body={t("setup.needTeacherClass")} links={[{ to: "teachers?add=1", label: t("setup.goTeachers") }]} />
        ) : (
          <Field label={t("school.structure.classTeacher")}>
            <Select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} options={teacherOptions} placeholder={t("school.structure.noClassTeacher")} />
          </Field>
        )}
      </div>
    </Modal>
  );
}
