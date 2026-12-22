"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { BookOpenCheck, CalendarClock, Plus, Users } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { HomeworkForm } from "@/components/feature/HomeworkForm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { PageHeader } from "@/components/ui/page-header";

type Tab = "upcoming" | "past" | "all";

export default function TeacherHomework() {
  const { t } = useI18n();
  const f = useFormat();
  const sp = useSearchParams();
  const [tab, setTab] = useState<Tab>("upcoming");
  const [classId, setClassId] = useState("");
  const [page, setPage] = useState(1);
  const [form, setForm] = useState(sp.get("new") === "1");
  const { classOptions } = useClasses();
  const q = useApi<unknown>(E.homework.list, { status: tab, classId: classId || undefined, page, limit: 12 });
  const items = asList<Rec>(q.data);
  const grading = useApi<unknown>(E.teacher.pendingGrading, { limit: 8 });
  const toGrade = asList<Rec>(grading.data);

  return (
    <div className="page-container">
      <PageHeader
        icon={<BookOpenCheck />}
        title={t("classroom.homework.title")}
        description={t("classroom.homework.teacherSub")}
        actions={
          <Button onClick={() => setForm(true)}>
            <Plus /> {t("classroom.homework.give")}
          </Button>
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Tabs
              label={t("classroom.homework.title")}
              value={tab}
              onChange={(v) => {
                setTab(v);
                setPage(1);
              }}
              items={[
                { value: "upcoming", label: t("classroom.homework.upcoming") },
                { value: "past", label: t("classroom.homework.past") },
                { value: "all", label: t("common.all") },
              ]}
            />
            <div className="w-48">
              <Select aria-label={t("common.class")} className="h-9" value={classId} onChange={(e) => { setClassId(e.target.value); setPage(1); }} options={classOptions} placeholder={t("school.people.allClasses")} />
            </div>
          </div>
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
                icon={<BookOpenCheck className="h-7 w-7" />}
                title={t("classroom.homework.empty")}
                action={
                  <Button variant="soft" onClick={() => setForm(true)}>
                    <Plus /> {t("classroom.homework.give")}
                  </Button>
                }
              />
            </div>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {items.map((h) => (
                <li key={String(h.id)}>
                  <Link href={`/teacher/homework/${h.id}`} className="surface flex h-full flex-col gap-2 p-4 transition-shadow hover:shadow-lift">
                    <div className="flex items-start justify-between gap-2">
                      <Badge tone="primary">{pickStr(h, "subject.name")}</Badge>
                      {h.isOverdue ? <Badge tone="neutral">{t("classroom.homework.overdue")}</Badge> : <Badge tone="warning">{f.relative(h.dueDate)}</Badge>}
                    </div>
                    <p className="line-clamp-2 font-semibold">{String(h.title)}</p>
                    <p className="line-clamp-2 text-sm text-muted-foreground">{String(h.description ?? "")}</p>
                    <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 pt-2 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Users className="h-3.5 w-3.5" /> {pickStr(h, "class.name")} – {pickStr(h, "section.name")}
                      </span>
                      <span className="flex items-center gap-1">
                        <CalendarClock className="h-3.5 w-3.5" /> {f.dateTime(h.dueDate)}
                      </span>
                      <span className="font-medium text-foreground">
                        {t("classroom.homework.summarySubmitted")}: <span className="ltr-nums">{f.number(Number(h.submittedCount ?? 0))}</span>
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {q.meta && q.meta.totalPages > 1 && <Pagination page={q.meta.page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />}
        </div>
        <Panel title={t("classroom.homework.toCheck")} description={grading.meta ? t("common.showing", { count: f.number(grading.meta.total) }) : undefined}>
          {grading.initialLoading ? (
            <ListSkeleton rows={4} />
          ) : toGrade.length === 0 ? (
            <EmptyState compact title={t("classroom.tdash.allCaughtUp")} />
          ) : (
            <ul className="divide-y">
              {toGrade.map((s) => (
                <li key={String(s.id)}>
                  <Link href={`/teacher/homework/${pickStr(s, "homework.id")}?student=${pickStr(s, "student.userId")}`} className="block py-2.5 hover:text-primary">
                    <p className="truncate text-sm font-medium">{fullName((s.student as Rec)?.user as Rec)}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {pickStr(s, "homework.title")} · {f.relative(s.submittedAt)}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      {form && <HomeworkForm onClose={() => setForm(false)} />}
    </div>
  );
}
