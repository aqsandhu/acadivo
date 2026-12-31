"use client";

import { Suspense, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Building2, Check, CreditCard, Layers, Pencil, Plus, Sparkles, TimerReset } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { aiLevelName, isNoLimit, planFeatureLines, planName, planText } from "@/lib/planText";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { dirOf, useFormat } from "@/lib/i18n/format";
import { cn, dateInputToISO, isoToDateInput } from "@/lib/utils";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { usePlans } from "@/lib/hooks/billing";
import { AREA } from "@/lib/areas";
import { ChipGroup } from "@/components/ui/chips";
import { useConfirm } from "@/components/ui/confirm";
import { MoreOptions, PlanPill, SchoolMark, TIERS, tierArea } from "../_parts";
import { DateField } from "@/components/ui/date-field";

export default function SubscriptionsPage() {
  return (
    <Suspense>
      <SubscriptionsInner />
    </Suspense>
  );
}

function SubscriptionsInner() {
  const { t } = useI18n();
  const params = useSearchParams();
  const [tab, setTab] = useState<"plans" | "subs">(params?.get("tab") === "subs" ? "subs" : "plans");
  return (
    <div className="page-container">
      <PageHeader icon={<CreditCard />} title={t("platform.plans.title")} description={t("platform.plans.subtitle")} />
      <Tabs
        className="mb-5"
        value={tab}
        onChange={setTab}
        items={[
          { value: "plans", label: t("platform.plans.plansTab"), icon: <Layers /> },
          { value: "subs", label: t("platform.plans.subsTab"), icon: <Building2 /> },
        ]}
      />
      {tab === "plans" ? <Plans /> : <Subscriptions initialExpiring={params?.get("expiring") === "1"} />}
    </div>
  );
}

