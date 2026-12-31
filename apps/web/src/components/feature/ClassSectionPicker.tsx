"use client";
/**
 * Class + section (+ optional subject), fed by the signed-in user's classes.
 *
 * A teacher usually has a handful of class-sections: those are shown as big tappable chips
 * ("5-A", number of students, a tick when today's job is done) with a sensible one already chosen,
 * so the work starts without opening a single drop-down. Long lists (a whole school) get a search
 * box and are grouped by class.
 */
import { useEffect, useId, useMemo, useState } from "react";
import { Check, Search } from "lucide-react";
import { asList } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { className as classNameIn, displayLocale, sectionName as sectionNameIn, shown as names, subjectName } from "@/lib/i18n/names";
import type { Locale } from "@/lib/i18n/core";
import { cn } from "@/lib/utils";
import { Field } from "@/components/ui/field";
import { inputClass } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

export interface ClassSel {
  classId: string;
  sectionId: string;
  subjectId?: string;
}

interface Pair {
  classId: string;
  sectionId: string;
  className: string;
  sectionName: string;
  short: string;
  students?: number;
  own?: boolean;
}

/** "Class 5" + "A" → "5-A"; names that are not a number stay as they are ("Nursery-A"). */
export function shortClassLabel(className: string, sectionName?: string, locale: Locale = displayLocale()) {
  const name = className.trim();
  const m = /^(?:class|grade|year|جماعت|کلاس)?\s*(\d{1,2})(?:st|nd|rd|th)?$/i.exec(name);
  // A number stays a number ("5-A"); a name is shown in the screen's language ("نرسری – A").
  if (m) return sectionName ? `${m[1]!}-${sectionName}` : m[1]!;
  const cls = classNameIn(name, locale);
  if (cls === name) return sectionName ? `${name}-${sectionName}` : name;
  return sectionName ? `${cls} – ${sectionNameIn(sectionName, locale)}` : cls;
}

const CHIPS_MAX = 12;
const SUBJECT_CHIPS_MAX = 8;

