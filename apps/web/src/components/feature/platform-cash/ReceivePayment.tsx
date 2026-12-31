"use client";

/**
 * "Receive a payment" at Acadivo's cash desk, the job the super cashier does most:
 * say what the money is for (a school's plan / a student's AI plan) → find who pays → choose the
 * plan and for how long → the amount is worked out and fixed → how it was paid → read it back →
 * a receipt with the new end date, Print, PDF and "Next payment".
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Building2, CalendarCheck, Check, ChevronRight, HandCoins, Lock, Minus, Plus, Receipt, Search, ShieldAlert, Sparkles } from "lucide-react";
import { api, type ApiError } from "@/lib/api/client";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import {
  PC,
  PLAN_METHODS,
  amountDue,
  clampPeriods,
  cleanStudentId,
  dueFromError,
  isDowngrade,
  maxPeriods,
  needsReference,
  paymentProblem,
  planState,
  priceOf,
  refusalKind,
  studentAmountDue,
  yearlySaving,
  type Catalog,
  type CatalogPlan,
  type CurrentSession,
  type Cycle,
  type PlanPayment,
  type SchoolPaymentResult,
  type SchoolPlanRow,
  type StudentLookup,
  type StudentPaymentResult,
} from "@/lib/hooks/platformCash";
import { dropUrlParams } from "@/lib/hooks/urlParams";
import { AREA } from "@/lib/areas";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { shown } from "@/lib/i18n/names";
import { cn, compact, dateInputToISO, todayISODate } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { useConfirm } from "@/components/ui/confirm";
import { DateField } from "@/components/ui/date-field";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { SearchInput } from "@/components/ui/search-input";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { ChoiceCard, MoreOptions, PlanPill, SchoolMark } from "@/app/(app)/super-admin/_parts";
import { DrawerClosedNotice } from "@/components/feature/cash/DrawerGate";
import { ReceiptActions, payerName, usePlanLine, usePlanName } from "./PlanParts";

type Kind = "" | "school" | "student";

interface Done {
  payment: PlanPayment;
  /** The day the plan now runs to. */
  until: string | null;
  extended: boolean;
}

const refreshAfterPayment = () => invalidate(PC.payments, PC.schools, PC.summary, PC.dashboard, PC.session);

export function ReceivePayment() {
  const { t } = useI18n();
  const params = useSearchParams();
  const preSchool = params?.get("school") ?? "";
  const preCode = params?.get("code") ?? "";
  const preStudent = params?.get("student") ?? "";
  const [kind, setKind] = useState<Kind>(preSchool ? "school" : preStudent || params?.get("kind") === "student" ? "student" : params?.get("kind") === "school" ? "school" : "");
  const [done, setDone] = useState<Done | null>(null);
  /** A new number starts the chosen flow from an empty form ("Next payment"). */
  const [round, setRound] = useState(0);
  const session = useApi<CurrentSession>(PC.session);
  const drawerOpen = session.data ? session.data.session?.status === "OPEN" : undefined;
  const catalog = useApi<Catalog>(PC.catalog);

  const next = (k: Kind) => {
    dropUrlParams("school", "code", "student", "kind");
    setDone(null);
    setKind(k);
    setRound((n) => n + 1);
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="page-container" data-testid="receive-payment">
      <PageHeader icon={<HandCoins />} area="marigold" title={t("platformCash.receive.title")} description={t("platformCash.receive.subtitle")} />
      {done ? (
        <PaidPanel done={done} onNext={() => next("")} onSame={() => next(done.payment.kind === "STUDENT_AI" ? "student" : "school")} />
      ) : kind === "" ? (
        <KindChoice onPick={setKind} />
      ) : (
        <div className="mx-auto max-w-3xl space-y-4">
          <button type="button" onClick={() => next("")} className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="change-kind">
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden />
            {kind === "school" ? t("platformCash.receive.kindSchool") : t("platformCash.receive.kindStudent")} · {t("platformCash.receive.change")}
          </button>
          {catalog.error && !catalog.data ? (
            <div className="surface">
              <ErrorState error={catalog.error} onRetry={() => void catalog.reload()} />
            </div>
          ) : kind === "school" ? (
            <SchoolFlow key={`s${round}`} preId={round === 0 ? preSchool : ""} preCode={round === 0 ? preCode : ""} catalog={catalog.data} reloadCatalog={catalog.reload} drawerOpen={drawerOpen} onDone={setDone} />
          ) : (
            <StudentFlow key={`a${round}`} initial={round === 0 ? preStudent : ""} drawerOpen={drawerOpen} onDone={setDone} />
          )}
        </div>
      )}
    </div>
  );
}

