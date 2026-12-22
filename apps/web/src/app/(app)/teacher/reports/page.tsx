"use client";

import { useState } from "react";
import { CalendarCheck, Download, FilePlus2, FileText, Star, Trophy, BookOpenCheck } from "lucide-react";
import { api, downloadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { ClassSectionPicker, type ClassSel } from "@/components/feature/ClassSectionPicker";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";

type Tab = "PENDING" | "COMPLETED" | "REJECTED";
const REPORT_TYPES = ["PROGRESS", "ATTENDANCE", "BEHAVIOR", "COMPREHENSIVE"] as const;

export default function TeacherReports() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("PENDING");
  const [page, setPage] = useState(1);
  const q = useApi<unknown>(E.report.requests, { status: tab, page, limit: 15 });
  const items = asList<Rec>(q.data);
  const [writing, setWriting] = useState<Rec | null>(null);
  const [declining, setDeclining] = useState<Rec | null>(null);
  const [newReport, setNewReport] = useState(false);

  const download = async (r: Rec) => {
    try {
      await downloadFile(E.report.pdf(String(r.id)), `report-${pickStr(r, "student.user.uniqueId") || r.id}.pdf`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="page-container">
      <PageHeader
        icon={<FileText />}
        title={t("classroom.reports.title")}
        description={t("classroom.reports.teacherSub")}
        actions={
          <Button onClick={() => setNewReport(true)}>
            <FilePlus2 /> {t("classroom.reports.newReport")}
          </Button>
        }
      />
      <Tabs
        className="mb-4"
        label={t("classroom.reports.title")}
        value={tab}
        onChange={(v) => {
          setTab(v);
          setPage(1);
        }}
        items={(["PENDING", "COMPLETED", "REJECTED"] as const).map((s) => ({ value: s, label: tx(`enums.report.${s}`) }))}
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
          <EmptyState icon={<FileText className="h-7 w-7" />} title={t("classroom.reports.empty")} />
        </div>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {items.map((r) => {
            const st = (r.student ?? {}) as Rec;
            return (
              <li key={String(r.id)} className="surface flex flex-col gap-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{fullName(st.user as Rec)}</p>
                    <p className="text-xs text-muted-foreground">
                      {pickStr(st, "class.name")} – {pickStr(st, "section.name")} · {pickStr(st, "user.uniqueId")}
                    </p>
                  </div>
                  <Badge tone={toneFor(String(r.status))}>{tx(`enums.report.${r.status}`)}</Badge>
                </div>
                <p className="text-sm">
                  <span className="font-medium">{tx(`enums.reportType.${r.reportType}`)}</span>
                  <span className="text-muted-foreground">
                    {" · "}
                    {r.isTeacherInitiated ? f.date(r.createdAt) : t("classroom.reports.requestedBy", { name: fullName((r.parent as Rec)?.user as Rec) })}
                    {" · "}
                    {f.relative(r.requestedAt ?? r.createdAt)}
                  </span>
                </p>
                {r.parentNote && (
                  <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
                    <span className="font-medium">{t("classroom.reports.parentNote")}: </span>
                    {String(r.parentNote)}
                  </p>
                )}
                {r.status === "REJECTED" && r.rejectionReason && <p className="text-sm text-destructive">{t("classroom.reports.declinedReason", { reason: String(r.rejectionReason) })}</p>}
                <div className="mt-auto flex flex-wrap justify-end gap-2 pt-1">
                  {r.status === "PENDING" && (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => setDeclining(r)}>
                        {t("classroom.reports.decline")}
                      </Button>
                      <Button size="sm" onClick={() => setWriting(r)}>
                        {t("classroom.reports.write")}
                      </Button>
                    </>
                  )}
                  {r.status === "COMPLETED" && r.hasPdf !== false && (
                    <Button size="sm" variant="outline" onClick={() => void download(r)}>
                      <Download /> {t("classroom.reports.downloadPdf")}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {q.meta && q.meta.totalPages > 1 && <Pagination page={q.meta.page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />}
      {writing && <ReportForm request={writing} onClose={() => setWriting(null)} />}
      {newReport && <ReportForm onClose={() => setNewReport(false)} />}
      {declining && <DeclineModal request={declining} onClose={() => setDeclining(null)} />}
    </div>
  );
}

function DeclineModal({ request, onClose }: { request: Rec; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const m = useMutation(() => api.post(E.report.reject(String(request.id)), { reason: reason.trim() }), {
    onSuccess: () => {
      toast.success(t("common.savedOk"));
      invalidate(E.report.requests, E.teacher.dashboard);
      onClose();
    },
  });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="sm"
      title={t("classroom.reports.decline")}
      description={fullName((request.student as Rec)?.user as Rec)}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="destructive" onClick={() => void m.run()} loading={m.pending} disabled={reason.trim().length < 3}>
            {t("classroom.reports.decline")}
          </Button>
        </>
      }
    >
      <Field label={t("classroom.reports.declineReason")} hint={t("classroom.reports.declineHint")} error={m.fieldErrors.reason ?? m.error?.message}>
        <Textarea rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Modal>
  );
}

function ReportForm({ request, onClose }: { request?: Rec; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const levels = t("classroom.reports.behaviourLevels").split("|");
  const [sel, setSel] = useState<ClassSel>({ classId: "", sectionId: "" });
  const [studentId, setStudentId] = useState("");
  const [reportType, setReportType] = useState<string>("PROGRESS");
  const [form, setForm] = useState({ behaviourRating: 4, remarks: "", strengths: "", improvements: "", from: "", to: "" });
  const roster = useApi<unknown>(!request && sel.classId && sel.sectionId ? E.teacher.classStudents(sel.classId) : null, { sectionId: sel.sectionId, limit: 100 });
  const students = asList<Rec>(roster.data);
  const sid = request ? String(request.studentId ?? (request.student as Rec)?.userId) : studentId;
  const summary = useApi<Rec>(
    request ? E.report.prefill(String(request.id)) : sid ? E.report.summary(sid) : null,
    { from: form.from || undefined, to: form.to || undefined }
  );
  const sum = ((request ? summary.data?.summary : summary.data) ?? undefined) as Rec | undefined;

  const m = useMutation(
    () => {
      const body = {
        behaviourRating: form.behaviourRating,
        behaviourLabel: levels[form.behaviourRating - 1],
        remarks: form.remarks.trim(),
        strengths: form.strengths.trim() || undefined,
        improvements: form.improvements.trim() || undefined,
        from: form.from || undefined,
        to: form.to || undefined,
      };
      return request ? api.post(E.report.complete(String(request.id)), body) : api.post(E.report.progress, { ...body, studentId, reportType });
    },
    {
      onSuccess: () => {
        toast.success(t("classroom.reports.sent"));
        invalidate(E.report.requests, E.teacher.dashboard);
        onClose();
      },
    }
  );
  const fe = m.fieldErrors;
  const ready = form.remarks.trim().length >= 3 && (request || studentId);

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={request ? `${t("classroom.reports.write")} · ${fullName((request.student as Rec)?.user as Rec)}` : t("classroom.reports.newReport")}
      description={request ? tx(`enums.reportType.${request.reportType}`) : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void m.run()} loading={m.pending} disabled={!ready}>
            {t("classroom.reports.sendReport")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!request && (
          <FormGrid cols={2}>
            <ClassSectionPicker value={sel} onChange={setSel} />
            <Field label={t("classroom.reports.selectStudent")}>
              <Select
                value={studentId}
                disabled={!sel.sectionId}
                onChange={(e) => setStudentId(e.target.value)}
                options={students.map((s) => ({ value: String(s.userId ?? s.id), label: `${s.rollNumber ? `${s.rollNumber}. ` : ""}${fullName(s)}` }))}
                placeholder={roster.loading ? t("common.loading") : t("common.selectStudent")}
              />
            </Field>
            <Field label={t("common.type")}>
              <Select value={reportType} onChange={(e) => setReportType(e.target.value)} options={REPORT_TYPES.map((r) => ({ value: r, label: tx(`enums.reportType.${r}`) }))} />
            </Field>
          </FormGrid>
        )}

        {sid && (
          <div className="rounded-xl border bg-muted/30 p-4">
            <p className="mb-3 text-sm font-semibold">{t("classroom.reports.summary")}</p>
            {summary.initialLoading ? (
              <ListSkeleton rows={1} />
            ) : sum ? (
              <div className="grid grid-cols-3 gap-3 text-center">
                <SummaryTile icon={<CalendarCheck />} label={t("classroom.reports.attendanceRate")} value={f.percent(pickNum(sum, "attendance.percentage"))} />
                <SummaryTile icon={<Trophy />} label={t("classroom.reports.overall")} value={sum.academics?.overall ? `${f.percent(pickNum(sum, "academics.overall.percentage"))} · ${pickStr(sum, "academics.overall.grade")}` : "—"} />
                <SummaryTile icon={<BookOpenCheck />} label={t("classroom.reports.homeworkDone")} value={f.percent(pickNum(sum, "homework.completionRate"))} />
              </div>
            ) : null}
            <p className="mt-3 text-xs text-muted-foreground">{t("classroom.reports.summaryHint")}</p>
          </div>
        )}

        <FormGrid>
          <Field label={t("common.from")} optional error={fe.from}>
            <Input type="date" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} />
          </Field>
          <Field label={t("common.to")} optional error={fe.to}>
            <Input type="date" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} />
          </Field>
        </FormGrid>

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">{t("classroom.reports.behaviour")}</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("classroom.reports.behaviour")}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={form.behaviourRating === n}
                onClick={() => setForm({ ...form, behaviourRating: n })}
                className={cn(
                  "flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors",
                  form.behaviourRating === n ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"
                )}
              >
                <Star className={cn("h-3.5 w-3.5", form.behaviourRating >= n && "fill-current")} /> {levels[n - 1]}
              </button>
            ))}
          </div>
        </fieldset>
        <Field label={t("classroom.reports.remarks")} error={fe.remarks}>
          <Textarea rows={4} maxLength={4000} value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
        </Field>
        <FormGrid>
          <Field label={t("classroom.reports.strengths")} optional error={fe.strengths}>
            <Textarea rows={3} maxLength={2000} value={form.strengths} onChange={(e) => setForm({ ...form, strengths: e.target.value })} />
          </Field>
          <Field label={t("classroom.reports.improvements")} optional error={fe.improvements}>
            <Textarea rows={3} maxLength={2000} value={form.improvements} onChange={(e) => setForm({ ...form, improvements: e.target.value })} />
          </Field>
        </FormGrid>
        <FormError message={m.error && !Object.keys(fe).length ? m.error.message : undefined} />
      </div>
    </Modal>
  );
}

function SummaryTile({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-lg bg-card p-3 shadow-sm">
      <div className="mx-auto mb-1 flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary [&_svg]:h-4 [&_svg]:w-4">{icon}</div>
      <p className="text-base font-bold ltr-nums">{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}