export function ClassSectionPicker({
  value,
  onChange,
  withSubject,
  compact,
  done,
  autoSelect = true,
}: {
  value: ClassSel;
  onChange: (v: ClassSel) => void;
  withSubject?: boolean;
  compact?: boolean;
  /** Section ids whose job (today's attendance, …) is already done: they get a tick. */
  done?: Record<string, boolean | undefined>;
  /** Choose the teacher's own section (else the first) when nothing is chosen yet. Default true. */
  autoSelect?: boolean;
}) {
  const { t, locale } = useI18n();
  const { classes, classOptions, loading, data, error } = useClasses();
  const { user } = useAuth();
  const [search, setSearch] = useState("");
  const uid = useId();
  const cls = useMemo(() => classes.find((c) => c.id === value.classId), [classes, value.classId]);
  const sections = useMemo(() => (cls?.sections ?? []).map((s) => ({ value: s.id, label: sectionNameIn(s.name, locale) })), [cls, locale]);
  const subjects = useMemo(
    () =>
      (cls?.subjects ?? [])
        .filter((s) => !s.sectionId || s.sectionId === value.sectionId)
        .filter((s, i, arr) => arr.findIndex((x) => x.id === s.id) === i)
        .map((s) => ({ value: s.id, label: subjectName(s.name, locale) })),
    [cls, value.sectionId, locale]
  );

  /** Every class-section as one choice, with what the API tells about it (students, own class). */
  const pairs = useMemo<Pair[]>(() => {
    const extra = new Map<string, { students?: number; own?: boolean }>();
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
    for (const r of asList<Rec>(data, "classes", "assignments", "subjects")) {
      if (r.sectionId) extra.set(String(r.sectionId), { students: num(r.studentCount), own: r.isClassTeacher === true });
      for (const s of asList<Rec>(r.sections)) if (s.id) extra.set(String(s.id), { students: num(s.studentCount ?? s._count?.students) });
    }
    return classes.flatMap((c) =>
      c.sections.length
        ? c.sections.map((s) => ({ classId: c.id, sectionId: s.id, className: c.name, sectionName: s.name, short: shortClassLabel(c.name, s.name, locale), ...extra.get(s.id) }))
        : [{ classId: c.id, sectionId: "", className: c.name, sectionName: "", short: shortClassLabel(c.name, undefined, locale) }]
    );
  }, [classes, data, locale]);
  const chips = pairs.length > 0;
  const many = pairs.length > CHIPS_MAX;

  // Never ask for what the app knows: the teacher's own section, else the only / first one.
  useEffect(() => {
    if (value.classId || !pairs.length) return;
    if (!autoSelect && pairs.length !== 1) return;
    if (many && pairs.length !== 1 && !pairs.some((p) => p.own)) return;
    const pick = pairs.find((p) => p.own) ?? pairs[0]!;
    onChange({ ...value, classId: pick.classId, sectionId: pick.sectionId, subjectId: "" });
  }, [pairs, many, autoSelect, value, onChange]);
  useEffect(() => {
    if (value.classId && !value.sectionId && sections.length === 1) onChange({ ...value, sectionId: sections[0]!.value });
  }, [sections, value, onChange]);
  useEffect(() => {
    if (withSubject && value.sectionId && !value.subjectId && subjects.length === 1) onChange({ ...value, subjectId: subjects[0]!.value });
  }, [withSubject, subjects, value, onChange]);

  const h = compact ? "h-10" : undefined;
  const subjectField = withSubject ? (
    subjects.length > 0 && subjects.length <= SUBJECT_CHIPS_MAX ? (
      <div className="col-span-full">
        <p id={`${uid}s`} className="mb-1.5 text-sm font-medium">
          {t("common.subject")}
        </p>
        <div role="radiogroup" aria-labelledby={`${uid}s`} className="flex flex-wrap gap-2">
          {subjects.map((s) => {
            const on = value.subjectId === s.value;
            return (
              <button
                key={s.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => onChange({ ...value, subjectId: s.value })}
                className={cn(
                  "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  on ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted"
                )}
              >
                {on && <Check className="h-4 w-4" aria-hidden />}
                {s.label}
              </button>
            );
          })}
        </div>
      </div>
    ) : (
      <Field label={t("common.subject")}>
        <Select className={h} value={value.subjectId ?? ""} disabled={!value.sectionId} onChange={(e) => onChange({ ...value, subjectId: e.target.value })} options={subjects} placeholder={t("common.selectSubject")} />
      </Field>
    )
  ) : null;

  if (loading && !classOptions.length) {
    return (
      <div className="col-span-full" aria-busy>
        <p className="mb-1.5 text-sm font-medium">{t("common.class")}</p>
        <div className="flex flex-wrap gap-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className={cn("w-24 rounded-2xl", compact ? "h-12" : "h-16")} />
          ))}
        </div>
      </div>
    );
  }

  if (!chips && !loading && !error && data !== undefined && user?.role === "TEACHER") {
    // A teacher cannot give themselves a class: two empty drop-downs would be a dead end, so say who adds classes.
    return (
      <p className="col-span-full rounded-2xl bg-muted px-4 py-3 text-sm text-muted-foreground" role="status" data-testid="picker-no-classes">
        {t("classroom.tdash.noClassesYet")}
      </p>
    );
  }

  if (!chips) {
    // Nothing assigned yet: keep the plain selects, which say so with their placeholders.
    return (
      <>
        <Field label={t("common.class")}>
          <Select className={h} value={value.classId} disabled={loading && !classOptions.length} onChange={(e) => onChange({ classId: e.target.value, sectionId: "", subjectId: "" })} options={classOptions} placeholder={t("common.selectClass")} />
        </Field>
        <Field label={t("common.section")}>
          <Select className={h} value={value.sectionId} disabled={!value.classId} onChange={(e) => onChange({ ...value, sectionId: e.target.value, subjectId: "" })} options={sections} placeholder={t("common.selectSection")} />
        </Field>
        {subjectField}
      </>
    );
  }

  const q = search.trim().toLowerCase();
  const shown = q ? pairs.filter((p) => `${p.className} ${p.sectionName} ${p.short}`.toLowerCase().includes(q)) : pairs;
  const chip = (p: Pair) => {
    const on = value.classId === p.classId && value.sectionId === p.sectionId;
    const isDone = Boolean(p.sectionId && done?.[p.sectionId]);
    return (
      <button
        key={`${p.classId}|${p.sectionId}`}
        type="button"
        role="radio"
        aria-checked={on}
        aria-label={names.clsSec(p.className, p.sectionName) + (isDone ? ` (${t("data.picker.done")})` : "")}
        onClick={() => onChange({ classId: p.classId, sectionId: p.sectionId, subjectId: "" })}
        className={cn(
          "relative flex min-w-[5.25rem] flex-col items-start justify-center rounded-2xl border px-3.5 text-start transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[.98]",
          compact ? "min-h-12 py-1.5" : "min-h-16 py-2",
          on ? "border-primary bg-primary/[.08] shadow-[inset_0_0_0_1px_hsl(var(--primary))]" : "bg-card hover:border-primary/40 hover:bg-muted/60"
        )}
      >
        <span className={cn("font-display font-semibold leading-tight ltr-nums", compact ? "text-base" : "text-lg", on && "text-[hsl(var(--primary-ink))]")}>{p.short}</span>
        {p.students !== undefined && <span className="text-xs leading-snug text-muted-foreground">{t("data.picker.students", { count: p.students })}</span>}
        {(isDone || p.own) && (
          <span
            className={cn("absolute end-1.5 top-1.5 flex h-[18px] w-[18px] items-center justify-center rounded-full", isDone ? "bg-success text-white" : "bg-marigold/20 text-[10px]")}
            title={isDone ? t("data.picker.done") : t("data.picker.yourClass")}
          >
            {isDone ? <Check className="h-3 w-3" strokeWidth={3} aria-hidden /> : <span aria-hidden>★</span>}
          </span>
        )}
      </button>
    );
  };

  return (
    <>
      <div className="col-span-full min-w-0">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <p id={`${uid}c`} className="text-sm font-medium">
            {t("common.class")}
          </p>
          {many && (
            <div className="relative w-full sm:w-56">
              <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("data.picker.search")} aria-label={t("data.picker.search")} className={cn(inputClass, "h-10 ps-9")} />
            </div>
          )}
        </div>
        <div role="radiogroup" aria-labelledby={`${uid}c`} className={cn(many && "max-h-64 space-y-3 overflow-y-auto overscroll-contain rounded-2xl border bg-muted/30 p-3")}>
          {many ? (
            shown.length ? (
              classes
                .filter((c) => shown.some((p) => p.classId === c.id))
                .map((c) => (
                  <div key={c.id}>
                    <p className="mb-1.5 text-xs font-medium text-muted-foreground">{names.cls(c.name)}</p>
                    <div className="flex flex-wrap gap-2">{shown.filter((p) => p.classId === c.id).map(chip)}</div>
                  </div>
                ))
            ) : (
              <p className="py-4 text-center text-sm text-muted-foreground">{t("common.noResults")}</p>
            )
          ) : (
            <div className="flex flex-wrap gap-2">{shown.map(chip)}</div>
          )}
        </div>
      </div>
      {subjectField}
    </>
  );
}
