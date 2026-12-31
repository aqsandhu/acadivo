"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronDown, ChevronRight, MessagesSquare, Paperclip, Send, Share2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { dropUrlParams } from "@/lib/hooks/urlParams";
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
import { useConfirm } from "@/components/ui/confirm";
import { cn, fieldErrorUnder } from "@/lib/utils";
import { Dots, iso, pairLabel } from "../_lib/parts";
import { AiAssistedBadge, isAiAssisted } from "@/components/feature/ai/AiNotice";
import { TeacherAiAssist } from "@/components/feature/ai/TeacherAiAssist";
import { shown } from "@/lib/i18n/names";

type Tab = "OPEN" | "ANSWERED" | "CLOSED" | "ALL";

export default function TeacherQuestions() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const sp = useSearchParams();
  const [tab, setTab] = useState<Tab>("OPEN");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(sp.get("open"));
  useEffect(() => dropUrlParams("open"), []);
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
            { value: "OPEN", label: t("classroom.qa.tabWaiting"), count: tab === "OPEN" && q.meta ? q.meta.total : undefined },
            { value: "ANSWERED", label: tx("enums.question.ANSWERED") },
            { value: "CLOSED", label: tx("enums.question.CLOSED") },
            { value: "ALL", label: t("common.all") },
          ]}
        />
        <div className="sm:w-72">
          <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("classroom.qa.searchPh")} />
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
          {tab === "OPEN" && !search ? (
            <EmptyState
              illustration="done"
              title={t("classroom.qa.noneWaiting")}
              description={t("classroom.qa.noneWaitingSub")}
              action={
                <Button variant="soft" onClick={() => setTab("ANSWERED")}>
                  {t("classroom.qa.seeAnswered")}
                </Button>
              }
            />
          ) : (
            <EmptyState title={t("classroom.qa.empty")} />
          )}
        </div>
      ) : (
        <ul className="surface divide-y overflow-hidden" data-testid="question-list">
          {items.map((it) => {
            const waiting = it.status === "OPEN";
            return (
              <li key={String(it.id)}>
                <button type="button" onClick={() => setOpenId(String(it.id))} className="group flex w-full items-start gap-3 p-4 text-start transition-colors hover:bg-muted/50">
                  <Avatar name={fullName(it.student as Rec)} src={pickStr(it, "student.avatar") || undefined} size={40} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold leading-snug">
                      <bdi>{fullName(it.student as Rec)}</bdi>
                    </span>
                    <Dots className="text-[13px] text-muted-foreground" parts={[pairLabel(it), it.subject ? shown.subject(pickStr(it, "subject.name")) : "", f.relative(it.createdAt)]} />
                    {it.title && (
                      <span className="mt-1.5 block font-medium" dir="auto">
                        {String(it.title)}
                      </span>
                    )}
                    <span className={cn("line-clamp-2 block text-[15px]", it.title ? "text-muted-foreground" : "mt-1.5")} dir="auto">
                      {String(it.content ?? "")}
                    </span>
                    {(it.isSharedWithClass || isAiAssisted(it) || (!waiting && tab === "ALL")) && (
                      <span className="mt-2 flex flex-wrap gap-1.5">
                        {!waiting && tab === "ALL" && <Badge tone={toneFor(String(it.status))}>{tx(`enums.question.${it.status}`)}</Badge>}
                        {it.isSharedWithClass && (
                          <Badge tone="info">
                            <Share2 className="h-3 w-3" /> {t("classroom.qa.shared")}
                          </Badge>
                        )}
                        {isAiAssisted(it) && <AiAssistedBadge />}
                      </span>
                    )}
                  </span>
                  {waiting ? (
                    <span className="mt-1 shrink-0 rounded-full bg-primary px-3.5 py-1.5 text-[13px] font-semibold text-primary-foreground transition-transform group-active:scale-95">{t("classroom.tdash.answer")}</span>
                  ) : (
                    <ChevronRight className="mt-2 h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
                  )}
                </button>
              </li>
            );
          })}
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
  const [needAnswer, setNeedAnswer] = useState(false);
  const [attach, setAttach] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const refresh = () => {
    invalidate(E.qa.questions, E.teacher.dashboard);
    void q.reload();
  };
  const send = useMutation(() => api.post(E.qa.answer(id), { answer: answer.trim(), attachments: files, shareWithClass: share, ...(aiUsed ? { aiAssisted: true } : {}) }), {
    onSuccess: () => {
      toast.success(t("classroom.qa.answerSent", { name: iso(it ? fullName(it.student as Rec) : "") }), share ? t("classroom.qa.answerSentShared") : undefined);
      refresh();
      onClose();
    },
  });
  const toggleShare = useMutation((shared: boolean) => api.put(E.qa.share(id), { shared }), { onSuccess: refresh, onError: (e) => toast.error(e.message) });
  const { confirm, dialog } = useConfirm();
  const close = useMutation(() => api.put(E.qa.close(id)), {
    onSuccess: () => {
      toast.success(t("classroom.qa.closedOk"));
      refresh();
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  const open = it?.status === "OPEN";
  /** Closing cannot be undone, and closing an unanswered question leaves the student without an answer: ask first. */
  const askClose = async () => {
    const ok = await confirm({
      title: t("classroom.qa.closeTitle"),
      body: open ? t("classroom.qa.closeBodyUnanswered") : t("classroom.qa.closeBody"),
      confirmLabel: t("classroom.qa.close"),
      danger: open,
    });
    if (ok) void close.run();
  };

  return (
    <>
    {dialog}
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={it ? fullName(it.student as Rec) : t("common.loading")}
      description={it ? <Dots parts={[pairLabel(it), it.subject ? shown.subject(pickStr(it, "subject.name")) : "", f.dateTime(it.createdAt)]} /> : undefined}
      footer={
        it && open ? (
          <>
            <Button variant="ghost" onClick={() => void askClose()} loading={close.pending}>
              {t("classroom.qa.close")}
            </Button>
            <Button
              onClick={() => {
                if (answer.trim().length < 1) {
                  setNeedAnswer(true);
                  box.current?.focus();
                  return;
                }
                void send.run();
              }}
              loading={send.pending}
              data-testid="answer-send"
            >
              <Send className="rtl:-scale-x-100" /> {t("classroom.qa.sendAnswer")}
            </Button>
          </>
        ) : it && it.status === "ANSWERED" ? (
          <>
            <Button variant="ghost" onClick={() => void askClose()} loading={close.pending}>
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
          <div className="rounded-2xl rounded-ss-md border border-area-coral/25 bg-area-coral/[.06] p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <Badge tone={toneFor(String(it.status))}>{tx(`enums.question.${it.status}`)}</Badge>
              {it.isSharedWithClass && <Badge tone="info">{t("classroom.qa.shared")}</Badge>}
            </div>
            {it.title && <p className="font-semibold" dir="auto">{String(it.title)}</p>}
            <p className="whitespace-pre-wrap text-[15px] leading-relaxed" dir="auto">{String(it.content ?? "")}</p>
            <AttachmentList value={it.attachments} className="mt-3 flex flex-wrap gap-2" />
          </div>
          {it.answer ? (
            <div className="rounded-2xl rounded-se-md border border-primary/30 bg-primary/5 p-4">
              <p className="mb-1 flex flex-wrap items-center gap-2 text-[13px] font-semibold text-[hsl(var(--primary-ink))]">
                {t("classroom.qa.answer")} · {f.relative(it.answeredAt)}
                {isAiAssisted(it) && <AiAssistedBadge />}
              </p>
              <p className="whitespace-pre-wrap text-[15px] leading-relaxed" dir="auto">{String(it.answer)}</p>
              <AttachmentList value={it.answerAttachments} className="mt-3 flex flex-wrap gap-2" />
            </div>
          ) : open ? (
            <>
              <Field label={t("classroom.qa.yourAnswer")} error={send.fieldErrors.answer ?? (needAnswer && !answer.trim() ? t("classroom.qa.needAnswer") : undefined)}>
                <Textarea ref={box} rows={6} maxLength={10000} value={answer} placeholder={t("classroom.qa.answerPh")} onChange={(e) => setAnswer(e.target.value)} autoFocus />
              </Field>
              <TeacherAiAssist questionId={id} value={answer} onChange={setAnswer} onAiUsed={setAiUsed} />
              {attach || files.length > 0 || fieldErrorUnder(send.fieldErrors, "attachments") ? (
                <FilePicker value={files} onChange={setFiles} max={3} />
              ) : (
                <Button type="button" variant="ghost" size="sm" className="-ms-2" onClick={() => setAttach(true)}>
                  <Paperclip /> {t("classroom.qa.attach")} <ChevronDown />
                </Button>
              )}
              {fieldErrorUnder(send.fieldErrors, "attachments") && <p role="alert" className="text-xs font-medium text-destructive">{fieldErrorUnder(send.fieldErrors, "attachments")}</p>}
              <label className="flex items-start gap-3 rounded-2xl border p-3.5">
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
    </>
  );
}
