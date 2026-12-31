"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { BookOpenCheck, CalendarClock, ChevronDown, ChevronRight, Plus, UserRound } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useClasses } from "@/lib/hooks/school";
import { dropUrlParams } from "@/lib/hooks/urlParams";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { HomeworkForm } from "@/components/feature/HomeworkForm";
import { shortClassLabel } from "@/components/feature/ClassSectionPicker";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Dots, NoClassesYet, pairLabel, SectionTitle, SplitBar, useNoClasses } from "../_lib/parts";
import { shown as names } from "@/lib/i18n/names";

type Whose = "mine" | "others";
const DONE_FIRST = 4;

export default function TeacherHomework() {
  const { t, locale } = useI18n();
  const f = useFormat();
  const sp = useSearchParams();
  const { user } = useAuth();
  const [whose, setWhose] = useState<Whose>("mine");
  const [sectionId, setSectionId] = useState("");
  const [page, setPage] = useState(1);
  const [form, setForm] = useState(sp.get("new") === "1");
  // The form is open: take ?new=1 out of the address so a refresh does not open it again.
  useEffect(() => dropUrlParams("new"), []);
  const [allDone, setAllDone] = useState(false);
  const { classes, data: classData } = useClasses();
  // Everything the teacher may see (own homework and that of other teachers in the same classes),
  // then sorted here so that work waiting to be checked comes first.
  const q = useApi<unknown>(E.homework.list, { status: "all", page, limit: 100 });
  const noClasses = useNoClasses();
  const items = asList<Rec>(q.data);
  const grading = useApi<unknown>(E.teacher.pendingGrading, { limit: 100 });

  const pairs = useMemo(() => classes.flatMap((c) => c.sections.map((s) => ({ sectionId: s.id, label: shortClassLabel(c.name, s.name, locale) }))), [classes, locale]);
  const studentsIn = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of asList<Rec>(classData, "classes", "assignments")) if (r.sectionId && typeof r.studentCount === "number") m.set(String(r.sectionId), r.studentCount);
    return m;
  }, [classData]);
  const toCheck = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of asList<Rec>(grading.data)) {
      const id = pickStr(s, "homework.id");
      m.set(id, (m.get(id) ?? 0) + 1);
    }
    return m;
  }, [grading.data]);

  const initSection = sp.get("sectionId") ?? sectionId;
  const formInitial = { classId: sp.get("classId") ?? classes.find((c) => c.sections.some((x) => x.id === initSection))?.id, sectionId: initSection || undefined };

  const isMine = (h: Rec) => String(h.teacherId ?? pickStr(h, "teacher.userId")) === user?.id;
  const inClass = items.filter((h) => !sectionId || h.sectionId === sectionId);
  const mine = inClass.filter(isMine);
  const others = inClass.filter((h) => !isMine(h));
  const shown = whose === "mine" ? mine : others;

  const byDueSoon = (a: Rec, b: Rec) => new Date(String(a.dueDate)).getTime() - new Date(String(b.dueDate)).getTime();
  const check = shown.filter((h) => whose === "mine" && (toCheck.get(String(h.id)) ?? 0) > 0).sort(byDueSoon);
  const open = shown.filter((h) => !check.includes(h) && !h.isOverdue).sort(byDueSoon);
  const done = shown.filter((h) => !check.includes(h) && h.isOverdue);

  const card = (h: Rec) => {
    const total = studentsIn.get(String(h.sectionId));
    const submitted = Number(h.submittedCount ?? 0);
    const n = whose === "mine" ? (toCheck.get(String(h.id)) ?? 0) : 0;
    return (
      <li key={String(h.id)}>
        <Link href={`/teacher/homework/${h.id}`} className={cn("surface group flex h-full flex-col gap-3 p-4 transition duration-200 hover:-translate-y-0.5 hover:shadow-lift", n > 0 && "border-area-sky/40")} data-testid="homework-card">
          <div className="flex items-start gap-3">
            <span className="flex h-11 min-w-11 shrink-0 items-center justify-center rounded-[13px] bg-area-sky/[.12] px-1.5 font-display text-[15px] font-semibold text-area-sky ltr-nums dark:bg-area-sky/[.16]">{pairLabel(h)}</span>
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 font-semibold leading-snug" dir="auto">
                {String(h.title)}
              </p>
              <Dots
                className="mt-0.5 text-[13px] text-muted-foreground"
                parts={[
                  names.subject(pickStr(h, "subject.name")),
                  <span key="d" className="inline-flex items-center gap-1">
                    <CalendarClock className="h-3.5 w-3.5" aria-hidden />
                    {h.isOverdue ? t("classroom.homework.wasDue", { date: f.dayMonth(h.dueDate) }) : t("classroom.homework.dueAt", { date: f.dateTime(h.dueDate) })}
                  </span>,
                ]}
              />
              {whose === "others" && (
                <p className="mt-0.5 flex items-center gap-1 text-[13px] text-muted-foreground">
                  <UserRound className="h-3.5 w-3.5" aria-hidden /> <bdi>{fullName((h.teacher as Rec)?.user as Rec)}</bdi>
                </p>
              )}
            </div>
          </div>
          <div className="mt-auto flex items-end gap-3">
            <div className="min-w-0 flex-1">
              <p className="mb-1.5 text-[13px] font-medium">{total ? t("classroom.homework.handedIn", { a: f.number(submitted), b: f.number(total) }) : t("classroom.homework.handedInN", { n: f.number(submitted) })}</p>
              <SplitBar parts={[{ key: "in", value: submitted, className: "bg-area-sky" }, { key: "out", value: Math.max((total ?? submitted) - submitted, 0), className: "bg-border" }]} className="h-2" />
            </div>
            {n > 0 ? (
              <span className="shrink-0 rounded-full bg-primary px-3.5 py-1.5 text-[13px] font-semibold text-primary-foreground transition-transform group-active:scale-95">{t("classroom.homework.checkN", { n: f.number(n) })}</span>
            ) : (
              <ChevronRight className="mb-0.5 h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
            )}
          </div>
        </Link>
      </li>
    );
  };
  const grid = (list: Rec[]) => <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{list.map(card)}</ul>;

  return (
    <div className="page-container">
      <PageHeader
        icon={<BookOpenCheck />}
        title={t("classroom.homework.title")}
        description={t("classroom.homework.teacherSub")}
        actions={
          <Button onClick={() => setForm(true)} size="lg" className="w-full sm:w-auto" data-testid="homework-give">
            <Plus /> {t("classroom.homework.give")}
          </Button>
        }
      />
      <div className="mb-5 space-y-3">
        {pairs.length > 1 && (
          <ChipGroup
            single
            label={t("common.class")}
            value={[sectionId]}
            onChange={([v]) => setSectionId(v ?? "")}
            options={[{ value: "", label: t("classroom.homework.allClasses") }, ...pairs.map((p) => ({ value: p.sectionId, label: p.label }))]}
            className="[&_button]:ltr-nums"
          />
        )}
        {(others.length > 0 || whose === "others") && (
          <Tabs
            label={t("classroom.homework.title")}
            value={whose}
            onChange={setWhose}
            items={[
              { value: "mine", label: t("classroom.homework.mine"), count: mine.length },
              { value: "others", label: t("classroom.homework.otherTeachers"), count: others.length },
            ]}
          />
        )}
      </div>

      {q.initialLoading ? (
        <div className="surface p-4">
          <ListSkeleton rows={5} />
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : shown.length === 0 && noClasses ? (
        <NoClassesYet />
      ) : shown.length === 0 ? (
        <div className="surface">
          <EmptyState
            illustration="books"
            title={whose === "mine" ? t("classroom.homework.emptyMine") : t("classroom.homework.empty")}
            description={whose === "mine" ? t("classroom.homework.emptyMineSub") : undefined}
            action={
              whose === "mine" ? (
                <Button onClick={() => setForm(true)}>
                  <Plus /> {t("classroom.homework.give")}
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-7">
          {whose === "others" && <p className="rounded-2xl bg-muted px-3.5 py-2.5 text-sm text-muted-foreground">{t("classroom.homework.othersNote")}</p>}
          {check.length > 0 && (
            <section data-testid="homework-to-check">
              <SectionTitle hint={t("classroom.homework.toCheckHint")}>{t("classroom.homework.toCheck")}</SectionTitle>
              {grid(check)}
            </section>
          )}
          {open.length > 0 && (
            <section>
              <SectionTitle hint={t("classroom.homework.openHint")}>{t("classroom.homework.open")}</SectionTitle>
              {grid(open)}
            </section>
          )}
          {done.length > 0 && (
            <section>
              <SectionTitle>{t("classroom.homework.finished")}</SectionTitle>
              {grid(allDone ? done : done.slice(0, DONE_FIRST))}
              {done.length > DONE_FIRST && !allDone && (
                <Button variant="ghost" className="mt-2 w-full" onClick={() => setAllDone(true)}>
                  {t("classroom.homework.showAll", { n: f.number(done.length) })} <ChevronDown />
                </Button>
              )}
            </section>
          )}
        </div>
      )}
      {q.meta && q.meta.totalPages > 1 && <Pagination page={q.meta.page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />}
      {form && <HomeworkForm initial={formInitial} onClose={() => setForm(false)} />}
    </div>
  );
}
