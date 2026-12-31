"use client";

import { Suspense, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, ArrowLeft, Ban, CalendarClock, CheckCircle2, CreditCard, GraduationCap, Mail, MapPin, Pencil, Phone, Plus, PowerOff, Receipt, RotateCcw, Trash2, UserCog, UserPlus, Users, UsersRound, Zap } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { AREA, type Area } from "@/lib/areas";
import { useAuth } from "@/lib/auth/AuthProvider";
import { hasPermission } from "@/lib/auth/roles";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { PK_PROVINCES, provinceKey } from "@/lib/pakistan";
import { planName } from "@/lib/planText";
import { cn, compact, dateInputToISO } from "@/lib/utils";
import { ProgressBar } from "@/components/charts/charts";
import { CredentialsCard, type SlipSchool } from "@/components/feature/CredentialsCard";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { AreaIcon } from "@/components/ui/area-icon";
import { Avatar } from "@/components/ui/avatar";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ChipGroup } from "@/components/ui/chips";
import { Modal } from "@/components/ui/dialog";
import { DocumentTitle } from "@/components/ui/document-title";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { emptyPayment, GrantWarnings, paymentBody, paymentReady, PaymentFields, useDuplicateAwareGrant, type PaymentForm } from "@/components/feature/admin/ManualBilling";
import { ChoiceCard, MoreOptions, PlanName, PlanPill, SchoolMark, tierArea } from "../../_parts";
import { tierPlan } from "../../_access";
import { DateField } from "@/components/ui/date-field";

type StatusAction = "ACTIVE" | "INACTIVE" | "SUSPENDED" | "DELETE";
const DAY = 86_400_000;

export default function SchoolDetailPage() {
  return (
    <Suspense>
      <SchoolDetail />
    </Suspense>
  );
}

