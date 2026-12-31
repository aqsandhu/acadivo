"use client";
import { listComma, shown } from "@/lib/i18n/names";
import { Check } from "lucide-react";
import { asList, fullName } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";

/** Class teacher first, then by name: the person a parent or student most often means. */
export function sortTeachers(list: Rec[]): Rec[] {
  return [...list].sort((a, b) => Number(!!b.isClassTeacher) - Number(!!a.isClassTeacher) || fullName(a).localeCompare(fullName(b)));
}

export const subjectsOf = (tr?: Rec | null) =>
  asList<Rec>(tr?.subjects)
    .map((s) => shown.subject(s.name))
    .join(listComma());

/**
 * Choose a teacher by face, name and subject (never by ID code). Up to 8 teachers are big
 * tappable rows; a longer list falls back to a drop-down.
 */
export function TeacherPicker({ list, value, onChange, error }: { list: Rec[]; value: string; onChange: (id: string) => void; error?: string }) {
  const { t } = useI18n();
  if (list.length > 8) {
    return (
      <Field label={t("common.teacher")} error={error}>
        <Select value={value} onChange={(e) => onChange(e.target.value)} options={list.map((x) => ({ value: String(x.id), label: `${fullName(x)}${subjectsOf(x) ? ` · ${subjectsOf(x)}` : ""}` }))} placeholder={t("common.selectTeacher")} />
      </Field>
    );
  }
  return (
    <>
      <div role="radiogroup" aria-label={t("common.teacher")} aria-invalid={error ? true : undefined} data-testid="teacher-picker" className={cn("grid gap-2 sm:grid-cols-2", error && "rounded-2xl ring-2 ring-destructive/40 ring-offset-4 ring-offset-popover")}>
        {list.map((x) => {
          const on = String(x.id) === value;
          return (
            <button
              key={String(x.id)}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(String(x.id))}
              className={cn("flex min-h-[60px] items-center gap-3 rounded-2xl border p-2.5 text-start transition", on ? "border-primary bg-primary/[.07] ring-1 ring-primary" : "bg-card hover:border-primary/40 hover:bg-muted/50")}
            >
              <Avatar name={fullName(x)} src={x.avatar as string | undefined} size={40} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium leading-snug">
                  <bdi>{fullName(x)}</bdi>
                </span>
                <span className="block truncate text-[13px] text-muted-foreground">{[x.isClassTeacher ? t("family.teachers.classTeacher") : null, subjectsOf(x)].filter(Boolean).join(" · ")}</span>
              </span>
              <span aria-hidden className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full border", on ? "border-primary bg-primary text-primary-foreground" : "border-input")}>
                {on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
              </span>
            </button>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-[13px] font-medium text-[hsl(var(--destructive-ink))]">
          {error}
        </p>
      )}
    </>
  );
}
