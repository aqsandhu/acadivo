"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Ban, CheckCircle2, Mail, MapPin, Pencil, Phone, Plus, RotateCcw, Trash2, UserPlus, Users } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { hasPermission } from "@/lib/auth/roles";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { PK_PROVINCES, provinceKey } from "@/lib/pakistan";
import { compact, dateInputToISO } from "@/lib/utils";
import { ProgressBar } from "@/components/charts/charts";
import { CredentialsCard } from "@/components/feature/CredentialsCard";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { Avatar } from "@/components/ui/avatar";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { emptyPayment, GrantWarnings, paymentBody, paymentReady, PaymentFields, useDuplicateAwareGrant, type PaymentForm } from "@/components/feature/admin/ManualBilling";

export default function SchoolDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.superAdmin.school(id));
  const s = q.data;
  const [statusAction, setStatusAction] = useState<"ACTIVE" | "INACTIVE" | "SUSPENDED" | "DELETE" | null>(null);
  const [addAccount, setAddAccount] = useState(false);
  const [changePlan, setChangePlan] = useState(false);
  const [editing, setEditing] = useState(false);
  const toast = useToast();
  // A team member may see a school (users' data, subscriptions) without the right to change it.
  const { user } = useAuth();
  const canManage = hasPermission(user?.permissions, "SCHOOLS_MANAGE");
  const canBill = hasPermission(user?.permissions, "SUBSCRIPTIONS_MANAGE");

  if (q.initialLoading)
    return (
      <div className="page-container space-y-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-40" />
        <Skeleton className="h-64" />
      </div>
    );
  if (!s) return <div className="page-container"><ErrorState error={q.error} onRetry={() => void q.reload()} /></div>;

  const limits = (s.limits ?? {}) as Rec;
  /** Plan names are stored in English; in Urdu show the translated tier. */
  const planLabel = (sub: Rec) => {
    const tier = pickStr(sub, "plan.tier") || String(s.subscriptionPlan ?? "");
    return locale === "ur" && tier ? tx(`enums.plan.${tier}`) : pickStr(sub, "plan.name") || tx(`enums.plan.${tier}`);
  };
  const usageRows = [
    { label: t("platform.schools.students"), used: pickNum(limits, "usage.students", "_count.students"), max: pickNum(limits, "limits.students") || pickNum(s, "maxStudents") },
    { label: t("platform.schools.teachers"), used: pickNum(limits, "usage.teachers"), max: pickNum(limits, "limits.teachers") || pickNum(s, "maxTeachers") },
    { label: t("platform.schools.storage"), used: pickNum(limits, "usage.storageMb"), max: pickNum(limits, "limits.storageMb"), unit: "MB" },
    { label: t("platform.schools.sms"), used: pickNum(limits, "usage.smsThisMonth"), max: pickNum(limits, "limits.smsPerMonth") },
  ];
  const subs = asList<Rec>(s.schoolSubscriptions);
  const current = subs[0];
  const restore = async () => {
    try {
      await api.post(E.superAdmin.schoolRestore(id));
      toast.success(t("platform.schools.statusChanged"));
      invalidate(E.superAdmin.school(id), E.superAdmin.schools);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="page-container">
      <Link href="/super-admin/schools" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" /> {t("platform.schools.title")}
      </Link>
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-start gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-lg font-bold text-primary ltr-nums">{String(s.code ?? "").slice(0, 3)}</span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{String(s.name)}</h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span className="font-mono ltr-nums">{String(s.code)}</span>
              <Badge tone="outline">{tx(`enums.tenantType.${s.type}`)}</Badge>
              <Badge tone="outline">{tx(`enums.plan.${s.subscriptionPlan}`)}</Badge>
              {s.isDeleted ? <Badge tone="danger">{t("platform.schools.deletedBadge")}</Badge> : <Badge tone={toneFor(String(s.status))}>{s.status === "INACTIVE" ? t("common.inactive") : tx(`enums.tenantStatus.${s.status}`)}</Badge>}
            </div>
            {s.statusReason && <p className="mt-1 text-sm text-warning">{String(s.statusReason)}</p>}
          </div>
        </div>
        <div className={canManage ? "flex flex-wrap gap-2" : "hidden"}>
          {s.isDeleted ? (
            <Button variant="outline" onClick={() => void restore()}>
              <RotateCcw /> {t("platform.schools.restore")}
            </Button>
          ) : (
            <>
              {s.status !== "ACTIVE" && (
                <Button variant="outline" onClick={() => setStatusAction("ACTIVE")}>
                  <CheckCircle2 /> {t("platform.schools.activate")}
                </Button>
              )}
              {s.status === "ACTIVE" && (
                <Button variant="outline" onClick={() => setStatusAction("INACTIVE")}>
                  {t("platform.schools.deactivate")}
                </Button>
              )}
              {s.status !== "SUSPENDED" && (
                <Button variant="outline" onClick={() => setStatusAction("SUSPENDED")}>
                  <Ban /> {t("platform.schools.suspend")}
                </Button>
              )}
              <Button variant="destructive" onClick={() => setStatusAction("DELETE")}>
                <Trash2 /> {t("platform.schools.deleteSchool")}
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Panel
            title={t("platform.schools.accounts")}
            action={
              !s.isDeleted && (
                <Button size="sm" variant="outline" onClick={() => setAddAccount(true)} className={canManage ? undefined : "hidden"}>
                  <UserPlus /> {t("platform.schools.addAccount")}
                </Button>
              )
            }
          >
            {asList<Rec>(s.accounts).length === 0 ? (
              <EmptyState compact icon={<Users className="h-7 w-7" />} />
            ) : (
              <ul className="divide-y">
                {asList<Rec>(s.accounts).map((a) => (
                  <li key={String(a.id)} className="flex items-center gap-3 py-3">
                    <Avatar name={fullName(a)} size={40} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{fullName(a)}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        <span className="font-mono ltr-nums">{String(a.uniqueId)}</span> · {String(a.email ?? "")}
                      </p>
                    </div>
                    <Badge tone="primary">{tx(`enums.role.${a.role}`)}</Badge>
                    {a.isActive === false && <Badge tone="danger">{t("common.inactive")}</Badge>}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title={t("platform.schools.usage")}>
            <div className="grid gap-5 sm:grid-cols-2">
              {usageRows.map((u) => (
                <div key={u.label}>
                  <div className="mb-1.5 flex items-baseline justify-between text-sm">
                    <span className="text-muted-foreground">{u.label}</span>
                    <span className="font-semibold ltr-nums">
                      {f.number(u.used)}
                      {u.max ? ` / ${f.number(u.max)}` : ""} {u.unit ?? ""}
                    </span>
                  </div>
                  <ProgressBar value={u.used} max={u.max || Math.max(u.used, 1)} tone={u.max && u.used / u.max > 0.9 ? "danger" : u.max && u.used / u.max > 0.75 ? "warning" : "primary"} label={u.label} />
                </div>
              ))}
            </div>
          </Panel>
        </div>
        <div className="space-y-6">
          <Panel
            title={t("platform.schools.subscription")}
            action={
              !s.isDeleted && (
                <Button size="sm" variant="outline" onClick={() => setChangePlan(true)} className={canBill && !s.isDeleted ? undefined : "hidden"}>
                  {t("platform.schools.changePlan")}
                </Button>
              )
            }
          >
            {current ? (
              <div className="space-y-2">
                <p className="text-xl font-bold">{planLabel(current)}</p>
                <div className="flex flex-wrap gap-2">
                  <Badge tone={toneFor(String(current.status))}>{tx(`platform.plans.subStatus.${current.status}`)}</Badge>
                  {limits.expired && <Badge tone="danger">{tx("platform.plans.subStatus.EXPIRED")}</Badge>}
                </div>
                <p className="text-sm text-muted-foreground">{t("platform.schools.endsOn", { date: f.date(current.endDate) })}</p>
                {current.amountPaid != null && <p className="text-sm">{t("platform.schools.amountPaid")}: <span className="font-semibold">{f.money(current.amountPaid)}</span></p>}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t("platform.schools.noPlan")}</p>
            )}
            {subs.length > 1 && (
              <ul className="mt-4 space-y-1.5 border-t pt-3 text-xs text-muted-foreground">
                {subs.slice(1, 6).map((x) => (
                  <li key={String(x.id)} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5">
                      {planLabel(x)}
                      {x.status ? <Badge tone={toneFor(String(x.status))}>{tx(`platform.plans.subStatus.${x.status}`)}</Badge> : null}
                    </span>
                    <span>
                      {f.date(x.startDate)} – {f.date(x.endDate)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel
            title={t("common.details")}
            action={
              !s.isDeleted &&
              canManage && (
                <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                  <Pencil /> {t("common.edit")}
                </Button>
              )
            }
          >
            <dl className="space-y-3 text-sm">
              <div className="flex gap-2">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <dd>
                  {String(s.address ?? "")}
                  <br />
                  {[s.city, s.province ? tx(provinceKey(String(s.province))) : ""].filter(Boolean).join(", ")}
                </dd>
              </div>
              <div className="flex gap-2">
                <Phone className="h-4 w-4 text-muted-foreground" aria-hidden />
                <dd className="ltr-nums">{String(s.phone ?? "")}</dd>
              </div>
              <div className="flex gap-2">
                <Mail className="h-4 w-4 text-muted-foreground" aria-hidden />
                <dd className="break-all">{String(s.email ?? "")}</dd>
              </div>
              <div className="grid grid-cols-2 gap-2 border-t pt-3">
                <div>
                  <dt className="text-xs text-muted-foreground">{t("platform.schools.students")}</dt>
                  <dd className="font-semibold ltr-nums">{f.number(pickNum(s, "_count.students"))}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">{t("platform.schools.teachers")}</dt>
                  <dd className="font-semibold ltr-nums">{f.number(pickNum(s, "_count.teachers"))}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">{t("nav.parents")}</dt>
                  <dd className="font-semibold ltr-nums">{f.number(pickNum(s, "_count.parents"))}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">{t("platform.schools.activeUsers30d")}</dt>
                  <dd className="font-semibold ltr-nums">{f.number(pickNum(s, "activeUsers30d"))}</dd>
                </div>
              </div>
              <p className="border-t pt-3 text-xs text-muted-foreground">
                {t("platform.schools.joined")}: {f.date(s.createdAt)}
              </p>
            </dl>
          </Panel>
        </div>
      </div>

      {statusAction && <StatusModal schoolId={id} action={statusAction} onClose={() => setStatusAction(null)} />}
      {addAccount && <AccountModal schoolId={id} onClose={() => setAddAccount(false)} />}
      {changePlan && <PlanModal schoolId={id} onClose={() => setChangePlan(false)} />}
      {editing && <EditSchoolModal school={s} onClose={() => setEditing(false)} />}
    </div>
  );
}

function StatusModal({ schoolId, action, onClose }: { schoolId: string; action: "ACTIVE" | "INACTIVE" | "SUSPENDED" | "DELETE"; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [notify, setNotify] = useState(true);
  const m = useMutation(
    () =>
      action === "DELETE"
        ? api.delete(E.superAdmin.school(schoolId), { body: compact({ reason }) })
        : api.patch(E.superAdmin.schoolStatus(schoolId), compact({ status: action, reason, notify })),
    {
      onSuccess: () => {
        toast.success(t("platform.schools.statusChanged"));
        invalidate(E.superAdmin.school(schoolId), E.superAdmin.schools, E.superAdmin.dashboard);
        onClose();
      },
    }
  );
  const title =
    action === "DELETE" ? t("platform.schools.deleteSchool") : action === "ACTIVE" ? t("platform.schools.activate") : action === "INACTIVE" ? t("platform.schools.deactivate") : t("platform.schools.suspend");
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={title}
      description={action === "DELETE" ? t("platform.schools.deleteWarn") : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant={action === "ACTIVE" ? "default" : "destructive"} loading={m.pending} onClick={() => void m.run()}>
            {title}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={m.error?.message} />
        {action !== "ACTIVE" && (
          <Field label={t("platform.schools.reason")} optional error={m.fieldErrors.reason}>
            <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        {action !== "DELETE" && (
          <label className="flex items-center gap-3 text-sm font-medium">
            <Checkbox checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            {t("comms.notices.notify")}
          </label>
        )}
      </div>
    </Modal>
  );
}

function AccountModal({ schoolId, onClose }: { schoolId: string; onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const [created, setCreated] = useState<Rec | null>(null);
  const [form, setForm] = useState({ role: "ADMIN", firstName: "", lastName: "", email: "", phone: "", cnic: "", password: "" });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation(() => api.post<Rec>(E.superAdmin.schoolAccounts(schoolId), compact(form)), {
    onSuccess: ({ data }) => {
      toast.success(t("common.savedOk"));
      invalidate(E.superAdmin.school(schoolId));
      setCreated(data);
    },
  });
  const fe = m.fieldErrors;
  if (created) {
    const u = ((created.user ?? created) as Rec) ?? {};
    return (
      <Modal open onOpenChange={(o) => !o && onClose()} title={t("platform.schools.addAccount")} footer={<Button onClick={onClose}>{t("common.close")}</Button>}>
        <CredentialsCard items={[{ label: `${tx(`enums.role.${u.role ?? form.role}`)} — ${fullName(u)}`, uniqueId: String(u.uniqueId ?? ""), password: (created.temporaryPassword as string) ?? null }]} />
      </Modal>
    );
  }
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("platform.schools.addAccount")}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="acc-form" loading={m.pending}>
            <Plus /> {t("common.create")}
          </Button>
        </>
      }
    >
      <form
        id="acc-form"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void m.run();
        }}
        className="space-y-4"
        noValidate
      >
        <FormError message={m.error?.message} />
        <FormGrid>
          <Field label={t("platform.schools.accountRole")}>
            <Select value={form.role} onChange={set("role")} options={["PRINCIPAL", "ADMIN"].map((r) => ({ value: r, label: tx(`enums.role.${r}`) }))} />
          </Field>
          <div className="hidden sm:block" />
          <Field label={t("common.firstName")} error={fe.firstName}>
            <Input value={form.firstName} onChange={set("firstName")} />
          </Field>
          <Field label={t("common.lastName")} error={fe.lastName}>
            <Input value={form.lastName} onChange={set("lastName")} />
          </Field>
          <Field label={t("common.email")} error={fe.email}>
            <Input type="email" value={form.email} onChange={set("email")} />
          </Field>
          <Field label={t("common.phone")} error={fe.phone}>
            <Input type="tel" value={form.phone} onChange={set("phone")} placeholder="0300-1234567" />
          </Field>
          <Field label={t("common.cnic")} optional error={fe.cnic}>
            <Input value={form.cnic} onChange={set("cnic")} className="ltr-nums" />
          </Field>
          <Field label={t("auth.password")} optional hint={t("platform.schools.passwordHint")} error={fe.password}>
            <PasswordInput value={form.password} onChange={set("password")} autoComplete="new-password" />
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}

function PlanModal({ schoolId, onClose }: { schoolId: string; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const plans = asList<Rec>(useApi<unknown>(E.superAdmin.plans).data, "plans");
  const [form, setForm] = useState({ planId: "", billingCycle: "YEARLY", durationMonths: "12", status: "ACTIVE", startDate: "", autoRenew: false, extend: false, note: "" });
  // Manual grant (no payment gateway yet): the payment received by bank transfer, JazzCash, cash…
  const [payment, setPayment] = useState<PaymentForm>(emptyPayment());
  const [warnings, setWarnings] = useState<string[]>([]);
  const { send, dialog } = useDuplicateAwareGrant();
  const m = useMutation(
    () =>
      send((allowDuplicateReference) =>
        api.post<Rec>(E.superAdmin.schoolSubscription(schoolId), {
          ...compact({
            planId: form.planId,
            billingCycle: form.billingCycle,
            durationMonths: form.durationMonths ? Number(form.durationMonths) : undefined,
            status: form.status,
            startDate: dateInputToISO(form.startDate),
            note: form.note.trim() || undefined,
          }),
          autoRenew: form.autoRenew,
          extend: form.extend,
          force: true,
          ...(paymentBody(payment) ? { payment: paymentBody(payment) } : {}),
          ...(allowDuplicateReference ? { allowDuplicateReference: true } : {}),
        })
      ),
    {
      onSuccess: (r) => {
        toast.success(t("common.savedOk"));
        invalidate(E.superAdmin.school(schoolId), E.superAdmin.schools, E.superAdmin.subscriptions, E.superAdmin.payments);
        const w = asList<string>(r.data?.warnings);
        if (w.length) setWarnings(w);
        else onClose();
      },
    }
  );
  const fe = m.fieldErrors;
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("platform.schools.changePlan")}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} disabled={!form.planId || !paymentReady(payment) || warnings.length > 0} onClick={() => void m.run()}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      {dialog}
      <div className="space-y-4">
        <FormError message={m.error?.message} />
        <GrantWarnings warnings={warnings} />
        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t("platform.schools.plan")}>
          {plans
            .filter((p) => p.isActive !== false)
            .map((p) => (
              <button
                type="button"
                role="radio"
                aria-checked={form.planId === p.id}
                key={String(p.id)}
                onClick={() => setForm((x) => ({ ...x, planId: String(p.id) }))}
                className={`rounded-xl border p-4 text-start transition ${form.planId === p.id ? "border-primary bg-primary/5 ring-2 ring-primary/30" : "hover:bg-muted/50"}`}
              >
                <p className="font-semibold">{String(p.name)}</p>
                <p className="text-xs text-muted-foreground">{tx(`enums.plan.${p.tier}`)}</p>
                <p className="mt-2 text-sm">
                  <span className="font-bold">{f.money(p.priceMonthly)}</span> {t("platform.plans.perMonth")} · <span className="font-bold">{f.money(p.priceYearly)}</span> {t("platform.plans.perYear")}
                </p>
              </button>
            ))}
        </div>
        {fe.planId && <p className="text-xs text-destructive">{fe.planId}</p>}
        <FormGrid cols={3}>
          <Field label={t("platform.schools.billingCycle")}>
            <Select value={form.billingCycle} onChange={set("billingCycle")} options={[{ value: "YEARLY", label: t("platform.schools.yearly") }, { value: "MONTHLY", label: t("platform.schools.monthly") }]} />
          </Field>
          <Field label={t("platform.schools.durationMonths")} error={fe.durationMonths}>
            <Input type="number" min={1} max={60} value={form.durationMonths} onChange={set("durationMonths")} />
          </Field>
          <Field label={t("common.status")}>
            <Select value={form.status} onChange={set("status")} options={[{ value: "ACTIVE", label: tx("platform.plans.subStatus.ACTIVE") }, { value: "TRIAL", label: tx("platform.plans.subStatus.TRIAL") }]} />
          </Field>
          <Field label={t("platform.plans.start")} optional error={fe.startDate}>
            <Input type="date" value={form.startDate} onChange={set("startDate")} />
          </Field>
        </FormGrid>
        <label className="flex items-center gap-3 text-sm font-medium">
          <Checkbox checked={form.autoRenew} onChange={(e) => setForm((p) => ({ ...p, autoRenew: e.target.checked }))} />
          {t("platform.schools.autoRenew")}
        </label>
        <label className="flex items-start gap-3 text-sm font-medium">
          <Checkbox checked={form.extend} onChange={(e) => setForm((p) => ({ ...p, extend: e.target.checked }))} />
          {t("platform.grants.extend")}
        </label>
        <PaymentFields value={payment} onChange={setPayment} errors={fe} />
        <Field label={t("platform.grants.note")} optional error={fe.note}>
          <Textarea rows={2} maxLength={500} value={form.note} onChange={(e) => setForm((p) => ({ ...p, note: e.target.value }))} />
        </Field>
      </div>
    </Modal>
  );
}

/** Correct an institute's name, type, address and contact details (PUT /super-admin/schools/:id). */
function EditSchoolModal({ school, onClose }: { school: Rec; onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const id = String(school.id);
  const str = (k: string) => (school[k] == null ? "" : String(school[k]));
  const [form, setForm] = useState({
    name: str("name"),
    type: str("type") || "SCHOOL",
    city: str("city"),
    province: str("province") || PK_PROVINCES[0],
    address: str("address"),
    phone: str("phone"),
    email: str("email"),
    contactPerson: str("contactPerson"),
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation(
    () =>
      api.put<Rec>(E.superAdmin.school(id), {
        ...compact({ name: form.name, type: form.type, city: form.city, province: form.province, address: form.address, phone: form.phone, email: form.email }),
        contactPerson: form.contactPerson.trim() || null,
      }),
    {
      onSuccess: () => {
        toast.success(t("platform.schools.detailsSaved"));
        invalidate(E.superAdmin.school(id), E.superAdmin.schools, E.superAdmin.dashboard);
        onClose();
      },
    }
  );
  const fe = m.fieldErrors;
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("platform.schools.editDetails")}
      description={`${str("name")} · ${str("code")}`}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="edit-school-form" loading={m.pending}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form
        id="edit-school-form"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void m.run();
        }}
        className="space-y-4"
        noValidate
      >
        <FormError message={m.error?.message} />
        <FormGrid>
          <Field label={t("platform.schools.schoolName")} error={fe.name} className="sm:col-span-2">
            <Input value={form.name} onChange={set("name")} required />
          </Field>
          <Field label={t("platform.schools.type")} error={fe.type}>
            <Select value={form.type} onChange={set("type")} options={["SCHOOL", "COLLEGE", "UNIVERSITY"].map((v) => ({ value: v, label: tx(`enums.tenantType.${v}`) }))} />
          </Field>
          <Field label={t("common.province")} error={fe.province}>
            <Select value={form.province} onChange={set("province")} options={PK_PROVINCES.map((p: string) => ({ value: p, label: tx(provinceKey(p)) }))} />
          </Field>
          <Field label={t("common.city")} error={fe.city}>
            <Input value={form.city} onChange={set("city")} required />
          </Field>
          <Field label={t("platform.schools.contactPerson")} optional error={fe.contactPerson}>
            <Input value={form.contactPerson} onChange={set("contactPerson")} />
          </Field>
          <Field label={t("common.address")} error={fe.address} className="sm:col-span-2">
            <Input value={form.address} onChange={set("address")} required />
          </Field>
          <Field label={t("common.phone")} error={fe.phone}>
            <Input type="tel" value={form.phone} onChange={set("phone")} required />
          </Field>
          <Field label={t("common.email")} error={fe.email}>
            <Input type="email" value={form.email} onChange={set("email")} required />
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}
