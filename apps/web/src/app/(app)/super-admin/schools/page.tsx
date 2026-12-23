"use client";

import { Suspense, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Building2, Plus, Wand2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { hasPermission } from "@/lib/auth/roles";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { compact } from "@/lib/utils";
import { PK_PROVINCES, provinceKey } from "@/lib/pakistan";
import { CredentialsCard } from "@/components/feature/CredentialsCard";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/dialog";
import { Field, FieldGroup, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toaster";

function SchoolsInner() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const router = useRouter();
  const params = useSearchParams();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [plan, setPlan] = useState("");
  const [deleted, setDeleted] = useState(false);
  const [page, setPage] = useState(1);
  const { user } = useAuth();
  const canManage = hasPermission(user?.permissions, "SCHOOLS_MANAGE");
  const [onboard, setOnboard] = useState(params?.get("onboard") === "1");
  const q = useApi<unknown>(E.superAdmin.schools, { page, limit: 20, search: search || undefined, status: status || undefined, type: type || undefined, plan: plan || undefined, includeDeleted: deleted || undefined });
  const rows = asList<Rec>(q.data, "schools");

  return (
    <div className="page-container">
      <PageHeader
        icon={<Building2 />}
        title={t("platform.schools.title")}
        description={t("platform.schools.subtitle")}
        actions={
          canManage && (
            <Button onClick={() => setOnboard(true)}>
              <Plus /> {t("platform.schools.onboard")}
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
        <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-3 lg:max-w-xl">
          <Select aria-label={t("common.status")} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} placeholder={t("platform.schools.allStatuses")} options={["ACTIVE", "PENDING", "SUSPENDED", "INACTIVE"].map((s) => ({ value: s, label: s === "INACTIVE" ? t("common.inactive") : tx(`enums.tenantStatus.${s}`) }))} className="h-10" />
          <Select aria-label={t("platform.schools.type")} value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} placeholder={t("platform.schools.allTypes")} options={["SCHOOL", "COLLEGE", "UNIVERSITY"].map((s) => ({ value: s, label: tx(`enums.tenantType.${s}`) }))} className="h-10" />
          <Select aria-label={t("platform.schools.plan")} value={plan} onChange={(e) => { setPlan(e.target.value); setPage(1); }} placeholder={t("platform.schools.allPlans")} options={["FREE", "BASIC", "STANDARD", "PREMIUM"].map((s) => ({ value: s, label: tx(`enums.plan.${s}`) }))} className="h-10" />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={deleted} onChange={(e) => setDeleted(e.target.checked)} /> {t("platform.schools.showDeleted")}
        </label>
      </div>
      <DataTable
        rows={q.data ? rows : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.id)}
        onRowClick={(r) => router.push(`/super-admin/schools/${r.id}`)}
        columns={[
          {
            key: "name",
            header: t("platform.schools.institute"),
            primary: true,
            cell: (r) => (
              <div className="flex items-center gap-3">
                <span className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-bold text-primary sm:flex ltr-nums">{String(r.code ?? "").slice(0, 3)}</span>
                <div className="min-w-0">
                  <p className="truncate font-medium">{String(r.name)}</p>
                  <p className="text-xs text-muted-foreground ltr-nums">{String(r.code ?? "")}</p>
                </div>
              </div>
            ),
          },
          { key: "type", header: t("platform.schools.type"), cell: (r) => tx(`enums.tenantType.${r.type}`) },
          { key: "city", header: t("platform.schools.location"), cell: (r) => [r.city, r.province ? tx(provinceKey(String(r.province))) : ""].filter(Boolean).join(", ") },
          { key: "users", header: t("platform.schools.students"), cell: (r) => <span className="ltr-nums">{f.number(pickNum(r, "_count.students"))}</span>, align: "end" },
          { key: "plan", header: t("platform.schools.plan"), cell: (r) => <Badge tone="outline">{tx(`enums.plan.${r.subscriptionPlan}`)}</Badge> },
          {
            key: "status",
            header: t("common.status"),
            cell: (r) => (r.isDeleted ? <Badge tone="danger">{t("platform.schools.deletedBadge")}</Badge> : <Badge tone={toneFor(String(r.status))}>{r.status === "INACTIVE" ? t("common.inactive") : tx(`enums.tenantStatus.${r.status}`)}</Badge>),
          },
          { key: "joined", header: t("platform.schools.joined"), cell: (r) => f.date(r.createdAt), mobileHidden: true },
        ]}
      />
      {onboard && canManage && (
        <OnboardModal
          onClose={() => {
            setOnboard(false);
            if (params?.get("onboard")) router.replace("/super-admin/schools");
          }}
        />
      )}
    </div>
  );
}

