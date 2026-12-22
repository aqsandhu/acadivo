"use client";
import { useState } from "react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";

const TYPES = ["PROGRESS", "ATTENDANCE", "BEHAVIOR", "COMPREHENSIVE"] as const;

/** Parent asks one of the child's teachers for a report. */
export function RequestReportModal({ childId, teacherId: fixedTeacher, onClose }: { childId: string; teacherId?: string; onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const teachers = useApi<unknown>(fixedTeacher ? null : E.parent.childTeachers(childId));
  const list = asList<Rec>(teachers.data);
  const [teacherId, setTeacherId] = useState(fixedTeacher ?? "");
  const [reportType, setReportType] = useState<string>("PROGRESS");
  const [note, setNote] = useState("");
  const m = useMutation(() => api.post(E.parent.requestReport(childId), { teacherId, reportType, note: note.trim() || undefined }), {
    onSuccess: () => {
      toast.success(t("family.teachers.requested"));
      invalidate(E.parent.childReports(childId), E.parent.dashboard);
      onClose();
    },
  });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("family.reports.request")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void m.run()} loading={m.pending} disabled={!teacherId}>
            {t("family.teachers.requestReport")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!fixedTeacher && (
          <Field label={t("common.teacher")} error={m.fieldErrors.teacherId}>
            <Select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} options={list.map((x) => ({ value: String(x.id), label: `${fullName(x)}${asList<Rec>(x.subjects).length ? ` · ${asList<Rec>(x.subjects).map((s) => s.name).join(", ")}` : ""}` }))} placeholder={teachers.initialLoading ? t("common.loading") : t("common.selectTeacher")} />
          </Field>
        )}
        <Field label={t("common.type")}>
          <Select value={reportType} onChange={(e) => setReportType(e.target.value)} options={TYPES.map((r) => ({ value: r, label: tx(`enums.reportType.${r}`) }))} />
        </Field>
        <Field label={t("family.teachers.note")} optional error={m.fieldErrors.note}>
          <Textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <FormError message={m.error && !Object.keys(m.fieldErrors).length ? m.error.message : undefined} />
      </div>
    </Modal>
  );
}
