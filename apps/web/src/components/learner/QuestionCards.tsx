"use client";
/** Question + answer cards and the class-answers feed (student and parent Q&A pages). */
import { useState } from "react";
import { Users } from "lucide-react";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Badge, toneFor } from "@/components/ui/badge";
import { AttachmentList } from "@/components/ui/file-picker";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { AiAssistedBadge, isAiAssisted } from "@/components/feature/ai/AiNotice";

export function QuestionCard({ q, children }: { q: Rec; children?: React.ReactNode }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  return (
    <li className="surface p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {q.subject && <Badge tone="primary">{pickStr(q, "subject.name")}</Badge>}
        <Badge tone={toneFor(String(q.status))}>{tx(`enums.question.${q.status}`)}</Badge>
        <span className="ms-auto text-xs text-muted-foreground">{f.relative(q.createdAt)}</span>
      </div>
      {q.title && <p className="font-semibold" dir="auto">{String(q.title)}</p>}
      <p className="whitespace-pre-wrap text-[15px]" dir="auto">{String(q.content ?? "")}</p>
      <AttachmentList value={q.attachments} className="mt-2 flex flex-wrap gap-2" />
      {q.answer && (
        <div className="mt-3 rounded-xl border border-primary/30 bg-primary/5 p-3">
          <p className="mb-1 flex flex-wrap items-center gap-2 text-xs font-semibold text-primary">
            {t("classroom.qa.answeredBy", { name: fullName(q.teacher as Rec) })}
            {isAiAssisted(q) && <AiAssistedBadge />}
          </p>
          <p className="whitespace-pre-wrap text-[15px]" dir="auto">{String(q.answer)}</p>
          <AttachmentList value={q.answerAttachments} className="mt-2 flex flex-wrap gap-2" />
        </div>
      )}
      {children}
    </li>
  );
}

/** Answers shared with the whole class (also used by parents with a studentId). */
export function ClassFeed({ path, studentId, hideAsker }: { path: string; studentId?: string; hideAsker?: boolean }) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const q = useApi<unknown>(path, { studentId, search: search || undefined, page, limit: 10 });
  const items = asList<Rec>(q.data);
  return (
    <div>
      <p className="mb-3 text-sm text-muted-foreground">{t("classroom.qa.classFeedSub")}</p>
      <SearchInput className="mb-4 sm:w-80" value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
      {q.initialLoading ? (
        <div className="surface p-4"><ListSkeleton rows={4} /></div>
      ) : q.error && !q.data ? (
        <div className="surface"><ErrorState error={q.error} onRetry={() => void q.reload()} /></div>
      ) : !items.length ? (
        <div className="surface"><EmptyState icon={<Users className="h-7 w-7" />} title={t("classroom.qa.empty")} /></div>
      ) : (
        <ul className="space-y-3">
          {items.map((it) => (
            <QuestionCard key={String(it.id)} q={it}>
              {!hideAsker && <p className="mt-2 text-xs text-muted-foreground">{it.isMine ? t("classroom.qa.askedByYou") : t("classroom.qa.askedByClassmate")}</p>}
            </QuestionCard>
          ))}
        </ul>
      )}
      {q.meta && q.meta.totalPages > 1 && <Pagination page={q.meta.page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />}
    </div>
  );
}