export default function SchoolsPage() {
  return (
    <Suspense>
      <SchoolsInner />
    </Suspense>
  );
}

function OnboardModal({ onClose }: { onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const plans = useApi<unknown>(E.superAdmin.plans);
  const [created, setCreated] = useState<Rec | null>(null);
  const [form, setForm] = useState({
    name: "",
    type: "SCHOOL",
    city: "",
    province: "Punjab",
    address: "",
    phone: "",
    email: "",
    contactPerson: "",
    code: "",
    plan: "FREE",
    billingCycle: "YEARLY",
    trialDays: "",
    role: "PRINCIPAL",
    firstName: "",
    lastName: "",
    adminEmail: "",
    adminPhone: "",
    cnic: "",
    password: "",
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));

  const suggest = async () => {
    if (form.city.trim().length < 2) return;
    try {
      const { data } = await api.get<Rec>(E.superAdmin.suggestCode, { city: form.city.trim() });
      if (data?.code) setForm((p) => ({ ...p, code: String(data.code) }));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const save = useMutation(
    () =>
      api.post<Rec>(
        E.superAdmin.schools,
        compact({
          name: form.name,
          type: form.type,
          city: form.city,
          province: form.province,
          address: form.address,
          phone: form.phone,
          email: form.email,
          contactPerson: form.contactPerson,
          code: form.code.toUpperCase(),
          plan: form.plan,
          billingCycle: form.billingCycle,
          trialDays: form.trialDays ? Number(form.trialDays) : undefined,
          admin: compact({ role: form.role, firstName: form.firstName, lastName: form.lastName, email: form.adminEmail, phone: form.adminPhone, cnic: form.cnic, password: form.password }),
        })
      ),
    {
      onSuccess: ({ data }) => {
        toast.success(t("platform.schools.onboarded"));
        invalidate(E.superAdmin.schools, E.superAdmin.dashboard);
        setCreated(data);
      },
    }
  );
  const fe = save.fieldErrors;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save.run();
  };
  const planOptions = asList<Rec>(plans.data, "plans").length
    ? Array.from(new Set(asList<Rec>(plans.data, "plans").map((p) => String(p.tier)))).map((tier) => ({ value: tier, label: tx(`enums.plan.${tier}`) }))
    : ["FREE", "BASIC", "STANDARD", "PREMIUM"].map((p) => ({ value: p, label: tx(`enums.plan.${p}`) }));

  if (created) {
    const acc = (created.account ?? {}) as Rec;
    const school = (created.school ?? {}) as Rec;
    return (
      <Modal open onOpenChange={(o) => !o && onClose()} title={t("platform.schools.onboarded")} description={`${school.name ?? ""} · ${school.code ?? ""}`} footer={<Button onClick={onClose}>{t("common.close")}</Button>}>
        <CredentialsCard items={[{ label: `${tx(`enums.role.${acc.role ?? form.role}`)} — ${acc.firstName ?? form.firstName} ${acc.lastName ?? form.lastName}`, uniqueId: String(acc.uniqueId ?? ""), password: (acc.temporaryPassword as string) ?? null }]} />
      </Modal>
    );
  }

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("platform.schools.onboard")}
      size="xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="onboard-form" loading={save.pending}>
            {t("platform.schools.onboard")}
          </Button>
        </>
      }
    >
      <form id="onboard-form" onSubmit={submit} className="space-y-6" noValidate>
        <FormError message={save.error && Object.keys(fe).length === 0 ? save.error.message : save.error ? save.error.message : null} />
        <section className="space-y-4">
          <FormGrid cols={3}>
            <Field label={t("platform.schools.schoolName")} error={fe.name} className="sm:col-span-2">
              <Input value={form.name} onChange={set("name")} required />
            </Field>
            <Field label={t("platform.schools.type")} error={fe.type}>
              <Select value={form.type} onChange={set("type")} options={["SCHOOL", "COLLEGE", "UNIVERSITY"].map((s) => ({ value: s, label: tx(`enums.tenantType.${s}`) }))} />
            </Field>
            <Field label={t("common.city")} error={fe.city}>
              <Input value={form.city} onChange={set("city")} onBlur={() => !form.code && void suggest()} placeholder="Lahore" required />
            </Field>
            <Field label={t("common.province")} error={fe.province}>
              <Select value={form.province} onChange={set("province")} options={PK_PROVINCES.map((p: string) => ({ value: p, label: tx(provinceKey(p)) }))} />
            </Field>
            <Field id="onboard-school-code" label={t("platform.schools.code")} hint={t("platform.schools.codeHint")} error={fe.code}>
              <FieldGroup>
                <Input id="onboard-school-code" aria-invalid={fe.code ? true : undefined} value={form.code} onChange={set("code")} className="uppercase ltr-nums" maxLength={12} placeholder="LHR001" />
                <Button type="button" variant="outline" size="icon" onClick={() => void suggest()} aria-label={t("platform.schools.suggest")} title={t("platform.schools.suggest")}>
                  <Wand2 />
                </Button>
              </FieldGroup>
            </Field>
            <Field label={t("common.address")} error={fe.address} className="sm:col-span-2 lg:col-span-3">
              <Input value={form.address} onChange={set("address")} required />
            </Field>
            <Field label={t("common.phone")} error={fe.phone}>
              <Input type="tel" value={form.phone} onChange={set("phone")} placeholder="042-35761234" required />
            </Field>
            <Field label={t("common.email")} error={fe.email}>
              <Input type="email" value={form.email} onChange={set("email")} required />
            </Field>
            <Field label={t("platform.schools.contactPerson")} optional error={fe.contactPerson}>
              <Input value={form.contactPerson} onChange={set("contactPerson")} />
            </Field>
          </FormGrid>
        </section>
        <section className="space-y-4 rounded-xl bg-muted/40 p-4">
          <FormGrid cols={3}>
            <Field label={t("platform.schools.plan")} error={fe.plan ?? fe.planId}>
              <Select value={form.plan} onChange={set("plan")} options={planOptions} />
            </Field>
            <Field label={t("platform.schools.billingCycle")}>
              <Select value={form.billingCycle} onChange={set("billingCycle")} options={[{ value: "YEARLY", label: t("platform.schools.yearly") }, { value: "MONTHLY", label: t("platform.schools.monthly") }]} />
            </Field>
            <Field label={t("platform.schools.trialDays")} optional error={fe.trialDays}>
              <Input type="number" min={0} max={90} value={form.trialDays} onChange={set("trialDays")} />
            </Field>
          </FormGrid>
        </section>
        <section className="space-y-4">
          <h3 className="font-semibold">{t("platform.schools.firstAccount")}</h3>
          <FormGrid cols={3}>
            <Field label={t("platform.schools.accountRole")}>
              <Select value={form.role} onChange={set("role")} options={["PRINCIPAL", "ADMIN"].map((r) => ({ value: r, label: tx(`enums.role.${r}`) }))} />
            </Field>
            <Field label={t("common.firstName")} error={fe["admin.firstName"]}>
              <Input value={form.firstName} onChange={set("firstName")} required />
            </Field>
            <Field label={t("common.lastName")} error={fe["admin.lastName"]}>
              <Input value={form.lastName} onChange={set("lastName")} required />
            </Field>
            <Field label={t("common.email")} error={fe["admin.email"]}>
              <Input type="email" value={form.adminEmail} onChange={set("adminEmail")} required />
            </Field>
            <Field label={t("common.phone")} error={fe["admin.phone"]}>
              <Input type="tel" value={form.adminPhone} onChange={set("adminPhone")} placeholder="0300-1234567" required />
            </Field>
            <Field label={t("common.cnic")} optional error={fe["admin.cnic"]}>
              <Input value={form.cnic} onChange={set("cnic")} placeholder="35202-1234567-1" className="ltr-nums" />
            </Field>
            <Field label={t("auth.password")} optional hint={t("platform.schools.passwordHint")} error={fe["admin.password"]} className="sm:col-span-2 lg:col-span-1">
              <PasswordInput value={form.password} onChange={set("password")} autoComplete="new-password" />
            </Field>
          </FormGrid>
        </section>
      </form>
    </Modal>
  );
}
