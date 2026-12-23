"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Bot, Save } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { PREMIUM_FEATURES, type PremiumFeature } from "@/lib/api/billing";
import {
  INSTITUTION_FEATURES,
  PAID,
  toBody,
  toForm,
  usageByTier,
  usageRows,
  type AiSettingsForm as Form,
  type TierCfg,
} from "@/lib/api/aiSettings";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { DataTable } from "@/components/ui/data-table";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { ErrorState } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toaster";
import { FreeBanner } from "@/components/feature/ai/PlanBilling";

export default function AiPricingPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"settings" | "usage">("settings");
  return (
    <div className="page-container">
      <PageHeader icon={<Bot />} title={t("ai.admin.title")} description={t("ai.admin.subtitle")} />
      <Tabs
        className="mb-5"
        label={t("ai.admin.title")}
        value={tab}
        onChange={setTab}
        items={[
          { value: "settings", label: t("ai.admin.settingsTab") },
          { value: "usage", label: t("ai.admin.usageTab") },
        ]}
      />
      {tab === "settings" ? <Settings /> : <Usage />}
    </div>
  );
}

function Settings() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const q = useApi<unknown>(E.aiAdmin.settings);
  const [form, setForm] = useState<Form | null>(null);
  useEffect(() => {
    if (q.data && !form) setForm(toForm(q.data));
  }, [q.data, form]);
  const save = useMutation((f: Form) => api.put<unknown>(E.aiAdmin.settings, toBody(f)), {
    onSuccess: (r) => {
      toast.success(t("ai.admin.saved"));
      if (r?.data) setForm(toForm(r.data));
      invalidate(E.aiAdmin.settings, E.billing.plans, E.billing.entitlements);
    },
  });

  if (q.initialLoading || (!form && !q.error)) return <Skeleton className="h-96" />;
  if (!form) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;

  // Brand names stay as they are; the two generic entries get the user's language.
  const providerName = (p: { id: string; label: string }) =>
    p.id === "MOCK" ? t("ai.admin.providerMock") : p.id === "CUSTOM" ? t("ai.admin.providerCustom") : p.label;
  const providerOptions = form.providers.map((p) => ({ value: p.id, label: providerName(p) }));
  const set = (fn: (f: Form) => Form) => setForm((f) => (f ? fn(structuredClone(f)) : f));
  const fe = save.fieldErrors;
  const soft = Number(form.student.dailySoftLimit);
  const cap = Number(form.student.dailyHardCap);
  const hardCapTooLow =
    form.student.dailySoftLimit.trim() !== "" &&
    form.student.dailyHardCap.trim() !== "" &&
    Number.isFinite(soft) &&
    Number.isFinite(cap) &&
    cap < soft;
  const toggle = (list: PremiumFeature[], feat: PremiumFeature, on: boolean) =>
    on ? Array.from(new Set([...list, feat])) : list.filter((x) => x !== feat);

  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (hardCapTooLow) return;
        void save.run(form);
      }}
    >
      <FreeBanner />
      <FormError
        message={
          save.error && !Object.keys(fe).length
            ? save.error.message
            : save.error
              ? Object.values(fe)[0]
              : undefined
        }
      />

      <Panel title={t("ai.admin.premiumFeatures")} description={t("ai.admin.premiumHint")}>
        <div className="grid gap-2 sm:grid-cols-2">
          {PREMIUM_FEATURES.map((feat) => (
            <label
              key={feat}
              className="flex items-center gap-3 rounded-lg border p-3 text-sm font-medium"
            >
              <Checkbox
                checked={form.premiumFeatures.includes(feat)}
                onChange={(e) =>
                  set((f) => ({
                    ...f,
                    premiumFeatures: toggle(f.premiumFeatures, feat, e.target.checked),
                  }))
                }
              />
              {t(`ai.billing.feature.${feat}`)}
            </label>
          ))}
        </div>
        <label className="mt-3 flex items-center gap-3 text-sm font-medium">
          <Switch
            checked={form.teacherAiEnabled}
            onCheckedChange={(v) => set((f) => ({ ...f, teacherAiEnabled: v }))}
            aria-label={t("ai.admin.teacherAiEnabled")}
          />
          {t("ai.admin.teacherAiEnabled")}
        </label>
      </Panel>

      <Panel
        title={t("ai.admin.providers")}
        description={t("ai.admin.providersHint")}
        action={
          form.mode ? (
            <Badge tone={form.mode === "live" ? "success" : "info"} className="max-w-[11rem] whitespace-normal text-start sm:max-w-none">
              {form.mode === "live" ? t("ai.admin.modeLive") : t("ai.admin.modeMock")}
            </Badge>
          ) : undefined
        }
      >
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {form.providers.map((p) => (
            <label
              key={p.id}
              className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"
              data-testid={`provider-${p.id}`}
            >
              <span className="min-w-0">
                <span className="block font-medium" dir="auto">{providerName(p)}</span>
                <span
                  className={cn(
                    "block text-xs",
                    p.open
                      ? "text-destructive"
                      : p.configured
                        ? "text-success"
                        : "text-muted-foreground"
                  )}
                >
                  {p.open
                    ? t("ai.admin.paused")
                    : p.configured
                      ? t("ai.admin.keyReady")
                      : t("ai.admin.keyMissing")}
                </span>
              </span>
              <Switch
                checked={form.providersEnabled[p.id] ?? false}
                onCheckedChange={(v) =>
                  set((f) => ({ ...f, providersEnabled: { ...f.providersEnabled, [p.id]: v } }))
                }
                aria-label={providerName(p)}
              />
            </label>
          ))}
        </div>
      </Panel>

      <Panel
        title={t("ai.admin.tierModels")}
        description={
          <Link href="/super-admin/subscriptions" className="text-primary hover:underline">
            {t("ai.admin.pricesNote")}
          </Link>
        }
      >
        <div className="grid gap-4 xl:grid-cols-3">
          {PAID.map((tier) => {
            const c = form.tiers[tier];
            const upd = (patch: Partial<TierCfg>) =>
              set((f) => ({ ...f, tiers: { ...f.tiers, [tier]: { ...f.tiers[tier], ...patch } } }));
            return (
              <fieldset
                key={tier}
                className="space-y-3 rounded-xl border p-4"
                data-testid={`tier-${tier}`}
              >
                <legend className="px-1">
                  <Badge tone="primary">{tx(`enums.plan.${tier}`)}</Badge>
                </legend>
                <Field label={t("ai.admin.provider")}>
                  <Select
                    value={c.provider}
                    onChange={(e) => upd({ provider: e.target.value })}
                    options={providerOptions}
                  />
                </Field>
                {form.providersEnabled[c.provider] === false && (
                  <p className="text-xs font-medium text-destructive">
                    {t("ai.admin.providerOff")}
                  </p>
                )}
                <Field label={t("ai.admin.model")}>
                  <Input
                    value={c.model}
                    onChange={(e) => upd({ model: e.target.value })}
                    className="font-mono text-sm"
                    dir="ltr"
                  />
                </Field>
                <Field label={t("ai.admin.modelLabel")}>
                  <Input
                    value={c.label}
                    maxLength={60}
                    onChange={(e) => upd({ label: e.target.value })}
                  />
                </Field>
                <Field label={t("ai.admin.monthlyRequests")}>
                  <Input
                    type="number"
                    min={0}
                    value={c.monthlyRequests}
                    onChange={(e) => upd({ monthlyRequests: e.target.value })}
                  />
                </Field>
                <FormGrid>
                  <Field label={t("ai.admin.costIn")}>
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      value={c.inputUsdPerMTok}
                      onChange={(e) => upd({ inputUsdPerMTok: e.target.value })}
                    />
                  </Field>
                  <Field label={t("ai.admin.costOut")}>
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      value={c.outputUsdPerMTok}
                      onChange={(e) => upd({ outputUsdPerMTok: e.target.value })}
                    />
                  </Field>
                </FormGrid>
                <div>
                  <p className="mb-1.5 text-sm font-medium">{t("ai.admin.tierFeatures")}</p>
                  {INSTITUTION_FEATURES.map((feat) => (
                    <label key={feat} className="flex items-center gap-2 py-1 text-sm">
                      <Checkbox
                        checked={c.features.includes(feat)}
                        onChange={(e) =>
                          upd({ features: toggle(c.features, feat, e.target.checked) })
                        }
                      />
                      {t(`ai.billing.feature.${feat}`)}
                    </label>
                  ))}
                </div>
              </fieldset>
            );
          })}
        </div>
      </Panel>

      <Panel title={t("ai.admin.studentPlan")}>
        <label className="mb-4 flex items-center gap-3 text-sm font-medium">
          <Switch
            checked={form.student.enabled}
            onCheckedChange={(v) => set((f) => ({ ...f, student: { ...f.student, enabled: v } }))}
            aria-label={t("ai.admin.studentEnabled")}
          />
          {t("ai.admin.studentEnabled")}
        </label>
        <FormGrid cols={3}>
          <Field label={t("ai.admin.studentPrice")}>
            <Input
              type="number"
              min={0}
              value={form.student.priceMonthly}
              onChange={(e) =>
                set((f) => ({ ...f, student: { ...f.student, priceMonthly: e.target.value } }))
              }
            />
          </Field>
          <Field label={t("ai.admin.studentDailyLimit")} hint={t("ai.admin.studentDailyHint")}>
            <Input
              type="number"
              min={1}
              max={10000}
              data-testid="student-daily-limit"
              value={form.student.dailySoftLimit}
              onChange={(e) =>
                set((f) => ({ ...f, student: { ...f.student, dailySoftLimit: e.target.value } }))
              }
            />
          </Field>
          <Field
            label={t("ai.admin.studentHardCap")}
            error={hardCapTooLow ? t("ai.admin.hardCapTooLow") : fe["student.dailyHardCap"]}
          >
            <Input
              type="number"
              min={1}
              max={100000}
              data-testid="student-hard-cap"
              value={form.student.dailyHardCap}
              onChange={(e) =>
                set((f) => ({ ...f, student: { ...f.student, dailyHardCap: e.target.value } }))
              }
            />
          </Field>
          <Field label={t("ai.admin.provider")}>
            <Select
              value={form.student.provider}
              onChange={(e) =>
                set((f) => ({ ...f, student: { ...f.student, provider: e.target.value } }))
              }
              options={providerOptions}
            />
          </Field>
          <Field label={t("ai.admin.model")}>
            <Input
              value={form.student.model}
              dir="ltr"
              className="font-mono text-sm"
              onChange={(e) =>
                set((f) => ({ ...f, student: { ...f.student, model: e.target.value } }))
              }
            />
          </Field>
          <Field label={t("ai.admin.modelLabel")}>
            <Input
              value={form.student.label}
              maxLength={60}
              onChange={(e) =>
                set((f) => ({ ...f, student: { ...f.student, label: e.target.value } }))
              }
            />
          </Field>
          <Field label={t("ai.admin.fallbackModel")} hint={t("ai.admin.fallbackHint")}>
            <Select
              value={form.student.fallbackProvider}
              data-testid="student-fallback-provider"
              onChange={(e) =>
                set((f) => ({ ...f, student: { ...f.student, fallbackProvider: e.target.value } }))
              }
              options={providerOptions}
            />
          </Field>
          <Field label={t("ai.admin.model")}>
            <Input
              value={form.student.fallbackModel}
              dir="ltr"
              className="font-mono text-sm"
              data-testid="student-fallback-model"
              onChange={(e) =>
                set((f) => ({ ...f, student: { ...f.student, fallbackModel: e.target.value } }))
              }
            />
          </Field>
        </FormGrid>
      </Panel>

      <Panel title={t("ai.admin.advanced")}>
        <FormGrid>
          <Field label={t("ai.admin.maxOutputTokens")}>
            <Input
              type="number"
              min={200}
              max={8000}
              value={form.maxOutputTokens}
              onChange={(e) => set((f) => ({ ...f, maxOutputTokens: e.target.value }))}
            />
          </Field>
          <Field label={t("ai.admin.usdToPkr")}>
            <Input
              type="number"
              min={1}
              value={form.usdToPkr}
              onChange={(e) => set((f) => ({ ...f, usdToPkr: e.target.value }))}
            />
          </Field>
        </FormGrid>
        {form.perUserPerMinute && (
          <p className="mt-3 text-sm text-muted-foreground">
            {t("ai.admin.readOnlyLimits", {
              perMinute: form.perUserPerMinute,
              students: f.number(form.limits.maxStudents),
              teachers: f.number(form.limits.maxTeachers),
            })}
          </p>
        )}
      </Panel>

      <div data-toast-avoid className="sticky bottom-16 z-20 -mx-1 flex justify-end rounded-xl border bg-card/95 p-2 shadow-lift backdrop-blur lg:bottom-3">
        <Button type="submit" size="lg" loading={save.pending}>
          <Save /> {t("common.save")}
        </Button>
      </div>
    </form>
  );
}

