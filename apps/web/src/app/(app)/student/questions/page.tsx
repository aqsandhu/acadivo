"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MessageCircleQuestion, Plus, Send, Trash2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { ChipGroup } from "@/components/ui/chips";
import { Field, FormError } from "@/components/ui/field";
import { FilePicker, type Attachment } from "@/components/ui/file-picker";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { fieldErrorUnder } from "@/lib/utils";
import { StudentAiCheck } from "@/components/feature/ai/StudentAiCheck";
import { ClassFeed, QuestionCard } from "@/components/learner/QuestionCards";
import { sortTeachers, TeacherPicker } from "@/components/learner/TeacherPicker";
import { shown } from "@/lib/i18n/names";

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
          <Button onClick={() => setAsking(true)} className="w-full sm:w-auto">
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
        <EmptyState icon={<MessageCircleQuestion className="h-7 w-7" />} title={t("classroom.qa.empty")} description={t("family.qa.emptyHint")} action={<Button onClick={onAsk}><Plus /> {t("classroom.qa.ask")}</Button>} />
      </div>
    );
  return (
    <>
      <ul className="space-y-3">
        {items.map((it) => (
          <QuestionCard key={String(it.id)} q={it}>
            {it.answer && <StudentAiCheck questionId={String(it.id)} />}
            {it.status === "OPEN" && (
              <div className="mt-1 flex justify-end">
                <Button size="sm" variant="ghost" className="text-[hsl(var(--destructive-ink))]" onClick={() => void remove(String(it.id))}>
                  <Trash2 /> {t("common.delete")}
                </Button>
              </div>
            )}
          </QuestionCard>
        ))}
      </ul>
      {q.meta && q.meta.totalPages > 1 && <Pagination page={q.meta.page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />}
      {dialog}
    </>
  );
}

function AskModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const teachers = useApi<unknown>(E.qa.teachers);
  const list = useMemo(() => sortTeachers(asList<Rec>(teachers.data)), [teachers.data]);
  const [teacherId, setTeacherId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [files, setFiles] = useState<Attachment[]>([]);
  const [tried, setTried] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const teacher = list.find((x) => String(x.id) === teacherId);
  const subjects = asList<Rec>(teacher?.subjects);
  const pickTeacher = (id: string) => {
    setTeacherId(id);
    const subs = asList<Rec>(list.find((x) => String(x.id) === id)?.subjects);
    setSubjectId(subs.length === 1 ? String(subs[0]!.id) : "");
  };
  // Only one teacher: no need to ask.
  useEffect(() => {
    if (!teacherId && list.length === 1) pickTeacher(String(list[0]!.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, teacherId]);
  const m = useMutation(() => api.post(E.qa.questions, { teacherId, subjectId: subjectId || undefined, title: title.trim() || undefined, content: content.trim(), attachments: files }), {
    onSuccess: () => {
      toast.success(t("classroom.qa.asked"));
      invalidate(E.qa.questions, "/student/dashboard");
      onClose();
    },
  });
  const short = content.trim().length < 3;
  const send = () => {
    // The button stays enabled and points at what is still missing.
    if (!teacherId || short) {
      setTried(true);
      if (teacherId) box.current?.querySelector("textarea")?.focus();
      else box.current?.querySelector<HTMLElement>("[role=radio], select")?.focus();
      return;
    }
    void m.run();
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={t("classroom.qa.ask")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button onClick={send} loading={m.pending} data-testid="ask-send">
            <Send className="rtl:-scale-x-100" /> {t("common.send")}
          </Button>
        </>
      }
    >
      {!teachers.initialLoading && list.length === 0 ? (
        <EmptyState compact title={t("classroom.qa.noTeachers")} />
      ) : (
        <div className="space-y-5" ref={box}>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">{t("classroom.qa.askTo")}</legend>
            {teachers.initialLoading ? <ListSkeleton rows={3} /> : <TeacherPicker list={list} value={teacherId} onChange={pickTeacher} error={tried && !teacherId ? t("common.selectTeacher") : m.fieldErrors.teacherId} />}
          </fieldset>
          {subjects.length > 1 && (
            <fieldset>
              <legend className="mb-2 text-sm font-medium">{t("common.subject")}</legend>
              <ChipGroup single label={t("common.subject")} options={subjects.map((s) => ({ value: String(s.id), label: shown.subject(s.name) }))} value={subjectId ? [subjectId] : []} onChange={(v) => setSubjectId(v[0] ?? "")} />
            </fieldset>
          )}
          <Field label={t("classroom.qa.question")} error={tried && teacherId && short ? t("family.qa.needQuestion") : m.fieldErrors.content}>
            <Textarea rows={5} maxLength={5000} placeholder={t("classroom.qa.questionPlaceholder")} value={content} onChange={(e) => setContent(e.target.value)} dir="auto" />
          </Field>
          <div>
            <p className="mb-2 text-[13px] text-muted-foreground">{t("family.qa.photoHint")}</p>
            <FilePicker value={files} onChange={setFiles} max={3} />
          </div>
          {fieldErrorUnder(m.fieldErrors, "attachments") && <p role="alert" className="text-xs font-medium text-destructive">{fieldErrorUnder(m.fieldErrors, "attachments")}</p>}
          <details className="group rounded-2xl border px-3.5 py-2.5" open={!!title || !!m.fieldErrors.title}>
            <summary className="cursor-pointer select-none text-sm font-medium text-muted-foreground marker:text-muted-foreground">{t("family.qa.moreOptions")}</summary>
            <div className="pt-3">
              <Field label={t("common.title")} optional error={m.fieldErrors.title}>
                <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} dir="auto" />
              </Field>
            </div>
          </details>
          <FormError message={m.error && !Object.keys(m.fieldErrors).length ? m.error.message : undefined} />
        </div>
      )}
    </Modal>
  );
}
