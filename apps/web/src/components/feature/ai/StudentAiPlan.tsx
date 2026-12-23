"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { CheckCircle2, GraduationCap, Sparkles } from "lucide-react";
import { aiProblemOf, billingApi, startCheckout } from "@/lib/api/billing";
import { ApiError } from "@/lib/api/client";
import { usePlans, useStudentAi } from "@/lib/hooks/billing";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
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
    return (
      <div
        data-testid="student-ai-active"
        className={cn(
          "flex items-center gap-3 rounded-xl border border-success/30 bg-success/10 p-3",
          className
        )}
      >
        <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">
            {t("ai.plan.title")} · <span className="text-success">{t("ai.plan.active")}</span>
          </p>
          <p className="text-xs text-muted-foreground ltr-nums" data-testid="student-ai-today">
            {t(st.onFallbackModel ? "ai.plan.activeFallback" : "ai.plan.activeToday", {
              used: f.number(st.usedToday),
              limit: f.number(daily),
              date: f.date(st.renewsAt),
            })}
          </p>
        </div>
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
      className={cn(
        "overflow-hidden rounded-xl border border-primary/25 bg-gradient-to-br from-primary/10 via-transparent to-chart-5/10",
        compact ? "p-3" : "p-4 sm:p-5",
        className
      )}
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
          {childName ? (
            <GraduationCap className="h-5 w-5" aria-hidden />
          ) : (
            <Sparkles className="h-5 w-5" aria-hidden />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{t("ai.plan.title")}</h3>
            {st && <Badge tone="neutral">{t("ai.plan.notActive")}</Badge>}
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {childName ? t("ai.plan.parentPitch", { name: childName }) : t("ai.plan.pitch")}
          </p>
        </div>
      </div>
      {!compact && (
        <ul className="mt-3 space-y-1.5 text-sm">
          {points.map((x) => (
            <li key={x} className="flex gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /> {x}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        {price > 0 ? (
          <p className="text-lg font-bold ltr-nums" data-testid="student-ai-price">
            {t("ai.plan.price", { price: f.money(price) })}
          </p>
        ) : (
          <span />
        )}
        {!notCurrent && (
          <Button onClick={() => void buy()} loading={busy} className="min-w-36">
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
