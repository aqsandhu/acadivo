"use client";

import { useState } from "react";
import { Download, FilePlus2, FileText } from "lucide-react";
import { downloadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { ParentChildPage } from "@/components/learner/ParentChildPage";
import { RequestReportModal } from "@/components/learner/RequestReport";
import { Badge, toneFor } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";

export default function ParentReports() {
  const { t } = useI18n();
  const [asking, setAsking] = useState<string | null>(null);
  return (
    <ParentChildPage
      icon={<FileText />}
      title={t("family.reports.title")}
      description={t("family.reports.sub")}
      actions={(c) => (
        <Button onClick={() => setAsking(c.id)}>
          <FilePlus2 /> {t("family.reports.request")}
        </Button>
      )}
    >
      {(c) => (
        <>
          <ReportList childId={c.id} childName={c.firstName} />
          {asking === c.id && <RequestReportModal childId={c.id} onClose={() => setAsking(null)} />}
        </>
      )}
    </ParentChildPage>
  );
}

function ReportList({ childId, childName }: { childId: string; childName: string }) {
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
  if (!list.length) return <div className="surface"><EmptyState icon={<FileText className="h-7 w-7" />} title={t("classroom.reports.empty")} /></div>;
  return (
    <ul className="surface divide-y">
      {list.map((r) => (
        <li key={String(r.id)} className="flex flex-wrap items-center gap-3 p-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <FileText className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{tx(`enums.reportType.${r.reportType}`)}</p>
            <p className="text-sm text-muted-foreground">
              {t("family.reports.by", { name: fullName(r.teacher as Rec) })} · {f.date(r.completedAt ?? r.requestedAt)}
            </p>
            {r.status === "REJECTED" && r.rejectionReason && <p className="text-sm text-destructive">{t("classroom.reports.declinedReason", { reason: String(r.rejectionReason) })}</p>}
          </div>
          <Badge tone={toneFor(String(r.status))}>{tx(`enums.report.${r.status}`)}</Badge>
          {r.status === "COMPLETED" && (
            <Button size="sm" variant="outline" onClick={() => void download(r)}>
              <Download /> {t("classroom.reports.downloadPdf")}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}
