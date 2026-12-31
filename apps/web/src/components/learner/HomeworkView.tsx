"use client";
/** Homework for one student, grouped by when it is due. Students hand work in; parents follow along. */
import { useEffect, useRef, useState } from "react";
import { BookOpenCheck, CalendarClock, Camera, Check, ChevronRight } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { dropUrlParams } from "@/lib/hooks/urlParams";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn, fieldErrorUnder } from "@/lib/utils";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Field, FormError } from "@/components/ui/field";
import { AttachmentList, FilePicker, toAttachments, type Attachment } from "@/components/ui/file-picker";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { DUE_TEXT, useDueWords } from "./due";
import { shown as names } from "@/lib/i18n/names";

type View = "todo" | "submitted" | "graded";
type GroupKey = "late" | "today" | "week" | "later";

/** The list's state, with the late flag folded in ("Submitted late" / "Checked (late)"). */
function displayState(h: Rec): string {
  const state = String(h.state ?? "PENDING");
  if (h.isLate && (state === "SUBMITTED" || state === "GRADED")) return `${state}_LATE`;
  return state;
}

function stateTone(s: string) {
  return s === "OVERDUE" ? "danger" : s === "PENDING" ? "warning" : toneFor(s);
}

const GROUP_DOT: Record<GroupKey, string> = { late: "bg-destructive", today: "bg-warning", week: "bg-area-sky", later: "bg-muted-foreground/50" };
const GROUP_TITLE = { late: "family.hw.late", today: "family.hw.today", week: "family.hw.week", later: "family.hw.later" } as const;

