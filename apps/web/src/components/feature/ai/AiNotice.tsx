"use client";

import Link from "next/link";
import { Clock, CloudOff, Lock, ShieldAlert, Sparkles } from "lucide-react";
import type { AiProblem } from "@/lib/api/billing";
import { useAuth } from "@/lib/auth/AuthProvider";
import { billingPathFor } from "@/lib/hooks/billing";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Small "AI-assisted" label shown on answers the teacher wrote with AI help. */
export function AiAssistedBadge({ className }: { className?: string }) {
  const { t } = useI18n();
  return (
    <Badge
      tone="info"
      className={className}
      title={t("ai.badgeHint")}
      data-testid="ai-assisted-badge"
    >
      <Sparkles className="h-3 w-3" aria-hidden /> {t("ai.badge")}
    </Badge>
  );
}

/** True when an API record says the answer was written with AI help. */
export function isAiAssisted(q: Record<string, unknown> | null | undefined): boolean {
  if (!q) return false;
  return Boolean(
    q.aiAssisted ??
    q.answerAiAssisted ??
    (q.answerMeta as Record<string, unknown> | undefined)?.aiAssisted
  );
}

/**
 * Explains an AI problem in plain words: plan upsell (402), monthly limit (429),
 * AI busy (503) or content blocked (422).
 */
export function AiNotice({
  problem,
  onRetry,
  className,
}: {
  problem: AiProblem;
  onRetry?: () => void;
  className?: string;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const { user } = useAuth();
  const billing = billingPathFor(user?.role);

  if (problem.kind === "notInPlan") {
    const body = billing
      ? t("ai.errors.notInPlanManager")
      : user?.role === "STUDENT" || user?.role === "PARENT"
        ? t("ai.errors.notInPlanStudent")
        : t("ai.errors.notInPlanStaff");
    return (
      <div
        role="status"
        data-testid="ai-upsell"
        className={cn(
          "rounded-xl border border-primary/25 bg-gradient-to-br from-primary/10 to-transparent p-4",
          className
        )}
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <Lock className="h-5 w-5" aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{t("ai.errors.notInPlanTitle")}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">{body}</p>
            {billing && (
              <Button asChild size="sm" className="mt-3">
                <Link href={billing}>
                  <Sparkles /> {t("ai.errors.seePlans")}
                </Link>
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const tone =
    problem.kind === "dailyCap"
      ? {
          icon: <Clock className="h-5 w-5" aria-hidden />,
          cls: "border-warning/30 bg-warning/10 text-warning",
          text: t("ai.errors.dailyCap"),
        }
      : problem.kind === "quota"
      ? {
          icon: <Clock className="h-5 w-5" aria-hidden />,
          cls: "border-warning/30 bg-warning/10 text-warning",
          text: problem.resetsAt
            ? t("ai.errors.quota", { date: f.date(problem.resetsAt) })
            : t("ai.errors.quotaNoDate"),
        }
      : problem.kind === "tooFast"
        ? {
            icon: <Clock className="h-5 w-5" aria-hidden />,
            cls: "border-warning/30 bg-warning/10 text-warning",
            text: t("ai.errors.tooFast"),
          }
        : problem.kind === "unavailable"
          ? {
              icon: <CloudOff className="h-5 w-5" aria-hidden />,
              cls: "border-info/30 bg-info/10 text-info",
              text: problem.notSetUp ? t("ai.errors.notSetUp") : t("ai.errors.unavailable"),
            }
          : problem.kind === "blocked"
            ? {
                icon: <ShieldAlert className="h-5 w-5" aria-hidden />,
                cls: "border-destructive/30 bg-destructive/10 text-destructive",
                text: t("ai.errors.blocked"),
              }
            : problem.kind === "studentNotSubscribed"
              ? {
                  icon: <Sparkles className="h-5 w-5" aria-hidden />,
                  cls: "border-primary/30 bg-primary/10 text-primary",
                  text: t("ai.plan.pitch"),
                }
              : {
                  icon: <ShieldAlert className="h-5 w-5" aria-hidden />,
                  cls: "border-destructive/30 bg-destructive/10 text-destructive",
                  text: problem.message || t("common.errorBody"),
                };

  return (
    <div
      role="alert"
      data-testid={`ai-problem-${problem.kind}`}
      className={cn("flex items-start gap-3 rounded-xl border p-3", tone.cls, className)}
    >
      <span className="mt-0.5 shrink-0">{tone.icon}</span>
      <p className="min-w-0 flex-1 text-sm font-medium text-foreground">{tone.text}</p>
      {onRetry &&
        ((problem.kind === "unavailable" && !problem.notSetUp) ||
          problem.kind === "tooFast" ||
          problem.kind === "other") && (
          <Button size="sm" variant="outline" onClick={onRetry}>
            {t("common.retry")}
          </Button>
        )}
    </div>
  );
}
