"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Check, CreditCard, Pencil, Plus, TimerReset } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { planName, planText } from "@/lib/planText";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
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

const TIER_STYLE: Record<string, string> = {
  FREE: "from-slate-500/10",
  BASIC: "from-chart-2/15",
  STANDARD: "from-primary/15",
  PREMIUM: "from-chart-3/20",
};

export default function SubscriptionsPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"plans" | "subs">("plans");
  return (
    <div className="page-container">
      <PageHeader icon={<CreditCard />} title={t("platform.plans.title")} description={t("platform.plans.subtitle")} />
      <Tabs
        className="mb-5"
        value={tab}
        onChange={setTab}
        items={[
          { value: "plans", label: t("platform.plans.plansTab") },
          { value: "subs", label: t("platform.plans.subsTab") },
        ]}
      />
      {tab === "plans" ? <Plans /> : <Subscriptions />}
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
          <Skeleton key={i} className="h-72" />
        ))}
      </div>
    );
  if (q.error && !q.data) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;
  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button onClick={() => setEdit(null)}>
          <Plus /> {t("platform.plans.newPlan")}
        </Button>
      </div>
      {plans.length === 0 ? (
        <div className="surface">
          <EmptyState />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {plans.map((p) => (
            <article key={String(p.id)} className={cn("surface relative flex flex-col overflow-hidden bg-gradient-to-b to-transparent p-5", TIER_STYLE[String(p.tier)] ?? "", p.isActive === false && "opacity-60")}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <Badge tone="outline">{tx(`enums.plan.${p.tier}`)}</Badge>
                  <h3 className="mt-2 text-lg font-bold">{planName(p.name, locale)}</h3>
                </div>
                <Button variant="ghost" size="icon-sm" aria-label={t("platform.plans.editPlan")} onClick={() => setEdit(p)}>
                  <Pencil />
                </Button>
              </div>
              <p className="mt-3">
                <span className="text-3xl font-extrabold tracking-tight">{f.money(p.priceMonthly)}</span>
                <span className="text-sm text-muted-foreground"> {t("platform.plans.perMonth")}</span>
              </p>
              <p className="text-sm text-muted-foreground">
                {f.money(p.priceYearly)} {t("platform.plans.perYear")}
              </p>
              {(() => {
                const ai = aiPlans?.institution.find((x) => x.tier === p.tier)?.ai;
                return ai?.modelLabel ? (
                  <p className="mt-2 inline-flex rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary" data-testid={`plan-ai-${p.tier}`}>
                    {t("ai.admin.planAi", { label: ai.modelLabel, n: f.number(ai.monthlyRequests) })}
                  </p>
                ) : null;
              })()}
              {p.description && <p className="mt-3 text-sm text-muted-foreground" dir="auto">{planText(p.description, locale)}</p>}
              <ul className="mt-4 flex-1 space-y-1.5 text-sm">
                <li className="flex gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" /> {t("platform.schools.maxStudents")}: <b className="ltr-nums">{f.number(p.maxStudents)}</b>
                </li>
                <li className="flex gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" /> {t("platform.schools.maxTeachers")}: <b className="ltr-nums">{f.number(p.maxTeachers)}</b>
                </li>
                <li className="flex gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" /> {t("platform.plans.smsQuota")}: <b className="ltr-nums">{f.number(p.smsQuotaMonthly)}</b>
                </li>
                {asList<string>(p.features).map((feat) => (
                  <li key={feat} className="flex gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" /> <span dir="auto">{planText(feat, locale)}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-4 border-t pt-3 text-xs text-muted-foreground">{t("platform.plans.schoolsOnPlan", { n: pickNum(p, "_count.subscriptions", "schools") })}</p>
            </article>
          ))}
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
          <Field label={t("platform.plans.tier")}>
            <Select value={form.tier} onChange={set("tier")} options={["FREE", "BASIC", "STANDARD", "PREMIUM"].map((p) => ({ value: p, label: tx(`enums.plan.${p}`) }))} />
          </Field>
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
        <Field label={t("platform.plans.features")} optional>
          <Textarea rows={4} value={form.features} onChange={set("features")} />
        </Field>
        <label className="flex items-center gap-3 text-sm font-medium">
          <Checkbox checked={form.isActive} onChange={(e) => setForm((p) => ({ ...p, isActive: e.target.checked }))} /> {t("common.active")}
        </label>
      </form>
    </Modal>
  );
}

function Subscriptions() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const [status, setStatus] = useState("");
  const [expiring, setExpiring] = useState(false);
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<Rec | null>(null);
  const q = useApi<unknown>(E.superAdmin.subscriptions, { page, limit: 20, status: status || undefined, expiringWithinDays: expiring ? 30 : undefined });
  const rows = asList<Rec>(q.data, "subscriptions");
  const expireDue = async () => {
    try {
      await api.post(`${E.superAdmin.subscriptions}/expire-due`);
      toast.success(t("common.savedOk"));
      invalidate(E.superAdmin.subscriptions);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="w-48">
          <Select aria-label={t("common.status")} value={status} onChange={(e) => setStatus(e.target.value)} placeholder={t("platform.schools.allStatuses")} options={["ACTIVE", "TRIAL", "EXPIRED", "CANCELLED"].map((s) => ({ value: s, label: tx(`platform.plans.subStatus.${s}`) }))} className="h-10" />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={expiring} onChange={(e) => setExpiring(e.target.checked)} /> {t("platform.plans.expiringSoon")}
        </label>
        <Button variant="outline" size="sm" className="ms-auto" onClick={() => void expireDue()}>
          <TimerReset /> {t("platform.plans.expireDue")}
        </Button>
      </div>
      <DataTable
        rows={q.data ? rows : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.id)}
        columns={[
          {
            key: "school",
            header: t("platform.schools.institute"),
            primary: true,
            cell: (r) => (
              <Link href={`/super-admin/schools/${pickStr(r, "tenant.id", "tenantId")}`} className="font-medium hover:underline">
                {pickStr(r, "tenant.name")} <span className="text-xs text-muted-foreground ltr-nums">{pickStr(r, "tenant.code")}</span>
              </Link>
            ),
          },
          { key: "plan", header: t("platform.schools.plan"), cell: (r) => `${pickStr(r, "plan.name")} (${tx(`enums.plan.${pickStr(r, "plan.tier")}`)})` },
          { key: "status", header: t("common.status"), cell: (r) => <Badge tone={toneFor(String(r.status))}>{tx(`platform.plans.subStatus.${r.status}`)}</Badge> },
          { key: "start", header: t("platform.plans.start"), cell: (r) => f.date(r.startDate), mobileHidden: true },
          { key: "end", header: t("platform.plans.end"), cell: (r) => f.date(r.endDate) },
          { key: "paid", header: t("platform.schools.amountPaid"), cell: (r) => (r.amountPaid != null ? f.money(r.amountPaid) : "—"), align: "end" },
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
            <Input type="date" value={form.endDate} onChange={(e) => setForm((p) => ({ ...p, endDate: e.target.value }))} />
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