export function HomeworkView({ path, canSubmit }: { path: string; canSubmit?: boolean }) {
  const { t } = useI18n();
  const dueWords = useDueWords();
  const [view, setView] = useState<View>("todo");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Rec | null>(null);
  // "To do" shows everything still to hand in, the late ones first; the other two are plain lists.
  const late = useApi<unknown>(view === "todo" ? path : null, { status: "overdue", page: 1, limit: 30 });
  const pending = useApi<unknown>(view === "todo" ? path : null, { status: "pending", page, limit: 30 });
  const done = useApi<unknown>(view === "todo" ? null : path, { status: view, page, limit: 12 });
  const todoCount = (useApi<unknown>(path, { status: "pending", page: 1, limit: 1 }).meta?.total ?? 0) + (useApi<unknown>(path, { status: "overdue", page: 1, limit: 1 }).meta?.total ?? 0);

  // "Well done!" is for finished work. A child who has never been given homework gets a plain "none yet".
  const everSubmitted = useApi<unknown>(path, { status: "submitted", page: 1, limit: 1 });
  const everChecked = useApi<unknown>(path, { status: "graded", page: 1, limit: 1 });
  const neverAny = !!everSubmitted.data && !!everChecked.data && (everSubmitted.meta?.total ?? asList<Rec>(everSubmitted.data).length) + (everChecked.meta?.total ?? asList<Rec>(everChecked.data).length) === 0;

  const q = view === "todo" ? pending : done;
  const loading = view === "todo" ? late.initialLoading || pending.initialLoading : done.initialLoading;
  const error = view === "todo" ? (late.error && !late.data ? late.error : pending.error && !pending.data ? pending.error : undefined) : done.error && !done.data ? done.error : undefined;

  const groups: Record<GroupKey, Rec[]> = { late: [], today: [], week: [], later: [] };
  if (view === "todo") {
    for (const h of [...asList<Rec>(late.data), ...asList<Rec>(pending.data)]) {
      const n = dueWords(h.dueDate).days ?? 0;
      groups[n < 0 ? "late" : n === 0 ? "today" : n <= 7 ? "week" : "later"].push(h);
    }
  }
  // A homework row on the home screen lands here with ?open=<id>: show that homework at once.
  const wantOpen = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (wantOpen.current === undefined) wantOpen.current = new URLSearchParams(window.location.search).get("open");
    const id = wantOpen.current;
    if (!id || view !== "todo") return;
    const hit = [...asList<Rec>(late.data), ...asList<Rec>(pending.data)].find((h) => String(h.id) === id);
    if (hit) setOpen(hit);
    if (hit || (late.data && pending.data)) {
      wantOpen.current = null;
      dropUrlParams("open");
    }
  }, [late.data, pending.data, view]);
  const doneItems = view === "todo" ? [] : asList<Rec>(done.data);
  const empty = view === "todo" ? Object.values(groups).every((g) => g.length === 0) : doneItems.length === 0;

  return (
    <div>
      <Tabs
        className="mb-5"
        label={t("classroom.homework.title")}
        value={view}
        onChange={(v) => {
          setView(v);
          setPage(1);
        }}
        items={[
          { value: "todo", label: t("family.hw.todo"), count: todoCount || undefined },
          { value: "submitted", label: t("family.hw.handedIn") },
          { value: "graded", label: t("family.hw.checked") },
        ]}
      />
      {loading ? (
        <div className="surface p-4">
          <ListSkeleton rows={5} />
        </div>
      ) : error ? (
        <div className="surface">
          <ErrorState error={error} onRetry={() => void (view === "todo" ? Promise.all([late.reload(), pending.reload()]) : done.reload())} />
        </div>
      ) : empty ? (
        <div className="surface">
          {view === "todo" && neverAny ? (
            <EmptyState illustration="books" area="sky" title={t("family.hw.noneYet")} description={t("family.hw.noneYetHint")} />
          ) : view === "todo" ? (
            <div className="flex flex-col items-center gap-3 px-4 py-12 text-center" data-testid="empty-state">
              <DrawnTick size={72} />
              <div>
                <p className="font-display text-base font-semibold">{t("family.hw.allDone")}</p>
                <p className="mt-1 text-sm text-muted-foreground">{t("family.hw.allDoneHint")}</p>
              </div>
              <Button variant="soft" onClick={() => setView("submitted")}>
                {t("family.hw.seeHandedIn")}
              </Button>
            </div>
          ) : (
            <EmptyState icon={<BookOpenCheck className="h-7 w-7" />} title={t("classroom.homework.empty")} description={view === "graded" ? t("family.hw.checkedEmptyHint") : t("family.hw.handedInEmptyHint")} />
          )}
        </div>
      ) : view === "todo" ? (
        <div className="space-y-6">
          {(Object.keys(groups) as GroupKey[])
            .filter((k) => groups[k].length > 0)
            .map((k) => (
              <section key={k} aria-labelledby={`hw-${k}`} data-testid={`hw-group-${k}`}>
                <h2 id={`hw-${k}`} className="mb-2.5 flex items-center gap-2 text-[15px] font-semibold">
                  <span className={cn("h-2.5 w-2.5 rounded-full", GROUP_DOT[k])} aria-hidden />
                  {t(GROUP_TITLE[k])}
                  <span className="rounded-full bg-muted px-2 text-xs font-medium text-muted-foreground ltr-nums">{groups[k].length}</span>
                </h2>
                <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {groups[k].map((h) => (
                    <HomeworkCard key={String(h.id)} h={h} canSubmit={canSubmit} onOpen={() => setOpen(h)} />
                  ))}
                </ul>
              </section>
            ))}
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {doneItems.map((h) => (
            <HomeworkCard key={String(h.id)} h={h} canSubmit={canSubmit} onOpen={() => setOpen(h)} />
          ))}
        </ul>
      )}
      {q.meta && q.meta.totalPages > 1 && <Pagination page={q.meta.page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />}
      {open && <HomeworkModal hw={open} canSubmit={canSubmit} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** One homework: subject, title, when it is due in words, and a button that says what tapping does. */
function HomeworkCard({ h, canSubmit, onOpen }: { h: Rec; canSubmit?: boolean; onOpen: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const state = String(h.state ?? "PENDING");
  const shown = displayState(h);
  const sub = h.submission as Rec | null;
  const due = useDueWords()(h.dueDate);
  const todo = state === "PENDING" || state === "OVERDUE";
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        data-testid="homework-card"
        className={cn("surface group flex h-full w-full flex-col gap-2 p-4 text-start transition duration-200 hover:-translate-y-0.5 hover:shadow-lift active:translate-y-0", todo && due.tone === "late" && "border-destructive/30")}
      >
        <div className="flex items-start justify-between gap-2">
          <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-area-sky/[.12] px-2.5 py-0.5 text-xs font-medium text-area-sky">
            <BookOpenCheck className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <bdi className="truncate">{names.subject(pickStr(h, "subject.name"))}</bdi>
          </span>
          {!todo && <Badge tone={stateTone(shown)}>{tx(`enums.homework.${shown}`)}</Badge>}
        </div>
        <p className="font-display line-clamp-2 text-[16px] font-semibold leading-snug" dir="auto">
          {String(h.title)}
        </p>
        {h.description ? (
          <p className="line-clamp-2 text-sm text-muted-foreground" dir="auto">
            {String(h.description)}
          </p>
        ) : null}
        <div className="mt-auto flex items-center justify-between gap-3 pt-2">
          {todo ? (
            <span className="min-w-0">
              <span className={cn("flex items-center gap-1.5 text-sm font-semibold", DUE_TEXT[due.tone])}>
                <CalendarClock className="h-4 w-4 shrink-0" aria-hidden /> {due.text}
              </span>
              <span className="block text-xs text-muted-foreground">{f.dateTime(h.dueDate)}</span>
            </span>
          ) : sub?.marks != null ? (
            <span className="text-sm text-muted-foreground">
              {t("classroom.homework.marks")}:{" "}
              <b className="font-display text-base text-foreground ltr-nums">
                {String(sub.marks)}
                {h.maxMarks ? ` / ${h.maxMarks}` : ""}
              </b>
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">{sub?.submittedAt ? t("family.hw.handedInOn", { date: f.dayMonth(sub.submittedAt) }) : f.dateTime(h.dueDate)}</span>
          )}
          {todo && canSubmit ? (
            <span className="inline-flex h-10 shrink-0 items-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-tile transition-transform group-active:scale-95">{t("family.hw.handIn")}</span>
          ) : (
            <span className="inline-flex h-10 shrink-0 items-center gap-1 rounded-xl bg-accent px-3.5 text-sm font-semibold text-accent-foreground">
              {state === "GRADED" ? t("family.hw.seeMarks") : t("family.pdash.open")}
              <ChevronRight className="h-4 w-4 rtl:rotate-180" aria-hidden />
            </span>
          )}
        </div>
      </button>
    </li>
  );
}

function HomeworkModal({ hw, canSubmit, onClose }: { hw: Rec; canSubmit?: boolean; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const due = useDueWords()(hw.dueDate);
  const sub = (hw.submission ?? null) as Rec | null;
  // The list omits the submitted text; load the full homework for the student's own submission.
  const detail = useApi<Rec>(canSubmit ? E.homework.one(String(hw.id)) : null);
  const mine = (detail.data?.mySubmission ?? detail.data?.submission ?? sub) as Rec | null;
  const graded = String(sub?.status ?? mine?.status ?? "") === "GRADED";
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Attachment[]>([]);
  const [editing, setEditing] = useState(false);
  const [missing, setMissing] = useState(false);
  const [sent, setSent] = useState(false);
  const answerBox = useRef<HTMLDivElement>(null);
  const submitted = !!(sub?.submittedAt ?? mine?.submittedAt);
  const showForm = canSubmit && !graded && (!submitted || editing);
  const todo = !submitted && !graded;

  const m = useMutation(() => api.post(E.homework.submit(String(hw.id)), { submissionText: text.trim() || undefined, attachments: files }), {
    onSuccess: () => {
      toast.success(t("classroom.homework.submitOk"));
      invalidate("/student", "/homework");
      setSent(true);
    },
  });

  const send = () => {
    // The button stays enabled: when nothing is written or attached it points at what is missing.
    if (!text.trim() && files.length === 0) {
      setMissing(true);
      answerBox.current?.querySelector("textarea")?.focus();
      return;
    }
    void m.run();
  };

  const startEdit = () => {
    setText(String(mine?.submissionText ?? ""));
    setFiles(toAttachments(mine?.attachments));
    setEditing(true);
  };

  if (sent) {
    return (
      <Modal
        open
        onOpenChange={(o) => !o && onClose()}
        title={t("family.hw.sentTitle")}
        footer={
          <Button onClick={onClose} className="w-full sm:w-auto">
            {t("family.hw.sentDone")}
          </Button>
        }
      >
        <div className="flex flex-col items-center gap-3 py-4 text-center" role="status" data-testid="homework-sent">
          <DrawnTick size={84} />
          <p className="font-display text-lg font-semibold" dir="auto">
            {String(hw.title)}
          </p>
          <p className="max-w-sm text-sm text-muted-foreground">{t("classroom.homework.submitOk")}</p>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={<span dir="auto">{String(hw.title)}</span>}
      description={[names.subject(pickStr(hw, "subject.name")), fullName(hw.teacher as Rec)].filter(Boolean).join(" · ")}
      footer={
        showForm ? (
          <>
            <Button variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button onClick={send} loading={m.pending} data-testid="homework-submit">
              <Check /> {submitted ? t("classroom.homework.resubmit") : t("classroom.homework.submitWork")}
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
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Badge tone={stateTone(displayState(hw))}>{tx(`enums.homework.${displayState(hw)}`)}</Badge>
          <span className={cn("flex items-center gap-1.5 text-sm", todo ? cn("font-semibold", DUE_TEXT[due.tone]) : "text-muted-foreground")}>
            <CalendarClock className="h-4 w-4" aria-hidden />
            {todo ? `${due.text} · ${f.dateTime(hw.dueDate)}` : t("classroom.homework.dueAt", { date: f.dateTime(hw.dueDate) })}
          </span>
          {hw.maxMarks ? (
            <span className="text-sm text-muted-foreground">
              {t("classroom.homework.maxMarks")}: <b className="ltr-nums">{String(hw.maxMarks)}</b>
            </span>
          ) : null}
        </div>
        {hw.description ? (
          <p className="whitespace-pre-wrap rounded-2xl bg-muted/50 p-3.5 leading-relaxed" dir="auto">
            {String(hw.description)}
          </p>
        ) : null}
        <AttachmentList value={hw.attachments} />
        {submitted && !editing && (
          <div className="rounded-2xl border bg-card p-4">
            <p className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-[hsl(var(--success-ink))]">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-success/15" aria-hidden>
                <Check className="h-3.5 w-3.5" strokeWidth={3} />
              </span>
              {t("classroom.homework.submitted", { date: f.dateTime(sub?.submittedAt ?? mine?.submittedAt) })}
            </p>
            {mine?.submissionText ? (
              <p className="whitespace-pre-wrap text-sm" dir="auto">
                {String(mine.submissionText)}
              </p>
            ) : null}
            <AttachmentList value={mine?.attachments} className="mt-2 flex flex-wrap gap-2" />
          </div>
        )}
        {graded && (
          <div className="rounded-2xl border border-success/30 bg-success/[.07] p-4">
            <p className="mb-1 text-sm font-semibold text-[hsl(var(--success-ink))]">{t("classroom.homework.teacherFeedback")}</p>
            {sub?.marks != null && <p className="font-display text-xl font-semibold ltr-nums num-block">{t("classroom.homework.scored", { a: String(sub.marks), b: String(hw.maxMarks ?? "—") })}</p>}
            {sub?.feedback && (
              <p className="mt-1 whitespace-pre-wrap text-sm" dir="auto">
                {String(sub.feedback)}
              </p>
            )}
          </div>
        )}
        {showForm && (
          <div ref={answerBox} className="space-y-3" onChangeCapture={() => setMissing(false)}>
            <Field label={t("classroom.homework.answer")} hint={t("family.hw.answerOrPhoto")} error={missing && files.length === 0 ? t("family.hw.needAnswer") : m.fieldErrors.submissionText}>
              <Textarea rows={5} maxLength={20000} placeholder={t("classroom.homework.answerPlaceholder")} value={text} onChange={(e) => setText(e.target.value)} dir="auto" />
            </Field>
            <div className="rounded-2xl border border-dashed border-area-sky/40 bg-area-sky/[.05] p-3.5">
              <p className="mb-2.5 flex items-start gap-2 text-sm">
                <Camera className="mt-0.5 h-[18px] w-[18px] shrink-0 text-area-sky" aria-hidden />
                <span>{t("family.hw.photoHint")}</span>
              </p>
              <FilePicker
                value={files}
                onChange={(v) => {
                  setFiles(v);
                  setMissing(false);
                }}
                max={5}
              />
            </div>
            {fieldErrorUnder(m.fieldErrors, "attachments") && <p role="alert" className="text-xs font-medium text-destructive">{fieldErrorUnder(m.fieldErrors, "attachments")}</p>}
            <FormError message={m.error && !Object.keys(m.fieldErrors).length ? m.error.message : undefined} />
          </div>
        )}
      </div>
    </Modal>
  );
}
