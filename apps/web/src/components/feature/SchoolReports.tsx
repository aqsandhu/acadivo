"use client";

/** Report panels used by the principal (and administration where the API shape matches). */
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, BellRing, CheckCircle2, MessageCircle, Trophy } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { ExportMenu } from "@/components/feature/admin/PeopleImportExport";
import { useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { dateInputToISO, isoToDateInput } from "@/lib/utils";
import { AreaChart, BarChart, CHART_COLORS, DonutChart, ProgressBar } from "@/components/charts/charts";
import { Avatar } from "@/components/ui/avatar";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";

function defaultRange() {
  const to = new Date();
  const from = new Date(Date.now() - 29 * 86400000);
  return { from: isoToDateInput(from.toISOString()), to: isoToDateInput(to.toISOString()) };
}

function RangeBar({ from, to, onChange, classId, onClass, extra }: { from: string; to: string; onChange: (r: { from: string; to: string }) => void; classId?: string; onClass?: (c: string) => void; extra?: ReactNode }) {
  const { t } = useI18n();
  const { classOptions } = useClasses();
  return (
    <div className="mb-5 flex flex-wrap items-end gap-3">
      <Field label={t("school.reports.from")}>
        <Input type="date" value={from} onChange={(e) => onChange({ from: e.target.value, to })} className="h-10 w-44" />
      </Field>
      <Field label={t("school.reports.to")}>
        <Input type="date" value={to} onChange={(e) => onChange({ from, to: e.target.value })} className="h-10 w-44" />
      </Field>
      {onClass && (
        <Field label={t("common.class")}>
          <Select value={classId ?? ""} onChange={(e) => onClass(e.target.value)} options={classOptions} placeholder={t("school.people.allClasses")} className="h-10 w-48" />
        </Field>
      )}
      {extra && <div className="ms-auto">{extra}</div>}
    </div>
  );
}

export function AttendanceReport({ path = E.principal.reportAttendance }: { path?: string }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const [range, setRange] = useState(defaultRange);
  const [classId, setClassId] = useState("");
  const q = useApi<Rec>(path, { from: dateInputToISO(range.from), to: dateInputToISO(range.to), classId: classId || undefined });
  const d = q.data;
  const daily = (asList<Rec>(d?.daily).length ? asList<Rec>(d?.daily) : asList<Rec>(d?.trend)).map((r) => ({ label: String(r.date ?? "").slice(5, 10), value: pickNum(r, "rate", "attendancePercentage") }));
  const byClass = (asList<Rec>(d?.byClass).length ? asList<Rec>(d?.byClass) : asList<Rec>(d?.bySection)).map((c) => ({ ...c, rate: pickNum(c, "rate", "attendancePercentage") }) as Rec);
  const byStatus = Object.entries((d?.overall?.byStatus ?? {}) as Record<string, number>).map(([k, v], i) => ({ label: tx(`enums.attendance.${k}`), value: v, color: CHART_COLORS[i % 5] }));
  return (
    <div>
      <RangeBar {...range} onChange={setRange} classId={classId} onClass={setClassId} extra={<ExportMenu path={E.export.attendance} name="attendance" query={{ from: range.from, to: range.to, classId: classId || undefined }} />} />
      {q.initialLoading ? (
        <Spinner />
      ) : q.error && !d ? (
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      ) : (
        <div className="space-y-6">
          <StatGrid cols={3}>
            <StatCard label={t("school.reports.rate")} value={f.percent(pickNum(d, "overall.rate", "overall.attendancePercentage"))} icon={<CheckCircle2 />} />
            <StatCard tone="blue" label={tx("enums.attendance.PRESENT")} value={f.number(pickNum(d, "overall.present", "overall.byStatus.PRESENT"))} hint={`${t("common.total")}: ${f.number(pickNum(d, "overall.total", "overall.records"))}`} />
            <StatCard tone="rose" label={t("school.reports.notMarkedToday")} value={f.number(asList(d?.notMarkedToday).length)} icon={<AlertTriangle />} />
          </StatGrid>
          <div className="grid gap-6 lg:grid-cols-3">
            <Panel title={t("school.reports.daily")} className="lg:col-span-2">
              {daily.length ? <AreaChart data={daily} max={100} format={(n) => `${n}%`} label={t("school.reports.daily")} /> : <EmptyState compact />}
            </Panel>
            <Panel title={tx("nav.attendance")}>{byStatus.length ? <DonutChart data={byStatus} format={f.number} /> : <EmptyState compact />}</Panel>
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title={t("school.reports.byClass")}>
              {byClass.length === 0 ? (
                <EmptyState compact />
              ) : (
                <ul className="space-y-3">
                  {byClass.map((c, i) => (
                    <li key={`${c.classId}-${c.sectionId}-${i}`}>
                      <div className="mb-1 flex justify-between text-sm">
                        <span className="font-medium">{[c.className, c.sectionName].filter(Boolean).join(" – ")}</span>
                        <span className="ltr-nums">{f.percent(c.rate)}</span>
                      </div>
                      <ProgressBar value={pickNum(c, "rate")} tone={pickNum(c, "rate") < 75 ? "danger" : pickNum(c, "rate") < 90 ? "warning" : "success"} label={String(c.className)} />
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <div className="space-y-6">
              <Panel title={t("school.reports.mostAbsent")}>
                {asList<Rec>(d?.mostAbsent).length === 0 ? (
                  <EmptyState compact />
                ) : (
                  <ul className="divide-y">
                    {asList<Rec>(d?.mostAbsent).map((s) => (
                      <li key={String(s.studentId)} className="flex items-center gap-3 py-2">
                        <Avatar name={String(s.name ?? "")} size={32} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{String(s.name ?? "")}</p>
                          <p className="text-xs text-muted-foreground">{[s.className, s.sectionName].filter(Boolean).join(" – ")}</p>
                        </div>
                        <Badge tone="danger">
                          {f.number(s.absences)} {t("school.reports.absences")}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
              <Panel title={t("school.reports.notMarkedToday")}>
                {asList<Rec>(d?.notMarkedToday).length === 0 ? (
                  <p className="flex items-center gap-2 text-sm text-success">
                    <CheckCircle2 className="h-4 w-4" /> {t("school.reports.allMarked")}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {asList<Rec>(d?.notMarkedToday).map((s) => (
                      <Badge key={String(s.sectionId)} tone="warning">
                        {String(s.className)} – {String(s.sectionName)}
                      </Badge>
                    ))}
                  </div>
                )}
              </Panel>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function AcademicReport({ path = E.principal.reportAcademic, withTerm = true }: { path?: string; withTerm?: boolean }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const [term, setTerm] = useState("");
  const [classId, setClassId] = useState("");
  const { classOptions } = useClasses();
  const q = useApi<Rec>(path, { term: term || undefined, classId: classId || undefined });
  const d = q.data;
  const r = (d?.results ??
    (d ? { ...(d.overall as Rec), total: pickNum(d, "overall.marksEntered"), gradeDistribution: d.gradeDistribution, bySubject: d.bySubject, byClass: d.byClass, topStudents: d.topStudents } : {})) as Rec;
  const grades = asList<Rec>(r.gradeDistribution).map((g, i) => ({ label: String(g.grade), value: pickNum(g, "count"), color: CHART_COLORS[i % 5] }));
  const subjects = (asList<Rec>(r.bySubject).length ? asList<Rec>(r.bySubject) : asList<Rec>(d?.marks?.bySubject)).map((s) => ({ label: String(s.subjectName ?? s.subject?.name ?? ""), value: pickNum(s, "averagePercentage") }));
  const classes = (asList<Rec>(r.byClass).length ? asList<Rec>(r.byClass) : asList<Rec>(d?.marks?.byClass)).map((s) => ({ label: String(s.className ?? ""), value: pickNum(s, "averagePercentage") }));
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        {withTerm && <Field label={t("school.reports.term")}>
          <Select value={term} onChange={(e) => setTerm(e.target.value)} options={["FIRST", "SECOND", "THIRD", "FINAL"].map((x) => ({ value: x, label: tx(`classroom.terms.${x}`) }))} placeholder={t("school.reports.allTerms")} className="h-10 w-44" />
        </Field>}
        <Field label={t("common.class")}>
          <Select value={classId} onChange={(e) => setClassId(e.target.value)} options={classOptions} placeholder={t("school.people.allClasses")} className="h-10 w-48" />
        </Field>
        {d?.academicYear && <Badge tone="outline" className="mb-2">{String(d.academicYear)}</Badge>}
      </div>
      {q.initialLoading ? (
        <Spinner />
      ) : q.error && !d ? (
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      ) : (
        <div className="space-y-6">
          <StatGrid cols={3}>
            <StatCard label={t("school.reports.average")} value={f.percent(pickNum(r, "averagePercentage"))} icon={<Trophy />} />
            <StatCard tone="blue" label={t("school.reports.passRate")} value={f.percent(pickNum(r, "passRate"))} />
            <StatCard tone="violet" label={t("school.reports.resultsCount")} value={f.number(pickNum(r, "total"))} />
          </StatGrid>
          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title={t("school.reports.bySubject")}>{subjects.length ? <BarChart data={subjects} max={100} format={(n) => `${n}%`} /> : <EmptyState compact />}</Panel>
            <Panel title={t("school.reports.byClass")}>{classes.length ? <BarChart data={classes.map((c) => ({ ...c, color: CHART_COLORS[1] }))} max={100} format={(n) => `${n}%`} /> : <EmptyState compact />}</Panel>
          </div>
          <div className="grid gap-6 lg:grid-cols-3">
            <Panel title={t("school.reports.gradeDistribution")}>{grades.length ? <DonutChart data={grades} format={f.number} /> : <EmptyState compact />}</Panel>
            <Panel title={t("school.reports.topStudents")} className="lg:col-span-2">
              {asList<Rec>(r.topStudents).length === 0 ? (
                <EmptyState compact />
              ) : (
                <ol className="divide-y">
                  {asList<Rec>(r.topStudents).map((s, i) => (
                    <li key={`${s.studentId}-${i}`} className="flex items-center gap-3 py-2.5">
                      <span className="w-6 text-center font-bold text-muted-foreground ltr-nums">{i + 1}</span>
                      <Avatar name={String(s.name ?? s.fullName)} size={34} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{String(s.name ?? s.fullName)}</p>
                        <p className="text-xs text-muted-foreground">{[s.className, s.sectionName].filter(Boolean).join(" – ")}</p>
                      </div>
                      <Badge tone="success">{f.percent(s.percentage ?? s.averagePercentage)}</Badge>
                      {s.grade && <Badge tone="outline"><bdi dir="ltr">{String(s.grade)}</bdi></Badge>}
                    </li>
                  ))}
                </ol>
              )}
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}

export function FeeDefaulters({
  path = E.principal.feeDefaulters,
  remind: remindFn,
}: {
  path?: string;
  /** Custom reminder sender (administration); defaults to the principal endpoint. */
  remind?: (studentIds: string[] | undefined, classId: string | undefined, message: string, sms: boolean) => Promise<unknown>;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const [classId, setClassId] = useState("");
  const [page, setPage] = useState(1);
  const [remind, setRemind] = useState<{ studentIds?: string[] } | null>(null);
  const { classOptions } = useClasses();
  const q = useApi<unknown>(path, { page, limit: 25, classId: classId || undefined });
  const rows = asList<Rec>(q.data, "defaulters");
  // Totals come either in the data (older shape) or in meta { defaulters, totalOutstanding }.
  const raw = { ...((q.meta ?? {}) as unknown as Rec), ...(Array.isArray(q.data) ? {} : ((q.data ?? {}) as Rec)) } as Rec;
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Field label={t("common.class")}>
          <Select value={classId} onChange={(e) => { setClassId(e.target.value); setPage(1); }} options={classOptions} placeholder={t("school.people.allClasses")} className="h-10 w-48" />
        </Field>
        <Button className="mb-0.5 ms-auto" onClick={() => setRemind({})} disabled={rows.length === 0}>
          <BellRing /> {t("school.reports.remindAll")}
        </Button>
      </div>
      {(raw.summary || raw.totalOutstanding != null) && (
        <div className="mb-4">
          <StatGrid cols={2}>
            <StatCard tone="rose" label={t("school.reports.totalOutstanding")} value={f.money(pickNum(raw, "summary.totalOutstanding", "totalOutstanding"))} />
            <StatCard tone="amber" label={t("school.reports.fees")} value={f.number(pickNum(raw, "summary.defaulters", "defaulters", "total"))} />
          </StatGrid>
        </div>
      )}
      <DataTable
        rows={q.data ? rows : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.studentId ?? r.id)}
        empty={<EmptyState icon={<CheckCircle2 className="h-7 w-7" />} />}
        columns={[
          {
            key: "name",
            header: t("common.student"),
            primary: true,
            cell: (r) => (
              <div>
                <p className="font-medium">{String(r.name ?? fullName(r.student as Rec))}</p>
                <p className="font-mono text-xs text-muted-foreground ltr-nums">{String(r.uniqueId ?? "")}</p>
              </div>
            ),
          },
          { key: "class", header: t("common.class"), cell: (r) => [pickStr(r, "class.name"), pickStr(r, "section.name")].filter(Boolean).join(" – ") },
          { key: "due", header: t("school.reports.totalOutstanding"), cell: (r) => <span className="font-semibold text-destructive">{f.money(r.outstanding ?? r.amountDue)}</span>, align: "end" },
          { key: "late", header: t("common.dueDate"), cell: (r) => <Badge tone="warning">{t("school.reports.daysOverdue", { n: pickNum(r, "daysOverdue") })}</Badge> },
          {
            key: "parent",
            header: t("common.parent"),
            mobileHidden: true,
            cell: (r) => {
              const p = asList<Rec>(r.parents)[0];
              return p ? (
                <span className="text-sm">
                  {String(p.name ?? fullName(p))} <span className="text-xs text-muted-foreground ltr-nums">{String(p.phone ?? "")}</span>
                </span>
              ) : (
                "—"
              );
            },
          },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => (
              <div className="flex justify-end gap-1">
                <Button size="sm" variant="outline" onClick={() => setRemind({ studentIds: [String(r.studentId)] })}>
                  <BellRing /> {t("school.reports.remind")}
                </Button>
                {asList<Rec>(r.parents)[0] && (
                  <Button asChild size="icon-sm" variant="ghost" aria-label={t("school.people.message")}>
                    <Link href={`/messages?with=${encodeURIComponent(String(asList<Rec>(r.parents)[0]!.id ?? asList<Rec>(r.parents)[0]!.userId))}`}>
                      <MessageCircle />
                    </Link>
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />
      {remind && (
        <RemindModal
          onClose={() => setRemind(null)}
          send={(message, sms) =>
            remindFn
              ? remindFn(remind.studentIds, classId || undefined, message, sms)
              : api.post(E.principal.remindDefaulters, { ...remind, ...(classId && !remind.studentIds ? { classId } : {}), ...(message ? { message } : {}), channels: sms ? ["IN_APP", "PUSH", "SMS"] : ["IN_APP", "PUSH"] })
          }
          onDone={() => {
            toast.success(t("school.reports.reminded"));
            setRemind(null);
          }}
        />
      )}
    </div>
  );
}

function RemindModal({ onClose, send, onDone }: { onClose: () => void; send: (msg: string, sms: boolean) => Promise<unknown>; onDone: () => void }) {
  const { t } = useI18n();
  const [msg, setMsg] = useState("");
  const [sms, setSms] = useState(false);
  const m = useMutation(() => send(msg.trim(), sms), { onSuccess: onDone });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("school.reports.remind")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} onClick={() => void m.run()}>
            <BellRing /> {t("common.send")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={m.error?.message} />
        <Field label={t("school.reports.remindMessage")}>
          <Textarea rows={3} value={msg} onChange={(e) => setMsg(e.target.value)} />
        </Field>
        <label className="flex items-center gap-3 text-sm font-medium">
          <Checkbox checked={sms} onChange={(e) => setSms(e.target.checked)} /> {t("school.reports.viaSms")}
        </label>
      </div>
    </Modal>
  );
}

export function TeacherActivity({ path = E.principal.teacherActivity }: { path?: string }) {
  const { t } = useI18n();
  const f = useFormat();
  const [range, setRange] = useState(defaultRange);
  const q = useApi<unknown>(path, { from: dateInputToISO(range.from), to: dateInputToISO(range.to) });
  const rows = asList<Rec>(q.data, "teachers").map((r) => {
    const n = (...k: string[]) => pickNum(r, ...k);
    const score =
      r.activityScore != null
        ? n("activityScore")
        : Math.round((n("attendanceSessionsMarked") + n("homeworkPosted") * 2 + n("submissionsGraded") / 5 + n("questionsAnswered") * 2 + n("reportsSent") * 3) * 10) / 10;
    return {
      ...r,
      name: r.name ?? r.fullName,
      activityScore: score,
      attendanceMarked: n("attendanceMarked", "attendanceSessionsMarked"),
      reportsPending: n("reportsPending", "reportRequestsPending"),
      inactiveDays: r.inactiveDays ?? r.daysSinceLastLogin ?? null,
    } as Rec;
  });
  const maxScore = Math.max(1, ...rows.map((r) => pickNum(r, "activityScore")));
  return (
    <div>
      <RangeBar {...range} onChange={setRange} />
      <DataTable
        rows={q.data ? rows : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        rowKey={(r) => String(r.teacherId ?? r.id)}
        columns={[
          {
            key: "name",
            header: t("common.teacher"),
            primary: true,
            cell: (r) => (
              <div className="flex items-center gap-3">
                <Avatar name={String(r.name ?? fullName(r))} src={r.avatar as string | undefined} size={34} />
                <div className="min-w-0">
                  <p className="truncate font-medium">{String(r.name ?? fullName(r))}</p>
                  <p className="text-xs text-muted-foreground">
                    {r.inactiveDays != null && pickNum(r, "inactiveDays") > 7 ? (
                      <span className="text-destructive">{t("school.reports.inactiveDays", { n: pickNum(r, "inactiveDays") })}</span>
                    ) : r.lastLoginAt ? (
                      f.relative(r.lastLoginAt)
                    ) : (
                      t("platform.users.never")
                    )}
                  </p>
                </div>
              </div>
            ),
          },
          {
            key: "score",
            header: t("school.reports.activityScore"),
            cell: (r) => (
              <div className="flex min-w-[120px] items-center gap-2">
                <ProgressBar value={pickNum(r, "activityScore")} max={maxScore} tone={pickNum(r, "activityScore") < maxScore * 0.25 ? "danger" : "primary"} />
                <span className="w-10 text-xs ltr-nums">{f.number(pickNum(r, "activityScore"))}</span>
              </div>
            ),
          },
          { key: "att", header: t("school.reports.attendanceMarked"), cell: (r) => f.number(pickNum(r, "attendanceMarked")), align: "end" },
          { key: "hw", header: t("school.reports.homeworkPosted"), cell: (r) => f.number(pickNum(r, "homeworkPosted")), align: "end" },
          { key: "gr", header: t("school.reports.graded"), cell: (r) => f.number(pickNum(r, "submissionsGraded")), align: "end", mobileHidden: true },
          { key: "qa", header: t("school.reports.answered"), cell: (r) => f.number(pickNum(r, "questionsAnswered")), align: "end", mobileHidden: true },
          {
            key: "rep",
            header: t("school.reports.reportsPending"),
            cell: (r) => (pickNum(r, "reportsPending") > 0 ? <Badge tone="warning">{f.number(pickNum(r, "reportsPending"))}</Badge> : <span className="text-muted-foreground">0</span>),
            align: "end",
          },
        ]}
      />
    </div>
  );
}

export function ReportRequestsOverview() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const q = useApi<unknown>(E.principal.reportRequests, { page, limit: 25, status: status || undefined });
  return (
    <div>
      <div className="mb-5 w-56">
        <Select aria-label={t("common.status")} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} options={["PENDING", "COMPLETED", "REJECTED"].map((s) => ({ value: s, label: tx(`enums.report.${s}`) }))} placeholder={t("platform.schools.allStatuses")} className="h-10" />
      </div>
      <DataTable
        rows={q.data ? asList<Rec>(q.data, "requests") : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.id)}
        columns={[
          { key: "student", header: t("common.student"), primary: true, cell: (r) => `${fullName(r.student as Rec)} · ${pickStr(r, "student.className")}` },
          { key: "type", header: t("common.type"), cell: (r) => tx(`enums.reportType.${r.reportType}`) },
          { key: "parent", header: t("school.reports.requestedBy"), cell: (r) => fullName(r.parent as Rec) },
          { key: "teacher", header: t("common.teacher"), cell: (r) => fullName(r.teacher as Rec) },
          {
            key: "status",
            header: t("common.status"),
            cell: (r) => (
              <div className="flex flex-wrap items-center gap-1">
                <Badge tone={toneFor(String(r.status))}>{tx(`enums.report.${r.status}`)}</Badge>
                {r.waitingDays != null && pickNum(r, "waitingDays") > 2 && <span className="text-xs text-destructive">{t("school.reports.waiting", { n: pickNum(r, "waitingDays") })}</span>}
              </div>
            ),
          },
          { key: "date", header: t("common.date"), cell: (r) => f.date(r.requestedAt), mobileHidden: true },
        ]}
      />
    </div>
  );
}

