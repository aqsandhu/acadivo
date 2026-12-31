"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, BookOpenCheck, CalendarCheck, Check, ChevronDown, Download, FilePlus2, FileText, PenLine, Send, Star, Trophy } from "lucide-react";
import { api, downloadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { dropUrlParams } from "@/lib/hooks/urlParams";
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
import { Avatar } from "@/components/ui/avatar";
import { ChipGroup } from "@/components/ui/chips";
import { SearchInput } from "@/components/ui/search-input";
import { Dots, iso, pairLabel } from "../_lib/parts";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { DateField } from "@/components/ui/date-field";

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

  // "Report for Anaya" on the home screen brings the teacher here with that request's form open.
  const want = useSearchParams().get("write");
  const wanted = useApi<Rec>(want ? E.report.request(want) : null);
  const [openedWant, setOpenedWant] = useState(false);
  useEffect(() => {
    if (openedWant || !want) return;
    const r = items.find((x) => x.id === want) ?? (wanted.data && (wanted.data.id === want ? wanted.data : (wanted.data.request as Rec | undefined)));
    if (r && r.status === "PENDING") {
      setWriting(r as Rec);
      setOpenedWant(true);
      dropUrlParams("write");
    } else if (r || wanted.error) {
      setOpenedWant(true);
      dropUrlParams("write");
    }
  }, [want, items, wanted.data, wanted.error, openedWant]);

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
          <Button onClick={() => setNewReport(true)} variant="outline" className="w-full sm:w-auto" data-testid="report-new">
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
        items={[
          { value: "PENDING", label: t("classroom.reports.tabAsked"), count: tab === "PENDING" && q.meta ? q.meta.total : undefined },
          { value: "COMPLETED", label: t("classroom.reports.tabSent") },
          { value: "REJECTED", label: tx("enums.report.REJECTED") },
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
          <EmptyState
            illustration={tab === "PENDING" ? "done" : undefined}
            title={tab === "PENDING" ? t("classroom.reports.noneWaiting") : t("classroom.reports.empty")}
            description={tab === "PENDING" ? t("classroom.reports.noneWaitingSub") : undefined}
            action={
              tab === "PENDING" ? (
                <Button variant="soft" onClick={() => setNewReport(true)}>
                  <FilePlus2 /> {t("classroom.reports.newReport")}
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2" data-testid="report-list">
          {items.map((r) => {
            const st = (r.student ?? {}) as Rec;
            const pending = r.status === "PENDING";
            return (
              <li key={String(r.id)} className={cn("surface flex flex-col gap-3 p-4", pending && "border-area-violet/35")}>
                <div className="flex items-start gap-3">
                  <Avatar name={fullName(st.user as Rec)} src={pickStr(st, "user.avatar") || undefined} size={42} />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold leading-snug">
                      <bdi>{fullName(st.user as Rec)}</bdi>
                    </p>
                    <Dots className="text-[13px] text-muted-foreground" parts={[pairLabel(st), tx(`enums.reportType.${r.reportType}`)]} />
                    <Dots
                      className="text-[13px] text-muted-foreground"
                      parts={[r.isTeacherInitiated ? t("classroom.reports.byYou") : t("classroom.reports.requestedBy", { name: iso(fullName((r.parent as Rec)?.user as Rec)) }), f.relative(r.requestedAt ?? r.createdAt)]}
                    />
                  </div>
                  {!pending && <Badge tone={toneFor(String(r.status))}>{r.status === "COMPLETED" ? t("classroom.reports.sentBadge") : tx(`enums.report.${r.status}`)}</Badge>}
                </div>
                {r.parentNote && (
                  <p className="rounded-xl bg-muted/60 px-3 py-2 text-sm" dir="auto">
                    <span className="font-medium">{t("classroom.reports.parentNote")}: </span>
                    {String(r.parentNote)}
                  </p>
                )}
                {r.status === "REJECTED" && r.rejectionReason && <p className="text-sm text-[hsl(var(--destructive-ink))]">{t("classroom.reports.declinedReason", { reason: String(r.rejectionReason) })}</p>}
                {pending && (
                  <div className="mt-auto flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setDeclining(r)}>
                      {t("classroom.reports.cannotWrite")}
                    </Button>
                    <Button onClick={() => setWriting(r)} data-testid="report-write">
                      <PenLine /> {t("classroom.reports.writeThis")}
                    </Button>
                  </div>
                )}
                {r.status === "COMPLETED" && r.hasPdf !== false && (
                  <div className="mt-auto flex justify-end">
                    <Button size="sm" variant="outline" onClick={() => void download(r)}>
                      <Download /> {t("classroom.reports.downloadPdf")}
                    </Button>
                  </div>
                )}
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
  const [need, setNeed] = useState(false);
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
      title={t("classroom.reports.cannotWrite")}
      description={fullName((request.student as Rec)?.user as Rec)}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              if (reason.trim().length < 3) return setNeed(true);
              void m.run();
            }}
            loading={m.pending}
          >
            {t("classroom.reports.decline")}
          </Button>
        </>
      }
    >
      <Field label={t("classroom.reports.declineReason")} hint={t("classroom.reports.declineHint")} error={m.fieldErrors.reason ?? m.error?.message ?? (need && reason.trim().length < 3 ? t("classroom.reports.needReason") : undefined)}>
        <Textarea rows={3} maxLength={1000} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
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
  const [search, setSearch] = useState("");
  const [reportType, setReportType] = useState<string>("PROGRESS");
  const [form, setForm] = useState({ behaviourRating: 4, remarks: "", strengths: "", improvements: "", from: "", to: "" });
  const [more, setMore] = useState(false);
  const [need, setNeed] = useState<"student" | "remarks" | null>(null);
  // Friendly steps: who (only for a report the teacher starts) → how the child is doing → your words.
  const steps = request ? (["how", "words"] as const) : (["who", "how", "words"] as const);
  const [stepIx, setStepIx] = useState(0);
  const step = steps[stepIx]!;
  const roster = useApi<unknown>(!request && sel.classId && sel.sectionId ? E.teacher.classStudents(sel.classId) : null, { sectionId: sel.sectionId, limit: 100 });
  const students = asList<Rec>(roster.data);
  const sid = request ? String(request.studentId ?? (request.student as Rec)?.userId) : studentId;
  const summary = useApi<Rec>(
    request ? E.report.prefill(String(request.id)) : sid ? E.report.summary(sid) : null,
    { from: form.from || undefined, to: form.to || undefined }
  );
  const sum = ((request ? summary.data?.summary : summary.data) ?? undefined) as Rec | undefined;
  const chosen = students.find((s) => String(s.userId ?? s.id) === studentId);
  const studentName = request ? fullName((request.student as Rec)?.user as Rec) : chosen ? fullName(chosen) : "";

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
        toast.success(t("classroom.reports.sent"), t("classroom.reports.sentBody", { name: iso(studentName) }));
        invalidate(E.report.requests, E.teacher.dashboard);
        onClose();
      },
    }
  );
  const fe = m.fieldErrors;
  const last = stepIx === steps.length - 1;
  const next = () => {
    if (step === "who" && !studentId) return setNeed("student");
    setNeed(null);
    if (!last) return setStepIx(stepIx + 1);
    if (form.remarks.trim().length < 3) return setNeed("remarks");
    void m.run();
  };
  const q = search.trim().toLowerCase();
  const shownStudents = q ? students.filter((s) => `${fullName(s)} ${s.rollNumber ?? ""}`.toLowerCase().includes(q)) : students;
  const stepLabel = { who: t("classroom.reports.stepWho"), how: t("classroom.reports.stepHow"), words: t("classroom.reports.stepWords") } as const;

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={request ? t("classroom.reports.reportFor", { name: iso(studentName) }) : studentName && step !== "who" ? t("classroom.reports.reportFor", { name: iso(studentName) }) : t("classroom.reports.newReport")}
      description={request ? tx(`enums.reportType.${request.reportType}`) : !request && step !== "who" ? tx(`enums.reportType.${reportType}`) : undefined}
      footer={
        <>
          {stepIx > 0 ? (
            <Button variant="outline" onClick={() => setStepIx(stepIx - 1)}>
              <ArrowLeft className="rtl:rotate-180" /> {t("common.back")}
            </Button>
          ) : (
            <Button variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
          )}
          <Button onClick={next} loading={m.pending} data-testid="report-next">
            {last ? (
              <>
                <Send className="rtl:-scale-x-100" /> {t("classroom.reports.sendReport")}
              </>
            ) : (
              <>
                {t("common.next")} <ArrowRight className="rtl:rotate-180" />
              </>
            )}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <ol className="flex items-center gap-2" aria-label={t("data.people.steps")} data-testid="report-steps">
          {steps.map((s, i) => (
            <li key={s} className="flex min-w-0 flex-1 items-center gap-2" aria-current={i === stepIx ? "step" : undefined}>
              <button type="button" disabled={i >= stepIx} onClick={() => setStepIx(i)} aria-label={`${i + 1}. ${stepLabel[s]}`} className="flex min-w-0 items-center gap-2 text-start">
                <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-display text-[13px] font-semibold ltr-nums", i < stepIx ? "bg-success text-white" : i === stepIx ? "bg-area-violet text-area-on" : "bg-muted text-muted-foreground")}>
                  {i < stepIx ? <Check className="h-4 w-4" strokeWidth={3} aria-hidden /> : i + 1}
                </span>
                <span className={cn("truncate text-[13px] font-medium", i === stepIx ? "text-foreground" : "hidden text-muted-foreground sm:inline")}>{stepLabel[s]}</span>
              </button>
              {i < steps.length - 1 && <span className={cn("h-0.5 min-w-3 flex-1 rounded-full", i < stepIx ? "bg-success" : "bg-border")} aria-hidden />}
            </li>
          ))}
        </ol>

        {step === "who" && (
          <div className="space-y-4">
            <FormGrid cols={2}>
              <ClassSectionPicker value={sel} onChange={(v) => { setSel(v); setStudentId(""); }} compact />
            </FormGrid>
            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">{t("classroom.reports.selectStudent")}</p>
                {students.length > 8 && <SearchInput value={search} onChange={setSearch} placeholder={t("common.search")} className="sm:w-56" />}
              </div>
              {roster.initialLoading ? (
                <ListSkeleton rows={3} />
              ) : !sel.sectionId ? (
                <p className="text-sm text-muted-foreground">{t("common.selectClass")}</p>
              ) : students.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("classroom.attendance.noStudents")}</p>
              ) : (
                <ul role="radiogroup" aria-label={t("classroom.reports.selectStudent")} className={cn("max-h-64 divide-y overflow-y-auto overscroll-contain rounded-2xl border", need === "student" && "border-destructive")}>
                  {shownStudents.map((s) => {
                    const id = String(s.userId ?? s.id);
                    const on = id === studentId;
                    return (
                      <li key={id}>
                        <button type="button" role="radio" aria-checked={on} onClick={() => { setStudentId(id); setNeed(null); }} className={cn("flex min-h-[52px] w-full items-center gap-3 px-3 py-2 text-start transition-colors hover:bg-muted/50", on && "bg-primary/[.07]")}>
                          <Avatar name={fullName(s)} size={32} />
                          <span className="min-w-0 flex-1 font-medium">
                            <bdi>{fullName(s)}</bdi>
                          </span>
                          {s.rollNumber ? <span className="text-xs text-muted-foreground ltr-nums">{String(s.rollNumber)}</span> : null}
                          <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full border", on ? "border-primary bg-primary text-primary-foreground" : "border-input")} aria-hidden>
                            {on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {need === "student" && (
                <p role="alert" className="mt-1.5 text-[13px] font-medium text-destructive">
                  {t("classroom.reports.needStudent")}
                </p>
              )}
            </div>
            <div>
              <p className="mb-1.5 text-sm font-medium">{t("classroom.reports.kind")}</p>
              <ChipGroup single label={t("classroom.reports.kind")} value={[reportType]} onChange={([v]) => v && setReportType(v)} options={REPORT_TYPES.map((r) => ({ value: r, label: tx(`enums.reportType.${r}`) }))} />
            </div>
          </div>
        )}

        {step === "how" && (
          <div className="space-y-5">
            {sid && (
              <div className="rounded-2xl border bg-muted/30 p-4">
                <p className="mb-3 text-sm font-semibold">{t("classroom.reports.summary")}</p>
                {summary.initialLoading ? (
                  <ListSkeleton rows={1} />
                ) : sum ? (
                  <div className="grid grid-cols-3 gap-2 text-center sm:gap-3">
                    <SummaryTile area="leaf" icon={<CalendarCheck />} label={t("classroom.reports.attendanceRate")} value={f.percent(pickNum(sum, "attendance.percentage"))} />
                    <SummaryTile area="violet" icon={<Trophy />} label={t("classroom.reports.overall")} value={sum.academics?.overall ? `${f.percent(pickNum(sum, "academics.overall.percentage"))} · ${pickStr(sum, "academics.overall.grade")}` : "—"} />
                    <SummaryTile area="sky" icon={<BookOpenCheck />} label={t("classroom.reports.homeworkDone")} value={pickNum(sum, "homework.assigned") > 0 ? f.percent(pickNum(sum, "homework.completionRate")) : "—"} />
                  </div>
                ) : null}
                <p className="mt-3 text-xs text-muted-foreground">{t("classroom.reports.summaryHint")}</p>
              </div>
            )}
            <fieldset>
              <legend className="mb-2 text-sm font-medium">{t("classroom.reports.behaviourAsk")}</legend>
              <div className="grid grid-cols-5 gap-1.5 sm:gap-2" role="radiogroup" aria-label={t("classroom.reports.behaviour")}>
                {[1, 2, 3, 4, 5].map((n) => {
                  const on = form.behaviourRating === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      aria-label={levels[n - 1]}
                      onClick={() => setForm({ ...form, behaviourRating: n })}
                      className={cn(
                        "flex min-h-[76px] flex-col items-center justify-center gap-1 rounded-2xl border px-1 py-2 text-center text-xs font-medium transition active:scale-95",
                        on ? "border-area-marigold bg-area-marigold/[.14] shadow-[inset_0_0_0_1px_hsl(var(--area-marigold))]" : "bg-card hover:bg-muted"
                      )}
                    >
                      <Star className={cn("h-6 w-6 transition-colors", form.behaviourRating >= n ? "fill-marigold text-marigold" : "text-muted-foreground/40")} aria-hidden />
                      <span className="!leading-tight">{levels[n - 1]}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          </div>
        )}

        {step === "words" && (
          <div className="space-y-4">
            <Field label={t("classroom.reports.remarks")} hint={t("classroom.reports.remarksHint")} error={fe.remarks ?? (need === "remarks" && form.remarks.trim().length < 3 ? t("classroom.reports.needRemarks") : undefined)}>
              <Textarea rows={5} maxLength={4000} autoFocus placeholder={t("classroom.reports.remarksPh")} value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
            </Field>
            <div className="rounded-2xl border">
              <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl px-4 py-2.5 text-start text-sm font-medium hover:bg-muted/50">
                <span>
                  {t("classroom.homework.moreOptions")}
                  <span className="ms-2 font-normal text-muted-foreground">{t("classroom.reports.moreHint")}</span>
                </span>
                <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", more && "rotate-180")} aria-hidden />
              </button>
              {(more || !!fe.strengths || !!fe.improvements || !!fe.from || !!fe.to) && (
                <div className="space-y-4 border-t p-4">
                  <FormGrid>
                    <Field label={t("classroom.reports.strengths")} optional error={fe.strengths}>
                      <Textarea rows={3} maxLength={2000} value={form.strengths} onChange={(e) => setForm({ ...form, strengths: e.target.value })} />
                    </Field>
                    <Field label={t("classroom.reports.improvements")} optional error={fe.improvements}>
                      <Textarea rows={3} maxLength={2000} value={form.improvements} onChange={(e) => setForm({ ...form, improvements: e.target.value })} />
                    </Field>
                  </FormGrid>
                  <p className="text-sm font-medium">{t("classroom.reports.period")}</p>
                  <FormGrid>
                    <Field label={t("common.from")} optional error={fe.from}>
                      <DateField value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} />
                    </Field>
                    <Field label={t("common.to")} optional error={fe.to}>
                      <DateField value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} />
                    </Field>
                  </FormGrid>
                </div>
              )}
            </div>
            <FormError message={m.error && !Object.keys(fe).length ? m.error.message : undefined} />
          </div>
        )}
      </div>
    </Modal>
  );
}

const TILE = { leaf: "bg-area-leaf/[.12] text-area-leaf", violet: "bg-area-violet/[.12] text-area-violet", sky: "bg-area-sky/[.12] text-area-sky" } as const;

function SummaryTile({ icon, label, value, area }: { icon: React.ReactNode; label: string; value: string; area: keyof typeof TILE }) {
  return (
    <div className="rounded-xl bg-card p-2.5 shadow-sm sm:p-3">
      <div className={cn("mx-auto mb-1 flex h-8 w-8 items-center justify-center rounded-[10px] [&_svg]:h-4 [&_svg]:w-4", TILE[area])}>{icon}</div>
      <p className="font-display text-base font-semibold ltr-nums">{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}
