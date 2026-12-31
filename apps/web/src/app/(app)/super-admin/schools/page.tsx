"use client";

import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, Building2, ChevronRight, KeyRound, MapPin, Plus, Users, Wand2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { hasPermission } from "@/lib/auth/roles";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { planName } from "@/lib/planText";
import { cn, compact } from "@/lib/utils";
import { PK_PROVINCES, provinceKey, provinceOfCity } from "@/lib/pakistan";
import { CredentialsCard } from "@/components/feature/CredentialsCard";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ChipGroup } from "@/components/ui/chips";
import { Modal } from "@/components/ui/dialog";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Field, FieldGroup, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { ChoiceCard, MoreOptions, PlanName, PlanPill, SchoolMark, Steps, TIERS } from "../_parts";
import { tierPlan } from "../_access";

const STATUSES = ["ACTIVE", "PENDING", "SUSPENDED", "INACTIVE"] as const;

function SchoolsInner() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const router = useRouter();
  const params = useSearchParams();
  const [search, setSearch] = useState("");
  const initialStatus = (params?.get("status") ?? "").toUpperCase();
  const [status, setStatus] = useState((STATUSES as readonly string[]).includes(initialStatus) ? initialStatus : "");
  const [type, setType] = useState("");
  const [plan, setPlan] = useState("");
  const [deleted, setDeleted] = useState(false);
  const [page, setPage] = useState(1);
  const { user } = useAuth();
  const canManage = hasPermission(user?.permissions, "SCHOOLS_MANAGE");
  const [onboard, setOnboard] = useState(params?.get("onboard") === "1");
  const q = useApi<unknown>(E.superAdmin.schools, { page, limit: 20, search: search || undefined, status: status || undefined, type: type || undefined, plan: plan || undefined, includeDeleted: deleted || undefined });
  const rows = asList<Rec>(q.data, "schools");
  const statusLabel = (s: string) => (s === "INACTIVE" ? t("common.inactive") : tx(`enums.tenantStatus.${s}`));
  const extra = (type ? 1 : 0) + (plan ? 1 : 0) + (deleted ? 1 : 0);
  const filtered = Boolean(search || status || extra);
  const clear = () => {
    setSearch("");
    setStatus("");
    setType("");
    setPlan("");
    setDeleted(false);
    setPage(1);
  };

  return (
    <div className="page-container">
      <PageHeader
        icon={<Building2 />}
        title={t("platform.schools.title")}
        description={t("platform.schools.subtitle")}
        facts={
          q.meta && [
            t("platform.schools.factSchools", { n: q.meta.total }),
            // Only when every school is on this page: otherwise the sum would be of one page.
            !filtered && q.meta.total === rows.length && rows.length > 0 && t("platform.schools.factStudents", { n: f.number(rows.reduce((sum, r) => sum + pickNum(r, "_count.students"), 0)) }),
            !filtered && q.meta.total === rows.length && rows.some((r) => r.status === "PENDING") && t("platform.schools.factPending", { n: rows.filter((r) => r.status === "PENDING").length }),
          ]
        }
        actions={
          canManage && (
            <Button onClick={() => setOnboard(true)}>
              <Plus /> {t("platform.schools.onboard")}
            </Button>
          )
        }
      />
      <div className="mb-4 space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("platform.schools.searchPh")} className="lg:max-w-sm" />
          <ChipGroup
            single
            label={t("common.status")}
            value={[status]}
            onChange={(v) => { setStatus(v[0] ?? ""); setPage(1); }}
            options={[{ value: "", label: t("platform.schools.all") }, ...STATUSES.map((s) => ({ value: s as string, label: statusLabel(s) }))]}
            className="flex-nowrap overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] sm:flex-wrap sm:overflow-visible sm:pb-0 [&::-webkit-scrollbar]:hidden [&>button]:shrink-0"
          />
        </div>
        <MoreOptions icon="filter" label={t("platform.ui.moreFilters")} count={extra} testId="school-filters">
          <div className="surface grid gap-3 p-4 sm:grid-cols-3 sm:items-center">
            <Select aria-label={t("platform.schools.type")} value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} placeholder={t("platform.schools.allTypes")} options={["SCHOOL", "COLLEGE", "UNIVERSITY"].map((s) => ({ value: s, label: tx(`enums.tenantType.${s}`) }))} className="h-11" />
            <Select aria-label={t("platform.schools.plan")} value={plan} onChange={(e) => { setPlan(e.target.value); setPage(1); }} placeholder={t("platform.schools.allPlans")} options={TIERS.map((s) => ({ value: s, label: tx(`enums.plan.${s}`) }))} className="h-11" />
            <label className="flex min-h-11 items-center gap-2.5 text-sm font-medium">
              <Checkbox checked={deleted} onChange={(e) => { setDeleted(e.target.checked); setPage(1); }} /> {t("platform.schools.showDeleted")}
            </label>
          </div>
        </MoreOptions>
      </div>
      {q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : !q.data ? (
        <div className="surface">
          <ListSkeleton rows={6} />
        </div>
      ) : rows.length === 0 ? (
        <div className="surface">
          {filtered ? (
            <EmptyState illustration="search" title={t("platform.schools.noneFound")} description={t("platform.schools.noneFoundHint")} action={<Button variant="outline" onClick={clear}>{t("platform.ui.clearFilters")}</Button>} />
          ) : (
            <EmptyState title={t("platform.dash.noSchoolsYet")} description={t("platform.schools.emptyHint")} action={canManage ? <Button onClick={() => setOnboard(true)}><Plus /> {t("platform.schools.onboard")}</Button> : undefined} />
          )}
        </div>
      ) : (
        <>
          {/* One card per school, the whole card opens it: mark, name, where it is, then plan / status / size as chips. */}
          <ul data-testid="school-list" className={cn("grid gap-3 md:grid-cols-2 2xl:grid-cols-3", q.loading && "opacity-70 transition-opacity")}>
            {rows.map((r) => {
              const place = [r.city, r.province ? tx(provinceKey(String(r.province))) : ""].filter(Boolean).join(", ");
              const students = (r._count as Rec | undefined)?.students;
              return (
                <li key={String(r.id)}>
                  <Link
                    href={`/super-admin/schools/${r.id}`}
                    data-testid="school-row"
                    className={cn(
                      "group flex h-full items-start gap-3.5 rounded-2xl border bg-card p-4 shadow-soft transition hover:-translate-y-px hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[.995] dark:shadow-none motion-reduce:transform-none",
                      r.isDeleted && "opacity-75"
                    )}
                  >
                    <SchoolMark name={r.name} code={r.code} logoUrl={r.logoUrl} size={56} />
                    <span className="min-w-0 flex-1">
                      <span className="font-display block text-[18px] font-semibold leading-snug [overflow-wrap:anywhere]">
                        <bdi>{String(r.name)}</bdi>
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
                        {place && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
                            {place}
                          </span>
                        )}
                        {place && r.code ? <span aria-hidden className="text-muted-foreground/50">·</span> : null}
                        <bdi className="font-mono text-[13px] ltr-nums">{String(r.code ?? "")}</bdi>
                      </span>
                      <span className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <PlanPill tier={r.subscriptionPlan} />
                        {r.isDeleted ? <Badge tone="danger">{t("platform.schools.deletedBadge")}</Badge> : <Badge tone={r.status === "INACTIVE" ? "neutral" : toneFor(String(r.status))}>{statusLabel(String(r.status))}</Badge>}
                        <Badge tone="quiet">{tx(`enums.tenantType.${r.type}`)}</Badge>
                      </span>
                      <span className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-muted-foreground">
                        {students !== undefined && students !== null && (
                          <span className="inline-flex items-center gap-1.5 font-medium text-foreground/80">
                            <Users className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                            {t("platform.schools.factStudents", { n: f.number(Number(students)) })}
                          </span>
                        )}
                        {r.createdAt ? <span>{t("platform.schools.joined")}: {f.date(r.createdAt)}</span> : null}
                      </span>
                    </span>
                    <ChevronRight aria-hidden className="mt-4 h-5 w-5 shrink-0 text-muted-foreground/50 transition group-hover:text-primary rtl:rotate-180" />
                  </Link>
                </li>
              );
            })}
          </ul>
          {q.meta && (
            <div className="surface mt-3 overflow-clip [&>*]:border-t-0">
              <Pagination page={q.meta.page} totalPages={q.meta.totalPages ?? 1} total={q.meta.total} onPage={setPage} />
            </div>
          )}
        </>
      )}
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

