"use client";

/** Report panels used by the principal (and administration where the API shape matches). */
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, BellRing, CheckCircle2, FileText, HandCoins, MessageCircle, PenLine, Phone, Trophy, UserCheck } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { ExportMenu } from "@/components/feature/admin/PeopleImportExport";
import { MenuItem, RowMenu } from "@/components/feature/school/RowMenu";
import { useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn, dateInputToISO, isoToDateInput } from "@/lib/utils";
import { AreaChart, BarChart, ChartEmpty, DonutChart, ProgressBar, statusColor } from "@/components/charts/charts";
import { TodayAttendanceBody } from "@/components/feature/school/SchoolToday";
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
import { shown } from "@/lib/i18n/names";
import { DateField } from "@/components/ui/date-field";

function rangeOf(days: number) {
  const to = new Date();
  const from = new Date(Date.now() - (days - 1) * 86400000);
  return { from: isoToDateInput(from.toISOString()), to: isoToDateInput(to.toISOString()) };
}
const defaultRange = () => rangeOf(30);
const QUICK = [7, 30, 90] as const;

/** Period chooser: three one-tap ranges; exact dates and other filters sit beside them. */
function RangeBar({ from, to, onChange, classId, onClass, extra }: { from: string; to: string; onChange: (r: { from: string; to: string }) => void; classId?: string; onClass?: (c: string) => void; extra?: ReactNode }) {
  const { t } = useI18n();
  const { classOptions } = useClasses();
  const active = QUICK.find((d) => {
    const r = rangeOf(d);
    return r.from === from && r.to === to;
  });
  return (
    <div className="mb-5 flex flex-wrap items-end gap-x-3 gap-y-3 no-print">
      <div role="group" aria-label={t("school.reports.period")} className="flex gap-1.5">
        {QUICK.map((d) => (
          <button
            key={d}
            type="button"
            aria-pressed={active === d}
            onClick={() => onChange(rangeOf(d))}
            className={cn("min-h-10 rounded-full border px-3.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11", active === d ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/40 hover:bg-primary/[.05]")}
          >
            {t("school.reports.lastDays", { n: d })}
          </button>
        ))}
      </div>
      <Field label={t("school.reports.from")}>
        <DateField value={from} onChange={(e) => onChange({ from: e.target.value, to })} className="h-10" wrapClassName="w-[10.5rem]" />
      </Field>
      <Field label={t("school.reports.to")}>
        <DateField value={to} onChange={(e) => onChange({ from, to: e.target.value })} className="h-10" wrapClassName="w-[10.5rem]" />
      </Field>
      {onClass && (
        <Field label={t("common.class")}>
          <Select value={classId ?? ""} onChange={(e) => onClass(e.target.value)} options={classOptions} placeholder={t("school.people.allClasses")} className="h-10 w-44" />
        </Field>
      )}
      {extra && <div className="ms-auto">{extra}</div>}
    </div>
  );
}

/** The one sentence a report opens with. */
function Headline({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <section className="surface p-5 sm:p-6" data-testid="report-headline">
      <p className="font-display text-lg font-semibold leading-snug sm:text-xl">{children}</p>
      {sub && <p className="mt-1.5 text-sm text-muted-foreground">{sub}</p>}
    </section>
  );
}

export function AttendanceReport({ path = E.principal.reportAttendance }: { path?: string }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const [range, setRange] = useState(defaultRange);
  const [classId, setClassId] = useState("");
  const q = useApi<Rec>(path, { from: dateInputToISO(range.from), to: dateInputToISO(range.to), classId: classId || undefined });
  const d = q.data;
  const daily = (asList<Rec>(d?.daily).length ? asList<Rec>(d?.daily) : asList<Rec>(d?.trend)).map((r) => ({ label: f.dayMonth(String(r.date ?? "")), value: pickNum(r, "rate", "attendancePercentage") }));
  const byClass = (asList<Rec>(d?.byClass).length ? asList<Rec>(d?.byClass) : asList<Rec>(d?.bySection))
    .map((c) => ({ ...c, rate: pickNum(c, "rate", "attendancePercentage") }) as Rec)
    .sort((a, b) => pickNum(a, "rate") - pickNum(b, "rate"));
  const byStatus = Object.entries((d?.overall?.byStatus ?? {}) as Record<string, number>).map(([k, v]) => ({ label: tx(`enums.attendance.${k}`), value: v, color: statusColor(k) }));
  const total = pickNum(d, "overall.total", "overall.records");
  const rate = pickNum(d, "overall.rate", "overall.attendancePercentage");
  const absent = pickNum(d, "overall.byStatus.ABSENT");
  const low = byClass[0];
  const lowName = low ? shown.clsSec(low.className, low.sectionName) : "";
  const mostAbsent = asList<Rec>(d?.mostAbsent);
  return (
    <div className="space-y-6">
      <section className="surface p-4 sm:p-5" aria-labelledby="att-today">
        <h2 id="att-today" className="mb-3 text-[17px] font-semibold">
          {t("dash.today")}
        </h2>
        <TodayAttendanceBody wide />
      </section>
      <div>
        <RangeBar {...range} onChange={setRange} classId={classId} onClass={setClassId} extra={<ExportMenu path={E.export.attendance} name="attendance" query={{ from: range.from, to: range.to, classId: classId || undefined }} />} />
        {q.initialLoading ? (
          <Spinner />
        ) : q.error && !d ? (
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        ) : total === 0 ? (
          <div className="surface">
            <EmptyState title={t("school.reports.noAttendance")} description={t("school.reports.noAttendanceHint")} />
          </div>
        ) : (
          <div className="space-y-6">
            <Headline sub={low && byClass.length > 1 ? t("school.reports.attLowest", { name: lowName, rate: f.percent(pickNum(low, "rate")) }) : undefined}>{t("school.reports.attHeadline", { rate: f.percent(rate), absent: f.number(absent) })}</Headline>
            <StatGrid cols={3}>
              <StatCard area="leaf" label={t("school.reports.rate")} value={f.percent(rate)} icon={<CheckCircle2 />} />
              <StatCard area="leaf" label={tx("enums.attendance.PRESENT")} value={f.number(pickNum(d, "overall.present", "overall.byStatus.PRESENT"))} hint={`${t("common.total")}: ${f.number(total)}`} icon={<UserCheck />} />
              <StatCard area="rose" label={tx("enums.attendance.ABSENT")} value={f.number(absent)} icon={<AlertTriangle />} />
            </StatGrid>
            <div className="grid gap-6 lg:grid-cols-3">
              <Panel title={t("school.reports.daily")} className="lg:col-span-2">
                {daily.length ? <AreaChart data={daily} max={100} format={(n) => `${n}%`} label={t("school.reports.daily")} /> : <ChartEmpty />}
              </Panel>
              <Panel title={t("school.reports.howMarked")}>{byStatus.length ? <DonutChart data={byStatus} format={f.number} /> : <ChartEmpty />}</Panel>
            </div>
            <div className={cn("grid gap-6", mostAbsent.length > 0 && "lg:grid-cols-2")}>
              {byClass.length > 0 && (
                <Panel title={t("school.reports.byClass")} description={t("school.reports.lowestFirst")}>
                  <ul className="space-y-3.5">
                    {byClass.map((c, i) => (
                      <li key={`${c.classId}-${c.sectionId}-${i}`}>
                        <div className="mb-1.5 flex justify-between text-sm">
                          <span className="font-medium">{shown.clsSec(c.className, c.sectionName)}</span>
                          <span className="font-semibold ltr-nums">{f.percent(c.rate)}</span>
                        </div>
                        <ProgressBar value={pickNum(c, "rate")} tone={pickNum(c, "rate") < 75 ? "danger" : pickNum(c, "rate") < 90 ? "warning" : "success"} label={shown.cls(c.className)} />
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
              {mostAbsent.length > 0 && (
                <Panel title={t("school.reports.mostAbsent")}>
                  <ul className="divide-y">
                    {mostAbsent.slice(0, 8).map((s) => (
                      <li key={String(s.studentId)} className="flex items-center gap-3 py-2.5">
                        <Avatar name={String(s.name ?? "")} size={34} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{String(s.name ?? "")}</p>
                          <p className="text-xs text-muted-foreground">{[s.className, s.sectionName].filter(Boolean).join(" – ")}</p>
                        </div>
                        <Badge tone={pickNum(s, "absences") >= 3 ? "danger" : "warning"}>{t("school.reports.absentDays", { n: pickNum(s, "absences") })}</Badge>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const TERMS = ["FIRST", "SECOND", "THIRD", "FINAL"];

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
  const grades = asList<Rec>(r.gradeDistribution).map((g) => ({ label: String(g.grade), value: pickNum(g, "count") }));
  const subjects = (asList<Rec>(r.bySubject).length ? asList<Rec>(r.bySubject) : asList<Rec>(d?.marks?.bySubject)).map((s) => ({ label: shown.subject(s.subjectName ?? s.subject?.name ?? ""), value: pickNum(s, "averagePercentage") }));
  const classes = (asList<Rec>(r.byClass).length ? asList<Rec>(r.byClass) : asList<Rec>(d?.marks?.byClass)).map((s) => ({ label: shown.cls(s.className ?? ""), value: pickNum(s, "averagePercentage") }));
  const ranked = [...subjects].sort((a, b) => b.value - a.value);
  const best = ranked[0];
  const weak = ranked.length > 1 ? ranked[ranked.length - 1] : undefined;
  const count = pickNum(r, "total");
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        {withTerm && (
          <div>
            <p className="mb-1.5 text-sm font-medium">{t("school.reports.term")}</p>
            <div role="group" aria-label={t("school.reports.term")} className="flex flex-wrap gap-1.5">
              {["", ...TERMS].map((x) => (
                <button
                  key={x || "all"}
                  type="button"
                  aria-pressed={term === x}
                  onClick={() => setTerm(x)}
                  className={cn("min-h-10 rounded-full border px-3.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11", term === x ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/40 hover:bg-primary/[.05]")}
                >
                  {x ? tx(`classroom.terms.${x}`) : t("school.reports.allTerms")}
                </button>
              ))}
            </div>
          </div>
        )}
        <Field label={t("common.class")}>
          <Select value={classId} onChange={(e) => setClassId(e.target.value)} options={classOptions} placeholder={t("school.people.allClasses")} className="h-10 w-48" />
        </Field>
        {d?.academicYear && <Badge tone="outline" className="mb-2"><bdi dir="ltr">{String(d.academicYear)}</bdi></Badge>}
      </div>
      {q.initialLoading ? (
        <Spinner />
      ) : q.error && !d ? (
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      ) : count === 0 && subjects.length === 0 ? (
        <div className="surface">
          <EmptyState title={t("school.reports.noResults")} description={t("school.reports.noResultsHint")} />
        </div>
      ) : (
        <div className="space-y-6">
          <Headline sub={best && weak ? t("school.reports.acadBestWeak", { best: best.label, bestRate: f.percent(best.value), weak: weak.label, weakRate: f.percent(weak.value) }) : undefined}>
            {t("school.reports.acadHeadline", { avg: f.percent(pickNum(r, "averagePercentage")), pass: f.percent(pickNum(r, "passRate")) })}
          </Headline>
          <StatGrid cols={3}>
            <StatCard area="violet" label={t("school.reports.average")} value={f.percent(pickNum(r, "averagePercentage"))} icon={<Trophy />} />
            <StatCard area="violet" label={t("school.reports.passRate")} value={f.percent(pickNum(r, "passRate"))} icon={<CheckCircle2 />} />
            <StatCard area="violet" label={t("school.reports.resultsCount")} value={f.number(count)} icon={<FileText />} />
          </StatGrid>
          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title={t("school.reports.bySubject")}>{subjects.length ? <BarChart data={subjects} max={100} format={(n) => `${n}%`} area="violet" label={t("school.reports.bySubject")} /> : <ChartEmpty />}</Panel>
            <Panel title={t("school.reports.byClass")}>{classes.length ? <BarChart data={classes} max={100} format={(n) => `${n}%`} area="violet" label={t("school.reports.byClass")} /> : <ChartEmpty />}</Panel>
          </div>
          <div className="grid gap-6 lg:grid-cols-3">
            <Panel title={t("school.reports.gradeDistribution")}>{grades.length ? <DonutChart data={grades} format={f.number} area="violet" /> : <ChartEmpty />}</Panel>
            {asList<Rec>(r.topStudents).length > 0 && (
              <Panel title={t("school.reports.topStudents")} className="lg:col-span-2">
                <ol className="divide-y">
                  {asList<Rec>(r.topStudents).map((s, i) => (
                    <li key={`${s.studentId}-${i}`} className="flex items-center gap-3 py-2.5">
                      <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold ltr-nums", i < 3 ? "bg-[hsl(var(--marigold)/0.22)] text-foreground" : "text-muted-foreground")}>{i + 1}</span>
                      <Avatar name={String(s.name ?? s.fullName)} size={34} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{String(s.name ?? s.fullName)}</p>
                        <p className="text-xs text-muted-foreground">{[s.className, s.sectionName].filter(Boolean).join(" – ")}</p>
                      </div>
                      <span className="font-display font-semibold ltr-nums">{f.percent(s.percentage ?? s.averagePercentage)}</span>
                      {s.grade && <Badge tone="outline"><bdi dir="ltr">{String(s.grade)}</bdi></Badge>}
                    </li>
                  ))}
                </ol>
              </Panel>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function FeeDefaulters({
  path = E.principal.feeDefaulters,
  remind: remindFn,
  collectHref,
}: {
  path?: string;
  /** Custom reminder sender (administration); defaults to the principal endpoint. */
  remind?: (studentIds: string[] | undefined, classId: string | undefined, message: string, sms: boolean) => Promise<unknown>;
  /** Where "Collect" on a row goes (the fees page passes its Collect tab). Left out: no such button. */
  collectHref?: (uniqueId: string) => string;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const router = useRouter();
  const [classId, setClassId] = useState("");
  const [page, setPage] = useState(1);
  const [remind, setRemind] = useState<{ studentIds?: string[] } | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [sent, setSent] = useState<Record<string, boolean>>({});
  const { classOptions } = useClasses();
  const q = useApi<unknown>(path, { page, limit: 25, classId: classId || undefined });
  const rows = asList<Rec>(q.data, "defaulters");
  // Totals come either in the data (older shape) or in meta { defaulters, totalOutstanding }.
  const raw = { ...((q.meta ?? {}) as unknown as Rec), ...(Array.isArray(q.data) ? {} : ((q.data ?? {}) as Rec)) } as Rec;
  const count = pickNum(raw, "summary.defaulters", "defaulters", "total");
  const owed = pickNum(raw, "summary.totalOutstanding", "totalOutstanding");
  const send = (studentIds: string[] | undefined, message: string, sms: boolean) =>
    remindFn
      ? remindFn(studentIds, classId || undefined, message, sms)
      : api.post(E.principal.remindDefaulters, { ...(studentIds ? { studentIds } : {}), ...(classId && !studentIds ? { classId } : {}), ...(message ? { message } : {}), channels: sms ? ["IN_APP", "PUSH", "SMS"] : ["IN_APP", "PUSH"] });
  /** One tap: the standard reminder goes to this student's parents in the app. */
  const remindOne = async (r: Rec) => {
    const id = String(r.studentId);
    setSending(id);
    try {
      await send([id], "", false);
      setSent((p) => ({ ...p, [id]: true }));
      toast.success(t("school.reports.remindedOne", { name: String(r.name ?? fullName(r.student as Rec)) }));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSending(null);
    }
  };
  const parentOf = (r: Rec) => asList<Rec>(r.parents)[0];
  return (
    <div>
      {count > 0 && (
        <section className="surface mb-4 flex flex-wrap items-center gap-x-6 gap-y-3 p-4 sm:p-5" data-testid="defaulters-headline">
          <p className="min-w-0 flex-1 basis-64 font-display text-lg font-semibold leading-snug">{t("school.reports.owingHeadline", { n: count, amount: f.money(owed) })}</p>
          <Button onClick={() => setRemind({})} disabled={rows.length === 0}>
            <BellRing /> {t("school.reports.remindAll")}
          </Button>
        </section>
      )}
      <div className="mb-4 w-full sm:w-56">
        <Select aria-label={t("common.class")} value={classId} onChange={(e) => { setClassId(e.target.value); setPage(1); }} options={classOptions} placeholder={t("school.people.allClasses")} className="h-10" />
      </div>
      <DataTable
        rows={q.data ? rows : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.studentId ?? r.id)}
        empty={<EmptyState illustration="done" title={t("school.reports.nobodyOwes")} description={t("school.reports.nobodyOwesHint")} />}
        columns={[
          {
            key: "name",
            header: t("common.student"),
            primary: true,
            cell: (r) => (
              <div className="min-w-0">
                <p className="truncate font-medium">{String(r.name ?? fullName(r.student as Rec))}</p>
                <p className="truncate text-xs text-muted-foreground">
                  <bdi className="ltr-nums">{[pickStr(r, "class.name"), pickStr(r, "section.name")].filter(Boolean).join(" – ")}</bdi> · <bdi className="ltr-nums">{String(r.uniqueId ?? "")}</bdi>
                </p>
              </div>
            ),
          },
          { key: "due", header: t("school.reports.totalOutstanding"), trailing: true, cell: (r) => <span className="font-semibold text-destructive">{f.money(r.outstanding ?? r.amountDue)}</span>, align: "end" },
          { key: "late", header: t("school.reports.lateBy"), meta: true, cell: (r) => <Badge tone={pickNum(r, "daysOverdue") > 30 ? "danger" : "warning"}>{t("school.reports.daysOverdue", { n: pickNum(r, "daysOverdue") })}</Badge> },
          {
            key: "parent",
            header: t("common.parent"),
            meta: true,
            cell: (r) => {
              const p = parentOf(r);
              if (!p) return "—";
              const phone = String(p.phone ?? "");
              return (
                <span className="inline-flex flex-wrap items-center gap-x-2 text-sm">
                  {String(p.name ?? fullName(p))}
                  {phone && (
                    <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1 font-medium text-[hsl(var(--primary-ink))] underline-offset-2 hover:underline" aria-label={`${t("data.people.call")} ${phone}`}>
                      <Phone className="h-3.5 w-3.5" aria-hidden />
                      <bdi dir="ltr" className="whitespace-nowrap">{phone}</bdi>
                    </a>
                  )}
                </span>
              );
            },
          },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => {
              const id = String(r.studentId);
              const p = parentOf(r);
              return (
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  {sent[id] ? (
                    <span className="inline-flex min-h-9 items-center gap-1.5 px-2 text-[13px] font-semibold text-success" role="status">
                      <CheckCircle2 className="h-4 w-4" aria-hidden /> {t("school.reports.reminded")}
                    </span>
                  ) : (
                    <Button size="sm" variant="outline" loading={sending === id} onClick={() => void remindOne(r)}>
                      <BellRing /> {t("school.reports.remind")}
                    </Button>
                  )}
                  {collectHref && r.uniqueId ? (
                    <Button asChild size="sm">
                      <Link href={collectHref(String(r.uniqueId))}>
                        <HandCoins /> {t("school.fees.collectShort")}
                      </Link>
                    </Button>
                  ) : null}
                  <RowMenu words label={`${t("common.more")} — ${String(r.name ?? "")}`}>
                    <MenuItem icon={<PenLine />} onSelect={() => setRemind({ studentIds: [id] })}>
                      {t("school.reports.ownMessage")}
                    </MenuItem>
                    {p && (
                      <MenuItem icon={<MessageCircle />} onSelect={() => router.push(`/messages?with=${encodeURIComponent(String(p.id ?? p.userId))}`)}>
                        {t("school.people.message")} — {String(p.name ?? fullName(p))}
                      </MenuItem>
                    )}
                  </RowMenu>
                </div>
              );
            },
          },
        ]}
      />
      {remind && (
        <RemindModal
          all={!remind.studentIds}
          onClose={() => setRemind(null)}
          send={(message, sms) => send(remind.studentIds, message, sms)}
          onDone={() => {
            toast.success(t("school.reports.reminded"));
            if (remind.studentIds) setSent((p) => ({ ...p, ...Object.fromEntries(remind.studentIds!.map((x) => [x, true])) }));
            setRemind(null);
          }}
        />
      )}
    </div>
  );
}

function RemindModal({ onClose, send, onDone, all }: { onClose: () => void; send: (msg: string, sms: boolean) => Promise<unknown>; onDone: () => void; all?: boolean }) {
  const { t } = useI18n();
  const [msg, setMsg] = useState("");
  const [sms, setSms] = useState(false);
  const m = useMutation(() => send(msg.trim(), sms), { onSuccess: onDone });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={all ? t("school.reports.remindAll") : t("school.reports.remind")}
      description={all ? t("school.reports.remindAllHint") : undefined}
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
        <Field label={t("school.reports.remindMessage")} optional hint={t("school.reports.remindMessageHint")}>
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
  const quiet = rows.filter((r) => !r.lastLoginAt || pickNum(r, "inactiveDays") > 7);
  const top = [...rows].sort((a, b) => pickNum(b, "activityScore") - pickNum(a, "activityScore"))[0];
  return (
    <div>
      <RangeBar {...range} onChange={setRange} />
      {!!q.data && rows.length > 0 && (
        <div className="mb-4">
          <Headline sub={top && pickNum(top, "activityScore") > 0 ? t("school.reports.actTop", { name: String(top.name ?? fullName(top)) }) : undefined}>
            {quiet.length ? t("school.reports.actHeadlineQuiet", { n: quiet.length, total: rows.length }) : t("school.reports.actHeadlineAll", { total: rows.length })}
          </Headline>
        </div>
      )}
      <DataTable
        empty={<EmptyState title={t("school.reports.noTeachers")} />}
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
                      t("school.reports.lastOpened", { when: f.relative(r.lastLoginAt) })
                    ) : (
                      <span className="text-destructive">{t("school.reports.neverOpened")}</span>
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
          // On a phone these two sit in one quiet line, so each number keeps its word.
          { key: "att", header: t("school.reports.attendanceMarked"), meta: true, cell: (r) => <><span className="md:hidden">{t("school.reports.attendanceMarked")}: </span>{f.number(pickNum(r, "attendanceMarked"))}</>, align: "end" },
          { key: "hw", header: t("school.reports.homeworkPosted"), meta: true, cell: (r) => <><span className="md:hidden">{t("school.reports.homeworkPosted")}: </span>{f.number(pickNum(r, "homeworkPosted"))}</>, align: "end" },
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
      <div role="group" aria-label={t("common.status")} className="mb-5 flex flex-wrap gap-1.5">
        {["", "PENDING", "COMPLETED", "REJECTED"].map((s) => (
          <button
            key={s || "all"}
            type="button"
            aria-pressed={status === s}
            onClick={() => { setStatus(s); setPage(1); }}
            className={cn("min-h-10 rounded-full border px-3.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11", status === s ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/40 hover:bg-primary/[.05]")}
          >
            {s ? tx(`enums.report.${s}`) : t("common.all")}
          </button>
        ))}
      </div>
      <DataTable
        empty={<EmptyState illustration="done" title={t("school.reports.noRequests")} description={t("school.reports.noRequestsHint")} />}
        rows={q.data ? asList<Rec>(q.data, "requests") : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.id)}
        columns={[
          { key: "student", header: t("common.student"), primary: true, cell: (r) => `${fullName(r.student as Rec)} · ${shown.clsSec(pickStr(r, "student.className"), pickStr(r, "student.sectionName"))}` },
          { key: "type", header: t("common.type"), meta: true, cell: (r) => tx(`enums.reportType.${r.reportType}`) },
          { key: "parent", header: t("school.reports.requestedBy"), cell: (r) => fullName(r.parent as Rec) },
          { key: "teacher", header: t("common.teacher"), meta: true, cell: (r) => fullName(r.teacher as Rec) },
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

