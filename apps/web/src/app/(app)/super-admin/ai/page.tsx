"use client";

import { useUrlTab } from "@/lib/hooks/useUrlTab";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Bot, Check, Coins, FlaskConical, GraduationCap, Radio, RotateCcw, Save, Sparkles, Zap } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { PREMIUM_FEATURES, type PremiumFeature } from "@/lib/api/billing";
import { INSTITUTION_FEATURES, PAID, toBody, toForm, usageByTier, usageRows, type AiSettingsForm as Form, type TierCfg } from "@/lib/api/aiSettings";
import { AREA } from "@/lib/areas";
import { aiLevelName } from "@/lib/planText";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { MoreOptions, PlanPill, rich, SectionTitle, slot, tierArea } from "../_parts";

export default function AiPricingPage() {
  const { t } = useI18n();
  const [tab, setTab] = useUrlTab<"settings" | "usage">("settings", ["settings", "usage"]);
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
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const q = useApi<unknown>(E.aiAdmin.settings);
  const [form, setForm] = useState<Form | null>(null);
  // What is on the server: the save bar compares with it to say whether anything is unsaved.
  const [base, setBase] = useState("");
  useEffect(() => {
    if (q.data && !form) {
      const first = toForm(q.data);
      setForm(first);
      setBase(JSON.stringify(first));
    }
  }, [q.data, form]);
  const save = useMutation((f: Form) => api.put<unknown>(E.aiAdmin.settings, toBody(f)), {
    onSuccess: (r) => {
      toast.success(t("ai.admin.saved"));
      const next = r?.data ? toForm(r.data) : form;
      if (next) {
        setForm(next);
        setBase(JSON.stringify(next));
      }
      invalidate(E.aiAdmin.settings, E.billing.plans, E.billing.entitlements);
    },
  });

  if (q.initialLoading || (!form && !q.error))
    return (
      <div className="space-y-5">
        <Skeleton className="h-24" />
        <div className="grid gap-4 xl:grid-cols-3">
          <Skeleton className="h-80" />
          <Skeleton className="h-80" />
          <Skeleton className="h-80" />
        </div>
      </div>
    );
  if (!form) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;

  // Brand names stay as they are; the two generic entries get the user's language.
  const providerName = (p: { id: string; label: string }) => (p.id === "MOCK" ? t("ai.admin.providerMock") : p.id === "CUSTOM" ? t("ai.admin.providerCustom") : p.label);
  const providerOptions = form.providers.map((p) => ({ value: p.id, label: providerName(p) }));
  const nameOf = (id: string) => {
    const p = form.providers.find((x) => x.id === id);
    return p ? providerName(p) : id;
  };
  const set = (fn: (f: Form) => Form) => setForm((f) => (f ? fn(structuredClone(f)) : f));
  const fe = save.fieldErrors;
  const soft = Number(form.student.dailySoftLimit);
  const cap = Number(form.student.dailyHardCap);
  const hardCapTooLow = form.student.dailySoftLimit.trim() !== "" && form.student.dailyHardCap.trim() !== "" && Number.isFinite(soft) && Number.isFinite(cap) && cap < soft;
  const toggle = (list: PremiumFeature[], feat: PremiumFeature, on: boolean) => (on ? Array.from(new Set([...list, feat])) : list.filter((x) => x !== feat));
  const dirty = base !== "" && JSON.stringify(form) !== base;
  const setStudent = (patch: Partial<Form["student"]>) => set((f) => ({ ...f, student: { ...f.student, ...patch } }));
  const mono = "font-mono text-sm";

  return (
    <form
      noValidate
      className="space-y-8"
      onSubmit={(e) => {
        e.preventDefault();
        if (hardCapTooLow) {
          document.querySelector<HTMLElement>("[data-testid=student-hard-cap]")?.focus();
          return;
        }
        void save.run(form);
      }}
    >
      <div className="space-y-3">
        <FreeBanner />
        {form.mode && (
          <p className={cn("flex items-center gap-2.5 rounded-2xl border px-4 py-2.5 text-sm font-medium", form.mode === "live" ? "border-success/30 bg-success/[.07] text-[hsl(var(--success-ink))]" : "border-info/30 bg-info/[.07] text-[hsl(var(--info-ink))]")} data-testid="ai-mode">
            {form.mode === "live" ? <Radio className="h-4 w-4 shrink-0" aria-hidden /> : <FlaskConical className="h-4 w-4 shrink-0" aria-hidden />}
            {form.mode === "live" ? t("ai.admin.modeLive") : t("ai.admin.modeMock")}
          </p>
        )}
        <FormError message={save.error && !Object.keys(fe).length ? save.error.message : save.error ? Object.values(fe)[0] : undefined} />
      </div>

      <section aria-labelledby="ai-plans">
        <SectionTitle
          id="ai-plans"
          className="mb-1"
          action={
            <Link href="/super-admin/subscriptions" className="text-sm font-medium text-primary hover:underline">
              {t("ai.admin.pricesNote")}
            </Link>
          }
        >
          {t("platform.aiPage.plansTitle")}
        </SectionTitle>
        <p className="mb-4 text-sm text-muted-foreground">{t("platform.aiPage.plansHint")}</p>
        <div className="grid gap-4 xl:grid-cols-3">
          {PAID.map((tier) => {
            const c = form.tiers[tier];
            const a = tierArea(tier);
            const upd = (patch: Partial<TierCfg>) => set((f) => ({ ...f, tiers: { ...f.tiers, [tier]: { ...f.tiers[tier], ...patch } } }));
            const off = form.providersEnabled[c.provider] === false;
            return (
              <fieldset key={tier} className="surface min-w-0 overflow-hidden" data-testid={`tier-${tier}`}>
                <legend className="sr-only">{tx(`enums.plan.${tier}`)}</legend>
                <div className={cn("border-b px-5 pb-4 pt-5", AREA[a].wash)}>
                  <span aria-hidden className={cn("mb-3 block h-1 w-10 rounded-full", AREA[a].bar)} />
                  <PlanPill tier={tier} />
                  <p className="mt-2.5 font-display text-xl font-semibold leading-tight" dir="auto">
                    {aiLevelName(c.label, locale) || tx(`enums.plan.${tier}`)}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">{rich(t("platform.aiPage.planSays", { n: slot("n") }), { n: <strong className="font-semibold text-foreground ltr-nums">{f.number(c.monthlyRequests)}</strong> })}</p>
                </div>
                <div className="space-y-4 p-5">
                  <Field label={t("ai.admin.modelLabel")}>
                    <Input value={c.label} maxLength={60} onChange={(e) => upd({ label: e.target.value })} />
                  </Field>
                  <Field label={t("platform.aiPage.answersMonth")} hint={t("platform.aiPage.answersHint")}>
                    <Input type="number" inputMode="numeric" min={0} value={c.monthlyRequests} onChange={(e) => upd({ monthlyRequests: e.target.value })} />
                  </Field>
                  <div>
                    <p className="mb-2 text-sm font-medium">{t("ai.admin.tierFeatures")}</p>
                    <div className="space-y-1.5">
                      {INSTITUTION_FEATURES.map((feat) => {
                        const on = c.features.includes(feat);
                        return (
                          <label key={feat} className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-sm font-medium transition", on ? "border-primary/40 bg-primary/[.05]" : "text-muted-foreground hover:border-primary/30")}>
                            <Checkbox checked={on} onChange={(e) => upd({ features: toggle(c.features, feat, e.target.checked) })} />
                            {t(`ai.billing.feature.${feat}`)}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                  {off && (
                    <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-[13px] font-medium text-[hsl(var(--destructive-ink))]">
                      {t("ai.admin.providerOff")}
                    </p>
                  )}
                  <MoreOptions keepMounted label={t("platform.aiPage.engine", { name: nameOf(c.provider) })} forceOpen={Boolean(Object.keys(fe).find((k) => k.startsWith(`tiers.${tier}.`)))}>
                    <div className="space-y-3 rounded-2xl bg-muted/40 p-3.5">
                      <p className="text-[13px] leading-snug text-muted-foreground">{t("platform.aiPage.engineHint")}</p>
                      <Field label={t("ai.admin.provider")}>
                        <Select value={c.provider} onChange={(e) => upd({ provider: e.target.value })} options={providerOptions} />
                      </Field>
                      <Field label={t("ai.admin.model")}>
                        <Input value={c.model} onChange={(e) => upd({ model: e.target.value })} className={mono} dir="ltr" />
                      </Field>
                      <FormGrid>
                        <Field label={t("ai.admin.costIn")}>
                          <Input type="number" min={0} step="0.01" value={c.inputUsdPerMTok} onChange={(e) => upd({ inputUsdPerMTok: e.target.value })} />
                        </Field>
                        <Field label={t("ai.admin.costOut")}>
                          <Input type="number" min={0} step="0.01" value={c.outputUsdPerMTok} onChange={(e) => upd({ outputUsdPerMTok: e.target.value })} />
                        </Field>
                      </FormGrid>
                    </div>
                  </MoreOptions>
                </div>
              </fieldset>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="ai-student" className="surface overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b bg-area-violet/[.06] p-5 sm:px-6">
          <div className="flex min-w-0 items-start gap-3.5">
            <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] bg-area-violet/[.14] text-area-violet">
              <GraduationCap className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 id="ai-student" className="font-display text-[17px] font-semibold">
                {t("ai.admin.studentPlan")}
              </h2>
              <p className="mt-0.5 max-w-xl text-sm text-muted-foreground">{t("platform.aiPage.studentHint")}</p>
            </div>
          </div>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
            <Switch checked={form.student.enabled} onCheckedChange={(v) => setStudent({ enabled: v })} aria-label={t("ai.admin.studentEnabled")} />
            {t("ai.admin.studentEnabled")}
          </label>
        </div>
        <div className="space-y-5 p-5 sm:p-6">
          <p className="flex items-start gap-2.5 text-[15px]" data-testid="student-says">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-area-violet" aria-hidden />
            <span>
              {form.student.enabled
                ? rich(t("platform.aiPage.studentSays", { price: slot("price"), n: slot("n") }), {
                    price: <strong className="font-semibold">{f.money(form.student.priceMonthly)}</strong>,
                    n: <strong className="font-semibold ltr-nums">{f.number(form.student.dailySoftLimit)}</strong>,
                  })
                : t("platform.aiPage.studentOff")}
            </span>
          </p>
          <FormGrid>
            <Field label={t("ai.admin.studentPrice")}>
              <Input type="number" inputMode="numeric" min={0} value={form.student.priceMonthly} onChange={(e) => setStudent({ priceMonthly: e.target.value })} />
            </Field>
            <Field label={t("ai.admin.studentDailyLimit")} hint={t("ai.admin.studentDailyHint")}>
              <Input type="number" inputMode="numeric" min={1} max={10000} data-testid="student-daily-limit" value={form.student.dailySoftLimit} onChange={(e) => setStudent({ dailySoftLimit: e.target.value })} />
            </Field>
          </FormGrid>
          <MoreOptions keepMounted label={t("platform.aiPage.studentAdvanced")} forceOpen={hardCapTooLow || Boolean(Object.keys(fe).find((k) => k.startsWith("student.")))} testId="student-advanced">
            <FormGrid cols={3} className="rounded-2xl bg-muted/40 p-4">
              <Field label={t("ai.admin.studentHardCap")} error={hardCapTooLow ? t("ai.admin.hardCapTooLow") : fe["student.dailyHardCap"]}>
                <Input type="number" inputMode="numeric" min={1} max={100000} data-testid="student-hard-cap" value={form.student.dailyHardCap} onChange={(e) => setStudent({ dailyHardCap: e.target.value })} />
              </Field>
              <Field label={t("ai.admin.provider")}>
                <Select value={form.student.provider} onChange={(e) => setStudent({ provider: e.target.value })} options={providerOptions} />
              </Field>
              <Field label={t("ai.admin.model")}>
                <Input value={form.student.model} dir="ltr" className={mono} onChange={(e) => setStudent({ model: e.target.value })} />
              </Field>
              <Field label={t("ai.admin.modelLabel")}>
                <Input value={form.student.label} maxLength={60} onChange={(e) => setStudent({ label: e.target.value })} />
              </Field>
              <Field label={t("ai.admin.fallbackModel")} hint={t("ai.admin.fallbackHint")}>
                <Select value={form.student.fallbackProvider} data-testid="student-fallback-provider" onChange={(e) => setStudent({ fallbackProvider: e.target.value })} options={providerOptions} />
              </Field>
              <Field label={t("ai.admin.model")}>
                <Input value={form.student.fallbackModel} dir="ltr" className={mono} data-testid="student-fallback-model" onChange={(e) => setStudent({ fallbackModel: e.target.value })} />
              </Field>
            </FormGrid>
          </MoreOptions>
        </div>
      </section>

      <section aria-labelledby="ai-paid" className="surface p-5 sm:p-6">
        <h2 id="ai-paid" className="font-display text-[17px] font-semibold">
          {t("platform.aiPage.paidTitle")}
        </h2>
        <p className="mb-4 mt-0.5 text-sm text-muted-foreground">{t("ai.admin.premiumHint")}</p>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {PREMIUM_FEATURES.map((feat) => {
            const on = form.premiumFeatures.includes(feat);
            return (
              <label key={feat} className={cn("flex min-h-[52px] cursor-pointer items-center gap-3 rounded-2xl border px-4 py-3 text-sm font-medium transition", on ? "border-primary/40 bg-primary/[.05]" : "hover:border-primary/30")}>
                <Checkbox checked={on} onChange={(e) => set((f) => ({ ...f, premiumFeatures: toggle(f.premiumFeatures, feat, e.target.checked) }))} />
                <span className="min-w-0 flex-1">{t(`ai.billing.feature.${feat}`)}</span>
                <Badge tone={on ? "warning" : "success"}>{on ? t("platform.aiPage.paid") : t("platform.aiPage.free")}</Badge>
              </label>
            );
          })}
        </div>
        <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-2xl bg-muted/40 p-4">
          <Switch className="mt-0.5" checked={form.teacherAiEnabled} onCheckedChange={(v) => set((f) => ({ ...f, teacherAiEnabled: v }))} aria-label={t("ai.admin.teacherAiEnabled")} />
          <span>
            <span className="block text-sm font-semibold">{t("ai.admin.teacherAiEnabled")}</span>
            <span className="block text-[13px] text-muted-foreground">{t("platform.aiPage.teacherAiHint")}</span>
          </span>
        </label>
      </section>

      <MoreOptions keepMounted label={t("platform.aiPage.advancedTitle")} testId="ai-advanced" forceOpen={Boolean(fe.maxOutputTokens || fe.usdToPkr)}>
        <div className="space-y-5">
          <p className="text-sm text-muted-foreground">{t("platform.aiPage.advancedHint")}</p>
          <section className="surface p-5 sm:p-6" aria-labelledby="ai-prov">
            <h2 id="ai-prov" className="flex items-center gap-2 font-display text-[17px] font-semibold">
              <Zap className="h-4 w-4 text-area-violet" aria-hidden /> {t("ai.admin.providers")}
            </h2>
            <p className="mb-4 mt-0.5 text-sm text-muted-foreground">{t("ai.admin.providersHint")}</p>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {form.providers.map((p) => (
                <label key={p.id} className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border p-3.5 text-sm" data-testid={`provider-${p.id}`}>
                  <span className="min-w-0">
                    <span className="block font-semibold" dir="auto">
                      {providerName(p)}
                    </span>
                    <span className={cn("mt-0.5 flex items-center gap-1.5 text-xs", p.open ? "text-[hsl(var(--destructive-ink))]" : p.configured ? "text-[hsl(var(--success-ink))]" : "text-muted-foreground")}>
                      <span aria-hidden className={cn("h-1.5 w-1.5 shrink-0 rounded-full", p.open ? "bg-destructive" : p.configured ? "bg-success" : "bg-muted-foreground/50")} />
                      {p.open ? t("ai.admin.paused") : p.configured ? t("ai.admin.keyReady") : t("ai.admin.keyMissing")}
                    </span>
                  </span>
                  <Switch checked={form.providersEnabled[p.id] ?? false} onCheckedChange={(v) => set((f) => ({ ...f, providersEnabled: { ...f.providersEnabled, [p.id]: v } }))} aria-label={providerName(p)} />
                </label>
              ))}
            </div>
          </section>
          <section className="surface p-5 sm:p-6" aria-labelledby="ai-limits">
            <h2 id="ai-limits" className="mb-4 flex items-center gap-2 font-display text-[17px] font-semibold">
              <Coins className="h-4 w-4 text-area-marigold" aria-hidden /> {t("ai.admin.advanced")}
            </h2>
            <FormGrid>
              <Field label={t("ai.admin.maxOutputTokens")} error={fe.maxOutputTokens}>
                <Input type="number" min={200} max={8000} value={form.maxOutputTokens} onChange={(e) => set((f) => ({ ...f, maxOutputTokens: e.target.value }))} />
              </Field>
              <Field label={t("ai.admin.usdToPkr")} error={fe.usdToPkr}>
                <Input type="number" min={1} value={form.usdToPkr} onChange={(e) => set((f) => ({ ...f, usdToPkr: e.target.value }))} />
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
          </section>
        </div>
      </MoreOptions>

      <div data-toast-avoid data-testid="ai-save-bar" className={cn("sticky bottom-16 z-20 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border bg-card/95 p-2.5 ps-4 shadow-lift backdrop-blur transition-colors lg:bottom-3", dirty && "border-area-marigold/50")}>
        <p className={cn("flex min-w-0 items-center gap-2 text-sm font-medium", hardCapTooLow ? "text-destructive" : dirty ? "text-[hsl(var(--warning-ink))]" : "text-muted-foreground")} aria-live="polite">
          {hardCapTooLow ? null : dirty ? <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-warning" /> : <Check className="h-4 w-4 shrink-0 text-success" aria-hidden />}
          {hardCapTooLow ? t("platform.aiPage.fixFirst") : dirty ? t("platform.aiPage.unsaved") : t("platform.aiPage.allSaved")}
        </p>
        <div className="ms-auto flex items-center gap-2">
          {dirty && (
            <Button type="button" variant="ghost" onClick={() => setForm(JSON.parse(base) as Form)}>
              <RotateCcw /> {t("platform.aiPage.undo")}
            </Button>
          )}
          <Button type="submit" size="lg" loading={save.pending}>
            <Save /> {t("common.save")}
          </Button>
        </div>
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
      {!q.initialLoading && totals && (
        <p className="surface flex items-start gap-3 p-4 text-[15px] leading-relaxed sm:p-5" data-testid="ai-usage-says">
          <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-area-violet/[.12] text-area-violet">
            <Sparkles className="h-[18px] w-[18px]" />
          </span>
          <span className="pt-1">
            {pickNum(totals, "requests") > 0
              ? rich(t("platform.aiPage.usageSays", { n: slot("n", pickNum(totals, "requests")), schools: slot("schools", pickNum(totals, "schools")), cost: slot("cost") }), {
                  n: <strong className="font-semibold ltr-nums">{f.number(pickNum(totals, "requests"))}</strong>,
                  schools: <strong className="font-semibold ltr-nums">{f.number(pickNum(totals, "schools"))}</strong>,
                  cost: <strong className="font-semibold">{f.money(pickNum(totals, "costPkr"))}</strong>,
                })
              : t("platform.aiPage.usageNone")}
          </span>
        </p>
      )}
      <StatGrid cols={3}>
        <StatCard
          area="violet"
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
          area="marigold"
          icon={<Coins />}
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
          area="pine"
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
            cell: (r) => <PlanPill tier={r.tier}>{tx(`enums.plan.${r.tier}`, r.tier)}</PlanPill>,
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
