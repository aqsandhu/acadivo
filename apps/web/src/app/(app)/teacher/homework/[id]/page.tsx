"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, CalendarClock, ChevronRight, Pencil, Trash2, UserRound } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { HomeworkForm } from "@/components/feature/HomeworkForm";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { DocumentTitle } from "@/components/ui/document-title";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Field, FormError } from "@/components/ui/field";
import { AttachmentList } from "@/components/ui/file-picker";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { Dots, iso, pairLabel, SplitBar } from "../../_lib/parts";
import { shown } from "@/lib/i18n/names";

const isGraded = (r: Rec) => (r.submission as Rec | null)?.status === "GRADED" || String(r.state).startsWith("GRADED");
const isIn = (r: Rec) => !!(r.submission as Rec | null)?.submittedAt;

export default function HomeworkDetail() {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const router = useRouter();
  const { user } = useAuth();
  const { classes } = useClasses();
  const { confirm, dialog } = useConfirm();
  const params = useParams<{ id: string }>();
  const focus = useSearchParams().get("student");
  const hid = String(params.id);
  const hw = useApi<Rec>(E.homework.one(hid));
  const subs = useApi<Rec>(E.homework.submissions(hid));
  const rows = useMemo(() => asList<Rec>(subs.data, "submissions", "rows"), [subs.data]);
  const [gradingId, setGradingId] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);
  /** Set once this homework is deleted: the page must never show the dead homework again while it leaves. */
  const [gone, setGone] = useState(false);
  const h = hw.data;
  const maxMarks = h?.maxMarks as number | null | undefined;

  // The API lets only the teacher who gave the homework change or delete it; marks may also be
  // given by a teacher of the same subject in that section. Show only what will work.
  const own = !!h && !!user && String(h.teacherId ?? pickStr(h, "teacher.userId")) === user.id;
  const canGrade =
    own || (!!h && classes.some((c) => c.id === h.classId && (c.subjects ?? []).some((s) => s.id === h.subjectId && (!s.sectionId || s.sectionId === h.sectionId))));

  const toGrade = rows.filter((r) => isIn(r) && !isGraded(r));
  const notIn = rows.filter((r) => !isIn(r));
  const graded = rows.filter((r) => isIn(r) && isGraded(r));
  const grading = gradingId ? (rows.find((r) => r.studentId === gradingId) ?? null) : null;

  // Coming from "to check" with a student in the address: open that student's work at once.
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (opened || !focus || !rows.length || !canGrade) return;
    const r = rows.find((x) => x.studentId === focus);
    if (r && isIn(r)) setGradingId(String(r.studentId));
    setOpened(true);
  }, [focus, rows, opened, canGrade]);

  const remove = async () => {
    if (!(await confirm({ title: t("common.confirmDelete"), body: t("classroom.homework.deleteConfirm"), danger: true, confirmLabel: t("common.delete") }))) return;
    try {
      await api.delete(E.homework.one(hid));
      setGone(true);
      toast.success(t("common.deletedOk"));
      router.replace("/teacher/homework");
      invalidate(E.homework.list);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  if (gone) {
    return (
      <div className="page-container">
        <div className="surface">
          <EmptyState
            title={t("common.deletedOk")}
            action={
              <Button asChild variant="outline">
                <Link href="/teacher/homework">{t("classroom.homework.backToList")}</Link>
              </Button>
            }
          />
        </div>
      </div>
    );
  }

  if (hw.error && !h) {
    return (
      <div className="page-container">
        <div className="surface">
          <ErrorState error={hw.error} onRetry={() => void hw.reload()} />
        </div>
      </div>
    );
  }

  const sum = (subs.data?.summary ?? {}) as Rec;
  const total = pickNum(sum, "students") || rows.length;

  const row = (r: Rec) => {
    const s = (r.submission ?? null) as Rec | null;
    const submitted = isIn(r);
    const late = !!s?.isLate || String(r.state).includes("LATE");
    const body = (
      <>
        <Avatar name={String(r.name)} src={r.avatar as string | undefined} size={38} />
        <span className="min-w-0 flex-1">
          <span className="block font-medium leading-snug">
            <bdi>{String(r.name)}</bdi>
          </span>
          <Dots
            className="mt-0.5 text-[13px] text-muted-foreground"
            parts={[
              <span key="r">
                {t("classroom.attendance.roll")} <span className="ltr-nums">{String(r.rollNumber ?? "—")}</span>
              </span>,
              submitted ? t("classroom.homework.handedInAgo", { date: f.relative(s!.submittedAt) }) : "",
              submitted && late ? <span className="font-medium text-[hsl(var(--warning-ink))]">{t("classroom.homework.lateTag")}</span> : "",
            ]}
          />
        </span>
        {s?.marks != null && (
          <span className="shrink-0 font-display text-[15px] font-semibold ltr-nums">
            {String(s.marks)}
            {maxMarks ? <span className="text-muted-foreground">/{maxMarks}</span> : ""}
          </span>
        )}
        {submitted && canGrade && !isGraded(r) && <span className="shrink-0 rounded-full bg-primary px-3.5 py-1.5 text-[13px] font-semibold text-primary-foreground">{t("classroom.homework.check")}</span>}
        {submitted && (isGraded(r) || !canGrade) && <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />}
      </>
    );
    const cls = cn("flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-start sm:px-5", focus === r.studentId && "bg-primary/5");
    return (
      <li key={String(r.studentId)}>
        {submitted ? (
          <button type="button" className={cn(cls, "transition-colors hover:bg-muted/50")} onClick={() => setGradingId(String(r.studentId))} data-testid="submission-row">
            {body}
          </button>
        ) : (
          <div className={cls}>{body}</div>
        )}
      </li>
    );
  };
  const group = (title: string, list: Rec[], dot: string, testId: string) =>
    list.length > 0 && (
      <section data-testid={testId}>
        <h3 className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2 text-[13px] font-semibold sm:px-5">
          <span className={cn("h-2.5 w-2.5 rounded-full", dot)} aria-hidden /> {title}
          <span className="text-muted-foreground ltr-nums">{f.number(list.length)}</span>
        </h3>
        <ul className="divide-y">{list.map(row)}</ul>
      </section>
    );

  return (
    <div className="page-container">
      {h && <DocumentTitle title={String(h.title)} />}
      <Button asChild variant="ghost" size="sm" className="mb-3 -ms-2">
        <Link href="/teacher/homework">
          <ArrowLeft className="rtl:rotate-180" /> {t("classroom.homework.backToList")}
        </Link>
      </Button>
      {hw.initialLoading || !h ? (
        <div className="surface p-5">
          <ListSkeleton rows={3} />
        </div>
      ) : (
        <section className="surface mb-5 overflow-hidden">
          <div className="h-1.5 bg-area-sky" aria-hidden />
          <div className="p-4 sm:p-5">
            <div className="flex items-start gap-3.5">
              <span className="flex h-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-[15px] bg-area-sky px-2 font-display text-[17px] font-semibold text-area-on shadow-tile ltr-nums">{pairLabel(h)}</span>
              <div className="min-w-0 flex-1">
                <h1 className="font-display text-xl font-semibold leading-snug sm:text-2xl" dir="auto">
                  {String(h.title)}
                </h1>
                <Dots
                  className="mt-1 text-sm text-muted-foreground"
                  parts={[
                    shown.subject(pickStr(h, "subject.name")),
                    <span key="d" className={cn("inline-flex items-center gap-1", h.isOverdue && "text-[hsl(var(--warning-ink))]")}>
                      <CalendarClock className="h-4 w-4" aria-hidden /> {h.isOverdue ? t("classroom.homework.wasDue", { date: f.dateTime(h.dueDate) }) : t("classroom.homework.dueAt", { date: f.dateTime(h.dueDate) })}
                    </span>,
                    maxMarks ? `${t("classroom.homework.maxMarks")}: ${maxMarks}` : "",
                  ]}
                />
              </div>
              {own && (
                <Button variant="outline" size="sm" className="hidden shrink-0 sm:inline-flex" onClick={() => setEdit(true)}>
                  <Pencil /> {t("common.edit")}
                </Button>
              )}
            </div>
            {h.description ? (
              <p className="mt-4 whitespace-pre-wrap leading-relaxed" dir="auto">
                {String(h.description)}
              </p>
            ) : null}
            <AttachmentList value={h.attachments} className="mt-4 flex flex-wrap gap-2" />
            {own ? (
              <Button variant="outline" size="sm" className="mt-4 sm:hidden" onClick={() => setEdit(true)}>
                <Pencil /> {t("common.edit")}
              </Button>
            ) : (
              <p className="mt-4 flex items-start gap-2 rounded-xl bg-muted px-3 py-2 text-[13px] text-muted-foreground" data-testid="homework-not-own">
                <UserRound className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {t("classroom.homework.givenBy", { name: iso(fullName((h.teacher as Rec)?.user as Rec)) })}
              </p>
            )}
          </div>
        </section>
      )}

      <section className="surface overflow-hidden" aria-label={t("classroom.homework.submissions")}>
        {/* One compact strip instead of four tall cards. */}
        <div className="border-b p-4 sm:p-5">
          {subs.initialLoading ? (
            <Skeleton className="h-14 w-full" />
          ) : (
            <>
              <div className="grid grid-cols-4 gap-2 text-center" data-testid="homework-summary">
                <Num label={t("classroom.homework.summaryIn")} value={`${f.number(rows.filter(isIn).length)}/${f.number(total)}`} />
                <Num label={t("classroom.homework.summaryToCheck")} value={f.number(toGrade.length)} className={toGrade.length > 0 ? "text-area-sky" : undefined} />
                <Num label={t("classroom.homework.summaryGraded")} value={f.number(graded.length)} className="text-[hsl(var(--success-ink))]" />
                <Num label={t("classroom.homework.summaryNotIn")} value={f.number(notIn.length)} className={notIn.length > 0 && h?.isOverdue ? "text-[hsl(var(--destructive-ink))]" : undefined} />
              </div>
              <SplitBar
                className="mt-3"
                parts={[
                  { key: "g", value: graded.length, className: "bg-success" },
                  { key: "c", value: toGrade.length, className: "bg-area-sky" },
                  { key: "n", value: notIn.length, className: "bg-border" },
                ]}
              />
            </>
          )}
        </div>
        {subs.initialLoading ? (
          <div className="p-4">
            <ListSkeleton rows={6} />
          </div>
        ) : subs.error && !subs.data ? (
          <ErrorState error={subs.error} onRetry={() => void subs.reload()} />
        ) : rows.length === 0 ? (
          <EmptyState compact title={t("classroom.attendance.noStudents")} />
        ) : (
          <>
            {toGrade.length === 0 && graded.length > 0 && (
              <p className="flex items-center gap-2.5 border-b px-4 py-3 text-sm font-medium sm:px-5">
                <DrawnTick size={26} /> {t("classroom.homework.allChecked")}
              </p>
            )}
            {toGrade.length === 0 && graded.length === 0 && <p className="border-b px-4 py-3 text-sm text-muted-foreground sm:px-5">{t("classroom.homework.nobodyYet")}</p>}
            {group(t("classroom.homework.groupToCheck"), toGrade, "bg-area-sky", "group-to-check")}
            {group(t("classroom.homework.groupNotIn"), notIn, "bg-border", "group-not-in")}
            {group(t("classroom.homework.groupChecked"), graded, "bg-success", "group-checked")}
          </>
        )}
      </section>

      {own && h && (
        <div className="mt-8 border-t pt-4">
          <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => void remove()} data-testid="homework-delete">
            <Trash2 /> {t("classroom.homework.dangerZone")}
          </Button>
        </div>
      )}

      {grading && (
        <GradeModal
          key={String(grading.studentId)}
          row={grading}
          maxMarks={maxMarks ?? null}
          canGrade={canGrade}
          queue={toGrade}
          onClose={() => setGradingId(null)}
          onNext={(id) => setGradingId(id)}
        />
      )}
      {edit && h && <HomeworkForm homework={h} onClose={() => { setEdit(false); void hw.reload(); }} />}
      {dialog}
    </div>
  );
}

