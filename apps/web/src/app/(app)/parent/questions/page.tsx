"use client";

import { useState } from "react";
import { Clock, MessageCircleQuestion } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { ParentChildPage } from "@/components/learner/ParentChildPage";
import { ClassFeed, QuestionCard } from "@/components/learner/QuestionCards";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";

/**
 * Parents follow their child's questions to teachers (plan: parents see the child's activity).
 * Read only: the API returns only this parent's own child's questions.
 */
export default function ParentQuestions() {
  const { t } = useI18n();
  return (
    <ParentChildPage icon={<MessageCircleQuestion />} title={t("classroom.qa.parentTitle")} description={t("classroom.qa.parentSub")}>
      {(c) => <ChildQuestions key={c.id} studentId={c.id} name={String(c.firstName || c.name || "").split(" ")[0] ?? ""} />}
    </ParentChildPage>
  );
}

function ChildQuestions({ studentId, name }: { studentId: string; name: string }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<"child" | "feed">("child");
  return (
    <div className="space-y-4">
      <Tabs
        label={t("classroom.qa.parentTitle")}
        value={tab}
        onChange={setTab}
        items={[
          { value: "child", label: t("classroom.qa.childQuestions", { name }) },
          { value: "feed", label: t("classroom.qa.classFeed") },
        ]}
      />
      {tab === "child" ? <ChildList studentId={studentId} name={name} /> : <ClassFeed path={E.qa.classFeed} studentId={studentId} hideAsker />}
    </div>
  );
}

function ChildList({ studentId, name }: { studentId: string; name: string }) {
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const q = useApi<unknown>(E.qa.questions, { studentId, page, limit: 10 });
  const items = asList<Rec>(q.data);
  if (q.initialLoading)
    return (
      <div className="surface p-4">
        <ListSkeleton rows={4} />
      </div>
    );
  if (q.error && !q.data)
    return (
      <div className="surface">
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      </div>
    );
  if (!items.length)
    return (
      <div className="surface">
        <EmptyState icon={<MessageCircleQuestion className="h-7 w-7" />} title={t("classroom.qa.childEmpty", { name })} />
      </div>
    );
  return (
    <>
      <ul className="space-y-3" data-testid="parent-child-questions">
        {items.map((it) => (
          <QuestionCard key={String(it.id)} q={it}>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{t("classroom.qa.askedTo", { name: fullName(it.teacher as Rec) })}</span>
              {it.status === "OPEN" && (
                <span className="inline-flex items-center gap-1 text-warning">
                  <Clock className="h-3.5 w-3.5" aria-hidden /> {t("classroom.qa.waiting")}
                </span>
              )}
            </div>
          </QuestionCard>
        ))}
      </ul>
      {q.meta && q.meta.totalPages > 1 && <Pagination page={q.meta.page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />}
    </>
  );
}