/** First question: what is the money for? Two big cards, nothing else on the screen. */
function KindChoice({ onPick }: { onPick: (k: Kind) => void }) {
  const { t } = useI18n();
  const cards = [
    { k: "school", icon: <Building2 />, area: "marigold", title: t("platformCash.receive.kindSchool"), body: t("platformCash.receive.kindSchoolHint") },
    { k: "student", icon: <Sparkles />, area: "violet", title: t("platformCash.receive.kindStudent"), body: t("platformCash.receive.kindStudentHint") },
  ] as const;
  return (
    <section aria-labelledby="pay-what" className="mx-auto max-w-3xl">
      <h2 id="pay-what" className="mb-3 font-display text-lg font-semibold">
        {t("platformCash.receive.whatFor")}
      </h2>
      <div className="stagger grid gap-3 sm:grid-cols-2 sm:gap-4">
        {cards.map((x) => (
          <button
            key={x.k}
            type="button"
            data-testid={`pay-for-${x.k}`}
            onClick={() => onPick(x.k)}
            className="surface group flex items-center gap-4 p-5 text-start transition duration-200 hover:-translate-y-0.5 hover:shadow-lift focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] sm:min-h-[190px] sm:flex-col sm:items-start sm:justify-start sm:gap-5 sm:p-6"
          >
            <AreaIcon area={x.area} solid size={60}>
              {x.icon}
            </AreaIcon>
            <span className="min-w-0 flex-1 sm:flex-none">
              <span className="font-display block text-lg font-semibold leading-snug sm:text-xl">{x.title}</span>
              <span className="mt-1 block text-sm leading-snug text-muted-foreground">{x.body}</span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180 sm:hidden" aria-hidden />
          </button>
        ))}
      </div>
      <p className="mt-4 px-1 text-[13px] leading-snug text-muted-foreground">{t("platformCash.onlyPlans")}</p>
    </section>
  );
}

