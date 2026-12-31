"use client";

import { useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import {
  BadgeCheck,
  Check,
  CreditCard,
  Gauge,
  HeartHandshake,
  Minus,
  Sparkles,
} from "lucide-react";
import {
  billingApi,
  normalizeSubscription,
  PREMIUM_FEATURES,
  startCheckout,
  type InstitutionPlan,
  type Tier,
  TIERS,
} from "@/lib/api/billing";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { pickNum, pickStr } from "@/lib/api/normalize";
import { usePlans } from "@/lib/hooks/billing";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { FormError } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";
import { aiLevelName } from "@/lib/planText";
import { cn } from "@/lib/utils";

const TIER_ACCENT: Record<Tier, string> = {
  FREE: "from-slate-500/10",
  BASIC: "from-chart-2/15",
  STANDARD: "from-primary/15",
  PREMIUM: "from-chart-5/20",
};

/** Simple progress bar (accessible). */
export function UsageBar({ value, max, label }: { value: number; max: number; label: string }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  const tone = pct >= 90 ? "bg-destructive" : pct >= 70 ? "bg-warning" : "bg-primary";
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      className="h-3 w-full overflow-hidden rounded-full bg-muted"
    >
      <div
        className={cn("h-full rounded-full transition-all", tone)}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

/** "Normal use of Acadivo is free" — shown at the top of every pricing screen. */
export function FreeBanner({ className }: { className?: string }) {
  const { t, locale } = useI18n();
  return (
    <div
      data-testid="free-banner"
      className={cn(
        "flex items-start gap-3 rounded-2xl border border-success/30 bg-success/10 p-4 sm:p-5",
        className
      )}
    >
      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-success/15 text-success">
        <HeartHandshake className="h-6 w-6" aria-hidden />
      </div>
      <div>
        <p className="text-lg font-bold text-success">{t("ai.billing.freeBanner")}</p>
        <p className="mt-0.5 text-sm text-foreground/80">{t("ai.billing.freeBannerBody")}</p>
      </div>
    </div>
  );
}

/** Principal / administration: current plan, AI usage, compare tiers, upgrade, cancel. */
export function PlanBilling() {
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const pathname = usePathname() ?? "/";
  const { confirm, dialog } = useConfirm();
  const sub = useApi<unknown>(E.billing.subscription);
  const info = useMemo(() => (sub.data ? normalizeSubscription(sub.data) : undefined), [sub.data]);
  const plans = usePlans();
  const [checkoutErr, setCheckoutErr] = useState<string | null>(null);
  const [going, setGoing] = useState<Tier | null>(null);

  const cancel = useMutation(() => billingApi.cancel(), {
    onSuccess: () => {
      toast.success(t("ai.billing.cancelled"));
      invalidate("/billing");
    },
    onError: (e) => toast.error(e.message),
  });

  const choose = async (p: InstitutionPlan) => {
    const name = tx(`enums.plan.${p.tier}`);
    const ok = await confirm({
      title: t("ai.billing.upgradeConfirm", { plan: name, price: f.money(p.priceMonthly) }),
      // Said before any money moves: a paid plan that still runs is not counted against the new one.
      body:
        info && info.tier !== "FREE" && info.tier !== p.tier && info.renewsAt && new Date(info.renewsAt) > new Date()
          ? `${t("ai.billing.upgradeNoCredit", { current: tx(`enums.plan.${info.tier}`), date: f.date(info.renewsAt), price: f.money(p.priceMonthly) })} ${t("ai.billing.upgradeBody")}`
          : t("ai.billing.upgradeBody"),
      confirmLabel: t("ai.billing.goToPayment"),
    });
    if (!ok) return;
    setCheckoutErr(null);
    setGoing(p.tier);
    try {
      const c = await billingApi.checkout(p.tier);
      if (!(await startCheckout(c, "institution", pathname)))
        throw new Error(t("ai.errors.checkoutFailed"));
    } catch (e) {
      setCheckoutErr((e as Error).message || t("ai.errors.checkoutFailed"));
      setGoing(null);
    }
  };

  const askCancel = async () => {
    const ok = await confirm({
      title: t("ai.billing.cancelConfirm"),
      body: t("ai.billing.cancelBody"),
      danger: true,
      confirmLabel: t("ai.billing.cancel"),
    });
    if (ok) void cancel.run();
  };

  const current: Tier =
    info?.tier ?? plans.plans?.institution.find((p) => p.priceMonthly === 0)?.tier ?? "FREE";
  const currentPlan = plans.plans?.institution.find((p) => p.tier === current);
  const paid = current !== "FREE";
  const limit = info?.usage.limit || currentPlan?.ai.monthlyRequests || 0;

  return (
    <div className="page-container">
      <PageHeader
        icon={<CreditCard />}
        title={t("ai.billing.title")}
        description={t("ai.billing.subtitle")}
      />
      <FreeBanner className="mb-5" />

      {sub.error && !sub.data ? (
        <div className="surface mb-5">
          <ErrorState error={sub.error} onRetry={() => void sub.reload()} />
        </div>
      ) : (
        <div className="mb-6 grid gap-4 md:grid-cols-2">
          <section className="surface p-5" aria-labelledby="cur-plan">
            <p id="cur-plan" className="text-sm text-muted-foreground">
              {t("ai.billing.currentPlan")}
            </p>
            {sub.initialLoading ? (
              <Skeleton className="mt-2 h-16" />
            ) : (
              <>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <p className="text-2xl font-bold" data-testid="current-tier">
                    {tx(`enums.plan.${current}`)}
                  </p>
                  {info && paid && (
                    <Badge tone={toneFor(info.status)}>
                      {tx(`platform.plans.subStatus.${info.status}`, info.status)}
                    </Badge>
                  )}
                </div>
                {currentPlan && paid && (
                  <p className="mt-1 text-sm ltr-nums">
                    {f.money(currentPlan.priceMonthly)} {t("ai.billing.perMonth")}
                  </p>
                )}
                <p className="mt-1 text-sm text-muted-foreground">
                  {!paid
                    ? t("ai.billing.freeForever")
                    : info?.renewsAt
                      ? info.cancelAtPeriodEnd
                        ? t("ai.billing.endsOn", { date: f.date(info.renewsAt) })
                        : t("ai.billing.renews", { date: f.date(info.renewsAt) })
                      : null}
                </p>
              </>
            )}
          </section>
          <section className="surface p-5" aria-labelledby="ai-usage">
            <p id="ai-usage" className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Gauge className="h-4 w-4" aria-hidden /> {t("ai.billing.aiUsage")}
            </p>
            {sub.initialLoading ? (
              <Skeleton className="mt-2 h-16" />
            ) : !paid && !info?.usage.requests ? (
              <p className="mt-2 text-sm">{t("ai.billing.noAiOnFree")}</p>
            ) : (
              <>
                <p className="mt-1 text-2xl font-bold ltr-nums" data-testid="ai-usage-text">
                  {t("ai.billing.usageOf", {
                    used: f.number(info?.usage.requests ?? 0),
                    limit: f.number(limit),
                  })}
                </p>
                <UsageBar
                  value={info?.usage.requests ?? 0}
                  max={limit}
                  label={t("ai.billing.aiUsage")}
                />
                {info?.usage.resetsAt && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {t("ai.errors.resets", { date: f.date(info.usage.resetsAt) })}
                  </p>
                )}
                {!!info?.usage.tokens && (
                  <p className="mt-2 text-xs text-muted-foreground ltr-nums">
                    {t("ai.billing.tokens", { n: f.number(info.usage.tokens) })}
                  </p>
                )}
                {currentPlan?.ai.modelLabel && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("ai.teacher.model", { model: aiLevelName(currentPlan.ai.modelLabel, locale) })}
                  </p>
                )}
              </>
            )}
          </section>
        </div>
      )}

      <h2 className="mb-3 text-lg font-bold">{t("ai.billing.compare")}</h2>
      <FormError message={checkoutErr ?? undefined} />
      {plans.loading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {TIERS.map((x) => (
            <Skeleton key={x} className="h-80" />
          ))}
        </div>
      ) : plans.error && !plans.plans ? (
        <div className="surface">
          <ErrorState error={plans.error} onRetry={() => void plans.reload()} />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="plan-compare">
          {(plans.plans?.institution ?? []).map((p) => {
            const isCurrent = p.tier === current;
            return (
              <article
                key={p.tier}
                data-testid={`plan-${p.tier}`}
                className={cn(
                  "surface relative flex flex-col overflow-hidden bg-gradient-to-b to-transparent p-5",
                  TIER_ACCENT[p.tier],
                  isCurrent && "ring-2 ring-primary"
                )}
              >
                {isCurrent && (
                  <Badge tone="primary" className="absolute end-3 top-3">
                    <BadgeCheck className="h-3.5 w-3.5" aria-hidden /> {t("ai.billing.current")}
                  </Badge>
                )}
                <h3 className="text-lg font-bold">{tx(`enums.plan.${p.tier}`)}</h3>
                <p className="mt-0.5 min-h-10 text-sm text-muted-foreground">{tx(`school.plan.for.${p.tier}`, "")}</p>
                <p className="mt-2">
                  {p.priceMonthly > 0 ? (
                    <>
                      <span className="text-3xl font-extrabold tracking-tight ltr-nums">
                        {f.money(p.priceMonthly)}
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {" "}
                        {t("ai.billing.perMonth")}
                      </span>
                    </>
                  ) : (
                    <span className="text-3xl font-extrabold tracking-tight">
                      {tx("enums.plan.FREE")}
                    </span>
                  )}
                </p>
                <dl className="mt-3 space-y-1 text-sm">
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">{t("ai.billing.aiQuality")}</dt>
                    <dd className="text-end font-medium">
                      {aiLevelName(p.ai.modelLabel, locale) || t("ai.billing.noAi")}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">{t("ai.billing.aiRequests")}</dt>
                    <dd className="font-medium ltr-nums">
                      {p.ai.monthlyRequests ? f.number(p.ai.monthlyRequests) : "—"}
                    </dd>
                  </div>
                </dl>
                <ul className="mt-4 flex-1 space-y-1.5 text-sm">
                  <li className="flex gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />{" "}
                    {t("ai.billing.everythingElse")}
                  </li>
                  {PREMIUM_FEATURES.map((feat) => {
                    // The student AI plan is each student's own purchase: offered on every tier while the platform sells it.
                    const on =
                      feat === "AI_STUDENT_VERIFY"
                        ? plans.plans?.student.enabled !== false
                        : p.features.includes(feat);
                    return (
                      <li
                        key={feat}
                        className={cn(
                          "flex gap-2",
                          !on && "text-muted-foreground line-through decoration-muted-foreground/40"
                        )}
                      >
                        {on ? (
                          <Check
                            className="mt-0.5 h-4 w-4 shrink-0 text-success"
                            aria-label={t("common.yes")}
                          />
                        ) : (
                          <Minus className="mt-0.5 h-4 w-4 shrink-0" aria-label={t("common.no")} />
                        )}
                        {t(`ai.billing.feature.${feat}`)}
                      </li>
                    );
                  })}
                </ul>
                <div className="mt-5">
                  {isCurrent ? (
                    <Button variant="outline" className="w-full" disabled>
                      {t("ai.billing.current")}
                    </Button>
                  ) : p.priceMonthly > 0 ? (
                    <Button
                      className="w-full"
                      onClick={() => void choose(p)}
                      loading={going === p.tier}
                      disabled={!!going}
                    >
                      <Sparkles /> {t("ai.billing.choose", { plan: tx(`enums.plan.${p.tier}`) })}
                    </Button>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <h2 className="mb-3 mt-8 text-lg font-bold">{t("ai.billing.history")}</h2>
      <DataTable
        rows={sub.data ? (info?.history ?? []) : undefined}
        loading={sub.loading}
        rowKey={(r) => String(r.id ?? r.paymentId ?? JSON.stringify(r))}
        empty={t("ai.billing.noHistory")}
        columns={[
          {
            key: "date",
            header: t("common.date"),
            primary: true,
            cell: (r) => f.date(pickStr(r, "paidAt", "createdAt", "startDate")),
          },
          {
            key: "plan",
            header: t("platform.schools.plan"),
            cell: (r) => tx(`enums.plan.${pickStr(r, "tier", "plan.tier") || "FREE"}`),
          },
          {
            key: "amount",
            header: t("common.amount"),
            align: "end",
            cell: (r) => f.money(pickNum(r, "amount", "amountPaid")),
          },
          {
            key: "status",
            header: t("common.status"),
            cell: (r) => {
              const st = pickStr(r, "status");
              return st ? (
                <Badge tone={toneFor(st === "FAILED" ? "REJECTED" : st)}>
                  {tx(`ai.billing.payStatus.${st}`, tx(`platform.plans.subStatus.${st}`, st))}
                </Badge>
              ) : (
                "—"
              );
            },
          },
        ]}
      />
      {/* The one risky choice sits last and apart, and asks before it does anything. */}
      {paid && !info?.cancelAtPeriodEnd && !sub.initialLoading && (
        <section className="mt-8 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed p-4" aria-label={t("ai.billing.cancel")}>
          <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">{t("school.plan.cancelHint")}</p>
          <Button variant="ghost" size="sm" className="text-destructive" onClick={() => void askCancel()} loading={cancel.pending}>
            {t("ai.billing.cancel")}
          </Button>
        </section>
      )}
      {dialog}
    </div>
  );
}
