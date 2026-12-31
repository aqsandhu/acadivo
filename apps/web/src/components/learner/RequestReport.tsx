"use client";
import { useEffect, useMemo, useState } from "react";
import { FilePlus2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError } from "@/components/ui/field";
import { ListSkeleton } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { sortTeachers, subjectsOf, TeacherPicker } from "./TeacherPicker";

const TYPES = ["PROGRESS", "ATTENDANCE", "BEHAVIOR", "COMPREHENSIVE"] as const;

/**
 * Parent asks one of the child's teachers for a report. Two taps when the usual choice fits:
 * the class teacher and "Progress report" are already chosen.
 */
export function RequestReportModal({ childId, teacherId: fixedTeacher, onClose }: { childId: string; teacherId?: string; onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const teachers = useApi<unknown>(E.parent.childTeachers(childId));
  const list = useMemo(() => sortTeachers(asList<Rec>(teachers.data)), [teachers.data]);
  const [teacherId, setTeacherId] = useState(fixedTeacher ?? "");
  const [reportType, setReportType] = useState<(typeof TYPES)[number]>("PROGRESS");
  const [note, setNote] = useState("");
  const [missing, setMissing] = useState(false);
  // Sensible default: the class teacher (or the only teacher there is).
  useEffect(() => {
    if (teacherId || !list.length) return;
    const pick = list.find((x) => x.isClassTeacher) ?? (list.length === 1 ? list[0] : undefined);
    if (pick) setTeacherId(String(pick.id));
  }, [list, teacherId]);
  const fixed = fixedTeacher ? list.find((x) => String(x.id) === fixedTeacher) : undefined;

  const m = useMutation(() => api.post(E.parent.requestReport(childId), { teacherId, reportType, note: note.trim() || undefined }), {
    onSuccess: () => {
      toast.success(t("family.teachers.requested"));
      invalidate(E.parent.childReports(childId), E.parent.dashboard);
      onClose();
    },
  });
  const send = () => {
    if (!teacherId) return setMissing(true);
    void m.run();
  };
  // A child whose class has no teacher yet: there is nobody to ask, so say that instead of an empty form.
  const nobody = !teachers.initialLoading && !teachers.error && !!teachers.data && list.length === 0;
  const teacherError = missing && !teacherId ? t("common.selectTeacher") : m.fieldErrors.teacherId;

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("family.reports.request")}
      description={t("family.rep.askSub")}
      footer={
        nobody ? (
          <Button variant="outline" onClick={onClose}>
            {t("common.close")}
          </Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button onClick={send} loading={m.pending} data-testid="report-send">
              <FilePlus2 /> {t("family.teachers.requestReport")}
            </Button>
          </>
        )
      }
    >
      {nobody ? (
        <div className="rounded-2xl bg-muted px-4 py-4" role="status" data-testid="report-no-teachers">
          <p className="font-semibold">{t("family.teachers.none")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("family.rep.noTeachersHint")}</p>
        </div>
      ) : (
      <div className="space-y-5">
        {fixed ? (
          <div className="flex items-center gap-3 rounded-2xl bg-muted/50 p-3">
            <Avatar name={fullName(fixed)} src={fixed.avatar as string | undefined} size={44} />
            <div className="min-w-0">
              <p className="truncate font-semibold">
                <bdi>{fullName(fixed)}</bdi>
              </p>
              <p className="truncate text-sm text-muted-foreground">{[fixed.isClassTeacher ? t("family.teachers.classTeacher") : null, subjectsOf(fixed)].filter(Boolean).join(" · ")}</p>
            </div>
          </div>
        ) : !fixedTeacher ? (
          <fieldset>
            <legend className="mb-2 text-sm font-medium">{t("family.rep.whichTeacher")}</legend>
            {teachers.initialLoading ? (
              <ListSkeleton rows={3} />
            ) : (
              <TeacherPicker list={list} value={teacherId} onChange={setTeacherId} error={teacherError} />
            )}
          </fieldset>
        ) : null}
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{t("family.rep.whichReport")}</legend>
          <ChipGroup single label={t("common.type")} options={TYPES.map((r) => ({ value: r, label: tx(`enums.reportType.${r}`) }))} value={[reportType]} onChange={(v) => v[0] && setReportType(v[0])} />
        </fieldset>
        <Field label={t("family.teachers.note")} optional error={m.fieldErrors.note}>
          <Textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} dir="auto" />
        </Field>
        <FormError message={m.error && !Object.keys(m.fieldErrors).length ? m.error.message : undefined} />
      </div>
      )}
    </Modal>
  );
}
