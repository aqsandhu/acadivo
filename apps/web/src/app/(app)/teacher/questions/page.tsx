"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { MessagesSquare, Share2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Avatar } from "@/components/ui/avatar";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError } from "@/components/ui/field";
import { AttachmentList, FilePicker, type Attachment } from "@/components/ui/file-picker";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { fieldErrorUnder } from "@/lib/utils";
import { AiAssistedBadge, isAiAssisted } from "@/components/feature/ai/AiNotice";
import { TeacherAiAssist } from "@/components/feature/ai/TeacherAiAssist";

type Tab = "OPEN" | "ANSWERED" | "CLOSED" | "ALL";

export default function TeacherQuestions() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const sp = useSearchParams();
  const [tab, setTab] = useState<Tab>("OPEN");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(sp.get("open"));
  const q = useApi<unknown>(E.qa.questions, { status: tab === "ALL" ? undefined : tab, search: search || undefined, page, limit: 15 });
  const items = asList<Rec>(q.data);

  return (
    <div className="page-container">
      <PageHeader icon={<MessagesSquare />} title={t("classroom.qa.title")} description={t("classroom.qa.teacherSub")} />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs
          label={t("classroom.qa.title")}
          value={tab}
          onChange={(v) => {
            setTab(v);
            setPage(1);
          }}
          items={[
            { value: "OPEN", label: tx("enums.question.OPEN") },
            { value: "ANSWERED", label: tx("enums.question.ANSWERED") },
            { value: "CLOSED", label: tx("enums.question.CLOSED") },
            { value: "ALL", label: t("common.all") },
          ]}
        />
        <div className="sm:w-72">
          <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
        </div>
      </div>
      {q.initialLoading ? (
        <div className="surface p-4">
          <ListSkeleton rows={6} />
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : items.length === 0 ? (
        <div className="surface">
          <EmptyState icon={<MessagesSquare className="h-7 w-7" />} title={t("classroom.qa.empty")} />
        </div>
      ) : (
        <ul className="surface divide-y">
          {items.map((it) => (
            <li key={String(it.id)}>
              <button type="button" onClick={() => setOpenId(String(it.id))} className="flex w-full items-start gap-3 p-4 text-start hover:bg-muted/40">
                <Avatar name={fullName(it.student as Rec)} src={pickStr(it, "student.avatar") || undefined} size={38} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold">{fullName(it.student as Rec)}</p>
                    <span className="text-xs text-muted-foreground">
                      {pickStr(it, "class.name")} – {pickStr(it, "section.name")}
                      {it.subject ? ` · ${pickStr(it, "subject.name")}` : ""}
                    </span>
                  </div>
                  {it.title && <p className="mt-0.5 font-medium">{String(it.title)}</p>}
                  <p className="line-clamp-2 text-sm text-muted-foreground">{String(it.content ?? "")}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <Badge tone={toneFor(String(it.status))}>{tx(`enums.question.${it.status}`)}</Badge>
                  {it.isSharedWithClass && (
                    <Badge tone="info">
                      <Share2 className="h-3 w-3" /> {t("classroom.qa.shared")}
                    </Badge>
                  )}
                  {isAiAssisted(it) && <AiAssistedBadge />}
                  <span className="text-xs text-muted-foreground">{f.relative(it.createdAt)}</span>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      {q.meta && q.meta.totalPages > 1 && <Pagination page={q.meta.page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />}
      {openId && <QuestionModal id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function QuestionModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const q = useApi<Rec>(E.qa.question(id));
  const it = q.data;
  const [answer, setAnswer] = useState("");
  const [files, setFiles] = useState<Attachment[]>([]);
  const [share, setShare] = useState(false);
  // True while the text in the box came from the AI helper (sent as aiAssisted, shown as a badge).
  const [aiUsed, setAiUsed] = useState(false);
  const refresh = () => {
    invalidate(E.qa.questions, E.teacher.dashboard);
    void q.reload();
  };
  const send = useMutation(() => api.post(E.qa.answer(id), { answer: answer.trim(), attachments: files, shareWithClass: share, ...(aiUsed ? { aiAssisted: true } : {}) }), {
    onSuccess: () => {
      toast.success(t("common.sentOk"));
      refresh();
      onClose();
    },
  });
  const toggleShare = useMutation((shared: boolean) => api.put(E.qa.share(id), { shared }), { onSuccess: refresh, onError: (e) => toast.error(e.message) });
  const close = useMutation(() => api.put(E.qa.close(id)), {
    onSuccess: () => {
      refresh();
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  const open = it?.status === "OPEN";

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={it ? fullName(it.student as Rec) : t("common.loading")}
      description={it ? `${pickStr(it, "class.name")} – ${pickStr(it, "section.name")}${it.subject ? ` · ${pickStr(it, "subject.name")}` : ""} · ${f.dateTime(it.createdAt)}` : undefined}
      footer={
        it && open ? (
          <>
            <Button variant="ghost" onClick={() => void close.run()} loading={close.pending}>
              {t("classroom.qa.close")}
            </Button>
            <Button onClick={() => void send.run()} loading={send.pending} disabled={answer.trim().length < 1}>
              {t("classroom.qa.sendAnswer")}
            </Button>
          </>
        ) : it && it.status === "ANSWERED" ? (
          <>
            <Button variant="ghost" onClick={() => void close.run()} loading={close.pending}>
              {t("classroom.qa.close")}
            </Button>
            <Button variant="outline" onClick={() => void toggleShare.run(!it.isSharedWithClass)} loading={toggleShare.pending}>
              <Share2 /> {it.isSharedWithClass ? t("classroom.qa.unshare") : t("classroom.qa.share")}
            </Button>
          </>
        ) : undefined
      }
    >
      {q.initialLoading || !it ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.reload()} /> : <ListSkeleton rows={2} />
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border bg-muted/30 p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <Badge tone={toneFor(String(it.status))}>{tx(`enums.question.${it.status}`)}</Badge>
              {it.isSharedWithClass && <Badge tone="info">{t("classroom.qa.shared")}</Badge>}
            </div>
            {it.title && <p className="font-semibold">{String(it.title)}</p>}
            <p className="whitespace-pre-wrap text-[15px] leading-relaxed">{String(it.content ?? "")}</p>
            <AttachmentList value={it.attachments} className="mt-3 flex flex-wrap gap-2" />
          </div>
          {it.answer ? (
            <div className="rounded-xl border border-primary/30 bg-primary/5 p-4">
              <p className="mb-1 flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-primary">
                {t("classroom.qa.answer")} · {f.relative(it.answeredAt)}
                {isAiAssisted(it) && <AiAssistedBadge className="normal-case tracking-normal" />}
              </p>
              <p className="whitespace-pre-wrap text-[15px] leading-relaxed">{String(it.answer)}</p>
              <AttachmentList value={it.answerAttachments} className="mt-3 flex flex-wrap gap-2" />
            </div>
          ) : open ? (
            <>
              <Field label={t("classroom.qa.yourAnswer")} error={send.fieldErrors.answer}>
                <Textarea rows={7} maxLength={10000} value={answer} onChange={(e) => setAnswer(e.target.value)} autoFocus />
              </Field>
              <TeacherAiAssist questionId={id} value={answer} onChange={setAnswer} onAiUsed={setAiUsed} />
              <FilePicker value={files} onChange={setFiles} max={3} />
              {fieldErrorUnder(send.fieldErrors, "attachments") && <p role="alert" className="text-xs font-medium text-destructive">{fieldErrorUnder(send.fieldErrors, "attachments")}</p>}
              <label className="flex items-start gap-3 rounded-xl border p-3">
                <Switch checked={share} onCheckedChange={setShare} aria-label={t("classroom.qa.shareWithClass")} />
                <span>
                  <span className="block text-sm font-medium">{t("classroom.qa.shareWithClass")}</span>
                  <span className="block text-xs text-muted-foreground">{t("classroom.qa.shareHint")}</span>
                </span>
              </label>
              <FormError message={send.error && !Object.keys(send.fieldErrors).length ? send.error.message : undefined} />
            </>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
