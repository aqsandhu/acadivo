"use client";
/** Question + answer cards and the class-answers feed (student and parent Q&A pages). */
import { useState } from "react";
import { Users } from "lucide-react";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Avatar } from "@/components/ui/avatar";
import { Badge, toneFor } from "@/components/ui/badge";
import { AttachmentList } from "@/components/ui/file-picker";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { AiAssistedBadge, isAiAssisted } from "@/components/feature/ai/AiNotice";
import { shown } from "@/lib/i18n/names";

/**
 * A question and its answer as a short chat: the question in a bubble on the asker's side,
 * the teacher's answer opposite with the teacher's face. While no answer has come, a quiet
 * "waiting" bubble stands in its place.
 */
export function QuestionCard({ q, children }: { q: Rec; children?: React.ReactNode }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const teacher = fullName(q.teacher as Rec);
  return (
    <li className="surface p-4" data-testid="question-card">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {q.subject && (
          <span className="rounded-full bg-area-coral/[.12] px-2.5 py-0.5 text-xs font-medium text-area-coral">
            <bdi>{shown.subject(pickStr(q, "subject.name"))}</bdi>
          </span>
        )}
        <Badge tone={toneFor(String(q.status))}>{tx(`enums.question.${q.status}`)}</Badge>
        <span className="ms-auto text-xs text-muted-foreground">{f.relative(q.createdAt)}</span>
      </div>
      <div className="space-y-2.5">
        <div className="flex justify-end">
          <div className="max-w-[88%] rounded-2xl rounded-ee-md bg-area-coral/[.11] px-3.5 py-2.5 sm:max-w-[75%]">
            {q.title && (
              <p className="font-semibold leading-snug" dir="auto">
                {String(q.title)}
              </p>
            )}
            <p className="whitespace-pre-wrap text-[15px] leading-relaxed" dir="auto">
              {String(q.content ?? "")}
            </p>
            <AttachmentList value={q.attachments} className="mt-2 flex flex-wrap gap-2" />
          </div>
        </div>
        {q.answer ? (
          <div className="flex items-end gap-2">
            <Avatar name={teacher} src={(q.teacher as Rec | undefined)?.avatar as string | undefined} size={32} />
            <div className="max-w-[88%] rounded-2xl rounded-es-md border border-primary/20 bg-primary/[.06] px-3.5 py-2.5 sm:max-w-[75%]">
              <p className="mb-1 flex flex-wrap items-center gap-2 text-xs font-semibold text-[hsl(var(--primary-ink))]">
                {t("classroom.qa.answeredBy", { name: teacher })}
                {isAiAssisted(q) && <AiAssistedBadge />}
              </p>
              <p className="whitespace-pre-wrap text-[15px] leading-relaxed" dir="auto">
                {String(q.answer)}
              </p>
              <AttachmentList value={q.answerAttachments} className="mt-2 flex flex-wrap gap-2" />
              {q.answeredAt ? <p className="mt-1 text-[11px] text-muted-foreground">{f.relative(q.answeredAt)}</p> : null}
            </div>
          </div>
        ) : q.status === "OPEN" && teacher ? (
          <div className="flex items-end gap-2" data-testid="question-waiting">
            <Avatar name={teacher} src={(q.teacher as Rec | undefined)?.avatar as string | undefined} size={32} />
            <div className="flex items-center gap-2 rounded-2xl rounded-es-md bg-muted/70 px-3.5 py-2.5 text-sm text-muted-foreground">
              <span className="flex gap-1" aria-hidden>
                <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60" />
                <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/45" />
                <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/30" />
              </span>
              {t("family.qa.waitingFor", { name: teacher })}
            </div>
          </div>
        ) : null}
      </div>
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
      <SearchInput className="mb-4 w-full sm:w-80" value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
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