/** A numbered block of the form. A finished step folds to one line with "Change". */
function Step({ n, title, children, done, id }: { n: number; title: ReactNode; children: ReactNode; done?: boolean; id?: string }) {
  return (
    <section id={id} className="surface scroll-mt-24 p-4 sm:p-5" aria-label={typeof title === "string" ? title : undefined}>
      <h2 className="mb-3 flex items-center gap-2.5 font-display text-[17px] font-semibold leading-snug">
        <span aria-hidden className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold ltr-nums", done ? "bg-success/15 text-[hsl(var(--success-ink))]" : "bg-primary text-primary-foreground")}>
          {done ? <Check className="h-4 w-4" strokeWidth={3} /> : n}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

/** "− 3 months +": for a number of months that is not on a chip. */
function Stepper({ value, min = 1, max, onChange, label }: { value: number; min?: number; max: number; onChange: (n: number) => void; label: string }) {
  const { t } = useI18n();
  const btn = "flex h-11 w-11 items-center justify-center rounded-full border bg-card transition hover:border-primary/40 hover:bg-primary/[.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-95 disabled:opacity-40";
  return (
    <div className="inline-flex items-center gap-2" role="group" aria-label={label}>
      <button type="button" className={btn} onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label={t("platformCash.receive.fewer")}>
        <Minus className="h-4 w-4" aria-hidden />
      </button>
      <output className="min-w-[7.5rem] text-center font-display text-base font-semibold" aria-live="polite" data-testid="periods">
        {label}
      </output>
      <button type="button" className={btn} onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label={t("platformCash.receive.more")}>
        <Plus className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}

function daysLine(row: Pick<SchoolPlanRow, "plan" | "daysLeft" | "expiresAt">, t: ReturnType<typeof useI18n>["t"], f: ReturnType<typeof useFormat>): { text: string; cls: string } {
  const s = planState(row);
  if (s === "free") return { text: t("platformCash.schools.freeNoEnd"), cls: "text-muted-foreground" };
  if (s === "ended") return { text: t("platformCash.schools.endedOn", { date: f.date(row.expiresAt) }), cls: "text-[hsl(var(--destructive-ink))] font-medium" };
  if (row.daysLeft == null) return { text: t("platformCash.schools.noEndDate"), cls: "text-muted-foreground" };
  if (row.daysLeft === 0) return { text: t("platformCash.schools.endsToday"), cls: "text-[hsl(var(--warning-ink))] font-medium" };
  return { text: t("platformCash.schools.daysLeft", { n: row.daysLeft, date: f.date(row.expiresAt) }), cls: s === "endingSoon" ? "text-[hsl(var(--warning-ink))] font-medium" : "text-muted-foreground" };
}
export { daysLine };

// ── A school's plan ───────────────────────────────────────────────────────

function SchoolFlow({ preId, preCode, catalog, reloadCatalog, drawerOpen, onDone }: { preId: string; preCode: string; catalog: Catalog | undefined; reloadCatalog: () => Promise<void>; drawerOpen: boolean | undefined; onDone: (d: Done) => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const [school, setSchool] = useState<SchoolPlanRow | null>(null);
  const [search, setSearch] = useState("");
  const [lookFor, setLookFor] = useState(preId);
  const [planId, setPlanId] = useState("");
  const [cycle, setCycle] = useState<Cycle>("MONTHLY");
  const [periods, setPeriods] = useState(1);
  const [tries, setTries] = useState(0);
  const planName = usePlanName();
  const planBox = useRef<HTMLDivElement | null>(null);
  const term = search.trim();

  // Opened with ?school=<id> (from "Schools' plans"): find that school without asking again.
  const pre = useApi<SchoolPlanRow[]>(lookFor ? PC.schools : null, { q: preCode || undefined, filter: "all", page: 1, limit: preCode ? 10 : 100 });
  useEffect(() => {
    if (!lookFor || !pre.data) return;
    const hit = pre.data.find((s) => s.schoolId === lookFor);
    if (hit) setSchool(hit);
    setLookFor("");
  }, [lookFor, pre.data]);
  useEffect(() => {
    if (lookFor && pre.error) setLookFor("");
  }, [lookFor, pre.error]);

  const list = useApi<SchoolPlanRow[]>(school || lookFor ? null : PC.schools, { q: term || undefined, filter: "all", page: 1, limit: 8 });
  const plans = useMemo(() => catalog?.plans ?? [], [catalog]);

  // A school that already has a paid plan most often renews the same one.
  // Only when another school is chosen (or the price list first arrives): a refreshed price list
  // must not undo what the cashier has already chosen.
  const schoolId = school?.schoolId;
  const currentPlanId = school?.plan?.id;
  const onSale = plans.map((p) => p.id).join(",");
  useEffect(() => {
    if (!schoolId || !onSale) return;
    setPlanId(currentPlanId && onSale.split(",").includes(currentPlanId) ? currentPlanId : "");
    setPeriods(1);
    setTries(0);
  }, [schoolId, currentPlanId, onSale]);

  const plan = plans.find((p) => p.id === planId) ?? null;
  const due = plan ? amountDue(plan, cycle, periods) : 0;
  const unit = (n: number) => (cycle === "YEARLY" ? t("platformCash.receive.yearsN", { n }) : t("platformCash.receive.monthsN", { n }));
  const quick = cycle === "YEARLY" ? [1, 2, 3] : [1, 3, 6, 12];
  const planLine = plan ? `${planName(plan.name, plan.tier)} · ${unit(periods)}` : "";

  const pickSchool = (s: SchoolPlanRow) => {
    setSchool(s);
    setTimeout(() => planBox.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 60);
  };

  return (
    <>
      <Step n={1} title={t("platformCash.receive.whichSchool")} done={!!school}>
        {lookFor ? (
          <Skeleton className="h-16 w-full rounded-2xl" />
        ) : school ? (
          <div className={cn("flex items-center gap-3 rounded-2xl border p-3.5", AREA.marigold.wash, AREA.marigold.ring)} data-testid="chosen-school">
            <SchoolMark name={school.name} code={school.code} size={46} />
            <div className="min-w-0 flex-1">
              <p className="font-display font-semibold leading-snug [overflow-wrap:anywhere]">{school.name}</p>
              <p className="text-[13px] leading-snug text-muted-foreground">
                <bdi className="ltr-nums">{school.code}</bdi>
                {school.city ? ` · ${school.city}` : ""}
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
                <PlanPill tier={school.plan?.tier ?? "FREE"}>{planName(school.plan?.name, school.plan?.tier ?? "FREE")}</PlanPill>
                <span className={daysLine(school, t, f).cls}>{daysLine(school, t, f).text}</span>
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => setSchool(null)} data-testid="change-school">
              {t("platformCash.receive.change")}
            </Button>
          </div>
        ) : (
          <>
            <SearchInput value={search} onChange={setSearch} placeholder={t("platformCash.receive.searchSchool")} className="w-full sm:max-w-none [&_input]:h-12 [&_input]:text-base" />
            <div className="mt-3">
              {list.initialLoading ? (
                <ListSkeleton rows={4} />
              ) : list.error && !list.data ? (
                <ErrorState error={list.error} onRetry={() => void list.reload()} />
              ) : (list.data ?? []).length === 0 ? (
                <EmptyState compact illustration="search" title={term ? t("platformCash.receive.noSchool", { q: term }) : t("platformCash.receive.noSchools")} description={term ? t("platformCash.receive.noSchoolHint") : undefined} />
              ) : (
                <ul className="divide-y overflow-hidden rounded-2xl border" data-testid="school-results">
                  {(list.data ?? []).map((s) => {
                    const d = daysLine(s, t, f);
                    return (
                      <li key={s.schoolId}>
                        <button type="button" onClick={() => pickSchool(s)} className="flex min-h-[64px] w-full items-center gap-3 px-3.5 py-2.5 text-start transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none">
                          <SchoolMark name={s.name} code={s.code} size={40} />
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium leading-snug [overflow-wrap:anywhere]">{s.name}</span>
                            <span className="block text-[13px] leading-snug text-muted-foreground">
                              <bdi className="ltr-nums">{s.code}</bdi>
                              {s.city ? ` · ${s.city}` : ""} · <span className={d.cls}>{d.text}</span>
                            </span>
                          </span>
                          <PlanPill tier={s.plan?.tier ?? "FREE"} className="hidden sm:inline-flex">
                            {planName(s.plan?.name, s.plan?.tier ?? "FREE")}
                          </PlanPill>
                          <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </>
        )}
      </Step>

      {school && (
        <div ref={planBox} className="scroll-mt-24">
          <Step n={2} title={t("platformCash.receive.whichPlan")} done={!!plan}>
            {!catalog ? (
              <Skeleton className="h-36 w-full rounded-2xl" />
            ) : plans.length === 0 ? (
              <EmptyState compact title={t("platformCash.receive.noPlans")} />
            ) : (
              <div className="space-y-4">
                <ChipGroup
                  single
                  label={t("platformCash.receive.payEvery")}
                  value={[cycle]}
                  onChange={(v) => {
                    const c = (v[0] ?? "MONTHLY") as Cycle;
                    setCycle(c);
                    setPeriods(1);
                  }}
                  options={[
                    { value: "MONTHLY" as Cycle, label: t("platformCash.receive.monthly") },
                    { value: "YEARLY" as Cycle, label: t("platformCash.receive.yearly") },
                  ]}
                />
                <div role="radiogroup" aria-label={t("platformCash.receive.whichPlan")} className="grid gap-3 sm:grid-cols-3" data-testid="plan-cards">
                  {plans.map((p) => {
                    const blocked = isDowngrade(school, p, plans);
                    const save = cycle === "YEARLY" ? yearlySaving(p) : 0;
                    const title = planName(p.name, p.tier);
                    // Phones: one short row per plan (name at the start, price at the end); wide screens: three cards.
                    const body = (
                      <>
                        <span className="flex items-center justify-between gap-3 sm:block">
                          <span className="min-w-0">
                            <PlanPill tier={p.tier} unlessNamed={title} />
                            <span className="block font-display text-base font-semibold leading-snug [overflow-wrap:anywhere] sm:mt-1">{title}</span>
                          </span>
                          <span className="shrink-0 pe-7 text-end sm:block sm:pe-0 sm:text-start">
                            <span className="num-block block font-display text-xl font-semibold sm:mt-1">{f.money(priceOf(p, cycle))}</span>
                            <span className="block text-xs text-muted-foreground">{cycle === "YEARLY" ? t("platformCash.receive.perYear") : t("platformCash.receive.perMonth")}</span>
                          </span>
                        </span>
                        {school.plan?.id === p.id && !blocked && <span className="mt-2 block text-xs font-medium text-[hsl(var(--success-ink))]">{t("platformCash.receive.currentPlan")}</span>}
                        {save > 0 && !blocked && <span className="mt-2 block text-xs text-muted-foreground">{t("platformCash.receive.yearSaves", { amount: f.money(save) })}</span>}
                      </>
                    );
                    return blocked ? (
                      <div key={p.id} role="radio" aria-checked={false} aria-disabled className="rounded-2xl border border-dashed bg-muted/40 p-4 text-start" data-testid={`plan-${p.tier}-blocked`}>
                        <div className="opacity-60">{body}</div>
                        <p className="mt-2 flex items-start gap-1.5 text-xs leading-snug text-[hsl(var(--warning-ink))]">
                          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                          {t("platformCash.receive.downgradeCard", { plan: planName(school.plan?.name, school.plan?.tier) })}
                        </p>
                      </div>
                    ) : (
                      <ChoiceCard key={p.id} checked={planId === p.id} onSelect={() => setPlanId(p.id)} area="marigold" testId={`plan-${p.tier}`}>
                        {body}
                      </ChoiceCard>
                    );
                  })}
                </div>
                {tries > 0 && !plan && (
                  <p role="alert" className="text-sm font-medium text-[hsl(var(--destructive-ink))]">
                    {t("platformCash.receive.choosePlan")}
                  </p>
                )}
                <div>
                  <p className="mb-2 text-sm font-medium">{t("platformCash.receive.howLong")}</p>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                    <ChipGroup single label={t("platformCash.receive.howLong")} value={quick.includes(periods) ? [String(periods)] : []} onChange={(v) => setPeriods(clampPeriods(Number(v[0]), cycle))} options={quick.map((n) => ({ value: String(n), label: unit(n) }))} />
                    {cycle === "MONTHLY" && <Stepper value={periods} max={maxPeriods(cycle)} onChange={setPeriods} label={unit(periods)} />}
                  </div>
                </div>
              </div>
            )}
          </Step>
        </div>
      )}

      {school && (
        <PayStep
          n={3}
          due={due}
          breakdown={plan ? t("platformCash.receive.breakdown", { price: f.money(priceOf(plan, cycle)), times: unit(periods) }) : t("platformCash.receive.choosePlanFirst")}
          drawerOpen={drawerOpen}
          missing={plan ? null : t("platformCash.receive.choosePlan")}
          onMissing={() => {
            setTries((n) => n + 1);
            planBox.current?.scrollIntoView({ block: "start", behavior: "smooth" });
          }}
          readBack={(method) => t("platformCash.receive.confirmSchool", { amount: f.money(due), method, school: school.name, plan: planLine })}
          send={(payment) => api.post<SchoolPaymentResult>(PC.schoolPayments, { schoolId: school.schoolId, planId, billingCycle: cycle, periods, payment })}
          onPaid={(r: SchoolPaymentResult | undefined) => r && onDone({ payment: r.payment, until: r.subscription?.endDate ?? null, extended: Boolean(r.extended) })}
          onPriceChanged={reloadCatalog}
        />
      )}
    </>
  );
}

// ── A student's AI plan ───────────────────────────────────────────────────

function StudentFlow({ initial, drawerOpen, onDone }: { initial: string; drawerOpen: boolean | undefined; onDone: (d: Done) => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const [ref, setRef] = useState(initial);
  const [lookupRef, setLookupRef] = useState(cleanStudentId(initial));
  const [months, setMonths] = useState(1);
  const [tried, setTried] = useState(0);
  const look = useApi<StudentLookup>(lookupRef ? PC.studentLookup : null, { student: lookupRef });
  const info = look.data && lookupRef ? look.data : undefined;
  const st = info?.student;
  const blocked = info ? (!st?.isCurrent ? "notCurrent" : !info.enabled ? "off" : null) : null;
  const due = info ? studentAmountDue(info.priceMonthly, months) : 0;
  const unit = (n: number) => t("platformCash.receive.monthsN", { n });
  const box = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!initial) box.current?.focus();
  }, [initial]);

  const find = (e: FormEvent) => {
    e.preventDefault();
    setTried((n) => n + 1);
    const v = cleanStudentId(ref);
    if (v.length < 3) return;
    setRef(v);
    setMonths(1);
    if (v === lookupRef) void look.reload();
    else setLookupRef(v);
  };

  return (
    <>
      <Step n={1} title={t("platformCash.receive.whichStudent")} done={!!info && !blocked}>
        <form className="flex items-end gap-2" onSubmit={find} data-testid="student-lookup">
          <Field label={t("platformCash.receive.studentId")} hint={t("platformCash.receive.studentIdHint")} error={tried > 0 && cleanStudentId(ref).length < 3 ? t("platformCash.receive.studentIdNeeded") : undefined} className="min-w-0 flex-1">
            <Input ref={box} value={ref} onChange={(e) => setRef(e.target.value)} placeholder="STD-LHR001-0001" autoCapitalize="characters" autoComplete="off" spellCheck={false} className="h-12 text-base ltr-nums" />
          </Field>
          <Button type="submit" size="lg" className="h-12 shrink-0 px-5" loading={look.loading && !!lookupRef} data-testid="student-find">
            <Search /> {t("platformCash.receive.find")}
          </Button>
        </form>
        {lookupRef && look.error && !look.loading && (
          <div className="mt-3" data-testid="student-not-found">
            <FormError message={look.error.message} />
            <p className="mt-1.5 text-[13px] text-muted-foreground">{t("platformCash.receive.studentNotFoundHint")}</p>
          </div>
        )}
        {info && st && (
          <div className={cn("mt-4 rounded-2xl border p-4", AREA.violet.wash, AREA.violet.ring)} data-testid="student-card">
            <div className="flex items-center gap-3">
              <Avatar name={st.name} size={46} />
              <div className="min-w-0 flex-1">
                <p className="font-display font-semibold leading-snug [overflow-wrap:anywhere]">{st.name}</p>
                <p className="text-[13px] leading-snug text-muted-foreground">
                  <bdi className="ltr-nums">{st.uniqueId}</bdi>
                  {st.className ? (
                    <>
                      {" · "}
                      <bdi>{shown.clsSec(st.className, st.sectionName)}</bdi>
                    </>
                  ) : null}
                </p>
                <p className="text-[13px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{info.school?.name}</p>
              </div>
            </div>
            <p className="mt-3 flex items-start gap-2 text-sm">
              <CalendarCheck className={cn("mt-0.5 h-4 w-4 shrink-0", AREA.violet.text)} aria-hidden />
              <span>{info.plan?.active ? t("platformCash.receive.studentActive", { date: f.date(info.plan.periodEnd) }) : info.plan ? t("platformCash.receive.studentEnded", { date: f.date(info.plan.periodEnd) }) : t("platformCash.receive.studentNoPlan")}</span>
            </p>
            {blocked && (
              <p role="alert" className="mt-3 rounded-xl bg-destructive/10 px-3 py-2 text-sm font-medium text-[hsl(var(--destructive-ink))]" data-testid="student-blocked">
                {blocked === "notCurrent" ? t("platformCash.receive.studentNotCurrent") : t("platformCash.receive.studentAiOff")}
              </p>
            )}
          </div>
        )}
      </Step>

      {info && !blocked && (
        <>
          <Step n={2} title={t("platformCash.receive.howManyMonths")} done>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <ChipGroup single label={t("platformCash.receive.howManyMonths")} value={[1, 3, 6, 12].includes(months) ? [String(months)] : []} onChange={(v) => setMonths(clampPeriods(Number(v[0]), "MONTHLY"))} options={[1, 3, 6, 12].map((n) => ({ value: String(n), label: unit(n) }))} />
              <Stepper value={months} max={12} onChange={setMonths} label={unit(months)} />
            </div>
          </Step>
          <PayStep
            n={3}
            due={due}
            breakdown={t("platformCash.receive.breakdown", { price: f.money(info.priceMonthly), times: unit(months) })}
            drawerOpen={drawerOpen}
            missing={null}
            readBack={(method) => t("platformCash.receive.confirmStudent", { amount: f.money(due), method, student: st?.name ?? "", months: unit(months) })}
            send={(payment) => api.post<StudentPaymentResult>(PC.studentPayments, { student: st?.uniqueId ?? lookupRef, months, payment })}
            onPaid={(r: StudentPaymentResult | undefined) => r && onDone({ payment: r.payment, until: r.periodEnd ?? null, extended: Boolean(r.extended) })}
            onPriceChanged={look.reload}
          />
        </>
      )}
    </>
  );
}

// ── How it was paid ───────────────────────────────────────────────────────

interface PaymentBody {
  method: string;
  amount: number;
  reference?: string;
  paidAt?: string;
  note?: string;
}

/**
 * Last step of both flows: the amount (fixed), the method, the reference when it is not cash, then
 * one button. Whatever is missing is said beside the field it belongs to; a closed drawer is said
 * before the button, not after.
 */
function PayStep<R>({
  n,
  due,
  breakdown,
  drawerOpen,
  missing,
  onMissing,
  readBack,
  send,
  onPaid,
  onPriceChanged,
}: {
  n: number;
  due: number;
  breakdown: string;
  drawerOpen: boolean | undefined;
  /** What the steps above still lack (no plan chosen), or null. */
  missing: string | null;
  onMissing?: () => void;
  readBack: (method: string) => string;
  send: (payment: PaymentBody) => Promise<{ data?: R }>;
  onPaid: (r: R | undefined) => void;
  onPriceChanged: () => Promise<void> | void;
}) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const { confirm, dialog } = useConfirm();
  const [method, setMethod] = useState<string>("");
  const [reference, setReference] = useState("");
  const [paidAt, setPaidAt] = useState("");
  const [note, setNote] = useState("");
  const [tries, setTries] = useState(0);
  const refBox = useRef<HTMLInputElement | null>(null);
  // Cash when the drawer is open, a bank transfer otherwise: the usual way each time.
  const chosen = method || (drawerOpen === false ? "BANK_TRANSFER" : "CASH");
  const problem = missing ? null : paymentProblem({ method: chosen, reference, due, drawerOpen });
  const m = useMutation(
    () =>
      send(
        compact({
          method: chosen,
          amount: due,
          reference: needsReference(chosen) ? reference.trim() : undefined,
          paidAt: needsReference(chosen) && paidAt ? dateInputToISO(paidAt) : undefined,
          note: note.trim() || undefined,
        }) as unknown as PaymentBody
      ),
    {
      onSuccess: (r) => {
        refreshAfterPayment();
        onPaid(r.data);
      },
      onError: (e) => {
        const k = refusalKind(e);
        if (k === "amountChanged") void onPriceChanged();
        if (k === "drawerClosed") invalidate(PC.session);
        if (k === "reference" || k === "duplicateReference") refBox.current?.focus();
      },
    }
  );
  const refusal = refusalKind(m.error);

  const submit = async () => {
    if (m.pending) return;
    setTries((x) => x + 1);
    if (missing) return onMissing?.();
    if (problem === "reference") return refBox.current?.focus();
    if (problem) return;
    const ok = await confirm({ title: t("platformCash.receive.confirmTitle"), body: readBack(tx(`enums.payment.${chosen}`)), confirmLabel: t("platformCash.receive.confirmYes"), cancelLabel: t("platformCash.receive.confirmNo") });
    if (ok) void m.run();
  };

  return (
    <Step n={n} title={t("platformCash.receive.howPaid")}>
      {dialog}
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className={cn("flex items-center gap-3 rounded-2xl px-4 py-3.5", AREA.marigold.wash)} data-testid="amount-due">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] text-muted-foreground">{t("platformCash.receive.amountDue")}</p>
            <p className="num-block font-display text-[30px] font-semibold leading-tight tracking-tight sm:text-[34px]" data-testid="amount-due-value">
              {due > 0 ? f.money(due) : "—"}
            </p>
            <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">
              <bdi>{breakdown}</bdi>
            </p>
          </div>
          <span className="flex shrink-0 items-center gap-1.5 self-start rounded-full bg-card/80 px-2.5 py-1 text-xs text-muted-foreground" title={t("platformCash.receive.fixedHint")}>
            <Lock className="h-3.5 w-3.5" aria-hidden /> {t("platformCash.receive.fixed")}
          </span>
        </div>

        <div>
          <p className="mb-1.5 text-sm font-medium">{t("platformCash.receive.method")}</p>
          <ChipGroup single label={t("platformCash.receive.method")} value={[chosen]} onChange={(v) => setMethod(v[0] ?? chosen)} options={PLAN_METHODS.map((x) => ({ value: x as string, label: tx(`enums.payment.${x}`) }))} />
        </div>

        {needsReference(chosen) ? (
          <>
            <Field
              label={t("platformCash.receive.reference")}
              hint={t("platformCash.receive.referenceHint")}
              error={(tries > 0 && problem === "reference" ? t("platformCash.receive.referenceNeeded") : undefined) ?? m.fieldErrors["payment.reference"] ?? m.fieldErrors.reference}
            >
              <Input ref={refBox} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} autoComplete="off" className="h-12 text-base ltr-nums" data-testid="pay-reference" />
            </Field>
            <MoreOptions keepMounted defaultOpen={Boolean(paidAt || note)}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("platformCash.receive.paidOn")} optional hint={t("platformCash.receive.paidOnHint")} error={m.fieldErrors["payment.paidAt"]}>
                  <DateField value={paidAt} max={todayISODate()} onChange={(e) => setPaidAt(e.target.value)} />
                </Field>
                <Field label={t("platformCash.receive.note")} optional error={m.fieldErrors["payment.note"]}>
                  <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
                </Field>
              </div>
            </MoreOptions>
          </>
        ) : (
          <>
            {drawerOpen === false ? <DrawerClosedNotice soft onOpened={() => invalidate(PC.session, PC.dashboard)} /> : <p className="text-[13px] leading-snug text-muted-foreground">{t("platformCash.receive.cashGoesToDrawer")}</p>}
            {drawerOpen !== false && (
              <MoreOptions keepMounted defaultOpen={Boolean(note)}>
                <Field label={t("platformCash.receive.note")} optional error={m.fieldErrors["payment.note"]}>
                  <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
                </Field>
              </MoreOptions>
            )}
          </>
        )}

        {refusal === "drawerClosed" ? (
          drawerOpen !== false && <DrawerClosedNotice soft onOpened={() => invalidate(PC.session, PC.dashboard)} />
        ) : refusal === "downgrade" ? (
          <RefusalNote error={m.error} hint={t("platformCash.receive.downgradeHint")} testId="refusal-downgrade" />
        ) : refusal === "amountChanged" ? (
          <RefusalNote error={m.error} hint={dueFromError(m.error) != null ? t("platformCash.receive.amountChangedTo", { amount: f.money(dueFromError(m.error)) }) : t("platformCash.receive.amountChanged")} testId="refusal-amount" />
        ) : refusal === "duplicateReference" ? (
          <RefusalNote error={m.error} hint={t("platformCash.receive.duplicateHint")} testId="refusal-duplicate" />
        ) : (
          <FormError message={m.error?.message} />
        )}

        {!(chosen === "CASH" && drawerOpen === false) && (
          <div className="sticky bottom-[calc(env(safe-area-inset-bottom)+4.5rem)] z-10 -mx-1 rounded-2xl bg-card/95 p-1 backdrop-blur sm:static sm:mx-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none lg:bottom-4">
            <Button type="submit" size="lg" loading={m.pending} className="w-full" data-testid="record-payment">
              <Receipt /> {due > 0 ? t("platformCash.receive.recordAmount", { amount: f.money(due) }) : t("platformCash.receive.record")}
            </Button>
          </div>
        )}
      </form>
    </Step>
  );
}

/** A refusal with its own next step: what the API said, then what to do about it. */
function RefusalNote({ error, hint, testId }: { error: ApiError | undefined; hint: string; testId?: string }) {
  return (
    <div role="alert" data-testid={testId} className="rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm">
      <p className="font-semibold text-[hsl(var(--destructive-ink))]">{error?.message}</p>
      <p className="mt-1 leading-snug text-foreground/85">{hint}</p>
    </div>
  );
}

// ── Received ──────────────────────────────────────────────────────────────

/** After saving: the tick, the amount, the receipt number, the new end date, the receipt and what next. */
function PaidPanel({ done, onNext, onSame }: { done: Done; onNext: () => void; onSame: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const planLine = usePlanLine();
  const p = done.payment;
  useEffect(() => {
    document.getElementById("paid-panel")?.focus();
    window.scrollTo({ top: 0 });
  }, []);
  return (
    <section id="paid-panel" tabIndex={-1} role="status" data-testid="payment-success" className="surface mx-auto flex max-w-xl flex-col items-center p-6 text-center outline-none sm:p-8">
      <DrawnTick size={72} />
      <p className="mt-4 font-display text-[22px] font-semibold leading-snug sm:text-2xl">{t("platformCash.receive.receivedFrom", { amount: f.money(p.amount), name: payerName(p) })}</p>
      <p className="mt-1 text-sm text-muted-foreground">
        <bdi>{planLine(p)}</bdi>
      </p>
      {p.receiptNumber && (
        <p className="mt-4 rounded-2xl bg-muted/60 px-4 py-2.5 text-sm">
          <span className="text-muted-foreground">{t("platformCash.receipt.number")}</span>
          <bdi dir="ltr" className="ms-2 whitespace-nowrap font-mono font-semibold" data-testid="receipt-number">
            {p.receiptNumber}
          </bdi>
        </p>
      )}
      {done.until && (
        <p className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-[hsl(var(--success-ink))]" data-testid="new-end-date">
          <CalendarCheck className="h-4 w-4" aria-hidden />
          {done.extended ? t("platformCash.receive.extendedUntil", { date: f.date(done.until) }) : t("platformCash.receive.runsUntil", { date: f.date(done.until) })}
        </p>
      )}
      {p.method === "CASH" && <p className="mt-1 text-[13px] text-muted-foreground">{t("platformCash.receive.inDrawer")}</p>}
      <ReceiptActions payment={p} until={done.until} className="mt-6 w-full" />
      <div className="mt-4 grid w-full gap-2.5 sm:grid-cols-2">
        <Button size="lg" onClick={onSame} className="sm:order-2" data-testid="next-payment">
          <HandCoins /> {p.kind === "STUDENT_AI" ? t("platformCash.receive.nextStudent") : t("platformCash.receive.nextSchool")}
        </Button>
        <Button size="lg" variant="outline" onClick={onNext} className="sm:order-1" data-testid="other-payment">
          {t("platformCash.receive.otherPayment")}
        </Button>
      </div>
      <Link href="/super-cashier/payments" className="mt-4 text-sm font-medium text-primary underline-offset-4 hover:underline">
        {t("platformCash.receive.seeReceipts")}
      </Link>
    </section>
  );
}
