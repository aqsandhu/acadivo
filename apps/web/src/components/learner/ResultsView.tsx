"use client";
/** Published results (with result card PDF) and test marks for one student. */
import { useState } from "react";
import { Download, FileText, Medal, Trophy } from "lucide-react";
import { downloadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { ltrIsolate, useFormat } from "@/lib/i18n/format";
import { AreaChart, ProgressBar } from "@/components/charts/charts";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/dialog";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";

export function ResultsView({ resultsPath, resultPath, marksPath }: { resultsPath: string; resultPath: (id: string) => string; marksPath: string }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const results = useApi<unknown>(resultsPath);
  const list = asList<Rec>(results.data);
  const [page, setPage] = useState(1);
  const marks = useApi<unknown>(marksPath, { page, limit: 10 });
  const [open, setOpen] = useState<Rec | null>(null);
  const termLabel = (r: Rec) => `${r.term ? tx(`classroom.terms.${r.term}`) : ""} ${ltrIsolate(r.academicYear)}`.trim();
  const trend = [...list].reverse().map((r) => ({ label: termLabel(r), value: pickNum(r, "percentage") }));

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
      ) : list.length === 0 ? (
        <div className="surface">
          <EmptyState icon={<Trophy className="h-7 w-7" />} title={t("family.results.noResults")} />
        </div>
      ) : (
        <>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {list.map((r) => (
              <li key={String(r.id)}>
                <button type="button" onClick={() => setOpen(r)} className="surface flex w-full flex-col gap-3 p-4 text-start transition-shadow hover:shadow-lift">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold">{termLabel(r)}</p>
                      <p className="text-xs text-muted-foreground">
                        {pickStr(r, "class.name")}
                        {r.section ? ` – ${pickStr(r, "section.name")}` : ""}
                      </p>
                    </div>
                    {r.status && <Badge tone={toneFor(String(r.status))}>{tx(`enums.resultStatus.${r.status}`)}</Badge>}
                  </div>
                  <div className="flex items-end gap-3">
                    <p className="text-3xl font-bold tracking-tight ltr-nums">{f.percent(pickNum(r, "percentage"))}</p>
                    {r.grade && <Badge tone="primary" className="mb-1 text-sm"><bdi dir="ltr">{String(r.grade)}</bdi></Badge>}
                    {r.rank && (
                      <span className="mb-1 ms-auto flex items-center gap-1 text-sm text-muted-foreground">
                        <Medal className="h-4 w-4 text-chart-3" /> {t("family.results.rank")} <b className="ltr-nums">{String(r.rank)}</b>
                      </span>
                    )}
                  </div>
                  <ProgressBar value={pickNum(r, "percentage")} max={100} tone={pickNum(r, "percentage") >= 50 ? "success" : "warning"} label={t("family.results.percentage")} />
                  <span className="flex items-center gap-1.5 text-sm font-medium text-primary">
                    <FileText className="h-4 w-4" aria-hidden /> {t("family.results.openCard")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {trend.length > 1 && (
            <Panel title={t("family.results.trend")}>
              <AreaChart data={trend} max={100} format={(n) => f.percent(n)} label={t("family.results.trend")} />
            </Panel>
          )}
        </>
      )}

      <Panel title={t("family.results.marksTitle")} bodyClassName="p-0">
        <DataTable
          className="rounded-none border-0 shadow-none"
          rows={marks.data ? asList<Rec>(marks.data) : undefined}
          loading={marks.loading}
          error={marks.error}
          onRetry={() => void marks.reload()}
          meta={marks.meta}
          onPage={setPage}
          empty={<EmptyState compact title={t("family.results.noMarks")} />}
          rowKey={(r) => String(r.id)}
          columns={[
            { key: "subject", header: t("common.subject"), primary: true, cell: (r) => <span className="font-medium">{pickStr(r, "subject.name")}</span> },
            { key: "exam", header: t("classroom.marks.exam"), cell: (r) => <span dir="auto">{r.exam ? pickStr(r, "exam.name") : tx(`enums.examType.${r.examType}`)}</span> },
            { key: "marks", header: t("classroom.marks.obtained"), cell: (r) => <span className="ltr-nums">{`${r.obtainedMarks ?? "—"} / ${r.totalMarks ?? "—"}`}</span> },
            { key: "pct", header: t("family.results.percentage"), mobileHidden: true, cell: (r) => <span className="ltr-nums">{f.percent(pickNum(r, "percentage"))}</span> },
            { key: "grade", header: t("family.results.grade"), cell: (r) => (r.grade ? <Badge tone="outline"><bdi dir="ltr">{String(r.grade)}</bdi></Badge> : "—") },
            { key: "date", header: t("common.date"), mobileHidden: true, cell: (r) => f.date(r.exam?.startDate ?? r.createdAt) },
          ]}
        />
      </Panel>
      {open && <ResultModal summary={open} path={resultPath(String(open.id))} title={termLabel(open)} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ResultModal({ summary, path, title, onClose }: { summary: Rec; path: string; title: string; onClose: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const q = useApi<Rec>(path);
  const r = q.data ?? summary;
  const details = asList<Rec>(q.data?.resultDetails);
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
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={title}
      description={`${f.percent(pickNum(r, "percentage"))}${r.grade ? ` · ${r.grade}` : ""}${r.rank ? ` · ${t("family.results.rank")} ${r.rank}` : ""}`}
      footer={
        <Button onClick={() => void download()} loading={busy}>
          <Download /> {t("family.results.downloadCard")}
        </Button>
      }
    >
      {q.initialLoading ? (
        <ListSkeleton rows={4} />
      ) : (
        <div className="space-y-4">
          <table className="w-full text-sm">
            <thead className="text-xs uppercase tracking-wide text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 text-start">{t("common.subject")}</th>
                <th className="py-2 text-end">{t("classroom.marks.obtained")}</th>
                <th className="py-2 text-end">{t("family.results.grade")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {details.map((d) => (
                <tr key={String(d.id)}>
                  <td className="py-2 font-medium">{pickStr(d, "subject.name")}</td>
                  <td className="py-2 text-end ltr-nums">
                    {String(d.obtainedMarks ?? "—")} / {String(d.totalMarks ?? "—")}
                  </td>
                  <td className="py-2 text-end">{d.grade ? <Badge tone="outline"><bdi dir="ltr">{String(d.grade)}</bdi></Badge> : "—"}</td>
                </tr>
              ))}
              <tr className="font-semibold">
                <td className="py-2">{t("common.total")}</td>
                <td className="py-2 text-end ltr-nums">
                  {String(r.obtainedMarks ?? "—")} / {String(r.totalMarks ?? "—")}
                </td>
                <td className="py-2 text-end">{r.grade ? <Badge tone="primary"><bdi dir="ltr">{String(r.grade)}</bdi></Badge> : "—"}</td>
              </tr>
            </tbody>
          </table>
          {r.teacherRemarks && (
            <div className="rounded-xl bg-muted/40 p-3 text-sm">
              <p className="text-xs font-semibold text-muted-foreground">{t("family.results.teacherRemarks")}</p>
              <p>{String(r.teacherRemarks)}</p>
            </div>
          )}
          {r.principalRemarks && (
            <div className="rounded-xl bg-muted/40 p-3 text-sm">
              <p className="text-xs font-semibold text-muted-foreground">{t("family.results.principalRemarks")}</p>
              <p>{String(r.principalRemarks)}</p>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
