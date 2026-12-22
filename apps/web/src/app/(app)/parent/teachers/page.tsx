"use client";

import { useState } from "react";
import Link from "next/link";
import { FileText, MessageCircle, UserCog } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { ParentChildPage } from "@/components/learner/ParentChildPage";
import { RequestReportModal } from "@/components/learner/RequestReport";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";

export default function ParentTeachers() {
  const { t } = useI18n();
  return (
    <ParentChildPage icon={<UserCog />} title={t("family.teachers.title")} description={t("family.teachers.sub")}>
      {(c) => <TeacherList childId={c.id} />}
    </ParentChildPage>
  );
}

function TeacherList({ childId }: { childId: string }) {
  const { t } = useI18n();
  const q = useApi<unknown>(E.parent.childTeachers(childId));
  const list = asList<Rec>(q.data);
  const [asking, setAsking] = useState<string | null>(null);
  if (q.initialLoading) return <div className="surface p-4"><ListSkeleton rows={4} /></div>;
  if (q.error && !q.data) return <div className="surface"><ErrorState error={q.error} onRetry={() => void q.reload()} /></div>;
  if (!list.length) return <div className="surface"><EmptyState title={t("family.teachers.none")} /></div>;
  return (
    <>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {list.map((tr) => (
          <li key={String(tr.id)} className="surface flex flex-col gap-3 p-4">
            <div className="flex items-center gap-3">
              <Avatar name={fullName(tr)} src={tr.avatar as string | undefined} size={44} />
              <div className="min-w-0">
                <p className="truncate font-semibold">{fullName(tr)}</p>
                <p className="truncate text-sm text-muted-foreground">{asList<Rec>(tr.subjects).map((s) => s.name).join(", ") || "—"}</p>
              </div>
            </div>
            {tr.isClassTeacher && <Badge tone="primary" className="self-start">{t("family.teachers.classTeacher")}</Badge>}
            <div className="mt-auto flex gap-2">
              <Button asChild variant="outline" size="sm" className="flex-1">
                <Link href={`/messages?with=${tr.id}`}>
                  <MessageCircle /> {t("family.teachers.message")}
                </Link>
              </Button>
              <Button size="sm" variant="soft" className="flex-1" onClick={() => setAsking(String(tr.id))}>
                <FileText /> {t("family.teachers.requestReport")}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {asking && <RequestReportModal childId={childId} teacherId={asking} onClose={() => setAsking(null)} />}
    </>
  );
}
