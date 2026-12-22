"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, CalendarClock, Pencil, Trash2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { HomeworkForm } from "@/components/feature/HomeworkForm";
import { Avatar } from "@/components/ui/avatar";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError } from "@/components/ui/field";
import { AttachmentList } from "@/components/ui/file-picker";
import { Input } from "@/components/ui/input";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";

export default function HomeworkDetail() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const params = useParams<{ id: string }>();
  const focus = useSearchParams().get("student");
  const hid = String(params.id);
  const hw = useApi<Rec>(E.homework.one(hid));
  const subs = useApi<Rec>(E.homework.submissions(hid));
  const rows = asList<Rec>(subs.data, "submissions", "rows");
  const [grading, setGrading] = useState<Rec | null>(null);
  const [edit, setEdit] = useState(false);
  const h = hw.data;
  const maxMarks = h?.maxMarks as number | null | undefined;

  const remove = async () => {
    if (!(await confirm({ title: t("common.confirmDelete"), body: t("classroom.homework.deleteConfirm"), danger: true, confirmLabel: t("common.delete") }))) return;
    try {
      await api.delete(E.homework.one(hid));
      toast.success(t("common.deletedOk"));
      invalidate(E.homework.list);
      router.push("/teacher/homework");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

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
  return (
    <div className="page-container">
      <Button asChild variant="ghost" size="sm" className="mb-3 -ms-2">
        <Link href="/teacher/homework">
          <ArrowLeft className="rtl:rotate-180" /> {t("common.back")}
        </Link>
      </Button>
      {hw.initialLoading || !h ? (
        <div className="surface p-5">
          <ListSkeleton rows={3} />
        </div>
      ) : (
        <section className="surface mb-6 p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="mb-2 flex flex-wrap gap-2">
                <Badge tone="primary">{pickStr(h, "subject.name")}</Badge>
                <Badge tone="outline">
                  {pickStr(h, "class.name")} – {pickStr(h, "section.name")}
                </Badge>
                {h.isOverdue && <Badge>{t("classroom.homework.overdue")}</Badge>}
              </div>
              <h1 className="text-2xl font-bold tracking-tight">{String(h.title)}</h1>
              <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
                <CalendarClock className="h-4 w-4" /> {t("classroom.homework.dueAt", { date: f.dateTime(h.dueDate) })}
                {maxMarks ? ` · ${t("classroom.homework.maxMarks")}: ${maxMarks}` : ""}
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setEdit(true)}>
                <Pencil /> {t("common.edit")}
              </Button>
              <Button variant="ghost" size="sm" className="text-destructive" onClick={() => void remove()}>
                <Trash2 /> {t("common.delete")}
              </Button>
            </div>
          </div>
          <p className="mt-4 whitespace-pre-wrap leading-relaxed">{String(h.description ?? "")}</p>
          <AttachmentList value={h.attachments} className="mt-4 flex flex-wrap gap-2" />
        </section>
      )}

      <StatGrid cols={4}>
        <StatCard loading={subs.initialLoading} label={t("classroom.homework.summarySubmitted")} value={`${f.number(pickNum(sum, "submitted"))} / ${f.number(pickNum(sum, "students"))}`} />
        <StatCard loading={subs.initialLoading} tone="amber" label={t("classroom.homework.summaryLate")} value={f.number(pickNum(sum, "late"))} />
        <StatCard loading={subs.initialLoading} tone="blue" label={t("classroom.homework.summaryGraded")} value={f.number(pickNum(sum, "graded"))} />
        <StatCard loading={subs.initialLoading} tone="rose" label={t("classroom.homework.summaryMissing")} value={f.number(pickNum(sum, "missing"))} />
      </StatGrid>

      <Panel className="mt-6" title={t("classroom.homework.submissions")} bodyClassName="p-0">
        {subs.initialLoading ? (
          <div className="p-4">
            <ListSkeleton rows={6} />
          </div>
        ) : subs.error && !subs.data ? (
          <ErrorState error={subs.error} onRetry={() => void subs.reload()} />
        ) : rows.length === 0 ? (
          <EmptyState compact />
        ) : (
          <ul className="divide-y">
            {rows.map((r) => {
              const s = (r.submission ?? null) as Rec | null;
              const submitted = !!s?.submittedAt;
              return (
                <li key={String(r.studentId)} className={cn("flex flex-wrap items-center gap-3 px-4 py-3", focus === r.studentId && "bg-primary/5")}>
                  <span className="w-7 text-center text-sm font-semibold text-muted-foreground ltr-nums">{String(r.rollNumber ?? "")}</span>
                  <Avatar name={String(r.name)} src={r.avatar as string | undefined} size={34} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{String(r.name)}</p>
                    <p className="text-xs text-muted-foreground">{submitted ? t("classroom.homework.submitted", { date: f.relative(s!.submittedAt) }) : String(r.uniqueId ?? "")}</p>
                  </div>
                  {s?.marks != null && (
                    <span className="text-sm font-semibold ltr-nums">
                      {String(s.marks)}
                      {maxMarks ? `/${maxMarks}` : ""}
                    </span>
                  )}
                  <Badge tone={toneFor(String(r.state))}>{tx(`enums.homework.${r.state}`)}</Badge>
                  {submitted && (
                    <Button size="sm" variant={s?.status === "GRADED" ? "ghost" : "soft"} onClick={() => setGrading(r)}>
                      {s?.status === "GRADED" ? t("common.edit") : t("classroom.homework.check")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      {grading && <GradeModal row={grading} maxMarks={maxMarks ?? null} onClose={() => setGrading(null)} />}
      {edit && h && <HomeworkForm homework={h} onClose={() => { setEdit(false); void hw.reload(); }} />}
      {dialog}
    </div>
  );
}

function GradeModal({ row, maxMarks, onClose }: { row: Rec; maxMarks: number | null; onClose: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const s = row.submission as Rec;
  const [marks, setMarks] = useState(s.marks != null ? String(s.marks) : "");
  const [feedback, setFeedback] = useState(String(s.feedback ?? ""));
  const tooHigh = maxMarks != null && marks !== "" && Number(marks) > maxMarks;
  const m = useMutation(() => api.put(E.homework.grade(String(s.id)), { marks: marks === "" ? null : Number(marks), feedback: feedback.trim() || null }), {
    onSuccess: () => {
      toast.success(t("common.savedOk"));
      invalidate("/homework", E.teacher.pendingGrading, E.teacher.dashboard);
      onClose();
    },
  });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={String(row.name)}
      description={t("classroom.homework.submitted", { date: f.dateTime(s.submittedAt) })}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void m.run()} loading={m.pending} disabled={tooHigh}>
            {t("classroom.homework.saveGrade")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border bg-muted/30 p-4">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("classroom.homework.answer")}</p>
          {s.submissionText ? <p className="whitespace-pre-wrap text-sm leading-relaxed">{String(s.submissionText)}</p> : <p className="text-sm text-muted-foreground">—</p>}
          <AttachmentList value={s.attachments} className="mt-3 flex flex-wrap gap-2" />
        </div>
        <Field label={t("classroom.homework.marks")} optional={maxMarks == null} hint={maxMarks != null ? t("classroom.marks.outOf", { n: maxMarks }) : undefined} error={tooHigh ? t("classroom.marks.tooHigh", { n: maxMarks! }) : m.fieldErrors.marks}>
          <Input type="number" inputMode="numeric" min={0} max={maxMarks ?? 1000} value={marks} onChange={(e) => setMarks(e.target.value)} />
        </Field>
        <Field label={t("classroom.homework.feedback")} optional error={m.fieldErrors.feedback}>
          <Textarea rows={3} maxLength={2000} placeholder={t("classroom.homework.feedbackPlaceholder")} value={feedback} onChange={(e) => setFeedback(e.target.value)} />
        </Field>
        <FormError message={m.error && !Object.keys(m.fieldErrors).length ? m.error.message : undefined} />
      </div>
    </Modal>
  );
}
