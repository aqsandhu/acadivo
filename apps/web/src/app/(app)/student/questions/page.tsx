"use client";

import { useState } from "react";
import { MessageCircleQuestion, Plus, Trash2, Users } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { AttachmentList, FilePicker, type Attachment } from "@/components/ui/file-picker";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { fieldErrorUnder } from "@/lib/utils";
import { AiAssistedBadge, isAiAssisted } from "@/components/feature/ai/AiNotice";
import { StudentAiCheck } from "@/components/feature/ai/StudentAiCheck";

type Tab = "mine" | "feed";

export default function StudentQuestions() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("mine");
  const [asking, setAsking] = useState(false);
  return (
    <div className="page-container">
      <PageHeader
        icon={<MessageCircleQuestion />}
        title={t("classroom.qa.studentTitle")}
        description={t("classroom.qa.studentSub")}
        actions={
          <Button onClick={() => setAsking(true)}>
            <Plus /> {t("classroom.qa.ask")}
          </Button>
        }
      />
      <Tabs
        className="mb-4"
        label={t("classroom.qa.studentTitle")}
        value={tab}
        onChange={setTab}
        items={[
          { value: "mine", label: t("classroom.qa.mine") },
          { value: "feed", label: t("classroom.qa.classFeed") },
        ]}
      />
      {tab === "mine" ? <MyQuestions onAsk={() => setAsking(true)} /> : <ClassFeed path={E.qa.classFeed} />}
      {asking && <AskModal onClose={() => setAsking(false)} />}
    </div>
  );
}

function QuestionCard({ q, children }: { q: Rec; children?: React.ReactNode }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  return (
    <li className="surface p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {q.subject && <Badge tone="primary">{pickStr(q, "subject.name")}</Badge>}
        <Badge tone={toneFor(String(q.status))}>{tx(`enums.question.${q.status}`)}</Badge>
        <span className="ms-auto text-xs text-muted-foreground">{f.relative(q.createdAt)}</span>
      </div>
      {q.title && <p className="font-semibold">{String(q.title)}</p>}
      <p className="whitespace-pre-wrap text-[15px]">{String(q.content ?? "")}</p>
      <AttachmentList value={q.attachments} className="mt-2 flex flex-wrap gap-2" />
      {q.answer && (
        <div className="mt-3 rounded-xl border border-primary/30 bg-primary/5 p-3">
          <p className="mb-1 flex flex-wrap items-center gap-2 text-xs font-semibold text-primary">
            {t("classroom.qa.answeredBy", { name: fullName(q.teacher as Rec) })}
            {isAiAssisted(q) && <AiAssistedBadge />}
          </p>
          <p className="whitespace-pre-wrap text-[15px]">{String(q.answer)}</p>
          <AttachmentList value={q.answerAttachments} className="mt-2 flex flex-wrap gap-2" />
        </div>
      )}
      {children}
    </li>
  );
}

function MyQuestions({ onAsk }: { onAsk: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [page, setPage] = useState(1);
  const q = useApi<unknown>(E.qa.questions, { page, limit: 10 });
  const items = asList<Rec>(q.data);
  const remove = async (id: string) => {
    if (!(await confirm({ title: t("classroom.qa.deleteConfirm"), danger: true, confirmLabel: t("common.delete") }))) return;
    try {
      await api.delete(E.qa.question(id));
      invalidate(E.qa.questions);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  if (q.initialLoading) return <div className="surface p-4"><ListSkeleton rows={4} /></div>;
  if (q.error && !q.data) return <div className="surface"><ErrorState error={q.error} onRetry={() => void q.reload()} /></div>;
  if (!items.length)
    return (
      <div className="surface">
        <EmptyState icon={<MessageCircleQuestion className="h-7 w-7" />} title={t("classroom.qa.empty")} action={<Button variant="soft" onClick={onAsk}><Plus /> {t("classroom.qa.ask")}</Button>} />
      </div>
    );
  return (
    <>
      <ul className="space-y-3">
        {items.map((it) => (
          <QuestionCard key={String(it.id)} q={it}>
            {it.answer && <StudentAiCheck questionId={String(it.id)} />}
            <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{fullName(it.teacher as Rec)}</span>
              {it.status === "OPEN" && (
                <Button size="sm" variant="ghost" className="text-destructive" onClick={() => void remove(String(it.id))}>
                  <Trash2 /> {t("common.delete")}
                </Button>
              )}
            </div>
          </QuestionCard>
        ))}
      </ul>
      {q.meta && q.meta.totalPages > 1 && <Pagination page={q.meta.page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />}
      {dialog}
    </>
  );
}

/** Answers shared with the whole class (also used by parents with a studentId). */
function ClassFeed({ path, studentId }: { path: string; studentId?: string }) {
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
              <p className="mt-2 text-xs text-muted-foreground">{it.isMine ? t("classroom.qa.mine") : t("classroom.qa.askedBy", { name: t("classroom.qa.anonymous") })}</p>
            </QuestionCard>
          ))}
        </ul>
      )}
      {q.meta && q.meta.totalPages > 1 && <Pagination page={q.meta.page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />}
    </div>
  );
}

function AskModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const teachers = useApi<unknown>(E.qa.teachers);
  const list = asList<Rec>(teachers.data);
  const [teacherId, setTeacherId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [files, setFiles] = useState<Attachment[]>([]);
  const teacher = list.find((x) => String(x.id) === teacherId);
  const subjects = asList<Rec>(teacher?.subjects);
  const m = useMutation(() => api.post(E.qa.questions, { teacherId, subjectId: subjectId || undefined, title: title.trim() || undefined, content: content.trim(), attachments: files }), {
    onSuccess: () => {
      toast.success(t("classroom.qa.asked"));
      invalidate(E.qa.questions, "/student/dashboard");
      onClose();
    },
  });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={t("classroom.qa.ask")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button onClick={() => void m.run()} loading={m.pending} disabled={!teacherId || content.trim().length < 3}>{t("common.send")}</Button>
        </>
      }
    >
      {!teachers.initialLoading && list.length === 0 ? (
        <EmptyState compact title={t("classroom.qa.noTeachers")} />
      ) : (
        <div className="space-y-4">
          <FormGrid>
            <Field label={t("classroom.qa.askTo")} error={m.fieldErrors.teacherId}>
              <Select
                value={teacherId}
                onChange={(e) => {
                  setTeacherId(e.target.value);
                  const tr = list.find((x) => String(x.id) === e.target.value);
                  const subs = asList<Rec>(tr?.subjects);
                  setSubjectId(subs.length === 1 ? String(subs[0]!.id) : "");
                }}
                options={list.map((x) => ({ value: String(x.id), label: `${fullName(x)}${asList<Rec>(x.subjects).length ? ` · ${asList<Rec>(x.subjects).map((s) => s.name).join(", ")}` : ""}` }))}
                placeholder={teachers.initialLoading ? t("common.loading") : t("common.selectTeacher")}
              />
            </Field>
            <Field label={t("common.subject")} optional>
              <Select value={subjectId} disabled={!subjects.length} onChange={(e) => setSubjectId(e.target.value)} options={subjects.map((s) => ({ value: String(s.id), label: String(s.name) }))} placeholder={t("common.selectSubject")} />
            </Field>
          </FormGrid>
          <Field label={t("common.title")} optional error={m.fieldErrors.title}>
            <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label={t("classroom.qa.question")} error={m.fieldErrors.content}>
            <Textarea rows={5} maxLength={5000} placeholder={t("classroom.qa.questionPlaceholder")} value={content} onChange={(e) => setContent(e.target.value)} />
          </Field>
          <FilePicker value={files} onChange={setFiles} max={3} />
          {fieldErrorUnder(m.fieldErrors, "attachments") && <p role="alert" className="text-xs font-medium text-destructive">{fieldErrorUnder(m.fieldErrors, "attachments")}</p>}
          <FormError message={m.error && !Object.keys(m.fieldErrors).length ? m.error.message : undefined} />
        </div>
      )}
    </Modal>
  );
}
