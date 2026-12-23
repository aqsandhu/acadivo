"use client";
/** Homework list for one student; students can open and submit, parents can follow along. */
import { useState } from "react";
import { BookOpenCheck, CalendarClock, CheckCircle2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn, fieldErrorUnder } from "@/lib/utils";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError } from "@/components/ui/field";
import { AttachmentList, FilePicker, toAttachments, type Attachment } from "@/components/ui/file-picker";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";

type Filter = "pending" | "overdue" | "submitted" | "graded" | "all";

/** The list's state, with the late flag folded in ("Submitted late" / "Checked (late)"). */
function displayState(h: Rec): string {
  const state = String(h.state ?? "PENDING");
  if (h.isLate && (state === "SUBMITTED" || state === "GRADED")) return `${state}_LATE`;
  return state;
}

function stateTone(s: string) {
  return s === "OVERDUE" ? "danger" : s === "PENDING" ? "warning" : toneFor(s);
}

export function HomeworkView({ path, canSubmit }: { path: string; canSubmit?: boolean }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const [filter, setFilter] = useState<Filter>("pending");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Rec | null>(null);
  const q = useApi<unknown>(path, { status: filter, page, limit: 12 });
  const items = asList<Rec>(q.data);
  // Small count queries so "to do" and "date passed" show how many are waiting.
  const pendingCount = useApi<unknown>(path, { status: "pending", page: 1, limit: 1 }).meta?.total;
  const overdueCount = useApi<unknown>(path, { status: "overdue", page: 1, limit: 1 }).meta?.total;

  return (
    <div>
      <Tabs
        className="mb-4"
        label={t("classroom.homework.title")}
        value={filter}
        onChange={(v) => {
          setFilter(v);
          setPage(1);
        }}
        items={[
          { value: "pending", label: tx("enums.homework.PENDING"), count: pendingCount || undefined },
          { value: "overdue", label: tx("enums.homework.OVERDUE"), count: overdueCount || undefined },
          { value: "submitted", label: tx("enums.homework.SUBMITTED") },
          { value: "graded", label: tx("enums.homework.GRADED") },
          { value: "all", label: t("common.all") },
        ]}
      />
      {q.initialLoading ? (
        <div className="surface p-4">
          <ListSkeleton rows={5} />
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : items.length === 0 ? (
        <div className="surface">
          <EmptyState icon={filter === "pending" ? <CheckCircle2 className="h-7 w-7" /> : <BookOpenCheck className="h-7 w-7" />} title={t("classroom.homework.empty")} />
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((h) => {
            const state = String(h.state ?? "PENDING");
            const shown = displayState(h);
            const sub = h.submission as Rec | null;
            return (
              <li key={String(h.id)}>
                <button type="button" onClick={() => setOpen(h)} className="surface flex h-full w-full flex-col gap-2 p-4 text-start transition-shadow hover:shadow-lift">
                  <div className="flex items-start justify-between gap-2">
                    <Badge tone="primary">{pickStr(h, "subject.name")}</Badge>
                    <Badge tone={stateTone(shown)}>{tx(`enums.homework.${shown}`)}</Badge>
                  </div>
                  <p className="line-clamp-2 font-semibold">{String(h.title)}</p>
                  <p className="line-clamp-2 text-sm text-muted-foreground">{String(h.description ?? "")}</p>
                  <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-muted-foreground">
                    <span className={cn("flex items-center gap-1", state === "OVERDUE" && "text-destructive")}>
                      <CalendarClock className="h-3.5 w-3.5" /> {f.dateTime(h.dueDate)}
                    </span>
                    {sub?.marks != null && (
                      <span className="font-semibold text-foreground ltr-nums">
                        {String(sub.marks)}
                        {h.maxMarks ? `/${h.maxMarks}` : ""}
                      </span>
                    )}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {q.meta && q.meta.totalPages > 1 && <Pagination page={q.meta.page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />}
      {open && <HomeworkModal hw={open} canSubmit={canSubmit} onClose={() => setOpen(null)} />}
    </div>
  );
}

function HomeworkModal({ hw, canSubmit, onClose }: { hw: Rec; canSubmit?: boolean; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const sub = (hw.submission ?? null) as Rec | null;
  // The list omits the submitted text; load the full homework for the student's own submission.
  const detail = useApi<Rec>(canSubmit ? E.homework.one(String(hw.id)) : null);
  const mine = (detail.data?.mySubmission ?? detail.data?.submission ?? sub) as Rec | null;
  const graded = String(sub?.status ?? mine?.status ?? "") === "GRADED";
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Attachment[]>([]);
  const [editing, setEditing] = useState(false);
  const submitted = !!(sub?.submittedAt ?? mine?.submittedAt);
  const showForm = canSubmit && !graded && (!submitted || editing);

  const m = useMutation(() => api.post(E.homework.submit(String(hw.id)), { submissionText: text.trim() || undefined, attachments: files }), {
    onSuccess: () => {
      toast.success(t("classroom.homework.submitOk"));
      invalidate("/student", "/homework");
      onClose();
    },
  });

  const startEdit = () => {
    setText(String(mine?.submissionText ?? ""));
    setFiles(toAttachments(mine?.attachments));
    setEditing(true);
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={String(hw.title)}
      description={`${pickStr(hw, "subject.name")} · ${fullName(hw.teacher as Rec)} · ${t("classroom.homework.dueAt", { date: f.dateTime(hw.dueDate) })}`}
      footer={
        showForm ? (
          <>
            <Button variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button onClick={() => void m.run()} loading={m.pending} disabled={!text.trim() && files.length === 0}>
              {submitted ? t("classroom.homework.resubmit") : t("classroom.homework.submitWork")}
            </Button>
          </>
        ) : canSubmit && submitted && !graded ? (
          <Button variant="outline" onClick={startEdit}>
            {t("classroom.homework.resubmit")}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <Badge tone={stateTone(displayState(hw))}>{tx(`enums.homework.${displayState(hw)}`)}</Badge>
        <p className="whitespace-pre-wrap leading-relaxed">{String(hw.description ?? "")}</p>
        <AttachmentList value={hw.attachments} />
        {submitted && !editing && (
          <div className="rounded-xl border bg-muted/30 p-4">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t("classroom.homework.submitted", { date: f.dateTime(sub?.submittedAt ?? mine?.submittedAt) })}
            </p>
            {mine?.submissionText ? <p className="whitespace-pre-wrap text-sm">{String(mine.submissionText)}</p> : null}
            <AttachmentList value={mine?.attachments} className="mt-2 flex flex-wrap gap-2" />
          </div>
        )}
        {graded && (
          <div className="rounded-xl border border-success/30 bg-success/5 p-4">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-success">{t("classroom.homework.teacherFeedback")}</p>
            {sub?.marks != null && <p className="text-lg font-bold ltr-nums">{t("classroom.homework.scored", { a: String(sub.marks), b: String(hw.maxMarks ?? "—") })}</p>}
            {sub?.feedback && <p className="whitespace-pre-wrap text-sm">{String(sub.feedback)}</p>}
          </div>
        )}
        {showForm && (
          <>
            <Field label={t("classroom.homework.answer")} optional error={m.fieldErrors.submissionText}>
              <Textarea rows={6} maxLength={20000} placeholder={t("classroom.homework.answerPlaceholder")} value={text} onChange={(e) => setText(e.target.value)} />
            </Field>
            <FilePicker value={files} onChange={setFiles} max={5} />
            {fieldErrorUnder(m.fieldErrors, "attachments") && <p role="alert" className="text-xs font-medium text-destructive">{fieldErrorUnder(m.fieldErrors, "attachments")}</p>}
            <FormError message={m.error && !Object.keys(m.fieldErrors).length ? m.error.message : undefined} />
          </>
        )}
      </div>
    </Modal>
  );
}
