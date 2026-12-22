"use client";

import { useState, type FormEvent } from "react";
import { Pencil, Plus, School, Trash2, UserCheck, Users } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useTeachersList } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { compact, currentAcademicYear } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";

export default function ClassesPage() {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const q = useApi<unknown>(E.schoolAdmin.classes);
  const classes = asList<Rec>(q.data, "classes");
  const [editClass, setEditClass] = useState<Rec | null | undefined>(undefined);
  const [addSection, setAddSection] = useState<Rec | null>(null);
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
          {classes.map((c) => (
            <article key={String(c.id)} className="surface flex flex-col p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold">{String(c.name)}</h2>
                  <p className="text-sm text-muted-foreground">
                    {String(c.academicYear ?? "")} {c.roomNumber ? `· ${t("school.structure.room")} ${c.roomNumber}` : ""}
                  </p>
                </div>
                <div className="flex">
                  <Button size="icon-sm" variant="ghost" aria-label={t("common.edit")} onClick={() => setEditClass(c)}>
                    <Pencil />
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label={t("common.delete")} onClick={() => void remove(E.schoolAdmin.class(String(c.id)), String(c.name))}>
                    <Trash2 />
                  </Button>
                </div>
              </div>
              <p className="mt-2 flex items-center gap-1.5 text-sm">
                <Users className="h-4 w-4 text-muted-foreground" /> {t("school.structure.studentsCount", { n: f.number(pickNum(c, "studentCount", "_count.students")) })}
              </p>
              <ul className="mt-4 flex-1 space-y-2">
                {asList<Rec>(c.sections).map((s) => (
                  <li key={String(s.id)} className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2">
                    <Badge tone="primary" className="min-w-8 justify-center">
                      {String(s.name)}
                    </Badge>
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="truncate">{pickStr(s, "classTeacher.fullName") || <span className="text-muted-foreground">{t("school.structure.noClassTeacher")}</span>}</p>
                      <p className="text-xs text-muted-foreground">{t("school.structure.studentsCount", { n: f.number(pickNum(s, "studentCount", "_count.students")) })}</p>
                    </div>
                    <Button size="icon-sm" variant="ghost" aria-label={t("school.structure.setClassTeacher")} title={t("school.structure.setClassTeacher")} onClick={() => setTeacherFor(s)}>
                      <UserCheck />
                    </Button>
                    <Button size="icon-sm" variant="ghost" aria-label={t("common.delete")} onClick={() => void remove(E.schoolAdmin.section(String(s.id)), `${c.name} – ${s.name}`)}>
                      <Trash2 />
                    </Button>
                  </li>
                ))}
              </ul>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => setAddSection(c)}>
                <Plus /> {t("school.structure.addSection")}
              </Button>
            </article>
          ))}
        </div>
      )}
      {editClass !== undefined && <ClassForm cls={editClass} onClose={() => setEditClass(undefined)} />}
      {addSection && <SectionForm cls={addSection} onClose={() => setAddSection(null)} />}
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
      const body = compact({ name: form.name, grade: form.grade || form.name, academicYear: form.academicYear, roomNumber: form.roomNumber, capacity: form.capacity ? Number(form.capacity) : undefined });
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

function SectionForm({ cls, onClose }: { cls: Rec; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [name, setName] = useState("");
  const [room, setRoom] = useState("");
  const [capacity, setCapacity] = useState("40");
  const m = useMutation(() => api.post(E.schoolAdmin.classSections(String(cls.id)), compact({ name, roomNumber: room, capacity: capacity ? Number(capacity) : undefined })), {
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
      title={`${t("school.structure.addSection")} — ${String(cls.name)}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} disabled={!name.trim()} onClick={() => void m.run()}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={m.error?.message} />
        <FormGrid cols={3}>
          <Field label={t("school.structure.sectionName")} error={m.fieldErrors.name}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="B" />
          </Field>
          <Field label={t("school.structure.room")} optional>
            <Input value={room} onChange={(e) => setRoom(e.target.value)} />
          </Field>
          <Field label={t("school.structure.capacity")} optional>
            <Input type="number" value={capacity} onChange={(e) => setCapacity(e.target.value)} />
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}

function ClassTeacherForm({ section, onClose }: { section: Rec; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { teacherOptions } = useTeachersList();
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
        <Field label={t("school.structure.classTeacher")}>
          <Select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} options={teacherOptions} placeholder={t("school.structure.noClassTeacher")} />
        </Field>
      </div>
    </Modal>
  );
}
