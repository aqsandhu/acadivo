"use client";

import { useState } from "react";
import { ScrollText } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { auditItemLabel } from "@/lib/auditLabels";
import { Badge, type Tone } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";

const ACTIONS = ["CREATE", "UPDATE", "DELETE", "LOGIN", "LOGOUT", "EXPORT", "IMPORT", "APPROVE", "REJECT", "SUSPEND", "ACTIVATE"];
const SEV: Record<string, Tone> = { LOW: "neutral", MEDIUM: "info", HIGH: "warning", CRITICAL: "danger" };

export default function AuditPage() {
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const [action, setAction] = useState("");
  const [page, setPage] = useState(1);
  const q = useApi<unknown>(E.superAdmin.auditLogs, { page, limit: 30, action: action || undefined });
  return (
    <div className="page-container">
      <PageHeader icon={<ScrollText />} title={t("platform.audit.title")} description={t("platform.audit.subtitle")} />
      <div className="mb-4 w-56">
        <Select aria-label={t("platform.audit.action")} value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} placeholder={t("platform.audit.allActions")} options={ACTIONS.map((a) => ({ value: a, label: tx(`platform.audit.actions.${a}`, a) }))} className="h-10" />
      </div>
      <DataTable
        rows={q.data ? asList<Rec>(q.data, "logs") : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.id)}
        columns={[
          { key: "when", header: t("common.date"), cell: (r) => f.dateTime(r.createdAt), primary: true },
          { key: "action", header: t("platform.audit.action"), cell: (r) => <Badge tone="outline">{tx(`platform.audit.actions.${String(r.action)}`, String(r.action))}</Badge> },
          {
            key: "entity",
            header: t("platform.audit.entity"),
            cell: (r) => (
              <span title={String(r.entityType ?? "")} dir="auto">
                {auditItemLabel(r.entityType, locale)}
                {r.entityId && r.entityId !== "-" && /^[0-9a-f-]{8,}$/i.test(String(r.entityId)) ? <span className="ms-1 font-mono text-xs text-muted-foreground ltr-nums">#{String(r.entityId).slice(0, 8)}</span> : null}
              </span>
            ),
          },
          { key: "user", header: t("platform.audit.user"), cell: (r) => (r.user ? fullName(r.user as Rec) : pickStr(r, "userId").slice(0, 8) || "—") },
          { key: "school", header: t("platform.schools.institute"), cell: (r) => pickStr(r, "tenant.name", "tenant.code") || "—", mobileHidden: true },
          { key: "sev", header: t("platform.audit.severity"), cell: (r) => <Badge tone={SEV[String(r.severity)] ?? "neutral"}>{r.severity ? tx(`platform.audit.severities.${String(r.severity)}`, String(r.severity)) : ""}</Badge> },
        ]}
      />
    </div>
  );
}