function Plans() {
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const q = useApi<unknown>(E.superAdmin.plans, { includeInactive: true });
  const plans = asList<Rec>(q.data, "plans");
  // AI model label + monthly AI requests per tier (wave 4, set on the "AI & pricing" page).
  const aiPlans = usePlans().plans;
  const [edit, setEdit] = useState<Rec | null | undefined>(undefined);
  if (q.initialLoading)
    return (
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-80" />
        ))}
      </div>
    );
  if (q.error && !q.data) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted-foreground">{t("platform.plans.plansHint")}</p>
        <Button onClick={() => setEdit(null)}>
          <Plus /> {t("platform.plans.newPlan")}
        </Button>
      </div>
      {plans.length === 0 ? (
        <div className="surface">
          <EmptyState
            title={t("platform.plans.noPlans")}
            action={
              <Button onClick={() => setEdit(null)}>
                <Plus /> {t("platform.plans.newPlan")}
              </Button>
            }
          />
        </div>
      ) : (
        <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {plans.map((p) => {
            const a = tierArea(p.tier);
            const ai = aiPlans?.institution.find((x) => x.tier === p.tier)?.ai;
            const on = pickNum(p, "_count.subscriptions", "schools");
            const free = !(Number(p.priceMonthly) > 0);
            return (
              <article key={String(p.id)} data-testid={`plan-card-${p.tier}`} className={cn("surface relative flex flex-col overflow-hidden", p.isActive === false && "opacity-65")}>
                <span aria-hidden className={cn("h-1.5 w-full", AREA[a].bar)} />
                <div className={cn("p-5 pb-4", AREA[a].wash)}>
                  <div className="flex items-center justify-between gap-2 empty:hidden [&:not(:empty)]:mb-3">
                    <PlanPill tier={p.tier} unlessNamed={planName(p.name, locale)} />
                    {p.isActive === false && <Badge tone="neutral">{t("platform.plans.hidden")}</Badge>}
                  </div>
                  <h3 className="font-display text-xl font-semibold">{planName(p.name, locale)}</h3>
                  <p className="mt-2 flex flex-wrap items-baseline gap-x-1.5">
                    <span className="num-block font-display text-[30px] font-semibold leading-none tracking-tight">{free ? t("platform.schools.freeForever") : f.money(p.priceMonthly)}</span>
                    {!free && <span className="text-sm text-muted-foreground">{t("platform.plans.perMonth")}</span>}
                  </p>
                  <p className="mt-1 min-h-5 text-sm text-muted-foreground">{free ? "" : `${f.money(p.priceYearly)} ${t("platform.plans.perYear")}`}</p>
                </div>
                <div className="flex flex-1 flex-col p-5 pt-4">
                  {ai?.modelLabel ? (
                    <p className={cn("mb-3 inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold", AREA.violet.soft, AREA.violet.text)} data-testid={`plan-ai-${p.tier}`}>
                      <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      <bdi>{t("ai.admin.planAi", { label: aiLevelName(ai.modelLabel, locale), n: f.number(ai.monthlyRequests) })}</bdi>
                    </p>
                  ) : null}
                  {p.description && <p className="mb-3 text-sm text-muted-foreground" dir={dirOf(planText(p.description, locale))}>{planText(p.description, locale)}</p>}
                  <dl className="grid grid-cols-3 gap-2 rounded-2xl bg-muted/50 p-3 text-center">
                    {[
                      { label: t("platform.schools.students"), v: p.maxStudents, open: isNoLimit("students", p.maxStudents) },
                      { label: t("platform.schools.teachers"), v: p.maxTeachers, open: isNoLimit("teachers", p.maxTeachers) },
                      { label: "SMS", v: p.smsQuotaMonthly, open: false },
                    ].map((x) => (
                      <div key={x.label} className="min-w-0">
                        <dd className={cn("font-display font-semibold", x.open ? "text-[13px] leading-[22px]" : "text-[15px] ltr-nums")}>{x.open ? t("platform.plans.noLimit") : f.number(x.v)}</dd>
                        <dt className="text-[11.5px] leading-tight text-muted-foreground rtl:text-[12.5px]">{x.label}</dt>
                      </div>
                    ))}
                  </dl>
                  <p className="sr-only">
                    {t("platform.schools.maxStudents")}: {isNoLimit("students", p.maxStudents) ? t("platform.plans.noLimit") : f.number(p.maxStudents)}. {t("platform.schools.maxTeachers")}: {isNoLimit("teachers", p.maxTeachers) ? t("platform.plans.noLimit") : f.number(p.maxTeachers)}. {t("platform.plans.smsQuota")}: {f.number(p.smsQuotaMonthly)}.
                  </p>
                  <ul className="mt-4 flex-1 space-y-2 text-sm">
                    {planFeatureLines(asList<string>(p.features), locale).map((feat) => (
                      <li key={feat} className="flex gap-2">
                        <Check className={cn("mt-0.5 h-4 w-4 shrink-0", AREA[a].text)} aria-hidden /> <bdi dir={dirOf(feat)} className="min-w-0">{feat}</bdi>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-4 flex items-center justify-between gap-2 border-t pt-3">
                    <p className="text-sm">
                      <span className="font-display font-semibold ltr-nums">{f.number(on)}</span> <span className="text-muted-foreground">{t("platform.plans.onThisPlan", { n: on })}</span>
                    </p>
                    <Button variant="outline" size="sm" aria-label={`${t("platform.plans.editPlan")}: ${planName(p.name, locale)}`} onClick={() => setEdit(p)}>
                      <Pencil /> {t("common.edit")}
                    </Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {edit !== undefined && <PlanForm plan={edit} onClose={() => setEdit(undefined)} />}
    </>
  );
}

function PlanForm({ plan, onClose }: { plan: Rec | null; onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const [form, setForm] = useState({
    name: String(plan?.name ?? ""),
    tier: String(plan?.tier ?? "BASIC"),
    description: String(plan?.description ?? ""),
    priceMonthly: String(plan?.priceMonthly ?? ""),
    priceYearly: String(plan?.priceYearly ?? ""),
    maxStudents: String(plan?.maxStudents ?? "500"),
    maxTeachers: String(plan?.maxTeachers ?? "50"),
    maxStorageMb: String(plan?.maxStorageMb ?? "1024"),
    smsQuotaMonthly: String(plan?.smsQuotaMonthly ?? "500"),
    features: asList<string>(plan?.features).join("\n"),
    isActive: plan?.isActive !== false,
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation(
    () => {
      const body = {
        ...form,
        priceMonthly: Number(form.priceMonthly || 0),
        priceYearly: Number(form.priceYearly || 0),
        maxStudents: Number(form.maxStudents || 1),
        maxTeachers: Number(form.maxTeachers || 1),
        maxStorageMb: Number(form.maxStorageMb || 1),
        smsQuotaMonthly: Number(form.smsQuotaMonthly || 0),
        features: form.features.split("\n").map((s) => s.trim()).filter(Boolean),
      };
      return plan ? api.put(E.superAdmin.plan(String(plan.id)), body) : api.post(E.superAdmin.plans, body);
    },
    {
      onSuccess: () => {
        toast.success(t("common.savedOk"));
        invalidate(E.superAdmin.plans);
        onClose();
      },
    }
  );
  const fe = m.fieldErrors;
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={plan ? t("platform.plans.editPlan") : t("platform.plans.newPlan")}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="plan-form" loading={m.pending}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form
        id="plan-form"
        className="space-y-4"
        noValidate
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void m.run();
        }}
      >
        <FormError message={m.error?.message} />
        <FormGrid>
          <Field label={t("common.name")} error={fe.name}>
            <Input value={form.name} onChange={set("name")} />
          </Field>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">{t("platform.plans.tier")}</p>
            <ChipGroup single label={t("platform.plans.tier")} value={[form.tier]} onChange={(v) => setForm((p) => ({ ...p, tier: v[0] ?? p.tier }))} options={TIERS.map((p) => ({ value: p as string, label: tx(`enums.plan.${p}`) }))} />
          </div>
          <Field label={t("platform.plans.priceMonthly")} error={fe.priceMonthly}>
            <Input type="number" min={0} value={form.priceMonthly} onChange={set("priceMonthly")} />
          </Field>
          <Field label={t("platform.plans.priceYearly")} error={fe.priceYearly}>
            <Input type="number" min={0} value={form.priceYearly} onChange={set("priceYearly")} />
          </Field>
          <Field label={t("platform.schools.maxStudents")} error={fe.maxStudents}>
            <Input type="number" min={1} value={form.maxStudents} onChange={set("maxStudents")} />
          </Field>
          <Field label={t("platform.schools.maxTeachers")} error={fe.maxTeachers}>
            <Input type="number" min={1} value={form.maxTeachers} onChange={set("maxTeachers")} />
          </Field>
          <Field label={t("platform.plans.maxStorageMb")} error={fe.maxStorageMb}>
            <Input type="number" min={1} value={form.maxStorageMb} onChange={set("maxStorageMb")} />
          </Field>
          <Field label={t("platform.plans.smsQuota")} error={fe.smsQuotaMonthly}>
            <Input type="number" min={0} value={form.smsQuotaMonthly} onChange={set("smsQuotaMonthly")} />
          </Field>
        </FormGrid>
        <Field label={t("common.description")} optional>
          <Input value={form.description} onChange={set("description")} />
        </Field>
        <Field label={t("platform.plans.features")} optional hint={t("platform.plans.featuresHint")}>
          <Textarea rows={4} value={form.features} onChange={set("features")} />
        </Field>
        <label className="flex items-center gap-3 text-sm font-medium">
          <Checkbox checked={form.isActive} onChange={(e) => setForm((p) => ({ ...p, isActive: e.target.checked }))} /> {t("platform.plans.offered")}
        </label>
      </form>
    </Modal>
  );
}

function Subscriptions({ initialExpiring }: { initialExpiring?: boolean }) {
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [status, setStatus] = useState("");
  const [expiring, setExpiring] = useState(Boolean(initialExpiring));
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<Rec | null>(null);
  const q = useApi<unknown>(E.superAdmin.subscriptions, { page, limit: 20, status: status || undefined, expiringWithinDays: expiring ? 30 : undefined });
  const rows = asList<Rec>(q.data, "subscriptions");
  const expireDue = async () => {
    if (!(await confirm({ title: t("platform.plans.expireDue"), body: t("platform.plans.expireDueBody"), confirmLabel: t("platform.plans.expireDue") }))) return;
    try {
      await api.post(`${E.superAdmin.subscriptions}/expire-due`);
      toast.success(t("common.savedOk"));
      invalidate(E.superAdmin.subscriptions);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const daysLeft = (r: Rec) => (r.endDate ? Math.ceil((new Date(String(r.endDate)).getTime() - Date.now()) / 86_400_000) : null);
  // One row of chips: "ending soon" is the filter the owner needs most, so it sits with the statuses.
  const chip = expiring ? "SOON" : status;
  return (
    <>
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
        <ChipGroup
          single
          label={t("common.status")}
          value={[chip]}
          onChange={(v) => {
            const x = v[0] ?? "";
            setExpiring(x === "SOON");
            setStatus(x === "SOON" ? "" : x);
            setPage(1);
          }}
          options={[{ value: "", label: t("platform.schools.all") }, { value: "SOON", label: t("platform.plans.expiringSoon") }, ...["ACTIVE", "TRIAL", "EXPIRED", "CANCELLED"].map((s) => ({ value: s, label: tx(`platform.plans.subStatus.${s}`) }))]}
          className="flex-nowrap overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] sm:flex-wrap sm:overflow-visible sm:pb-0 [&::-webkit-scrollbar]:hidden [&>button]:shrink-0"
        />
        <MoreOptions className="lg:ms-auto lg:text-end">
          <div className="surface flex flex-col gap-2 p-4 text-start sm:flex-row sm:items-center sm:justify-between">
            <p className="max-w-md text-sm text-muted-foreground">{t("platform.plans.expireDueBody")}</p>
            <Button variant="outline" size="sm" onClick={() => void expireDue()}>
              <TimerReset /> {t("platform.plans.expireDue")}
            </Button>
          </div>
        </MoreOptions>
      </div>
      <DataTable
        rows={q.data ? rows : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.id)}
        rowHref={(r) => `/super-admin/schools/${pickStr(r, "tenant.id", "tenantId")}`}
        empty={<EmptyState area="marigold" title={expiring ? t("platform.plans.noneEnding") : t("platform.plans.noSubs")} />}
        columns={[
          {
            key: "school",
            header: t("platform.schools.institute"),
            primary: true,
            cell: (r) => (
              <div className="flex items-center gap-3">
                <SchoolMark name={pickStr(r, "tenant.name")} code={pickStr(r, "tenant.code")} size={38} />
                <div className="min-w-0">
                  <Link href={`/super-admin/schools/${pickStr(r, "tenant.id", "tenantId")}`} className="font-medium hover:underline [overflow-wrap:anywhere]">
                    {pickStr(r, "tenant.name")}
                  </Link>
                  <p className="text-xs font-normal text-muted-foreground ltr-nums">{pickStr(r, "tenant.code")}</p>
                </div>
              </div>
            ),
          },
          { key: "plan", header: t("platform.schools.plan"), trailing: true, cell: (r) => <PlanPill tier={pickStr(r, "plan.tier")}>{planName(pickStr(r, "plan.name"), locale) || undefined}</PlanPill> },
          { key: "status", header: t("common.status"), meta: true, cell: (r) => <Badge tone={toneFor(String(r.status))}>{tx(`platform.plans.subStatus.${r.status}`)}</Badge> },
          { key: "start", header: t("platform.plans.start"), cell: (r) => f.date(r.startDate), mobileHidden: true },
          {
            key: "end",
            header: t("platform.plans.end"),
            meta: true,
            cell: (r) => {
              const d = daysLeft(r);
              const live = r.status === "ACTIVE" || r.status === "TRIAL";
              return (
                <span>
                  <span className="md:hidden">{t("platform.plans.end")}: </span>
                  {f.date(r.endDate)}
                  {live && d !== null && d >= 0 && d <= 30 ? <span className="ms-1.5 font-medium text-[hsl(var(--warning-ink))]">· {t("platform.schools.daysLeft", { n: f.number(d) })}</span> : null}
                </span>
              );
            },
          },
          { key: "paid", header: t("platform.schools.amountPaid"), cell: (r) => (r.amountPaid != null ? f.money(r.amountPaid) : "—"), align: "end", mobileHidden: true },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => (
              <Button variant="ghost" size="sm" onClick={() => setEdit(r)}>
                <Pencil /> {t("common.edit")}
              </Button>
            ),
          },
        ]}
      />
      {edit && <SubForm sub={edit} onClose={() => setEdit(null)} />}
      {dialog}
    </>
  );
}

function SubForm({ sub, onClose }: { sub: Rec; onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const [form, setForm] = useState({ status: String(sub.status), endDate: isoToDateInput(sub.endDate as string), autoRenew: Boolean(sub.autoRenew), amountPaid: String(sub.amountPaid ?? ""), paymentMethod: String(sub.paymentMethod ?? "") });
  const m = useMutation(
    () =>
      api.patch(E.superAdmin.subscription(String(sub.id)), {
        status: form.status,
        endDate: dateInputToISO(form.endDate),
        autoRenew: form.autoRenew,
        ...(form.amountPaid ? { amountPaid: Number(form.amountPaid) } : {}),
        ...(form.paymentMethod ? { paymentMethod: form.paymentMethod } : {}),
      }),
    {
      onSuccess: () => {
        toast.success(t("common.savedOk"));
        invalidate(E.superAdmin.subscriptions);
        onClose();
      },
    }
  );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={pickStr(sub, "tenant.name")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} onClick={() => void m.run()}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={m.error?.message} />
        <FormGrid>
          <Field label={t("common.status")}>
            <Select value={form.status} onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))} options={["ACTIVE", "TRIAL", "EXPIRED", "CANCELLED"].map((s) => ({ value: s, label: tx(`platform.plans.subStatus.${s}`) }))} />
          </Field>
          <Field label={t("platform.plans.end")} error={m.fieldErrors.endDate}>
            <DateField value={form.endDate} onChange={(e) => setForm((p) => ({ ...p, endDate: e.target.value }))} />
          </Field>
          <Field label={t("platform.schools.amountPaid")} optional>
            <Input type="number" min={0} value={form.amountPaid} onChange={(e) => setForm((p) => ({ ...p, amountPaid: e.target.value }))} />
          </Field>
          <Field label={t("platform.schools.paymentMethod")} optional>
            <Select value={form.paymentMethod} onChange={(e) => setForm((p) => ({ ...p, paymentMethod: e.target.value }))} placeholder="—" options={["CASH", "BANK_TRANSFER", "JAZZCASH", "EASYPAYSA", "CHEQUE"].map((p) => ({ value: p, label: tx(`enums.payment.${p}`) }))} />
          </Field>
        </FormGrid>
        <label className="flex items-center gap-3 text-sm font-medium">
          <Checkbox checked={form.autoRenew} onChange={(e) => setForm((p) => ({ ...p, autoRenew: e.target.checked }))} /> {t("platform.schools.autoRenew")}
        </label>
      </div>
    </Modal>
  );
}
