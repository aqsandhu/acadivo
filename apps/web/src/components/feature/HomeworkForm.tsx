"use client";
/** Create or edit a homework assignment (teacher). */
import { useState } from "react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useMutation } from "@/lib/api/hooks";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { ClassSectionPicker, type ClassSel } from "@/components/feature/ClassSectionPicker";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { FilePicker, toAttachments, type Attachment } from "@/components/ui/file-picker";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { fieldErrorUnder } from "@/lib/utils";

function toLocalInput(v?: unknown): string {
  const d = v ? new Date(String(v)) : (() => {
    const x = new Date();
    x.setDate(x.getDate() + 1);
    x.setHours(20, 0, 0, 0);
    return x;
  })();
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function HomeworkForm({ homework, onClose }: { homework?: Rec | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const editing = !!homework;
  const [sel, setSel] = useState<ClassSel>({
    classId: String(homework?.classId ?? homework?.class?.id ?? ""),
    sectionId: String(homework?.sectionId ?? homework?.section?.id ?? ""),
    subjectId: String(homework?.subjectId ?? homework?.subject?.id ?? ""),
  });
  const [form, setForm] = useState({
    title: String(homework?.title ?? ""),
    description: String(homework?.description ?? ""),
    dueDate: toLocalInput(homework?.dueDate),
    maxMarks: homework?.maxMarks != null ? String(homework.maxMarks) : "",
  });
  const [files, setFiles] = useState<Attachment[]>(toAttachments(homework?.attachments));
  const m = useMutation(
    () => {
      const base = {
        title: form.title.trim(),
        description: form.description.trim(),
        dueDate: new Date(form.dueDate).toISOString(),
        maxMarks: form.maxMarks ? Number(form.maxMarks) : null,
        attachments: files,
      };
      return editing
        ? api.put(E.homework.one(String(homework!.id)), base)
        : api.post(E.homework.list, { ...base, classId: sel.classId, sectionId: sel.sectionId, subjectId: sel.subjectId });
    },
    {
      onSuccess: () => {
        toast.success(editing ? t("common.savedOk") : t("common.sentOk"));
        invalidate(E.homework.list, E.teacher.dashboard);
        onClose();
      },
    }
  );
  const fe = m.fieldErrors;
  const ready = form.title.trim().length >= 2 && form.description.trim() && form.dueDate && (editing || (sel.classId && sel.sectionId && sel.subjectId));
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={editing ? t("classroom.homework.edit") : t("classroom.homework.give")}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void m.run()} loading={m.pending} disabled={!ready}>
            {editing ? t("common.saveChanges") : t("classroom.homework.give")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!editing && (
          <FormGrid cols={3}>
            <ClassSectionPicker value={sel} onChange={setSel} withSubject />
          </FormGrid>
        )}
        <Field label={t("common.title")} error={fe.title}>
          <Input value={form.title} maxLength={200} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </Field>
        <Field label={t("classroom.homework.instructions")} error={fe.description}>
          <Textarea rows={5} value={form.description} maxLength={10000} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <FormGrid>
          <Field label={t("common.dueDate")} error={fe.dueDate}>
            <Input type="datetime-local" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
          </Field>
          <Field label={t("classroom.homework.maxMarks")} optional error={fe.maxMarks}>
            <Input type="number" inputMode="numeric" min={1} max={1000} value={form.maxMarks} onChange={(e) => setForm({ ...form, maxMarks: e.target.value })} />
          </Field>
        </FormGrid>
        <div>
          <p className="mb-1.5 text-sm font-medium">{t("classroom.homework.attachments")}</p>
          <FilePicker value={files} onChange={setFiles} max={5} />
          {fieldErrorUnder(fe, "attachments") && <p role="alert" className="mt-1.5 text-xs font-medium text-destructive">{fieldErrorUnder(fe, "attachments")}</p>}
        </div>
        <FormError message={m.error && !Object.keys(fe).length ? m.error.message : undefined} />
      </div>
    </Modal>
  );
}
