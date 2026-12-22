"use client";
/** Class + section (+ optional subject) selects, fed by the signed-in user's classes. */
import { useEffect, useMemo } from "react";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";

export interface ClassSel {
  classId: string;
  sectionId: string;
  subjectId?: string;
}

export function ClassSectionPicker({
  value,
  onChange,
  withSubject,
  compact,
}: {
  value: ClassSel;
  onChange: (v: ClassSel) => void;
  withSubject?: boolean;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const { classes, classOptions, loading } = useClasses();
  const cls = useMemo(() => classes.find((c) => c.id === value.classId), [classes, value.classId]);
  const sections = useMemo(() => (cls?.sections ?? []).map((s) => ({ value: s.id, label: s.name })), [cls]);
  const subjects = useMemo(
    () =>
      (cls?.subjects ?? [])
        .filter((s) => !s.sectionId || s.sectionId === value.sectionId)
        .filter((s, i, arr) => arr.findIndex((x) => x.id === s.id) === i)
        .map((s) => ({ value: s.id, label: s.name })),
    [cls, value.sectionId]
  );

  // Auto-pick when there is only one choice (common for teachers).
  useEffect(() => {
    if (!value.classId && classOptions.length === 1) onChange({ ...value, classId: classOptions[0]!.value, sectionId: "" });
  }, [classOptions, value, onChange]);
  useEffect(() => {
    if (value.classId && !value.sectionId && sections.length === 1) onChange({ ...value, sectionId: sections[0]!.value });
  }, [sections, value, onChange]);
  useEffect(() => {
    if (withSubject && value.sectionId && !value.subjectId && subjects.length === 1) onChange({ ...value, subjectId: subjects[0]!.value });
  }, [withSubject, subjects, value, onChange]);

  const h = compact ? "h-10" : undefined;
  return (
    <>
      <Field label={t("common.class")}>
        <Select className={h} value={value.classId} disabled={loading && !classOptions.length} onChange={(e) => onChange({ classId: e.target.value, sectionId: "", subjectId: "" })} options={classOptions} placeholder={t("common.selectClass")} />
      </Field>
      <Field label={t("common.section")}>
        <Select className={h} value={value.sectionId} disabled={!value.classId} onChange={(e) => onChange({ ...value, sectionId: e.target.value, subjectId: "" })} options={sections} placeholder={t("common.selectSection")} />
      </Field>
      {withSubject && (
        <Field label={t("common.subject")}>
          <Select className={h} value={value.subjectId ?? ""} disabled={!value.sectionId} onChange={(e) => onChange({ ...value, subjectId: e.target.value })} options={subjects} placeholder={t("common.selectSubject")} />
        </Field>
      )}
    </>
  );
}
