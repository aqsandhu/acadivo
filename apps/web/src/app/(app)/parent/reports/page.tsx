"use client";

import { useEffect, useRef, useState } from "react";
import { Clock3, Download, FilePlus2, FileText, X } from "lucide-react";
import { downloadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { dropUrlParams } from "@/lib/hooks/urlParams";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { ParentChildPage } from "@/components/learner/ParentChildPage";
import { RequestReportModal } from "@/components/learner/RequestReport";
import { AreaIcon } from "@/components/ui/area-icon";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";

export default function ParentReports() {
  const { t } = useI18n();
  const [asking, setAsking] = useState<string | null>(null);
  // "Ask for a report" on the home screen lands here with ?ask=1: open the form at once.
  const [autoAsk, setAutoAsk] = useState(false);
  const applied = useRef(false);
  useEffect(() => {
    if (applied.current) return;
    applied.current = true;
    if (new URLSearchParams(window.location.search).get("ask") === "1") {
      setAutoAsk(true);
      dropUrlParams("ask");
    }
  }, []);
  return (
    <ParentChildPage
      narrow
      icon={<FileText />}
      title={t("family.reports.title")}
      description={t("family.reports.sub")}
      actions={(c) => (
        <Button onClick={() => setAsking(c.id)} className="w-full sm:w-auto">
          <FilePlus2 /> {t("family.reports.request")}
        </Button>
      )}
    >
      {(c) => (
        <>
          <ReportList childId={c.id} childName={c.firstName} onAsk={() => setAsking(c.id)} />
          {(asking === c.id || autoAsk) && (
            <RequestReportModal
              childId={c.id}
              onClose={() => {
                setAsking(null);
                setAutoAsk(false);
              }}
            />
          )}
        </>
      )}
    </ParentChildPage>
  );
}

function ReportList({ childId, childName, onAsk }: { childId: string; childName: string; onAsk: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const q = useApi<unknown>(E.parent.childReports(childId));
  const list = asList<Rec>(q.data);
  const download = async (r: Rec) => {
    try {
      await downloadFile(E.report.pdf(String(r.id)), `${childName}-${String(r.reportType).toLowerCase()}-report.pdf`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  if (q.initialLoading) return <div className="surface p-4"><ListSkeleton rows={4} /></div>;
  if (q.error && !q.data) return <div className="surface"><ErrorState error={q.error} onRetry={() => void q.reload()} /></div>;
  if (!list.length)
    return (
      <div className="surface">
        <EmptyState
          icon={<FileText className="h-7 w-7" />}
          title={t("classroom.reports.empty")}
          description={t("family.rep.emptyHint", { name: childName })}
          action={
            <Button onClick={onAsk}>
              <FilePlus2 /> {t("family.reports.request")}
            </Button>
          }
        />
      </div>
    );
  return (
    <ul className="grid gap-3 lg:grid-cols-2" data-testid="report-list">
      {list.map((r) => {
        const status = String(r.status);
        const ready = status === "COMPLETED";
        const name = fullName(r.teacher as Rec);
        return (
          <li key={String(r.id)} className="surface flex flex-col gap-3 p-4">
            <div className="flex items-start gap-3">
              <AreaIcon area="violet" size={44} solid={ready}>
                {ready ? <FileText /> : status === "REJECTED" ? <X /> : <Clock3 />}
              </AreaIcon>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <p className="font-display font-semibold leading-snug">{tx(`enums.reportType.${r.reportType}`)}</p>
                  <Badge tone={toneFor(status)}>{tx(`enums.report.${status}`)}</Badge>
                </div>
                <p className="mt-0.5 flex flex-wrap gap-x-1.5 text-sm text-muted-foreground">
                  <span>{ready || r.isTeacherInitiated ? t("family.rep.from", { name }) : t("family.rep.askedFrom", { name })}</span>
                  <span>· {f.date(r.completedAt ?? r.requestedAt)}</span>
                </p>
                {status === "PENDING" && <p className="mt-1 text-[13px] text-muted-foreground">{t("family.rep.waitingHint")}</p>}
                {status === "REJECTED" && r.rejectionReason && <p className="mt-1 text-sm text-[hsl(var(--destructive-ink))]">{t("classroom.reports.declinedReason", { reason: String(r.rejectionReason) })}</p>}
              </div>
            </div>
            {ready && (
              <Button onClick={() => void download(r)} className="w-full sm:w-auto sm:self-start">
                <Download /> {t("classroom.reports.downloadPdf")}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
