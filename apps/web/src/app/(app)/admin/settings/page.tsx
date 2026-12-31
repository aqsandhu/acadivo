"use client";

import { useEffect, useState } from "react";
import { CalendarDays, ChevronDown, Plus, Settings, SlidersHorizontal, Trash2, Wallet } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import type { Rec } from "@/lib/api/types";
import { useI18n, type TKey } from "@/lib/i18n/I18nProvider";
import { currentAcademicYear } from "@/lib/utils";
import type { Area } from "@/lib/areas";
import { AreaIcon } from "@/components/ui/area-icon";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { ChipGroup } from "@/components/ui/chips";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { HolidaysPanel } from "@/components/feature/school/SchoolHolidays";
import { SchoolProfilePanel } from "@/components/feature/school/SchoolProfile";
import { ErrorState, Spinner } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";
import { settingProblems, type SettingProblem } from "@/lib/school-settings-rules";

interface Known {
  key: string;
  label: TKey;
  hint?: TKey;
  type: "text" | "number" | "time";
  def: string;
  min?: number;
  max?: number;
}

/** Setting keys as the API stores them (snake_case, same as the seed). */
const GROUPS: { title: TKey; sub: TKey; area: Area; icon: React.JSX.Element; items: Known[] }[] = [
  {
    title: "school.settings.groupAcademic",
    sub: "school.settings.groupAcademicSub",
    area: "indigo",
    icon: <CalendarDays />,
    items: [
      { key: "academic_year", label: "school.settings.academicYear", type: "text", def: currentAcademicYear() },
      { key: "school_start_time", label: "school.settings.startTime", type: "time", def: "08:00" },
      { key: "school_end_time", label: "school.settings.endTime", type: "time", def: "13:30" },
      { key: "late_after_minutes", label: "school.settings.lateAfter", type: "number", def: "10", min: 0, max: 120 },
      { key: "absent_alert_days", label: "school.settings.absentAlertDays", type: "number", def: "3", min: 1, max: 30 },
      { key: "passing_percentage", label: "school.settings.passingPercentage", hint: "school.settings.passingHint", type: "number", def: "33", min: 0, max: 100 },
    ],
  },
  {
    title: "school.settings.groupFees",
    sub: "school.settings.groupFeesSub",
    area: "marigold",
    icon: <Wallet />,
    items: [
      { key: "fee_due_day", label: "school.settings.feeDueDay", type: "number", def: "10", min: 1, max: 28 },
      { key: "late_fee_per_day", label: "school.settings.lateFeePerDay", type: "number", def: "0", min: 0 },
      { key: "fee_reminder_days_before", label: "school.settings.feeReminderDays", type: "number", def: "3", min: 0, max: 30 },
    ],
  },
];
const KNOWN_KEYS = new Set(["school_days", ...GROUPS.flatMap((g) => g.items.map((i) => i.key))]);
const DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"] as const;
const DAY_INDEX: Record<(typeof DAYS)[number], number> = { MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6, SUN: 0 };

