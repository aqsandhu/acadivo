"use client";

import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  History,
  Info,
  Sparkles,
  UserCheck,
} from "lucide-react";
import {
  aiApi,
  aiProblemOf,
  type AiProblem,
  type Verdict,
  type VerifyResult,
} from "@/lib/api/billing";
import { invalidate } from "@/lib/api/hooks";
import { E } from "@/lib/api/endpoints";
import { useEntitlements } from "@/lib/hooks/billing";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AiNotice } from "./AiNotice";
import { StudentAiPlanCard } from "./StudentAiPlan";

const VERDICT: Record<Verdict, { tone: Tone; icon: typeof CheckCircle2 }> = {
  CORRECT: { tone: "success", icon: CheckCircle2 },
  PARTIALLY_CORRECT: { tone: "warning", icon: CircleDashed },
  NEEDS_REVIEW: { tone: "info", icon: UserCheck },
};

export function VerdictChip({ verdict }: { verdict: Verdict }) {
  const { t } = useI18n();
  const v = VERDICT[verdict];
  const Icon = v.icon;
  return (
    <Badge tone={v.tone} data-testid={`verdict-${verdict}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden /> {t(`ai.student.verdict.${verdict}`)}
    </Badge>
  );
}

/** The AI's verdict, explanation and key points — gentle wording, never "your teacher is wrong". */
export function VerifyCard({
  r,
  showRemaining = true,
}: {
  r: VerifyResult;
  showRemaining?: boolean;
}) {
  const { t } = useI18n();
  const f = useFormat();
  return (
    <div data-testid="ai-verify-card" className="surface relative overflow-hidden p-4 ps-5">
      <span aria-hidden className="absolute inset-y-0 start-0 w-1 bg-area-violet" />
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-[10px] bg-area-violet/[.14] text-area-violet">
          <Sparkles className="h-4 w-4" aria-hidden />
        </span>
        <p className="font-display text-sm font-semibold">{t("ai.student.resultTitle")}</p>
        <VerdictChip verdict={r.verdict} />
        {r.onFallbackModel && showRemaining && (
          <Badge tone="neutral" data-testid="ai-fallback-badge">
            {t("ai.student.simplerModel")}
          </Badge>
        )}
      </div>
      {showRemaining && r.dailyLimit > 0 && (
        <p className="mb-2 text-xs text-muted-foreground" data-testid="ai-daily-usage">
          {t(r.usedToday > r.dailyLimit ? "ai.student.todayFallback" : "ai.student.today", {
            used: f.number(r.usedToday),
            limit: f.number(r.dailyLimit),
          })}
        </p>
      )}
      {r.verdict === "NEEDS_REVIEW" && (
        <p className="mb-2 rounded-xl bg-info/10 px-3 py-2 text-sm text-info">
          {t("ai.student.needsReview")}
        </p>
      )}
      {r.explanation && (
        <>
          <p className="text-xs font-semibold text-muted-foreground">
            {t("ai.student.explanation")}
          </p>
          <p className="mt-1 whitespace-pre-wrap text-[15px] leading-relaxed" dir="auto">
            {r.explanation}
          </p>
        </>
      )}
      {r.keyPoints.length > 0 && (
        <>
          <p className="mt-3 text-xs font-semibold text-muted-foreground">
            {t("ai.student.keyPoints")}
          </p>
          <ul className="mt-1 space-y-1">
            {r.keyPoints.map((k, i) => (
              <li key={i} className="flex gap-2 text-sm" dir="auto">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />{" "}
                <span>{k}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-3 flex items-start gap-1.5 border-t pt-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{" "}
        {r.disclaimer || t("ai.student.disclaimer")}
      </p>
    </div>
  );
}

/**
 * Student, on an answered question: "Check & explain with AI". Shows the result card, or the
 * subscription card when the student has no AI plan. Hidden when the school's plan has no student AI.
 */
export function StudentAiCheck({
  questionId,
  className,
}: {
  questionId: string;
  className?: string;
}) {
  const { t, locale } = useI18n();
  const f = useFormat();
  const ent = useEntitlements();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [problem, setProblem] = useState<AiProblem | null>(null);
  const [history, setHistory] = useState<VerifyResult[] | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  if (ent.has("AI_STUDENT_VERIFY") === false) return null;
  const subscribed = ent.ent?.studentAi?.active;

  const check = async () => {
    setProblem(null);
    if (subscribed === false) {
      setProblem({ kind: "studentNotSubscribed" });
      return;
    }
    setBusy(true);
    try {
      const r = await aiApi.verify(questionId, locale === "ur" ? "ur" : "auto");
      setResult(r);
      setHistory(null);
      invalidate(E.billing.entitlements, E.billing.studentAi);
    } catch (e) {
      setProblem(aiProblemOf(e));
    } finally {
      setBusy(false);
    }
  };

  const toggleHistory = async () => {
    const next = !historyOpen;
    setHistoryOpen(next);
    if (next && history === null) {
      try {
        setHistory(await aiApi.verifications(questionId));
      } catch {
        setHistory([]);
      }
    }
  };

  return (
    <div className={cn("mt-3 space-y-2", className)} data-testid="student-ai-check">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size={result ? "sm" : "default"}
          variant={result ? "ghost" : "soft"}
          className={result ? undefined : "bg-area-violet/[.14] text-area-violet hover:bg-area-violet/20"}
          onClick={() => void check()}
          loading={busy}
        >
          <Sparkles /> {result ? t("ai.student.checkAgain") : t("ai.student.check")}
        </Button>
        {subscribed !== false && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void toggleHistory()}
            aria-expanded={historyOpen}
          >
            <History /> {t("ai.student.history")}
            <ChevronDown className={cn("transition-transform", historyOpen && "rotate-180")} />
          </Button>
        )}
      </div>
      {busy && (
        <p
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 text-sm text-area-violet"
        >
          <span
            className="inline-block h-2 w-2 animate-pulse rounded-full bg-area-violet motion-reduce:animate-none"
            aria-hidden
          />{" "}
          {t("ai.student.checking")}
        </p>
      )}
      {problem &&
        (problem.kind === "studentNotSubscribed" ? (
          <StudentAiPlanCard />
        ) : (
          <AiNotice problem={problem} onRetry={() => void check()} />
        ))}
      {result && <VerifyCard r={result} />}
      {historyOpen && history && history.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("common.noData")}</p>
      )}
      {historyOpen && history && history.length > 0 && (
        <ul className="space-y-2">
          {history.map((h, i) => (
            <li key={i} className="space-y-1">
              {h.createdAt && (
                <p className="text-xs text-muted-foreground">{f.dateTime(h.createdAt)}</p>
              )}
              <VerifyCard r={h} showRemaining={false} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