/** Which wizard step holds a field, so an error can take the user straight to it. */
const STEP_OF: Record<string, number> = { name: 0, type: 0, city: 0, province: 0, address: 0, phone: 0, email: 0, contactPerson: 0, code: 0, plan: 1, planId: 1, billingCycle: 1, trialDays: 1 };

/**
 * Add a school in three short steps: the school, its plan, and the first person who logs in.
 * Only what is needed is on screen; rare details sit under "More options".
 */
function OnboardModal({ onClose }: { onClose: () => void }) {
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const plans = useApi<unknown>(E.superAdmin.plans);
  const [created, setCreated] = useState<Rec | null>(null);
  const [step, setStep] = useState(0);
  const [missing, setMissing] = useState<Record<string, string>>({});
  const body = useRef<HTMLFormElement | null>(null);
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
  // The code the user did not type: it follows the city until they write their own.
  const [autoCode, setAutoCode] = useState(true);
  // True as soon as the person types a code: a suggestion still on its way must not replace it.
  const typedCode = useRef(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm((p) => ({ ...p, [k]: e.target.value }));
    setMissing((m) => (m[k] ? { ...m, [k]: "" } : m));
  };
  const [provinceChosen, setProvinceChosen] = useState(false);

  const suggest = async (force = false) => {
    if (form.city.trim().length < 2) return;
    try {
      const { data } = await api.get<Rec>(E.superAdmin.suggestCode, { city: form.city.trim() });
      if (data?.code) {
        setCodeError(null);
        if (force) typedCode.current = false;
        setForm((p) => (force || (!typedCode.current && (autoCode || !p.code)) ? { ...p, code: String(data.code) } : p));
        if (force) setAutoCode(true);
      }
    } catch (e) {
      setCodeError((e as Error).message);
    }
  };
  // Live preview: a moment after the city is typed, the code (and so the login IDs) appears.
  useEffect(() => {
    if (!autoCode || form.city.trim().length < 2) return;
    const h = setTimeout(() => void suggest(), 450);
    return () => clearTimeout(h);
  }, [form.city]); // eslint-disable-line react-hooks/exhaustive-deps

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
          // A small school often has one email only: the first person's serves as the school's too.
          email: form.email.trim() || form.adminEmail,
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
        invalidate(E.superAdmin.schools, E.superAdmin.dashboard);
        setCreated(data);
      },
      onError: (e) => {
        const first = Object.keys(e.fieldErrors ?? {})[0];
        if (first && !first.startsWith("admin.")) setStep(STEP_OF[first] ?? 0);
      },
    }
  );
  const fe = { ...save.fieldErrors };
  // The school's email was left to follow the person's: show its error where the user can fix it.
  if (fe.email && !form.email.trim() && !fe["admin.email"]) fe["admin.email"] = fe.email;
  const err = (k: string) => missing[k] || fe[k] || undefined;

  const REQUIRED: [keyof typeof form, string][][] = [
    [
      ["name", t("platform.schools.schoolName")],
      ["city", t("common.city")],
      ["address", t("common.address")],
      ["phone", t("common.phone")],
    ],
    [],
    [
      ["firstName", t("common.firstName")],
      ["lastName", t("common.lastName")],
      ["adminPhone", t("common.phone")],
      ["adminEmail", t("common.email")],
    ],
  ];
  /** True when the step is complete; otherwise marks what is missing and puts the cursor there. */
  const check = (i: number) => {
    const miss = REQUIRED[i]!.filter(([k]) => !form[k].trim());
    if (miss.length === 0) return true;
    setMissing(Object.fromEntries(miss.map(([k, label]) => [k, t("platform.schools.fillIn", { field: label })])));
    requestAnimationFrame(() => body.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
    return false;
  };
  const next = () => {
    if (check(step)) setStep(step + 1);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (step < 2) return next();
    if (check(2)) void save.run();
  };

  const planList = asList<Rec>(plans.data, "plans").filter((p) => p.isActive !== false);
  const planCards = planList.length
    ? TIERS.filter((tier) => planList.some((p) => p.tier === tier)).map((tier) => ({ tier: tier as string, plan: tierPlan(planList, tier) as Rec | undefined }))
    : TIERS.map((tier) => ({ tier: tier as string, plan: undefined as Rec | undefined }));
  const code = form.code.trim().toUpperCase();
  const roleCode = form.role === "ADMIN" ? "ADM" : "PRN";

  if (created) {
    const acc = (created.account ?? {}) as Rec;
    const school = (created.school ?? {}) as Rec;
    const who = `${acc.firstName ?? form.firstName} ${acc.lastName ?? form.lastName}`;
    return (
      <Modal
        open
        onOpenChange={(o) => !o && onClose()}
        title={t("platform.schools.onboarded")}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              {t("platform.ui.done")}
            </Button>
            {school.id ? (
              <Button asChild>
                <Link href={`/super-admin/schools/${school.id}`}>
                  {t("platform.schools.openSchool")} <ArrowRight className="rtl:rotate-180" />
                </Link>
              </Button>
            ) : null}
          </>
        }
      >
        <div className="space-y-4" data-testid="onboard-done">
          <div className="flex items-center gap-3.5">
            <DrawnTick size={52} />
            <div className="min-w-0">
              <p className="font-display text-lg font-semibold leading-snug [overflow-wrap:anywhere]">{String(school.name ?? form.name)}</p>
              <p className="text-sm text-muted-foreground">
                {t("platform.schools.readyLine")} · <span className="font-mono ltr-nums">{String(school.code ?? code)}</span>
              </p>
            </div>
          </div>
          <p className="text-sm leading-relaxed">{t("platform.schools.handOver", { name: who })}</p>
          <CredentialsCard hideTitle school={{ name: String(school.name ?? form.name), logo: (school.logoUrl as string | null) ?? null }} phone={String(acc.phone ?? form.adminPhone)} items={[{ label: `${tx(`enums.role.${acc.role ?? form.role}`)} — ${who}`, uniqueId: String(acc.uniqueId ?? ""), password: (acc.temporaryPassword as string) || form.password || null }]} />
        </div>
      </Modal>
    );
  }

  const labels = [t("platform.schools.stepSchool"), t("platform.schools.stepPlan"), t("platform.schools.stepPerson")];
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("platform.schools.onboard")}
      size="lg"
      footer={
        <>
          {step === 0 ? (
            <Button variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
          ) : (
            <Button variant="outline" onClick={() => setStep(step - 1)}>
              <ArrowLeft className="rtl:rotate-180" /> {t("common.back")}
            </Button>
          )}
          {step < 2 ? (
            <Button type="submit" form="onboard-form" data-testid="onboard-next">
              {t("common.next")} <ArrowRight className="rtl:rotate-180" />
            </Button>
          ) : (
            <Button type="submit" form="onboard-form" loading={save.pending}>
              {t("platform.schools.onboard")}
            </Button>
          )}
        </>
      }
    >
      <form id="onboard-form" ref={body} onSubmit={submit} className="space-y-5" noValidate>
        <Steps step={step} labels={labels} />
        <FormError message={save.error ? save.error.message : null} />

        {step === 0 && (
          <section className="space-y-4" aria-label={labels[0]}>
            <Field label={t("platform.schools.schoolName")} error={err("name")}>
              <Input value={form.name} onChange={set("name")} required autoFocus placeholder={t("platform.schools.namePh")} />
            </Field>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">{t("platform.schools.type")}</p>
              <ChipGroup single label={t("platform.schools.type")} value={[form.type]} onChange={(v) => setForm((p) => ({ ...p, type: v[0] ?? p.type }))} options={["SCHOOL", "COLLEGE", "UNIVERSITY"].map((s) => ({ value: s, label: tx(`enums.tenantType.${s}`) }))} />
            </div>
            <FormGrid>
              <Field label={t("common.city")} error={err("city")}>
                <Input
                  value={form.city}
                  onChange={(e) => {
                    set("city")(e);
                    // Karachi is in Sindh: fill the province for a known city unless the user chose one.
                    const prov = provinceOfCity(e.target.value);
                    if (prov && !provinceChosen) setForm((p) => ({ ...p, province: prov }));
                  }}
                  onBlur={() => (autoCode || !form.code) && void suggest()} placeholder="Lahore" required />
              </Field>
              <Field label={t("common.province")} error={err("province")}>
                <Select
                  value={form.province}
                  onChange={(e) => {
                    setProvinceChosen(true);
                    set("province")(e);
                  }} options={PK_PROVINCES.map((p: string) => ({ value: p, label: tx(provinceKey(p)) }))} />
              </Field>
              <Field label={t("common.address")} error={err("address")} className="sm:col-span-2">
                <Input value={form.address} onChange={set("address")} required />
              </Field>
              <Field label={t("common.phone")} error={err("phone")}>
                <Input type="tel" value={form.phone} onChange={set("phone")} placeholder="042-35761234" required />
              </Field>
              <Field id="onboard-school-code" label={t("platform.schools.code")} hint={t("platform.schools.codeHint")} error={err("code") ?? codeError ?? undefined}>
                <FieldGroup>
                  <Input
                    id="onboard-school-code"
                    aria-invalid={fe.code ? true : undefined}
                    value={form.code}
                    onChange={(e) => {
                      setAutoCode(false);
                      typedCode.current = e.target.value.trim() !== "";
                      set("code")(e);
                    }}
                    className="uppercase ltr-nums"
                    maxLength={12}
                    placeholder="LHR001"
                  />
                  <Button type="button" variant="outline" size="icon" onClick={() => void suggest(true)} aria-label={t("platform.schools.suggest")} title={t("platform.schools.suggest")}>
                    <Wand2 />
                  </Button>
                </FieldGroup>
              </Field>
            </FormGrid>
            {code.length >= 3 && (
              <div className="flex items-center gap-3 rounded-2xl border border-primary/20 bg-primary/[.05] px-3.5 py-3" data-testid="code-preview" aria-live="polite">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] bg-primary/[.12] text-primary" aria-hidden>
                  <KeyRound className="h-[18px] w-[18px]" />
                </span>
                <p className="min-w-0 text-sm leading-snug">
                  {t("platform.schools.codePreview")} <bdi className="font-mono font-semibold ltr-nums">PRN-{code}-0001</bdi>, <bdi className="font-mono font-semibold ltr-nums">STD-{code}-0001</bdi>
                </p>
              </div>
            )}
            <MoreOptions forceOpen={Boolean(err("email") || err("contactPerson"))}>
              <FormGrid>
                <Field label={t("platform.schools.schoolEmail")} optional hint={t("platform.schools.schoolEmailHint")} error={form.email.trim() ? err("email") : undefined}>
                  <Input type="email" value={form.email} onChange={set("email")} />
                </Field>
                <Field label={t("platform.schools.contactPerson")} optional error={err("contactPerson")}>
                  <Input value={form.contactPerson} onChange={set("contactPerson")} />
                </Field>
              </FormGrid>
            </MoreOptions>
          </section>
        )}

        {step === 1 && (
          <section className="space-y-4" aria-label={labels[1]}>
            <p className="text-sm text-muted-foreground">{t("platform.schools.planStepHint")}</p>
            <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t("platform.schools.plan")}>
              {planCards.map(({ tier, plan }) => (
                <ChoiceCard key={tier} checked={form.plan === tier} onSelect={() => setForm((p) => ({ ...p, plan: tier }))} testId={`onboard-plan-${tier}`}>
                  <PlanPill tier={tier} unlessNamed={plan ? planName(plan.name, locale) : tx(`enums.plan.${tier}`)} className="mb-2" />
                  <p className="font-display text-[17px] font-semibold">
                    <PlanName tier={tier} name={plan ? planName(plan.name, locale) : tx(`enums.plan.${tier}`)} />
                  </p>
                  {plan && (
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      {Number(plan.priceMonthly) > 0 ? (
                        <>
                          <span className="font-semibold text-foreground">{f.money(form.billingCycle === "YEARLY" ? plan.priceYearly : plan.priceMonthly)}</span> {form.billingCycle === "YEARLY" ? t("platform.plans.perYear") : t("platform.plans.perMonth")}
                        </>
                      ) : (
                        t("platform.schools.freeForever")
                      )}
                    </p>
                  )}
                </ChoiceCard>
              ))}
            </div>
            {(fe.plan ?? fe.planId) && <p className="text-[13px] font-medium text-[hsl(var(--destructive-ink))]">{fe.plan ?? fe.planId}</p>}
            {form.plan !== "FREE" && (
              <div className="space-y-1.5">
                <p className="text-sm font-medium">{t("platform.schools.billingCycle")}</p>
                <ChipGroup
                  single
                  label={t("platform.schools.billingCycle")}
                  value={[form.billingCycle]}
                  onChange={(v) => setForm((p) => ({ ...p, billingCycle: v[0] ?? p.billingCycle }))}
                  options={[
                    { value: "YEARLY", label: t("platform.schools.yearly") },
                    { value: "MONTHLY", label: t("platform.schools.monthly") },
                  ]}
                />
              </div>
            )}
            <MoreOptions forceOpen={Boolean(fe.trialDays)} defaultOpen={Boolean(form.trialDays)}>
              <Field label={t("platform.schools.trialDays")} optional hint={t("platform.schools.trialHint")} error={fe.trialDays} className="sm:max-w-xs">
                <Input type="number" min={0} max={90} value={form.trialDays} onChange={set("trialDays")} />
              </Field>
            </MoreOptions>
          </section>
        )}

        {step === 2 && (
          <section className="space-y-4" aria-label={labels[2]}>
            <p className="text-sm text-muted-foreground">{t("platform.schools.personStepHint")}</p>
            <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label={t("platform.schools.accountRole")}>
              {(["PRINCIPAL", "ADMIN"] as const).map((r) => (
                <ChoiceCard key={r} checked={form.role === r} onSelect={() => setForm((p) => ({ ...p, role: r }))} className="p-3.5">
                  <p className="font-display font-semibold">{tx(`enums.role.${r}`)}</p>
                  <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{t(r === "PRINCIPAL" ? "platform.schools.rolePrincipalHint" : "platform.schools.roleAdminHint")}</p>
                </ChoiceCard>
              ))}
            </div>
            <FormGrid>
              <Field label={t("common.firstName")} error={err("firstName") ?? fe["admin.firstName"]}>
                <Input value={form.firstName} onChange={set("firstName")} required autoFocus />
              </Field>
              <Field label={t("common.lastName")} error={err("lastName") ?? fe["admin.lastName"]}>
                <Input value={form.lastName} onChange={set("lastName")} required />
              </Field>
              <Field label={t("common.phone")} hint={t("platform.schools.personPhoneHint")} error={err("adminPhone") ?? fe["admin.phone"]}>
                <Input type="tel" value={form.adminPhone} onChange={set("adminPhone")} placeholder="0300-1234567" required />
              </Field>
              <Field label={t("common.email")} error={err("adminEmail") ?? fe["admin.email"]}>
                <Input type="email" value={form.adminEmail} onChange={set("adminEmail")} required />
              </Field>
            </FormGrid>
            {code.length >= 3 && (
              <p className={cn("flex items-center gap-2 rounded-xl bg-muted/60 px-3.5 py-2.5 text-sm")}>
                <KeyRound className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                <span>
                  {t("platform.schools.idWillBe")} <bdi className="font-mono font-semibold ltr-nums">{roleCode}-{code}-0001</bdi>
                </span>
              </p>
            )}
            <MoreOptions forceOpen={Boolean(fe["admin.cnic"] || fe["admin.password"])}>
              <FormGrid>
                <Field label={t("common.cnic")} optional error={fe["admin.cnic"]}>
                  <Input value={form.cnic} onChange={set("cnic")} placeholder="35202-1234567-1" className="ltr-nums" />
                </Field>
                <Field label={t("auth.password")} optional hint={t("platform.schools.passwordHint")} error={fe["admin.password"]}>
                  <PasswordInput value={form.password} onChange={set("password")} autoComplete="new-password" />
                </Field>
              </FormGrid>
            </MoreOptions>
          </section>
        )}
      </form>
    </Modal>
  );
}