function SchoolDetail() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.superAdmin.school(id));
  const s = q.data;
  const [statusAction, setStatusAction] = useState<StatusAction | null>(null);
  const [addAccount, setAddAccount] = useState(false);
  // Opened straight from "Record a payment" on the payments page: ?pay=1 (or ?plan=1 for a plan change).
  const [planMode, setPlanMode] = useState<"plan" | "pay" | null>(params?.get("pay") === "1" ? "pay" : params?.get("plan") === "1" ? "plan" : null);
  const [editing, setEditing] = useState(false);
  const toast = useToast();
  // A team member may see a school (users' data, subscriptions) without the right to change it.
  const { user } = useAuth();
  const canManage = hasPermission(user?.permissions, "SCHOOLS_MANAGE");
  const canBill = hasPermission(user?.permissions, "SUBSCRIPTIONS_MANAGE");
  const canSeePeople = hasPermission(user?.permissions, "USERS_DATA_VIEW");
  const pays = useApi<Rec[]>(canBill ? E.superAdmin.payments : null, { tenantId: id, limit: 5 });

  if (q.initialLoading)
    return (
      <div className="page-container space-y-4">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-40" />
        <Skeleton className="h-28" />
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
  const tier = (current ? pickStr(current, "plan.tier") : "") || String(s.subscriptionPlan ?? "FREE");
  const endMs = current?.endDate ? new Date(String(current.endDate)).getTime() : NaN;
  const daysLeft = Number.isFinite(endMs) ? Math.ceil((endMs - Date.now()) / DAY) : null;
  const expired = Boolean(limits.expired) || (daysLeft !== null && daysLeft < 0) || current?.status === "EXPIRED";
  const endingSoon = !expired && daysLeft !== null && daysLeft <= 30 && tier !== "FREE";
  const payments = asList<Rec>(pays.data);
  const accounts = asList<Rec>(s.accounts);
  const deleted = Boolean(s.isDeleted);
  const status = String(s.status ?? "");
  const closePlan = () => {
    setPlanMode(null);
    if (params?.get("pay") || params?.get("plan")) router.replace(`/super-admin/schools/${id}`);
  };
  const restore = async () => {
    try {
      await api.post(E.superAdmin.schoolRestore(id));
      toast.success(t("platform.schools.statusChanged"));
      invalidate(E.superAdmin.school(id), E.superAdmin.schools);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const facts: { icon: ReactNode; area: Area; label: string; value: number }[] = [
    { icon: <GraduationCap />, area: "slate", label: t("platform.schools.students"), value: pickNum(s, "limits.usage.students", "_count.students") },
    { icon: <UserCog />, area: "slate", label: t("platform.schools.teachers"), value: pickNum(s, "_count.teachers") },
    { icon: <UsersRound />, area: "slate", label: t("nav.parents"), value: pickNum(s, "_count.parents") },
    { icon: <Zap />, area: "leaf", label: t("platform.schools.activeUsers30d"), value: pickNum(s, "activeUsers30d") },
  ];

  return (
    <div className="page-container">
      <DocumentTitle title={String(s.name)} />
      {/* The way back leads to a page this person may open: the schools list needs "manage schools". */}
      <Link href={canManage ? "/super-admin/schools" : canBill ? "/super-admin/payments" : "/super-admin/users"} className="mb-3 inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" /> {canManage ? t("platform.schools.title") : canBill ? t("nav.payments") : t("nav.allUsers")}
      </Link>

      <div className="space-y-5">
        {/* What is unusual about this school comes first, with the way out beside it. */}
        {deleted ? (
          <StateBanner tone="danger" icon={<Trash2 />} title={t("platform.schools.bannerDeleted")} body={t("platform.schools.bannerDeletedBody")}>
            {canManage && (
              <Button onClick={() => void restore()}>
                <RotateCcw /> {t("platform.schools.restore")}
              </Button>
            )}
          </StateBanner>
        ) : status !== "ACTIVE" ? (
          <StateBanner
            tone={status === "SUSPENDED" ? "danger" : "warning"}
            icon={status === "SUSPENDED" ? <Ban /> : status === "PENDING" ? <CalendarClock /> : <PowerOff />}
            title={t(status === "SUSPENDED" ? "platform.schools.bannerSuspended" : status === "PENDING" ? "platform.schools.bannerPending" : "platform.schools.bannerInactive")}
            body={s.statusReason ? `${t("platform.schools.reasonGiven")} ${String(s.statusReason)}` : t("platform.schools.bannerOffBody")}
          >
            {canManage && (
              <Button onClick={() => setStatusAction("ACTIVE")}>
                <CheckCircle2 /> {t("platform.schools.activate")}
              </Button>
            )}
          </StateBanner>
        ) : s.statusReason ? (
          <p className="text-sm text-[hsl(var(--warning-ink))]">{String(s.statusReason)}</p>
        ) : null}

        {/* Who they are. */}
        <section className="surface overflow-hidden" data-testid="school-header">
          <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:p-6">
            <SchoolMark name={s.name} code={s.code} logoUrl={s.logoUrl} size={64} />
            <div className="min-w-0 flex-1">
              <h1 className="font-display text-[22px] font-semibold leading-tight [overflow-wrap:anywhere] sm:text-[28px]">{String(s.name)}</h1>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[13px] font-semibold text-foreground ltr-nums">{String(s.code)}</span>
                <span>{tx(`enums.tenantType.${s.type}`)}</span>
                {s.city ? (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5" aria-hidden /> {String(s.city)}
                  </span>
                ) : null}
                {deleted ? <Badge tone="danger">{t("platform.schools.deletedBadge")}</Badge> : status === "ACTIVE" ? <Badge tone="quiet">{tx("enums.tenantStatus.ACTIVE")}</Badge> : <Badge tone={status === "INACTIVE" ? "neutral" : toneFor(status)}>{status === "INACTIVE" ? t("common.inactive") : tx(`enums.tenantStatus.${status}`)}</Badge>}
              </p>
            </div>
            {!deleted && canManage && (
              <Button variant="outline" onClick={() => setEditing(true)} className="self-start sm:self-center">
                <Pencil /> {t("platform.schools.editDetails")}
              </Button>
            )}
          </div>
          <dl className="grid grid-cols-2 border-t sm:grid-cols-4">
            {facts.map((x, i) => (
              <div key={x.label} className={cn("flex items-center gap-3 px-5 py-3.5 sm:px-6", i % 2 === 1 && "border-s", i >= 2 && "border-t sm:border-t-0", i === 2 && "sm:border-s")}>
                <AreaIcon area={x.area} size={36}>
                  {x.icon}
                </AreaIcon>
                <div className="min-w-0">
                  <dd className="num-block font-display text-xl font-semibold leading-tight">{f.number(x.value)}</dd>
                  <dt className="text-xs leading-snug text-muted-foreground">{x.label}</dt>
                </div>
              </div>
            ))}
          </dl>
        </section>

        {/* The plan: what they are on, until when, and the two money jobs. */}
        <section className={cn("surface relative overflow-hidden p-5 sm:p-6", AREA[tierArea(tier)].wash)} data-testid="school-plan" aria-label={t("platform.schools.subscription")}>
          <span aria-hidden className={cn("absolute inset-y-0 start-0 w-1.5", AREA[tierArea(tier)].bar)} />
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
            <div className="flex min-w-0 flex-1 items-start gap-3.5">
              <AreaIcon area={tierArea(tier)} solid size={48}>
                <CreditCard />
              </AreaIcon>
              <div className="min-w-0">
                <p className="text-sm text-muted-foreground">{t("platform.schools.subscription")}</p>
                <p className="font-display flex flex-wrap items-center gap-2 text-[22px] font-semibold leading-tight">
                  {current ? planLabel(current) : tx(`enums.plan.${tier}`)}
                  {current && current.status !== "ACTIVE" && !expired && <Badge tone={toneFor(String(current.status))}>{tx(`platform.plans.subStatus.${current.status}`)}</Badge>}
                  {expired && <Badge tone="danger">{tx("platform.plans.subStatus.EXPIRED")}</Badge>}
                </p>
                {current ? (
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
                    <span className={cn(endingSoon && "font-medium text-[hsl(var(--warning-ink))]", expired && "font-medium text-[hsl(var(--destructive-ink))]")}>
                      {expired ? t("platform.schools.endedOn", { date: f.date(current.endDate) }) : tier === "FREE" && !endingSoon ? t("platform.schools.freeForever") : t("platform.schools.endsOn", { date: f.date(current.endDate) })}
                      {!expired && daysLeft !== null && daysLeft <= 60 ? ` · ${t("platform.schools.daysLeft", { n: f.number(Math.max(0, daysLeft)) })}` : ""}
                    </span>
                    {current.amountPaid != null && (
                      <span>
                        {t("platform.schools.amountPaid")}: <span className="font-semibold text-foreground">{f.money(current.amountPaid)}</span>
                      </span>
                    )}
                  </p>
                ) : (
                  <p className="mt-1 text-sm text-muted-foreground">{t(tier === "FREE" ? "platform.schools.freeForever" : "platform.schools.noPlan")}</p>
                )}
              </div>
            </div>
            {!deleted && (
              <div className={canBill ? "flex flex-col gap-2 sm:flex-row" : "hidden"}>
                <Button variant="outline" onClick={() => setPlanMode("pay")} data-testid="record-payment">
                  <Receipt /> {t("platform.dash.jobPayment")}
                </Button>
                <Button onClick={() => setPlanMode("plan")} data-testid="change-plan">
                  {t("platform.schools.changePlan")}
                </Button>
              </div>
            )}
          </div>
        </section>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="space-y-5 lg:col-span-2">
            <Panel
              title={t("platform.schools.accounts")}
              description={t("platform.schools.accountsHint")}
              action={
                !deleted && (
                  <Button size="sm" variant="outline" onClick={() => setAddAccount(true)} className={canManage ? undefined : "hidden"}>
                    <UserPlus /> {t("platform.schools.addAccount")}
                  </Button>
                )
              }
            >
              {accounts.length === 0 ? (
                <EmptyState compact icon={<Users className="h-7 w-7" />} title={t("platform.schools.noAccounts")} />
              ) : (
                <ul className="divide-y">
                  {accounts.map((a) => (
                    <li key={String(a.id)} className="relative flex items-center gap-3 py-3">
                      <Avatar name={fullName(a)} size={40} />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium [overflow-wrap:anywhere]">
                          {canSeePeople ? (
                            <Link href={`/super-admin/users?school=${encodeURIComponent(String(s.code ?? ""))}&open=${String(a.id)}`} className="rounded after:absolute after:inset-0 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                              {fullName(a)}
                            </Link>
                          ) : (
                            fullName(a)
                          )}
                        </p>
                        <p className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
                          <span className="font-mono ltr-nums">{String(a.uniqueId)}</span>
                          {a.email ? ` · ${String(a.email)}` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center">
                        <Badge tone="primary">{tx(`enums.role.${a.role}`)}</Badge>
                        {a.isActive === false && <Badge tone="danger">{t("common.inactive")}</Badge>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {canSeePeople && (
                <Link href={`/super-admin/users?school=${encodeURIComponent(String(s.code ?? ""))}`} className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline" data-testid="school-people">
                  <UsersRound className="h-4 w-4" aria-hidden /> {t("platform.schools.allPeople")}
                </Link>
              )}
            </Panel>

            {canBill && (
              <Panel
                title={t("platform.schools.paymentsTitle")}
                action={
                  payments.length > 0 && (
                    <Button asChild size="sm" variant="ghost">
                      <Link href={`/super-admin/payments?q=${encodeURIComponent(String(s.code ?? ""))}`}>{t("common.viewAll")}</Link>
                    </Button>
                  )
                }
              >
                {pays.initialLoading ? (
                  <Skeleton className="h-20" />
                ) : payments.length === 0 ? (
                  <EmptyState
                    compact
                    area="marigold"
                    title={t("platform.schools.noPayments")}
                    action={
                      !deleted ? (
                        <Button size="sm" variant="outline" onClick={() => setPlanMode("pay")}>
                          <Plus /> {t("platform.dash.jobPayment")}
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  <ul className="divide-y">
                    {payments.map((p) => (
                      <li key={String(p.id)} className="flex items-center gap-3 py-3">
                        <AreaIcon area="marigold" size={38}>
                          <Receipt />
                        </AreaIcon>
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">
                            {tx(`platform.payments.kind.${p.kind}`)}
                            {p.tier ? ` · ${tx(`enums.plan.${p.tier}`)}` : ""}
                          </p>
                          <p className="text-[13px] text-muted-foreground">
                            {f.date(p.paidAt ?? p.createdAt)} · {p.gateway === "OFFLINE" ? tx(`enums.payment.${p.method}`) : t("platform.payments.online")}
                            {pickStr(p, "reference") ? <span className="font-mono ltr-nums"> · {pickStr(p, "reference")}</span> : null}
                          </p>
                        </div>
                        <div className="shrink-0 text-end">
                          <p className="font-display font-semibold ltr-nums">{f.money(pickNum(p, "amount"))}</p>
                          {p.status !== "COMPLETED" && <Badge tone={p.status === "FAILED" ? "danger" : "warning"}>{tx(`platform.payments.status.${p.status}`, String(p.status))}</Badge>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            )}

            <Panel title={t("platform.schools.usage")} description={t("platform.schools.usageHint")}>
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

          <div className="space-y-5">
            <Panel title={t("platform.schools.contact")}>
              <dl className="space-y-3 text-sm">
                <div className="flex gap-2.5">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <dd>
                    {String(s.address ?? "")}
                    <br />
                    {[s.city, s.province ? tx(provinceKey(String(s.province))) : ""].filter(Boolean).join(", ")}
                  </dd>
                </div>
                {s.phone ? (
                  <div className="flex gap-2.5">
                    <Phone className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                    <dd>
                      <a href={`tel:${String(s.phone)}`} className="ltr-nums font-medium hover:underline">
                        {String(s.phone)}
                      </a>
                    </dd>
                  </div>
                ) : null}
                {s.email ? (
                  <div className="flex gap-2.5">
                    <Mail className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                    <dd className="break-all">
                      <a href={`mailto:${String(s.email)}`} className="hover:underline">
                        {String(s.email)}
                      </a>
                    </dd>
                  </div>
                ) : null}
                {s.contactPerson ? (
                  <div className="flex gap-2.5">
                    <Users className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                    <dd>{String(s.contactPerson)}</dd>
                  </div>
                ) : null}
                <p className="border-t pt-3 text-xs text-muted-foreground">
                  {t("platform.schools.joined")}: {f.date(s.createdAt)}
                </p>
              </dl>
            </Panel>
            {subs.length > 1 && (
              <Panel title={t("platform.schools.planHistory")}>
                <ul className="space-y-3 text-sm">
                  {subs.slice(1, 6).map((x) => (
                    <li key={String(x.id)} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <span className="flex items-center gap-1.5 font-medium">
                        {planLabel(x)}
                        {x.status ? <Badge tone={toneFor(String(x.status))}>{tx(`platform.plans.subStatus.${x.status}`)}</Badge> : null}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {f.date(x.startDate)} – {f.date(x.endDate)}
                      </span>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
          </div>
        </div>

        {/* Dangerous actions sit last, apart, each with what it does. */}
        {!deleted && canManage && (
          <section className="rounded-[20px] border border-destructive/25 bg-destructive/[.03] p-5 sm:p-6" aria-labelledby="danger-zone" data-testid="danger-zone">
            <h2 id="danger-zone" className="flex items-center gap-2 text-[17px] font-semibold text-[hsl(var(--destructive-ink))]">
              <AlertTriangle className="h-5 w-5" aria-hidden /> {t("platform.schools.dangerZone")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">{t("platform.schools.dangerHint")}</p>
            <ul className="mt-4 divide-y divide-destructive/15 rounded-2xl border border-destructive/15 bg-card">
              {status === "ACTIVE" && (
                <DangerRow title={t("platform.schools.deactivate")} body={t("platform.schools.deactivateWhat")}>
                  <Button variant="outline" onClick={() => setStatusAction("INACTIVE")}>
                    <PowerOff /> {t("platform.schools.deactivate")}
                  </Button>
                </DangerRow>
              )}
              {status !== "SUSPENDED" && (
                <DangerRow title={t("platform.schools.suspend")} body={t("platform.schools.suspendWhat")}>
                  <Button variant="outline" onClick={() => setStatusAction("SUSPENDED")}>
                    <Ban /> {t("platform.schools.suspend")}
                  </Button>
                </DangerRow>
              )}
              <DangerRow title={t("platform.schools.deleteSchool")} body={t("platform.schools.deleteWarn")}>
                <Button variant="destructive" onClick={() => setStatusAction("DELETE")}>
                  <Trash2 /> {t("platform.schools.deleteSchool")}
                </Button>
              </DangerRow>
            </ul>
          </section>
        )}
      </div>

      {statusAction && <StatusModal schoolId={id} schoolName={String(s.name)} people={pickNum(s, "_count.students") + pickNum(s, "_count.teachers") + pickNum(s, "_count.parents")} action={statusAction} onClose={() => setStatusAction(null)} />}
      {addAccount && <AccountModal schoolId={id} school={{ name: String(s.name ?? ""), logo: (s.logoUrl as string | null) ?? null }} onClose={() => setAddAccount(false)} />}
      {planMode && canBill && !deleted && <PlanModal schoolId={id} mode={planMode} current={current} currentTier={tier} onClose={closePlan} />}
      {editing && <EditSchoolModal school={s} onClose={() => setEditing(false)} />}
    </div>
  );
}

function StateBanner({ tone, icon, title, body, children }: { tone: "danger" | "warning"; icon: ReactNode; title: string; body?: string; children?: ReactNode }) {
  return (
    <div role="status" className={cn("flex flex-col gap-3 rounded-[20px] border p-4 sm:flex-row sm:items-center sm:p-5", tone === "danger" ? "border-destructive/30 bg-destructive/[.07]" : "border-warning/40 bg-warning/10")}>
      <span aria-hidden className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] [&_svg]:h-5 [&_svg]:w-5", tone === "danger" ? "bg-destructive/[.14] text-[hsl(var(--destructive-ink))]" : "bg-warning/25 text-[hsl(var(--warning-ink))]")}>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{title}</p>
        {body && <p className="mt-0.5 text-sm text-foreground/75">{body}</p>}
      </div>
      {children}
    </div>
  );
}

function DangerRow({ title, body, children }: { title: string; body: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="font-medium">{title}</p>
        <p className="mt-0.5 max-w-xl text-sm text-muted-foreground">{body}</p>
      </div>
      <div className="shrink-0 [&>button]:w-full sm:[&>button]:w-auto">{children}</div>
    </li>
  );
}

function StatusModal({ schoolId, schoolName, people, action, onClose }: { schoolId: string; schoolName: string; people: number; action: StatusAction; onClose: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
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
  const what = action === "DELETE" ? t("platform.schools.deleteWarn") : action === "ACTIVE" ? t("platform.schools.activateWhat") : action === "INACTIVE" ? t("platform.schools.deactivateWhat") : t("platform.schools.suspendWhat");
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${title}: ${schoolName}`}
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
        <div className={cn("rounded-2xl border px-3.5 py-3 text-sm leading-relaxed", action === "ACTIVE" ? "border-success/30 bg-success/[.07]" : "border-destructive/25 bg-destructive/[.06]")}>
          <p>{what}</p>
          {action !== "ACTIVE" && people > 0 && <p className="mt-1 font-medium">{t("platform.schools.peopleAffected", { n: f.number(people) })}</p>}
        </div>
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

function AccountModal({ schoolId, school, onClose }: { schoolId: string; school: SlipSchool; onClose: () => void }) {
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
        {/* A password the owner typed is not sent back by the server: show the typed one, so the slip never talks of an SMS code. */}
        <CredentialsCard school={school} phone={String(u.phone ?? form.phone)} items={[{ label: `${tx(`enums.role.${u.role ?? form.role}`)} — ${fullName(u)}`, uniqueId: String(u.uniqueId ?? ""), password: (created.temporaryPassword as string) || form.password || null }]} />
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

const PERIODS = [
  { key: "12", months: 12, cycle: "YEARLY", label: "platform.schools.period12" },
  { key: "6", months: 6, cycle: "MONTHLY", label: "platform.schools.period6" },
  { key: "3", months: 3, cycle: "MONTHLY", label: "platform.schools.period3" },
  { key: "1", months: 1, cycle: "MONTHLY", label: "platform.schools.period1" },
] as const;

/**
 * Change a school's plan, or record a payment for it (`mode="pay"`: the current plan is preselected
 * and the payment box is open). Plan and period are on screen; everything rare sits under "More options".
 */
function PlanModal({ schoolId, mode, current, currentTier, onClose }: { schoolId: string; mode: "plan" | "pay"; current?: Rec; currentTier: string; onClose: () => void }) {
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const plans = asList<Rec>(useApi<unknown>(E.superAdmin.plans).data, "plans");
  const active = plans.filter((p) => p.isActive !== false);
  const currentPlanId = pickStr(current, "plan.id", "planId") || String(tierPlan(active, currentTier)?.id ?? "");
  const [picked, setPicked] = useState<string | null>(null);
  const [form, setForm] = useState({ billingCycle: "YEARLY", durationMonths: "12", status: "ACTIVE", startDate: "", autoRenew: false, extend: mode === "pay", note: "" });
  // Manual grant (no payment gateway yet): the payment received by bank transfer, JazzCash, cash…
  const [payment, setPayment] = useState<PaymentForm>({ ...emptyPayment(), record: mode === "pay" });
  const [amountTouched, setAmountTouched] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [hint, setHint] = useState<string | null>(null);
  const { send, dialog } = useDuplicateAwareGrant();
  // Recording a payment starts on the plan they already have; a plan change starts with nothing chosen.
  const planId = picked ?? (mode === "pay" ? currentPlanId : "");
  const plan = active.find((p) => String(p.id) === planId);
  const months = Math.max(0, Number(form.durationMonths) || 0);
  const price = plan ? Math.round(form.billingCycle === "YEARLY" ? (Number(plan.priceYearly) || 0) * (months / 12) : (Number(plan.priceMonthly) || 0) * months) : 0;
  const shownPayment = payment.record && !amountTouched && payment.amount === "" && price > 0 ? { ...payment, amount: String(price) } : payment;
  const sameAsCurrent = Boolean(planId) && planId === currentPlanId;
  const from = form.extend && sameAsCurrent && current?.endDate && new Date(String(current.endDate)).getTime() > Date.now() ? new Date(String(current.endDate)) : form.startDate ? new Date(form.startDate) : new Date();
  // Same rule as the server: 31 Dec + 6 months is 30 Jun (the month's last day), never 1 Jul.
  const until = new Date(from);
  const fromDay = until.getDate();
  until.setDate(1);
  until.setMonth(until.getMonth() + months);
  until.setDate(Math.min(fromDay, new Date(until.getFullYear(), until.getMonth() + 1, 0).getDate()));
  const m = useMutation(
    () =>
      send((allowDuplicateReference) =>
        api.post<Rec>(E.superAdmin.schoolSubscription(schoolId), {
          ...compact({
            planId,
            billingCycle: form.billingCycle,
            durationMonths: form.durationMonths ? Number(form.durationMonths) : undefined,
            status: form.status,
            startDate: dateInputToISO(form.startDate),
            note: form.note.trim() || undefined,
          }),
          autoRenew: form.autoRenew,
          extend: form.extend,
          force: true,
          ...(paymentBody(shownPayment) ? { payment: paymentBody(shownPayment) } : {}),
          ...(allowDuplicateReference ? { allowDuplicateReference: true } : {}),
        })
      ),
    {
      onSuccess: (r) => {
        toast.success(mode === "pay" && shownPayment.record ? t("platform.schools.paymentSaved", { amount: f.money(Number(shownPayment.amount) || 0) }) : t("platform.schools.planSaved", { plan: plan ? planName(plan.name, locale) : "" }), plan ? t("platform.schools.planUntil", { date: f.date(until) }) : undefined);
        invalidate(E.superAdmin.school(schoolId), E.superAdmin.schools, E.superAdmin.subscriptions, E.superAdmin.payments, E.superAdmin.dashboard);
        const w = asList<string>(r.data?.warnings);
        if (w.length) setWarnings(w);
        else onClose();
      },
    }
  );
  const fe = m.fieldErrors;
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const periodKey = PERIODS.find((p) => p.months === months && p.cycle === form.billingCycle)?.key;
  const done = warnings.length > 0;
  // The button stays enabled and says what is missing, instead of sitting grey without a reason.
  const save = () => {
    if (!planId) return setHint(t("platform.schools.choosePlanFirst"));
    if (!paymentReady(shownPayment)) return setHint(t("platform.schools.paymentIncomplete"));
    setHint(null);
    void m.run();
  };
  const advanced = Boolean(fe.durationMonths || fe.startDate || fe.note);
  // Pay mode with a known plan: money first, the plan as one line until "Change" (or an error about it) opens the chooser.
  const [planOpen, setPlanOpen] = useState(false);
  const payLine = mode === "pay" && Boolean(plan) && !planOpen && !fe.planId;
  const paymentBox = (
    <PaymentFields
          value={shownPayment}
          onChange={(p) => {
            if (p.amount !== shownPayment.amount) setAmountTouched(true);
            setPayment(p);
            setHint(null);
          }}
          errors={fe}
        />
  );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={mode === "pay" ? t("platform.dash.jobPayment") : t("platform.schools.changePlan")}
      size="lg"
      footer={
        done ? (
          <Button onClick={onClose}>{t("common.close")}</Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button loading={m.pending} onClick={save} data-testid="plan-save">
              {mode === "pay" ? t("platform.schools.savePayment") : t("platform.schools.savePlan")}
            </Button>
          </>
        )
      }
    >
      {dialog}
      <div className="space-y-5">
        <FormError message={m.error?.message ?? hint} />
        <GrantWarnings warnings={warnings} />
        {/* Recording a payment starts with the money; the plan it pays for is one line that can be changed. */}
        {mode === "pay" && paymentBox}
        {payLine ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border bg-muted/40 px-4 py-3 text-sm" data-testid="pay-plan-line">
            <span className="text-muted-foreground">{t("platform.schools.payFor")}</span>
            <span className="min-w-0 flex-1 font-semibold">
              {plan ? planName(plan.name, locale) : ""} · {periodKey ? t(PERIODS.find((p) => p.key === periodKey)!.label) : t("platform.schools.monthsN", { n: f.number(months) })}
            </span>
            <Button size="sm" variant="ghost" onClick={() => setPlanOpen(true)}>
              <Pencil /> {t("platform.schools.changeThis")}
            </Button>
          </div>
        ) : (
          <>
        <div className="space-y-2">
              <p className="text-sm font-medium">{t("platform.schools.plan")}</p>
              <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t("platform.schools.plan")}>
                {active.map((p) => {
                  const isCurrent = String(p.id) === currentPlanId;
                  return (
                    <ChoiceCard key={String(p.id)} checked={planId === p.id} onSelect={() => { setPicked(String(p.id)); setHint(null); }} area={tierArea(p.tier)}>
                      <span className="flex flex-wrap items-center gap-1.5 pe-7 empty:hidden [&:not(:empty)]:mb-2">
                        <PlanPill tier={p.tier} unlessNamed={planName(p.name, locale)} />
                        {isCurrent && <Badge tone="outline">{t("platform.schools.currentPlan")}</Badge>}
                      </span>
                      <p className="font-display text-[17px] font-semibold">
                        <PlanName tier={p.tier} name={planName(p.name, locale)} />
                      </p>
                      <p className="mt-0.5 text-sm text-muted-foreground">
                        {Number(p.priceMonthly) > 0 ? (
                          <>
                            <span className="font-semibold text-foreground">{f.money(p.priceMonthly)}</span> {t("platform.plans.perMonth")} · <span className="font-semibold text-foreground">{f.money(p.priceYearly)}</span> {t("platform.plans.perYear")}
                          </>
                        ) : (
                          t("platform.schools.freeForever")
                        )}
                      </p>
                    </ChoiceCard>
                  );
                })}
              </div>
              {fe.planId && <p className="text-[13px] font-medium text-[hsl(var(--destructive-ink))]">{fe.planId}</p>}
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">{t("platform.schools.howLong")}</p>
              <ChipGroup
                single
                label={t("platform.schools.howLong")}
                value={periodKey ? [periodKey] : []}
                onChange={(v) => {
                  const p = PERIODS.find((x) => x.key === v[0]);
                  if (p) setForm((x) => ({ ...x, billingCycle: p.cycle, durationMonths: String(p.months) }));
                }}
                options={PERIODS.map((p) => ({ value: p.key as string, label: t(p.label) }))}
              />
            </div>

            {sameAsCurrent && (
              <label className="flex items-start gap-3 rounded-2xl border bg-muted/40 p-3.5 text-sm font-medium">
                <Checkbox checked={form.extend} onChange={(e) => setForm((p) => ({ ...p, extend: e.target.checked }))} />
                {t("platform.grants.extend")}
              </label>
            )}
          </>
        )}
        {mode !== "pay" && paymentBox}

        <MoreOptions forceOpen={advanced} testId="plan-more">
          <div className="space-y-4 rounded-2xl border p-4">
            <FormGrid cols={2}>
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
                <DateField value={form.startDate} onChange={set("startDate")} />
              </Field>
            </FormGrid>
            <label className="flex items-center gap-3 text-sm font-medium">
              <Checkbox checked={form.autoRenew} onChange={(e) => setForm((p) => ({ ...p, autoRenew: e.target.checked }))} />
              {t("platform.schools.autoRenew")}
            </label>
            {!sameAsCurrent && (
              <label className="flex items-start gap-3 text-sm font-medium">
                <Checkbox checked={form.extend} onChange={(e) => setForm((p) => ({ ...p, extend: e.target.checked }))} />
                {t("platform.grants.extend")}
              </label>
            )}
            <Field label={t("platform.grants.note")} optional error={fe.note}>
              <Textarea rows={2} maxLength={500} value={form.note} onChange={(e) => setForm((p) => ({ ...p, note: e.target.value }))} />
            </Field>
          </div>
        </MoreOptions>

        {plan && months > 0 && !done && (
          <div className="flex items-start gap-3 rounded-2xl border border-primary/25 bg-primary/[.06] px-4 py-3" data-testid="plan-summary" aria-live="polite">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
            <p className="text-sm leading-relaxed">
              <span className="font-semibold">{planName(plan.name, locale)}</span> · {t("platform.schools.monthsN", { n: f.number(months) })} · {t("platform.schools.planUntil", { date: f.date(until) })}
              <br />
              <span className="text-muted-foreground">
                {shownPayment.record ? t("platform.schools.summaryPaid", { amount: f.money(Number(shownPayment.amount) || 0) }) : price > 0 ? t("platform.schools.summaryNoPayment", { amount: f.money(price) }) : t("platform.schools.summaryFree")}
              </span>
            </p>
          </div>
        )}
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
  // An emptied box is not sent to the server (it would silently keep the old value): name it here instead.
  const [missing, setMissing] = useState<Record<string, string>>({});
  const REQUIRED: Record<"name" | "city" | "address" | "phone" | "email", string> = {
    name: t("platform.schools.schoolName"), city: t("common.city"), address: t("common.address"), phone: t("common.phone"), email: t("common.email"),
  };
  const fe = { ...m.fieldErrors, ...missing };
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
          const miss = (Object.keys(REQUIRED) as (keyof typeof REQUIRED)[]).filter((k) => !form[k].trim());
          setMissing(Object.fromEntries(miss.map((k) => [k, t("platform.schools.fillIn", { field: REQUIRED[k] })])));
          if (miss.length) {
            const formEl = e.currentTarget as HTMLFormElement;
            requestAnimationFrame(() => formEl.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
            return;
          }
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