function Num({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="min-w-0">
      <p className={cn("font-display text-xl font-semibold leading-tight ltr-nums sm:text-2xl", className)}>{value}</p>
      <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{label}</p>
    </div>
  );
}

function GradeModal({ row, maxMarks, canGrade, queue, onClose, onNext }: { row: Rec; maxMarks: number | null; canGrade: boolean; queue: Rec[]; onClose: () => void; onNext: (studentId: string) => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const s = row.submission as Rec;
  const [marks, setMarks] = useState(s.marks != null ? String(s.marks) : "");
  const [feedback, setFeedback] = useState(String(s.feedback ?? ""));
  const tooHigh = maxMarks != null && marks !== "" && Number(marks) > maxMarks;
  /** Marks are whole numbers from 0 up: 7.5 or -1 cannot be saved. */
  const notWhole = marks !== "" && (!Number.isInteger(Number(marks)) || Number(marks) < 0);
  // Who comes after this student among those still to check.
  const pos = queue.findIndex((r) => r.studentId === row.studentId);
  const next = queue.find((r, i) => r.studentId !== row.studentId && (pos < 0 || i > pos)) ?? queue.find((r) => r.studentId !== row.studentId);
  const m = useMutation((goNext: boolean) => api.put(E.homework.grade(String(s.id)), { marks: marks === "" ? null : Number(marks), feedback: feedback.trim() || null }).then(() => goNext), {
    onSuccess: (goNext) => {
      invalidate("/homework", E.teacher.pendingGrading, E.teacher.dashboard);
      if (goNext && next) {
        toast.success(t("classroom.homework.gradeSaved", { name: iso(row.name) }));
        onNext(String(next.studentId));
      } else {
        toast.success(t("classroom.homework.gradeSaved", { name: iso(row.name) }), !next && pos >= 0 ? t("classroom.homework.checkedAll") : undefined);
        onClose();
      }
    },
  });
  const save = (goNext: boolean) => {
    if (tooHigh || notWhole) return;
    void m.run(goNext);
  };
  const quick = maxMarks != null && maxMarks > 0 ? [maxMarks, Math.round(maxMarks * 0.8), Math.round(maxMarks * 0.6), Math.round(maxMarks * 0.4)].filter((v, i, a) => a.indexOf(v) === i) : [];
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={<bdi>{String(row.name)}</bdi>}
      description={
        <Dots parts={[t("classroom.homework.handedInAgo", { date: f.dateTime(s.submittedAt) }), pos >= 0 && queue.length > 1 ? t("classroom.homework.nOfM", { a: f.number(pos + 1), b: f.number(queue.length) }) : ""]} />
      }
      footer={
        canGrade ? (
          <>
            <Button variant={next ? "outline" : "default"} onClick={() => save(false)} loading={m.pending} disabled={tooHigh || notWhole} data-testid="grade-save">
              {t("classroom.homework.saveGrade")}
            </Button>
            {next && (
              <Button onClick={() => save(true)} loading={m.pending} disabled={tooHigh || notWhole} data-testid="grade-save-next">
                {t("classroom.homework.saveNext")} <ArrowRight className="rtl:rotate-180" />
              </Button>
            )}
          </>
        ) : (
          <Button variant="outline" onClick={onClose}>
            {t("common.close")}
          </Button>
        )
      }
    >
      <div className="space-y-4">
        <div className="rounded-2xl border bg-muted/30 p-4">
          <p className="mb-1.5 text-[13px] font-semibold text-muted-foreground">{t("classroom.homework.studentAnswer")}</p>
          {s.submissionText ? (
            <p className="whitespace-pre-wrap text-[15px] leading-relaxed" dir="auto">
              {String(s.submissionText)}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">{t("classroom.homework.noText")}</p>
          )}
          <AttachmentList value={s.attachments} className="mt-3 flex flex-wrap gap-2" />
        </div>
        {canGrade ? (
          <>
            <Field label={t("classroom.homework.marks")} optional={maxMarks == null} hint={maxMarks != null ? t("classroom.marks.outOf", { n: maxMarks }) : undefined} error={tooHigh ? t("classroom.marks.tooHigh", { n: maxMarks! }) : notWhole ? (Number(marks) < 0 ? t("classroom.marks.notNegative") : t("classroom.marks.wholeOnly")) : m.fieldErrors.marks}>
              <Input
                type="number"
                inputMode="numeric"
                className="h-12 w-32 font-display text-lg"
                min={0}
                max={maxMarks ?? 1000}
                value={marks}
                autoFocus
                onChange={(e) => setMarks(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    save(!!next);
                  }
                }}
              />
            </Field>
            {quick.length > 0 && (
              <div className="-mt-1 flex flex-wrap gap-2" role="group" aria-label={t("classroom.homework.marks")}>
                {quick.map((v, i) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={marks === String(v)}
                    onClick={() => setMarks(String(v))}
                    className={cn(
                      "min-h-10 rounded-full border px-3.5 text-sm font-medium transition active:scale-95",
                      marks === String(v) ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted"
                    )}
                  >
                    <span className="ltr-nums">{v}</span>
                    {i === 0 && <span className="ms-1.5 opacity-80">{t("classroom.homework.full")}</span>}
                  </button>
                ))}
              </div>
            )}
            <Field label={t("classroom.homework.feedback")} optional error={m.fieldErrors.feedback}>
              <Textarea rows={3} maxLength={2000} placeholder={t("classroom.homework.feedbackPlaceholder")} value={feedback} onChange={(e) => setFeedback(e.target.value)} />
            </Field>
            <FormError message={m.error && !Object.keys(m.fieldErrors).length ? m.error.message : undefined} />
          </>
        ) : (
          s.marks != null && (
            <p className="text-sm">
              {t("classroom.homework.marks")}: <b className="ltr-nums">{String(s.marks)}{maxMarks ? `/${maxMarks}` : ""}</b>
            </p>
          )
        )}
      </div>
    </Modal>
  );
}
