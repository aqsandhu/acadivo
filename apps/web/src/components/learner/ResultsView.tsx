"use client";
/** Published results (with result card PDF) and test marks for one student. */
import { useState } from "react";
import { Download, Medal, Printer, Trophy } from "lucide-react";
import { downloadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, num, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { ltrIsolate, useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { AreaChart, ProgressRing } from "@/components/charts/charts";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toaster";
import { shown } from "@/lib/i18n/names";

/** A kind sentence for a percentage: praise at the top, a next step lower down, never blame. */
export function cheerKey(pct: number, status?: unknown) {
  // A failed result never gets "Good work": name the next step instead, kindly.
  if (String(status ?? "").toUpperCase() === "FAIL" && pct >= 40) return "family.res.cheerFail";
  return pct >= 80 ? "family.res.cheerTop" : pct >= 60 ? "family.res.cheerGood" : pct >= 40 ? "family.res.cheerOk" : "family.res.cheerLow";
}

/** One subject on one line: name, marks, grade, and a bar that shows how far it went. */
export function SubjectBar({ name, got, total, grade, sub }: { name: string; got: unknown; total: unknown; grade?: unknown; sub?: string }) {
  const { t, tx } = useI18n();
  // Absent in the paper: say so. "0 / 100, needs practice, ABS" tells the family nothing.
  const absent = grade === "ABS";
  const has = got != null && total != null && num(total) > 0;
  const pct = has ? Math.max(0, Math.min(100, (num(got) / num(total)) * 100)) : 0;
  // Under 40% is "needs practice": a warm amber, not an alarming red.
  const low = has && pct < 40;
  return (
    <li data-testid="subject-bar">
      <div className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 truncate font-medium" dir="auto">
          {name}
        </span>
        {low && <span className="shrink-0 text-xs font-medium text-[hsl(var(--warning-ink))]">{absent ? tx("enums.attendance.ABSENT") : t("family.res.practice")}</span>}
        <span className="font-display shrink-0 text-sm font-semibold ltr-nums">
          {`${got ?? "—"} / ${total ?? "—"}`}
        </span>
        {grade && !absent ? (
          <span className={cn("inline-flex min-w-8 shrink-0 justify-center rounded-full px-2 py-0.5 text-xs font-semibold", low ? "bg-warning/15 text-[hsl(var(--warning-ink))]" : "bg-area-violet/[.12] text-area-violet")}>
            <bdi dir="ltr">{String(grade)}</bdi>
          </span>
        ) : null}
      </div>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
      <div role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={name} className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full transition-[width] duration-700 ease-out motion-reduce:transition-none", low ? "bg-warning" : "bg-area-violet")} style={{ width: `${pct}%` }} />
      </div>
    </li>
  );
}

export function ResultsView({ resultsPath, resultPath, marksPath }: { resultsPath: string; resultPath: (id: string) => string; marksPath: string }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const results = useApi<unknown>(resultsPath);
  const list = asList<Rec>(results.data);
  const [page, setPage] = useState(1);
  const marks = useApi<unknown>(marksPath, { page, limit: 10 });
  const markRows = asList<Rec>(marks.data);
  const [picked, setPicked] = useState<string | null>(null);
  const open = list.find((r) => String(r.id) === picked) ?? list[0];
  const termLabel = (r: Rec) => `${r.term ? tx(`classroom.terms.${r.term}`) : ""} ${ltrIsolate(r.academicYear)}`.trim();
  const trend = [...list].reverse().map((r) => ({ label: termLabel(r), value: pickNum(r, "percentage") }));

  const nothingAtAll = !!results.data && !!marks.data && list.length === 0 && markRows.length === 0 && page === 1;

  // Test marks under one heading per kind of test ("Mid-term"), newest first as the API sends them.
  const groups: { key: string; rows: Rec[] }[] = [];
  for (const m of markRows) {
    const key = String(m.examType ?? "");
    const g = groups.find((x) => x.key === key);
    if (g) g.rows.push(m);
    else groups.push({ key, rows: [m] });
  }

  return (
    <div className="space-y-6">
      {results.initialLoading ? (
        <div className="surface p-4">
          <ListSkeleton rows={3} />
        </div>
      ) : results.error && !results.data ? (
        <div className="surface">
          <ErrorState error={results.error} onRetry={() => void results.reload()} />
        </div>
      ) : list.length === 0 || !open ? (
        <div className="surface">
          <EmptyState icon={<Trophy className="h-7 w-7" />} title={t("family.results.noResults")} description={markRows.length > 0 ? t("family.res.noResultsHint") : nothingAtAll ? t("family.res.nothingYetHint") : undefined} />
        </div>
      ) : (
        <>
          {list.length > 1 && (
            <Tabs className="no-print" label={t("family.res.term")} value={String(open.id)} onChange={setPicked} items={list.map((r) => ({ value: String(r.id), label: termLabel(r) }))} />
          )}
          <ResultCard key={String(open.id)} summary={open} path={resultPath(String(open.id))} title={termLabel(open)} />
          {trend.length > 1 && (
            <Panel title={t("family.results.trend")} className="no-print">
              <AreaChart data={trend} max={100} format={(n) => f.percent(n)} label={t("family.results.trend")} />
            </Panel>
          )}
        </>
      )}

      {/* One calm "nothing yet" card for a new student, not two empty boxes on top of each other. */}
      {!nothingAtAll && <Panel title={t("family.results.marksTitle")} className="no-print" bodyClassName="p-0">
        {marks.initialLoading ? (
          <div className="p-5 pt-0">
            <ListSkeleton rows={4} />
          </div>
        ) : marks.error && !marks.data ? (
          <ErrorState error={marks.error} onRetry={() => void marks.reload()} />
        ) : markRows.length === 0 ? (
          <EmptyState compact title={t("family.results.noMarks")} description={t("family.res.noMarksHint")} className="pb-6" />
        ) : (
          <div className="space-y-5 px-5 pb-5" data-testid="test-marks">
            {groups.map((g) => (
              <section key={g.key}>
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
                  <span className="h-2 w-2 rounded-full bg-area-violet" aria-hidden />
                  {tx(`enums.examType.${g.key}`)}
                </h3>
                <ul className="grid gap-x-8 gap-y-3.5 md:grid-cols-2">
                  {g.rows.map((m) => (
                    <SubjectBar key={String(m.id)} name={shown.subject(pickStr(m, "subject.name"))} got={m.obtainedMarks} total={m.totalMarks} grade={m.grade} sub={f.date(m.exam?.startDate ?? m.createdAt)} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
        {marks.meta && marks.meta.totalPages > 1 && <Pagination page={marks.meta.page} totalPages={marks.meta.totalPages} total={marks.meta.total} onPage={setPage} />}
      </Panel>}
    </div>
  );
}

/** The result card of one term: the big number, a kind word, every subject, remarks, PDF and print. */
function ResultCard({ summary, path, title }: { summary: Rec; path: string; title: string }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const q = useApi<Rec>(path);
  const r = q.data ?? summary;
  const details = asList<Rec>(q.data?.resultDetails);
  const pct = pickNum(r, "percentage");
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      await downloadFile(E.result.cardPdf(String(summary.id)), `result-card-${String(summary.academicYear ?? "")}-${String(summary.term ?? "")}.pdf`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="surface overflow-hidden" aria-label={title} data-testid="result-card">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-4 bg-gradient-to-br from-area-violet/[.12] via-area-violet/[.05] to-transparent p-5">
        <ProgressRing value={pct} size={104} thickness={9} area="violet" label={t("family.results.percentage")}>
          <span className="font-display text-xl">{f.percent(pct)}</span>
        </ProgressRing>
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="font-display text-xl font-semibold leading-tight">{title}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            <bdi>
              {shown.cls(pickStr(r, "class.name"))}
              {r.section ? ` – ${shown.section(pickStr(r, "section.name"))}` : ""}
            </bdi>
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {r.grade ? (
              <Badge tone="primary" className="bg-area-violet px-3 py-1 text-sm text-area-on">
                {t("family.results.grade")} <bdi dir="ltr">{String(r.grade)}</bdi>
              </Badge>
            ) : null}
            {r.rank ? (
              <Badge tone="outline" className="bg-card/70 py-1 text-sm">
                <Medal className="h-4 w-4 text-area-marigold" aria-hidden /> {t("family.results.rank")} <b className="ltr-nums">{String(r.rank)}</b>
              </Badge>
            ) : null}
            {r.status ? <Badge tone={toneFor(String(r.status))} className="py-1 text-sm">{tx(`enums.resultStatus.${r.status}`)}</Badge> : null}
          </div>
        </div>
        <p className="w-full text-[15px] text-foreground/85">{t(cheerKey(pct, r.status))}</p>
      </div>

      <div className="space-y-5 p-5">
        {q.initialLoading ? (
          <ListSkeleton rows={4} />
        ) : details.length > 0 ? (
          <div>
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <h3 className="text-sm font-semibold text-muted-foreground">{t("family.results.subjects")}</h3>
              <p className="text-sm">
                {t("common.total")}: <b className="font-display ltr-nums">{`${r.obtainedMarks ?? "—"} / ${r.totalMarks ?? "—"}`}</b>
              </p>
            </div>
            <ul className="grid gap-x-8 gap-y-3.5 md:grid-cols-2">
              {details.map((d) => (
                <SubjectBar key={String(d.id)} name={shown.subject(pickStr(d, "subject.name"))} got={d.obtainedMarks} total={d.totalMarks} grade={d.grade} />
              ))}
            </ul>
          </div>
        ) : null}
        {r.teacherRemarks && (
          <div className="rounded-2xl bg-muted/50 p-3.5 text-sm">
            <p className="text-xs font-semibold text-muted-foreground">{t("family.results.teacherRemarks")}</p>
            <p className="mt-0.5" dir="auto">{String(r.teacherRemarks)}</p>
          </div>
        )}
        {r.principalRemarks && (
          <div className="rounded-2xl bg-muted/50 p-3.5 text-sm">
            <p className="text-xs font-semibold text-muted-foreground">{t("family.results.principalRemarks")}</p>
            <p className="mt-0.5" dir="auto">{String(r.principalRemarks)}</p>
          </div>
        )}
        <div className="flex flex-wrap gap-2.5 no-print">
          <Button onClick={() => void download()} loading={busy} className="flex-1 sm:flex-none">
            <Download /> {t("family.results.downloadCard")}
          </Button>
          <Button variant="outline" onClick={() => window.print()}>
            <Printer /> {t("family.res.print")}
          </Button>
        </div>
      </div>
    </section>
  );
}
