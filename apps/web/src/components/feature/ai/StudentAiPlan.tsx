"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { CheckCircle2, GraduationCap, Sparkles } from "lucide-react";
import { aiProblemOf, billingApi, startCheckout } from "@/lib/api/billing";
import { ApiError } from "@/lib/api/client";
import { usePlans, useStudentAi } from "@/lib/hooks/billing";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { AreaIcon } from "@/components/ui/area-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { AiNotice } from "./AiNotice";

/**
 * The student AI plan: price and what you get, or "Active · X of 20 today". There is no monthly
 * count: after the daily limit, answers continue with a simpler AI model (count resets at midnight PKT).
 * Students buy it for themselves; a parent passes `studentId` + `childName` to buy it for a child.
 */
export function StudentAiPlanCard({
  studentId,
  childName,
  className,
  compact,
}: {
  studentId?: string;
  childName?: string;
  className?: string;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const pathname = usePathname() ?? "/";
  const s = useStudentAi(studentId);
  const p = usePlans();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  /** 400 STUDENT_NOT_ACTIVE: this child has left / graduated — nothing to buy. */
  const [notCurrent, setNotCurrent] = useState(false);

  if (s.loading) return <Skeleton className={cn("h-40 w-full rounded-xl", className)} />;
  if (s.error && !s.status && aiProblemOf(s.error).kind === "notInPlan")
    return <AiNotice className={className} problem={{ kind: "notInPlan" }} />;
  const st = s.status;
  const price = st?.priceMonthly || p.plans?.student.priceMonthly || 0;
  const daily = st?.dailyLimit || p.plans?.student.dailyLimit || 0;

  if (st?.active) {
    const pct = daily > 0 ? Math.min(100, Math.round((st.usedToday / daily) * 100)) : 0;
    return (
      <div data-testid="student-ai-active" className={cn("surface relative overflow-hidden border-success/35 bg-success/[.06] p-4", className)}>
        <div className="flex items-center gap-3.5">
          <AreaIcon area="violet" solid size={44} className="shrink-0">
            <Sparkles aria-hidden />
          </AreaIcon>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 font-display text-[15px] font-semibold leading-snug">
              <span>{t("ai.plan.title")}</span>
              <span className="inline-flex items-center gap-1 text-sm text-success">
                <CheckCircle2 className="h-4 w-4" aria-hidden /> {t("ai.plan.active")}
              </span>
            </p>
            <p className="mt-0.5 text-[13px] text-muted-foreground" data-testid="student-ai-today">
              {t(st.onFallbackModel ? "ai.plan.activeFallback" : "ai.plan.activeToday", {
                used: f.number(st.usedToday),
                limit: f.number(daily),
                date: f.date(st.renewsAt),
              })}
            </p>
          </div>
        </div>
        {daily > 0 && (
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-area-violet/15" role="progressbar" aria-valuemin={0} aria-valuemax={daily} aria-valuenow={Math.min(st.usedToday, daily)} aria-label={t("ai.plan.title")}>
            <div className="h-full rounded-full bg-area-violet transition-[width] duration-300" style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>
    );
  }

  // The platform is not selling the student plan right now.
  if (st?.enabled === false || p.plans?.student.enabled === false) return null;

  const buy = async () => {
    setBusy(true);
    setErr(null);
    try {
      const c = await billingApi.studentAiCheckout(studentId);
      if (!(await startCheckout(c, "studentAi", pathname)))
        throw new Error(t("ai.errors.checkoutFailed"));
      // Browser is leaving for the payment page; keep the spinner.
    } catch (e) {
      if (e instanceof ApiError && e.code === "STUDENT_NOT_ACTIVE") setNotCurrent(true);
      setErr(e instanceof ApiError ? e.message : t("ai.errors.checkoutFailed"));
      setBusy(false);
    }
  };

  const points = [
    daily > 0 ? t("ai.plan.checksPerDay", { n: f.number(daily) }) : null,
    t("ai.plan.simple"),
    t("ai.plan.teacherStays"),
  ].filter(Boolean) as string[];

  return (
    <section
      data-testid="student-ai-plan"
      aria-label={t("ai.plan.title")}
      className={cn("surface relative overflow-hidden border-area-violet/35 bg-area-violet/[.06]", compact ? "p-3.5" : "p-4 sm:p-6", className)}
    >
      <div className="flex items-start gap-3.5">
        <AreaIcon area="violet" solid size={compact ? 40 : 48} className="shrink-0">
          {childName ? <GraduationCap aria-hidden /> : <Sparkles aria-hidden />}
        </AreaIcon>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-base font-semibold leading-snug">{t("ai.plan.title")}</h3>
            {st && <Badge tone="neutral">{t("ai.plan.notActive")}</Badge>}
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {childName ? t("ai.plan.parentPitch", { name: childName }) : t("ai.plan.pitch")}
          </p>
        </div>
      </div>
      {!compact && (
        <ul className="mt-4 space-y-2 text-sm">
          {points.map((x) => (
            <li key={x} className="flex gap-2.5">
              <CheckCircle2 className="mt-0.5 h-[18px] w-[18px] shrink-0 text-success" aria-hidden /> <span>{x}</span>
            </li>
          ))}
        </ul>
      )}
      <div className={cn("flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between", compact ? "mt-3" : "mt-5 border-t border-area-violet/20 pt-4")}>
        {price > 0 ? (
          <p className="font-display text-xl font-semibold" data-testid="student-ai-price">
            {t("ai.plan.price", { price: f.money(price) })}
          </p>
        ) : (
          <span />
        )}
        {!notCurrent && (
          <Button onClick={() => void buy()} loading={busy} size={compact ? "default" : "lg"} className="w-full sm:w-auto sm:min-w-44">
            <Sparkles />{" "}
            {childName ? t("ai.plan.buyFor", { name: childName }) : t("ai.plan.subscribe")}
          </Button>
        )}
      </div>
      {busy && (
        <p className="mt-2 text-xs text-muted-foreground" role="status">
          {t("ai.plan.redirecting")}
        </p>
      )}
      <FormError message={err ?? undefined} />
    </section>
  );
}
