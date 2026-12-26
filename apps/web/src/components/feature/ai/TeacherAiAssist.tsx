"use client";

import { useState } from "react";
import { Info, Sparkles, Undo2, Wand2 } from "lucide-react";
import { aiApi, aiProblemOf, type AiProblem, type DraftMode } from "@/lib/api/billing";
import { useEntitlements } from "@/lib/hooks/billing";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { AiNotice } from "./AiNotice";

/** Minimum own text before "Improve my answer" makes sense. */
export const MIN_REFINE_CHARS = 3;

/**
 * Teacher's AI helper under the answer box: write the whole answer, or improve the teacher's own
 * draft. The AI text goes INTO the editable box — nothing is sent until the teacher presses Send.
 */
export function TeacherAiAssist({
  questionId,
  value,
  onChange,
  onAiUsed,
}: {
  questionId: string;
  value: string;
  onChange: (text: string) => void;
  /** Called with true once AI text was put in the box (cleared again by Undo). */
  onAiUsed: (used: boolean) => void;
}) {
  const { t } = useI18n();
  const ent = useEntitlements();
  const { confirm, dialog } = useConfirm();
  const [pending, setPending] = useState<DraftMode | null>(null);
  const [problem, setProblem] = useState<AiProblem | null>(null);
  const [before, setBefore] = useState<string | null>(null);
  const [usage, setUsage] = useState<{ used: number; limit: number; model: string } | null>(null);
  const [lastMode, setLastMode] = useState<DraftMode | null>(null);

  // School is known to be on a plan without teacher AI: explain once, no buttons.
  if (ent.has("AI_TEACHER") === false) return <AiNotice problem={{ kind: "notInPlan" }} />;

  const canRefine = value.trim().length >= MIN_REFINE_CHARS;

  const run = async (mode: DraftMode) => {
    if (mode === "generate" && value.trim()) {
      const ok = await confirm({
        title: t("ai.teacher.replaceConfirm"),
        body: t("ai.teacher.replaceBody"),
        confirmLabel: t("ai.teacher.replace"),
      });
      if (!ok) return;
    }
    setLastMode(mode);
    setPending(mode);
    setProblem(null);
    try {
      const r = await aiApi.draft(questionId, mode, mode === "refine" ? value.trim() : undefined);
      if (!r.text.trim()) throw new Error(t("ai.errors.unavailable"));
      setBefore(value);
      onChange(r.text);
      onAiUsed(true);
      setUsage({ used: r.usage.requestsUsed, limit: r.usage.limit, model: r.modelLabel });
    } catch (e) {
      setProblem(aiProblemOf(e));
    } finally {
      setPending(null);
    }
  };

  const undo = () => {
    if (before === null) return;
    onChange(before);
    setBefore(null);
    onAiUsed(false);
  };

  return (
    <div
      className="rounded-2xl border border-area-violet/25 bg-area-violet/[.06] p-3.5"
      data-testid="teacher-ai-assist"
    >
      <p className="mb-2.5 flex items-center gap-2 text-sm font-semibold text-area-violet">
        <span className="flex h-7 w-7 items-center justify-center rounded-[9px] bg-area-violet text-area-on shadow-tile">
          <Sparkles className="h-4 w-4" aria-hidden />
        </span>
        {t("ai.teacher.title")}
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => void run("generate")}
          loading={pending === "generate"}
          disabled={!!pending}
          className="h-auto min-h-11 whitespace-normal py-2"
        >
          <Sparkles /> {t("ai.teacher.writeFull")}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => void run("refine")}
          loading={pending === "refine"}
          disabled={!!pending || !canRefine}
          aria-describedby={!canRefine ? "ai-refine-hint" : undefined}
          className="h-auto min-h-11 whitespace-normal py-2"
        >
          <Wand2 /> {t("ai.teacher.improve")}
        </Button>
      </div>
      {!canRefine && !pending && (
        <p id="ai-refine-hint" className="mt-1.5 text-xs text-muted-foreground">
          {t("ai.teacher.improveNeedsText")}
        </p>
      )}
      {pending && (
        <p
          role="status"
          aria-live="polite"
          className="mt-2 flex items-center gap-2 text-sm text-area-violet"
        >
          <span
            className="inline-block h-2 w-2 animate-pulse rounded-full bg-area-violet"
            aria-hidden
          />
          {pending === "generate" ? t("ai.teacher.writing") : t("ai.teacher.improving")}
        </p>
      )}
      {problem && (
        <AiNotice
          className="mt-2"
          problem={problem}
          onRetry={lastMode ? () => void run(lastMode) : undefined}
        />
      )}
      {before !== null && !pending && (
        <div className="mt-2 space-y-1.5">
          <p role="status" className="text-sm">
            {t("ai.teacher.inserted")}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {usage && usage.limit > 0 ? (
              <span className="text-xs text-muted-foreground ltr-nums">
                {t("ai.teacher.usage", { used: usage.used, limit: usage.limit })}
              </span>
            ) : (
              <span />
            )}
            <Button type="button" size="sm" variant="ghost" onClick={undo}>
              <Undo2 /> {t("ai.teacher.undo")}
            </Button>
          </div>
        </div>
      )}
      <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {t("ai.mistakes")}
      </p>
      {dialog}
    </div>
  );
}