function Usage() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const [month, setMonth] = useState("");
  const [page, setPage] = useState(1);
  const q = useApi<unknown>(E.aiAdmin.usage, { month: month || undefined, page, limit: 50 });
  const rows = useMemo(() => usageRows(q.data), [q.data]);
  const tiers = useMemo(() => usageByTier(q.data), [q.data]);
  const totals = ((q.data ?? {}) as Rec).totals as Rec | undefined;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t("ai.admin.month")} className="w-48">
          <Input
            type="month"
            value={month}
            onChange={(e) => {
              setMonth(e.target.value);
              setPage(1);
            }}
          />
        </Field>
        {totals && pickNum(totals, "activeStudentPlans") > 0 && (
          <Badge tone="primary" className="mb-2">
            {t("ai.admin.activeStudentPlans", {
              n: f.number(pickNum(totals, "activeStudentPlans")),
            })}
          </Badge>
        )}
      </div>
      <StatGrid cols={3}>
        <StatCard
          label={t("ai.admin.totalRequests")}
          value={f.number(pickNum(totals, "requests"))}
          hint={t("ai.admin.schoolsN", { n: f.number(pickNum(totals, "schools")) })}
          icon={<Bot />}
          loading={q.initialLoading}
        />
        <StatCard
          label={t("ai.admin.totalCost")}
          value={f.money(pickNum(totals, "costPkr"))}
          hint={`$${pickNum(totals, "costUsd").toFixed(2)}`}
          tone="amber"
          loading={q.initialLoading}
        />
        <StatCard
          label={t("ai.admin.byTier")}
          value={
            tiers.length
              ? tiers
                  .map((b) => `${tx(`enums.plan.${b.tier}`)} ${f.number(b.requests)}`)
                  .join(" · ")
              : "—"
          }
          tone="violet"
          loading={q.initialLoading}
        />
      </StatGrid>
      <DataTable
        rows={q.data ? rows : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => r.key}
        empty={t("ai.admin.noUsage")}
        columns={[
          {
            key: "school",
            header: t("ai.admin.school"),
            primary: true,
            cell: (r) => (
              <span className="font-medium">
                {r.name} <span className="text-xs text-muted-foreground ltr-nums">{r.code}</span>
              </span>
            ),
          },
          {
            key: "tier",
            header: t("platform.schools.plan"),
            cell: (r) => <Badge tone="outline">{tx(`enums.plan.${r.tier}`, r.tier)}</Badge>,
          },
          {
            key: "teacher",
            header: t("ai.admin.teacherRequests"),
            align: "end",
            cell: (r) => (
              <span className="ltr-nums">
                {f.number(r.teacherRequests)}
                {r.teacherLimit > 0 && (
                  <span className="text-muted-foreground"> / {f.number(r.teacherLimit)}</span>
                )}
              </span>
            ),
          },
          {
            key: "student",
            header: t("ai.admin.studentRequests"),
            align: "end",
            cell: (r) => (
              <span className="ltr-nums">
                {f.number(r.studentRequests)}
                {r.studentFallbackChecks > 0 && (
                  <span className="block text-xs text-muted-foreground">
                    {t("ai.admin.onFallback", { n: f.number(r.studentFallbackChecks) })}
                  </span>
                )}
              </span>
            ),
          },
          {
            key: "tokens",
            header: t("ai.admin.tokens"),
            align: "end",
            mobileHidden: true,
            cell: (r) => <span className="ltr-nums">{f.number(r.tokens)}</span>,
          },
          {
            key: "cost",
            header: t("ai.admin.cost"),
            align: "end",
            cell: (r) => f.money(r.costPkr),
          },
        ]}
      />
    </div>
  );
}
