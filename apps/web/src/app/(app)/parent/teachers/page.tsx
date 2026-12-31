"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { FileText, MessageCircle, Star, UserCog } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { shown } from "@/lib/i18n/names";
import { cn } from "@/lib/utils";
import { ParentChildPage } from "@/components/learner/ParentChildPage";
import { RequestReportModal } from "@/components/learner/RequestReport";
import { sortTeachers } from "@/components/learner/TeacherPicker";
import { Avatar } from "@/components/ui/avatar";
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
  // Class teacher first: the person a parent most often wants.
  const list = useMemo(() => sortTeachers(asList<Rec>(q.data)), [q.data]);
  const [asking, setAsking] = useState<string | null>(null);
  if (q.initialLoading) return <div className="surface p-4"><ListSkeleton rows={4} /></div>;
  if (q.error && !q.data) return <div className="surface"><ErrorState error={q.error} onRetry={() => void q.reload()} /></div>;
  if (!list.length) return <div className="surface"><EmptyState title={t("family.teachers.none")} description={t("family.rep.noTeachersHint")} /></div>;
  return (
    <>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="teacher-list">
        {list.map((tr) => {
          const subjects = asList<Rec>(tr.subjects);
          return (
            <li key={String(tr.id)} className={cn("surface flex flex-col gap-3.5 p-4", tr.isClassTeacher && "border-area-pine/35 bg-gradient-to-br from-area-pine/[.07] to-transparent")}>
              <div className="flex items-center gap-3">
                <Avatar name={fullName(tr)} src={tr.avatar as string | undefined} size={52} />
                <div className="min-w-0 flex-1">
                  <p className="font-display truncate text-[17px] font-semibold leading-snug">
                    <bdi>{fullName(tr)}</bdi>
                  </p>
                  {tr.isClassTeacher && (
                    <p className="flex items-center gap-1 text-[13px] font-medium text-[hsl(var(--primary-ink))]">
                      <Star className="h-3.5 w-3.5 fill-current" aria-hidden /> {t("family.teachers.classTeacher")}
                    </p>
                  )}
                </div>
              </div>
              {subjects.length > 0 && (
                <ul className="flex flex-wrap gap-1.5" aria-label={t("common.subject")}>
                  {subjects.map((s) => (
                    <li key={String(s.id ?? s.name)} className="rounded-full bg-area-sky/[.12] px-2.5 py-0.5 text-[13px] font-medium text-area-sky">
                      <bdi>{shown.subject(s.name)}</bdi>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-auto flex gap-2">
                <Button asChild className="flex-1">
                  <Link href={`/messages?with=${tr.id}`}>
                    <MessageCircle /> {t("family.teachers.message")}
                  </Link>
                </Button>
                <Button variant="soft" className="flex-1" onClick={() => setAsking(String(tr.id))}>
                  <FileText /> {t("family.teachers.requestReport")}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {asking && <RequestReportModal childId={childId} teacherId={asking} onClose={() => setAsking(null)} />}
    </>
  );
}