export default function SchoolSettings() {
  const { t, tx } = useI18n();
  const toast = useToast();
  const q = useApi<Rec>(E.schoolAdmin.settings);
  const [values, setValues] = useState<Record<string, string>>({});
  const [days, setDays] = useState<string[]>(["MON", "TUE", "WED", "THU", "FRI"]);
  const [extra, setExtra] = useState<{ key: string; value: string }[]>([]);
  const [problems, setProblems] = useState<SettingProblem[]>([]);

  useEffect(() => {
    if (!q.data) return;
    const v: Record<string, string> = {};
    const others: { key: string; value: string }[] = [];
    for (const [k, raw] of Object.entries(q.data)) {
      const val = String((raw as Rec)?.value ?? raw ?? "");
      if (k === "school_days") setDays(val.split(",").map((d) => d.trim().toUpperCase()).filter(Boolean));
      else if (KNOWN_KEYS.has(k)) v[k] = val;
      else others.push({ key: k, value: val });
    }
    setValues(v);
    setExtra(others);
  }, [q.data]);

  /** Plain words for one field's problem. */
  const problemText = (p?: SettingProblem): string | undefined => {
    if (!p) return undefined;
    if (p.kind === "year") return t("school.settings.errYear");
    if (p.kind === "endBeforeStart") return t("school.settings.errEndBeforeStart");
    if (p.kind === "noDays") return undefined;
    if (p.min !== undefined && p.max !== undefined) return t("school.settings.errBetween", { min: p.min, max: p.max });
    if (p.min !== undefined) return t("school.settings.errAtLeast", { min: p.min });
    return t("school.settings.errNumber");
  };
  const m = useMutation(
    () => {
      const settings: Record<string, string> = {};
      for (const g of GROUPS) for (const k of g.items) settings[k.key] = values[k.key] ?? k.def;
      settings.school_days = DAYS.filter((d) => days.includes(d)).join(",");
      for (const e of extra) if (e.key.trim()) settings[e.key.trim()] = e.value;
      return api.put(E.schoolAdmin.settings, { settings });
    },
    {
      onSuccess: () => {
        toast.success(t("common.savedOk"));
        invalidate(E.schoolAdmin.settings);
      },
    }
  );

  return (
    <div className="page-container [&>*]:max-w-[60rem]">
      <PageHeader icon={<Settings />} title={t("school.settings.title")} description={t("school.settings.subtitle")} />
      <div className="mb-6">
        <SchoolProfilePanel />
      </div>
      {/* Saved on its own (not part of "Save all" below): a holiday is added, changed or removed one at a time. */}
      <div className="mb-6">
        <HolidaysPanel />
      </div>
      {q.initialLoading ? (
        <Spinner />
      ) : q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      ) : (
        <form
          className="space-y-6"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            // Check here first: a start after the end, -5 minutes or 150 % used to be saved as typed.
            const merged: Record<string, string> = {};
            for (const g of GROUPS) for (const k of g.items) merged[k.key] = values[k.key] ?? k.def;
            const found = settingProblems(GROUPS.flatMap((g) => g.items), merged, days);
            setProblems(found);
            if (found.length) return;
            void m.run();
          }}
        >
          <FormError message={m.error?.message ?? (problems.length ? t("school.settings.fixFirst") : undefined)} />
          {GROUPS.map((g) => (
            <Panel
              key={g.title}
              title={
                <span className="flex items-center gap-3">
                  <AreaIcon area={g.area} size={36}>
                    {g.icon}
                  </AreaIcon>
                  {t(g.title)}
                </span>
              }
              description={t(g.sub)}
            >
              {g.title === "school.settings.groupAcademic" && (
                <div className="mb-5 space-y-2">
                  <p className="text-sm font-medium">{t("school.settings.schoolDays")}</p>
                  <ChipGroup label={t("school.settings.schoolDays")} value={days} onChange={setDays} options={DAYS.map((d) => ({ value: d, label: tx(`enums.day.${DAY_INDEX[d]}`) }))} />
                  {problems.some((p) => p.kind === "noDays") && <p role="alert" className="text-sm font-medium text-destructive">{t("school.settings.errNoDays")}</p>}
                </div>
              )}
              <FormGrid>
                {g.items.map((k) => (
                  <Field key={k.key} label={t(k.label)} hint={k.hint ? t(k.hint) : undefined} error={m.fieldErrors[k.key] ?? problemText(problems.find((p) => p.key === k.key))}>
                    <Input type={k.type} min={k.min} max={k.max} inputMode={k.type === "number" ? "numeric" : undefined} value={values[k.key] ?? k.def} onChange={(e) => setValues((p) => ({ ...p, [k.key]: e.target.value }))} className="ltr-nums" />
                  </Field>
                ))}
              </FormGrid>
            </Panel>
          ))}
          <details className="surface group" open={extra.length > 0 || undefined}>
            <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-5 py-3 [&::-webkit-details-marker]:hidden">
              <AreaIcon area="slate" size={36}>
                <SlidersHorizontal />
              </AreaIcon>
              <span className="min-w-0 flex-1">
                <span className="block text-[17px] font-semibold leading-tight">{t("school.settings.otherSettings")}</span>
                <span className="block text-sm text-muted-foreground">{t("school.settings.otherSub")}</span>
              </span>
              <ChevronDown className="h-5 w-5 shrink-0 text-muted-foreground transition group-open:rotate-180" aria-hidden />
            </summary>
            <div className="space-y-3 px-5 pb-5">
              {extra.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("school.settings.noOther")}</p>
              ) : (
                <div className="space-y-2">
                  {extra.map((e, i) => (
                    <div key={i} className="flex gap-2">
                      <Input aria-label={t("school.settings.key")} placeholder={t("school.settings.key")} value={e.key} onChange={(ev) => setExtra((p) => p.map((x, j) => (j === i ? { ...x, key: ev.target.value } : x)))} className="ltr-nums" />
                      <Input aria-label={t("school.settings.value")} placeholder={t("school.settings.value")} value={e.value} onChange={(ev) => setExtra((p) => p.map((x, j) => (j === i ? { ...x, value: ev.target.value } : x)))} />
                      <Button type="button" size="icon" variant="ghost" aria-label={t("common.delete")} onClick={() => setExtra((p) => p.filter((_, j) => j !== i))}>
                        <Trash2 />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              <Button type="button" size="sm" variant="outline" onClick={() => setExtra((p) => [...p, { key: "", value: "" }])}>
                <Plus /> {t("school.settings.addSetting")}
              </Button>
            </div>
          </details>
          <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-10 flex justify-end md:bottom-4">
            <Button type="submit" size="lg" className="w-full shadow-lift sm:w-auto" loading={m.pending}>
              {t("school.settings.saveAll")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
