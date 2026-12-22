"use client";

import { useEffect, useState } from "react";
import { Plus, Settings, Trash2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import type { Rec } from "@/lib/api/types";
import { useI18n, type TKey } from "@/lib/i18n/I18nProvider";
import { currentAcademicYear } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { ErrorState, Spinner } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";

const KNOWN: { key: string; label: TKey; type: string; def: string }[] = [
  { key: "academic.currentYear", label: "school.settings.academicYear", type: "text", def: currentAcademicYear() },
  { key: "school.startTime", label: "school.settings.startTime", type: "time", def: "08:00" },
  { key: "school.endTime", label: "school.settings.endTime", type: "time", def: "13:30" },
  { key: "attendance.lateAfterMinutes", label: "school.settings.lateAfter", type: "number", def: "10" },
  { key: "attendance.absentAlertDays", label: "school.settings.absentAlertDays", type: "number", def: "3" },
  { key: "fee.reminderDaysBefore", label: "school.settings.feeReminderDays", type: "number", def: "3" },
];

export default function SchoolSettings() {
  const { t } = useI18n();
  const toast = useToast();
  const q = useApi<Rec>(E.schoolAdmin.settings);
  const [values, setValues] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<{ key: string; value: string }[]>([]);

  useEffect(() => {
    if (!q.data) return;
    const v: Record<string, string> = {};
    const others: { key: string; value: string }[] = [];
    for (const [k, raw] of Object.entries(q.data)) {
      const val = String((raw as Rec)?.value ?? raw ?? "");
      if (KNOWN.some((x) => x.key === k)) v[k] = val;
      else others.push({ key: k, value: val });
    }
    setValues(v);
    setExtra(others);
  }, [q.data]);

  const m = useMutation(
    () => {
      const settings: Record<string, string> = {};
      for (const k of KNOWN) settings[k.key] = values[k.key] ?? k.def;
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
    <div className="page-container max-w-4xl">
      <PageHeader icon={<Settings />} title={t("school.settings.title")} description={t("school.settings.subtitle")} />
      {q.initialLoading ? (
        <Spinner />
      ) : q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      ) : (
        <div className="space-y-6">
          <Panel title={t("school.settings.title")}>
            <FormError message={m.error?.message} />
            <FormGrid>
              {KNOWN.map((k) => (
                <Field key={k.key} label={t(k.label)}>
                  <Input type={k.type} value={values[k.key] ?? k.def} onChange={(e) => setValues((p) => ({ ...p, [k.key]: e.target.value }))} />
                </Field>
              ))}
            </FormGrid>
          </Panel>
          <Panel
            title={t("school.settings.otherSettings")}
            action={
              <Button size="sm" variant="outline" onClick={() => setExtra((p) => [...p, { key: "", value: "" }])}>
                <Plus /> {t("school.settings.addSetting")}
              </Button>
            }
          >
            <div className="space-y-2">
              {extra.map((e, i) => (
                <div key={i} className="flex gap-2">
                  <Input aria-label={t("school.settings.key")} placeholder={t("school.settings.key")} value={e.key} onChange={(ev) => setExtra((p) => p.map((x, j) => (j === i ? { ...x, key: ev.target.value } : x)))} className="ltr-nums" />
                  <Input aria-label={t("school.settings.value")} placeholder={t("school.settings.value")} value={e.value} onChange={(ev) => setExtra((p) => p.map((x, j) => (j === i ? { ...x, value: ev.target.value } : x)))} />
                  <Button size="icon" variant="ghost" aria-label={t("common.delete")} onClick={() => setExtra((p) => p.filter((_, j) => j !== i))}>
                    <Trash2 />
                  </Button>
                </div>
              ))}
            </div>
          </Panel>
          <Button size="lg" loading={m.pending} onClick={() => void m.run()}>
            {t("common.saveChanges")}
          </Button>
        </div>
      )}
    </div>
  );
}
