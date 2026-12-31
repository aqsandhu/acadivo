"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Check, ChevronDown, Lock, MessageSquarePlus, Save, Trophy, UserX } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { useUnsavedGuard } from "@/lib/hooks/useUnsavedGuard";
import { cn } from "@/lib/utils";
import { shortClassLabel } from "@/components/feature/ClassSectionPicker";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { Modal } from "@/components/ui/dialog";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";
import { Dots, iso, SectionTitle, SplitBar } from "../_lib/parts";
import { shown, subjectName } from "@/lib/i18n/names";

interface Entry {
  obtained: string;
  absent: boolean;
  remarks: string;
}

const EXAMS_FIRST = 6;

export default function TeacherMarks() {
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const sp = useSearchParams();
  const wantClass = sp.get("classId") ?? "";
  const wantSection = sp.get("sectionId") ?? "";
  const exams = useApi<unknown>(E.exams.list, { limit: 100 });
  const scheme = useApi<Rec>(E.result.activeScheme);
  const { classes, data: classData, loading: classesLoading } = useClasses();
  // Only exams the teacher can enter marks for: single-subject exams of a subject they teach in that class.
  const examList = useMemo(
    () =>
      asList<Rec>(exams.data)
        .filter((e) => e.status !== "CANCELLED" && (!e.subjectId || !classes.length || classes.some((c) => c.id === e.classId && (c.subjects ?? []).some((s) => s.id === e.subjectId))))
        // The class the teacher came for first, then the newest exams.
        .sort((a, b) => Number(b.classId === wantClass) - Number(a.classId === wantClass) || String(b.startDate ?? "").localeCompare(String(a.startDate ?? ""))),
    [exams.data, classes, wantClass]
  );
  const [examId, setExamId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [allExams, setAllExams] = useState(false);
  const exam = examList.find((e) => e.id === examId);
  const cls = classes.find((c) => c.id === exam?.classId);
  const own = useMemo(() => new Set(asList<Rec>(classData, "classes", "assignments").filter((r) => r.isClassTeacher).map((r) => String(r.sectionId))), [classData]);
  const sectionOptions = useMemo(() => (cls?.sections ?? []).map((s) => ({ value: s.id, label: shortClassLabel(cls!.name, s.name, locale) })), [cls, locale]);
  const subjectOptions = useMemo(
    () =>
      exam?.subjectId
        ? [{ value: String(exam.subjectId), label: subjectName(pickStr(exam, "subject.name"), locale) }]
        : (cls?.subjects ?? [])
            .filter((s) => !s.sectionId || s.sectionId === sectionId)
            .filter((s, i, a) => a.findIndex((x) => x.id === s.id) === i)
            .map((s) => ({ value: s.id, label: subjectName(s.name, locale) })),
    [exam, cls, sectionId, locale]
  );

  // Never ask for what the exam already says: its subject, and the section the teacher came for
  // (else their own, else the first).
  useEffect(() => {
    if (!examId && examList.length && !classesLoading) {
      const first = wantClass ? examList.find((e) => e.classId === wantClass) : examList.length === 1 ? examList[0] : undefined;
      if (first) setExamId(String(first.id));
    }
  }, [examId, examList, wantClass, classesLoading]);
  useEffect(() => {
    if (!exam) return;
    if (!sectionId && sectionOptions.length) {
      const pick = sectionOptions.find((s) => s.value === wantSection) ?? sectionOptions.find((s) => own.has(s.value)) ?? sectionOptions[0]!;
      setSectionId(pick.value);
    }
    if (!subjectId && subjectOptions.length === 1) setSubjectId(subjectOptions[0]!.value);
  }, [exam, sectionOptions, subjectOptions, sectionId, subjectId, wantSection, own]);

  const ready = !!(examId && sectionId && subjectId);
  const sheet = useApi<Rec>(ready ? E.exams.marksSheet(examId) : null, { sectionId, subjectId });
  const students = useMemo(() => asList<Rec>(sheet.data?.students), [sheet.data]);
  const max = Number(sheet.data?.exam?.maxMarks ?? exam?.maxMarks ?? 100);
  const passing = Number(sheet.data?.exam?.passingMarks ?? exam?.passingMarks ?? 0);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [openRemark, setOpenRemark] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ n: number; section: string } | null>(null);
  /** Between a successful save and the fresh sheet arriving, the typed marks are already stored. */
  const [savedOk, setSavedOk] = useState(false);
  useEffect(() => {
    const next: Record<string, Entry> = {};
    for (const s of students) next[String(s.studentId)] = { obtained: s.obtainedMarks != null ? String(s.obtainedMarks) : "", absent: !!s.isAbsent, remarks: String(s.remarks ?? "") };
    setEntries(next);
    setOpenRemark(null);
    setSavedOk(false);
  }, [students]);

  const lockedIds = useMemo(() => new Set(students.filter((s) => s.locked).map((s) => String(s.studentId))), [students]);
  /** Why a typed mark cannot be saved: over the total, below zero, or not a whole number (marks are whole numbers). */
  const markProblem = (e: { absent: boolean; obtained: string }): "high" | "negative" | "whole" | null => {
    if (e.absent || e.obtained === "") return null;
    const v = Number(e.obtained);
    if (!Number.isFinite(v) || v < 0) return "negative";
    if (v > max) return "high";
    if (!Number.isInteger(v)) return "whole";
    return null;
  };
  const invalid = Object.values(entries).some((e) => markProblem(e) !== null);
  const filled = Object.values(entries).filter((e) => e.absent || e.obtained !== "").length;
  const editableFilled = Object.entries(entries).filter(([sid, e]) => !lockedIds.has(sid) && (e.absent || e.obtained !== "")).length;
  const changed = students.filter((s) => {
    const e = entries[String(s.studentId)];
    return e && !lockedIds.has(String(s.studentId)) && (e.obtained !== (s.obtainedMarks != null ? String(s.obtainedMarks) : "") || e.absent !== !!s.isAbsent || e.remarks !== String(s.remarks ?? ""));
  }).length;

  const grades = asList<Rec>(scheme.data?.grades);
  /** Grade as it will be after saving, from the school's own scale. */
  const liveGrade = (obtained: string): string | null => {
    if (obtained === "" || !grades.length || !(max > 0)) return null;
    const pct = (Number(obtained) / max) * 100;
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return null;
    const g = grades.find((x) => pct >= Number(x.minPercentage) && pct <= Number(x.maxPercentage)) ?? [...grades].sort((a, b) => Number(b.minPercentage) - Number(a.minPercentage)).find((x) => pct >= Number(x.minPercentage));
    return g ? String(g.grade) : null;
  };

  const sectionLabel = sectionOptions.find((s) => s.value === sectionId)?.label ?? "";
  const save = useMutation(
    () =>
      api.post(E.marks.bulk, {
        examId,
        subjectId,
        sectionId,
        entries: Object.entries(entries)
          .filter(([sid, e]) => !lockedIds.has(sid) && (e.absent || e.obtained !== ""))
          .map(([studentId, e]) => ({ studentId, isAbsent: e.absent, obtainedMarks: e.absent ? null : Math.round(Number(e.obtained)), remarks: e.remarks.trim() || null })),
      }),
    {
      onSuccess: () => {
        setSavedOk(true);
        setSaved({ n: editableFilled, section: sectionLabel });
        invalidate(E.exams.marksSheet(examId), E.exams.list);
      },
    }
  );

  // Marks typed and not saved: ask "save first?" on links, the back button, closing the tab and when switching exam or section.
  const unsaved = useUnsavedGuard({
    when: changed > 0 && !save.pending && !savedOk,
    onSave: async () => {
      if (invalid) {
        toast.error(t("classroom.marks.fixFirst", { n: max }));
        return false;
      }
      return (await save.run()) !== undefined;
    },
    title: t("classroom.marks.leaveTitle"),
    body: t("classroom.marks.leaveConfirm", { n: f.number(changed) }),
  });
  const leave = unsaved.guard;

  // Enter (or the phone keyboard's "next") jumps to the next student's box.
  const grid = useRef<HTMLUListElement>(null);
  const focusNext = (from: HTMLInputElement, dir: 1 | -1 = 1) => {
    const boxes = Array.from(grid.current?.querySelectorAll<HTMLInputElement>("input[data-mark]:not(:disabled)") ?? []);
    const next = boxes[boxes.indexOf(from) + dir];
    if (next) {
      next.focus();
      next.select();
    } else from.blur();
  };

  const nextSection = saved ? sectionOptions.find((s) => s.value !== sectionId) : undefined;
  const shownExams = allExams || examList.length <= EXAMS_FIRST ? examList : examList.filter((e, i) => i < EXAMS_FIRST || e.id === examId);
  /** "Class" + "5-A" for a numbered class (word and number shown apart), the translated name otherwise ("نرسری"). */
  const examClass = (e: Rec) => {
    const short = shortClassLabel(pickStr(e, "class.name"), pickStr(e, "section.name") || undefined, locale);
    return /^\d/.test(short) ? { word: t("common.class"), name: short } : { word: "", name: short };
  };
  const examTitle = (e: Rec) => {
    const subj = pickStr(e, "subject.name");
    const name = String(e.name ?? "");
    // "Mid-Term — English": the subject is shown on its own line, so drop it from the name.
    return subj && name.includes(subj) ? name.replace(new RegExp(`\\s*[—–:·-]\\s*${subj.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`), "") || name : name;
  };

  return (
    <div className="page-container max-w-5xl pb-36 lg:pb-28">
      <PageHeader icon={<Trophy />} title={t("classroom.marks.title")} description={t("classroom.marks.sub")} />

      {exams.initialLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20 w-full rounded-2xl" />
          ))}
        </div>
      ) : exams.error && !exams.data ? (
        <div className="surface">
          <ErrorState error={exams.error} onRetry={() => void exams.reload()} />
        </div>
      ) : examList.length === 0 ? (
        <div className="surface">
          <EmptyState illustration="books" title={t("classroom.marks.noExamsTitle")} description={t("classroom.marks.noExams")} />
        </div>
      ) : (
        <section className="mb-5" aria-labelledby="marks-exams">
          <SectionTitle hint={!exam ? t("classroom.marks.pickExam") : undefined}>
            <span id="marks-exams">{t("classroom.marks.exam")}</span>
          </SectionTitle>
          <div role="radiogroup" aria-labelledby="marks-exams" className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
            {shownExams.map((e) => {
              const on = e.id === examId;
              const n = Number((e._count as Rec | undefined)?.marks ?? 0);
              return (
                <button
                  key={String(e.id)}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  data-testid="exam-card"
                  onClick={() =>
                    !on &&
                    leave(() => {
                      setExamId(String(e.id));
                      setSectionId("");
                      setSubjectId("");
                    })
                  }
                  className={cn(
                    "flex min-h-[68px] items-center gap-3 rounded-2xl border bg-card px-3.5 py-2.5 text-start shadow-soft transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[.99] dark:shadow-none",
                    on ? "border-area-violet bg-area-violet/[.07] shadow-[inset_0_0_0_1px_hsl(var(--area-violet))]" : "hover:border-area-violet/40"
                  )}
                >
                  {/* A labelled tile: "Class" over the number, so 5, 8 and 10 are never bare numbers. */}
                  <span className={cn("flex min-h-12 min-w-[3.25rem] shrink-0 flex-col items-center justify-center rounded-[13px] px-2 py-1 font-display font-semibold", on ? "bg-area-violet text-area-on shadow-tile" : "bg-area-violet/[.12] text-area-violet dark:bg-area-violet/[.16]")}>
                    {examClass(e).word && <span className="text-[11px] font-medium leading-tight opacity-85">{examClass(e).word}</span>}
                    <bdi className={cn("ltr-nums leading-tight", examClass(e).word ? "text-[17px]" : "text-[14px]")}>{examClass(e).name}</bdi>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold leading-snug">
                      <bdi>{shown.subject(pickStr(e, "subject.name")) || t("classroom.marks.allSubjects")}</bdi>
                    </span>
                    <Dots className="text-[13px] text-muted-foreground" parts={[shown.exam(examTitle(e)), e.startDate ? f.dayMonth(e.startDate) : "", n > 0 ? t("classroom.marks.nEntered", { n: f.number(n) }) : t("classroom.marks.noneEntered")]} />
                  </span>
                  {on && <Check className="h-5 w-5 shrink-0 text-area-violet" strokeWidth={2.5} aria-hidden />}
                </button>
              );
            })}
          </div>
          {examList.length > EXAMS_FIRST && !allExams && (
            <Button variant="ghost" className="mt-2 w-full" onClick={() => setAllExams(true)}>
              {t("classroom.marks.allExams", { n: f.number(examList.length) })} <ChevronDown />
            </Button>
          )}
        </section>
      )}

      {exam && (
        <div className="surface mb-4 space-y-3 p-4">
          {sectionOptions.length > 0 && (
            <div>
              <p className="mb-1.5 text-sm font-medium">{t("common.section")}</p>
              <ChipGroup single label={t("common.section")} className="[&_button]:ltr-nums" options={sectionOptions} value={sectionId ? [sectionId] : []} onChange={([v]) => v && v !== sectionId && leave(() => { setSectionId(v); if (!exam.subjectId) setSubjectId(""); })} />
            </div>
          )}
          {!exam.subjectId && (
            <div>
              <p className="mb-1.5 text-sm font-medium">{t("common.subject")}</p>
              {subjectOptions.length ? (
                <ChipGroup single label={t("common.subject")} options={subjectOptions} value={subjectId ? [subjectId] : []} onChange={([v]) => v && v !== subjectId && leave(() => setSubjectId(v))} />
              ) : (
                <p className="text-sm text-muted-foreground">{t("common.selectSection")}</p>
              )}
            </div>
          )}
        </div>
      )}

      {!exam ? null : !ready ? (
        <div className="surface">
          <EmptyState illustration="books" title={t("classroom.marks.pickAll")} />
        </div>
      ) : sheet.initialLoading ? (
        <div className="surface p-4">
          <ListSkeleton rows={8} />
        </div>
      ) : sheet.error && !sheet.data ? (
        <div className="surface">
          <ErrorState error={sheet.error} onRetry={() => void sheet.reload()} />
        </div>
      ) : students.length === 0 ? (
        <div className="surface">
          <EmptyState title={t("classroom.attendance.noStudents")} />
        </div>
      ) : (
        <>
          <div className="surface mb-3 p-4" data-testid="marks-progress">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium" aria-live="polite">
                {t("classroom.marks.entered", { a: f.number(filled), b: f.number(students.length) })}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone="primary">{tx(`enums.examType.${sheet.data?.exam?.type ?? exam?.type}`)}</Badge>
                <Badge tone="outline">{t("classroom.marks.outOf", { n: max })}</Badge>
                {passing > 0 && (
                  <Badge tone="outline">
                    {t("classroom.marks.passingMarks")}: {passing}
                  </Badge>
                )}
              </div>
            </div>
            <SplitBar parts={[{ key: "in", value: filled, className: "bg-area-violet" }, { key: "out", value: students.length - filled, className: "bg-border" }]} />
          </div>
          {lockedIds.size > 0 && (
            <p className="mb-3 flex items-start gap-2 rounded-2xl bg-muted px-3.5 py-2.5 text-sm text-muted-foreground">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" /> {t("classroom.marks.lockedNote", { n: f.number(lockedIds.size) })}
            </p>
          )}
          <ul className="surface divide-y overflow-hidden" ref={grid} data-testid="marks-grid">
            {students.map((s) => {
              const id = String(s.studentId);
              const e = entries[id] ?? { obtained: "", absent: false, remarks: "" };
              const problem = markProblem(e);
              const bad = problem !== null;
              const fail = !e.absent && e.obtained !== "" && passing > 0 && Number(e.obtained) < passing;
              const set = (p: Partial<Entry>) => setEntries((prev) => ({ ...prev, [id]: { ...e, ...p } }));
              const isLocked = lockedIds.has(id);
              const untouched = e.obtained === (s.obtainedMarks != null ? String(s.obtainedMarks) : "");
              const grade = e.absent || bad ? null : ((untouched && s.grade ? String(s.grade) : null) ?? liveGrade(e.obtained));
              return (
                <li key={id} className={cn("px-3 py-2.5 sm:px-4", e.absent && "bg-muted/40")}>
                  <div className="flex items-center gap-2.5 sm:gap-3">
                    <Avatar name={String(s.name)} size={36} className="hidden sm:flex" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium leading-snug">
                        <bdi>{String(s.name)}</bdi>
                        {isLocked && (
                          <Badge tone="neutral" className="ms-2 align-middle">
                            <Lock className="h-3 w-3" /> {t("classroom.marks.locked")}
                          </Badge>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {t("classroom.attendance.roll")} <span className="ltr-nums">{String(s.rollNumber ?? "—")}</span>
                      </p>
                    </div>
                    <span
                      className={cn(
                        "flex h-9 min-w-9 shrink-0 items-center justify-center rounded-full px-1.5 font-display text-sm font-semibold transition-colors",
                        grade ? (fail ? "bg-destructive/[.12] text-[hsl(var(--destructive-ink))]" : "bg-area-violet/[.12] text-area-violet dark:bg-area-violet/[.18]") : "text-muted-foreground/50"
                      )}
                      title={t("classroom.marks.grade")}
                      aria-label={grade ? `${t("classroom.marks.grade")} ${grade}` : undefined}
                    >
                      <bdi dir="ltr">{grade ?? "–"}</bdi>
                    </span>
                    <Input
                      data-mark
                      type="number"
                      inputMode="numeric"
                      enterKeyHint="next"
                      aria-label={`${t("classroom.marks.obtained")} – ${s.name}`}
                      aria-invalid={bad}
                      className={cn("h-12 w-[4.75rem] shrink-0 text-center font-display text-lg ltr-nums sm:w-24", fail && "text-[hsl(var(--destructive-ink))]", bad && "border-destructive")}
                      min={0}
                      max={max}
                      placeholder={e.absent ? t("classroom.marks.absentShort") : "–"}
                      disabled={e.absent || isLocked}
                      value={e.absent ? "" : e.obtained}
                      onChange={(ev) => set({ obtained: ev.target.value })}
                      onFocus={(ev) => ev.target.select()}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter" || ev.key === "ArrowDown") {
                          ev.preventDefault();
                          focusNext(ev.currentTarget, 1);
                        } else if (ev.key === "ArrowUp") {
                          ev.preventDefault();
                          focusNext(ev.currentTarget, -1);
                        }
                      }}
                    />
                    <button
                      type="button"
                      role="switch"
                      aria-checked={e.absent}
                      aria-label={`${t("classroom.marks.absent")} – ${s.name}`}
                      disabled={isLocked}
                      onClick={() => set({ absent: !e.absent })}
                      className={cn(
                        "flex h-12 shrink-0 flex-col items-center justify-center gap-0.5 rounded-[14px] border px-2 text-[11px] font-medium transition active:scale-95 disabled:opacity-50 sm:flex-row sm:gap-1.5 sm:px-3 sm:text-[13px]",
                        e.absent ? "border-destructive bg-destructive text-destructive-foreground" : "bg-card text-muted-foreground hover:bg-muted"
                      )}
                    >
                      <UserX className="h-4 w-4" aria-hidden />
                      <span className="!leading-tight">{t("classroom.marks.absent")}</span>
                    </button>
                    <Button size="icon-sm" variant="ghost" className="hidden shrink-0 sm:inline-flex" disabled={isLocked} aria-label={`${t("common.remarks")} – ${s.name}`} aria-expanded={openRemark === id} onClick={() => setOpenRemark(openRemark === id ? null : id)}>
                      <MessageSquarePlus className={cn(e.remarks && "text-primary")} />
                    </Button>
                  </div>
                  {bad && (
                    <p role="alert" className="mt-1 text-end text-xs font-medium text-destructive">
                      {problem === "whole" ? t("classroom.marks.wholeOnly") : problem === "negative" ? t("classroom.marks.notNegative") : t("classroom.marks.tooHigh", { n: max })}
                    </p>
                  )}
                  {openRemark === id || e.remarks ? (
                    <Input className="mt-2 h-10" placeholder={t("common.remarks")} aria-label={`${t("common.remarks")} – ${s.name}`} maxLength={500} disabled={isLocked} value={e.remarks} onChange={(ev) => set({ remarks: ev.target.value })} />
                  ) : (
                    !isLocked && (
                      <button type="button" className="mt-1 text-xs font-medium text-muted-foreground underline-offset-2 hover:underline sm:hidden" onClick={() => setOpenRemark(id)}>
                        + {t("common.remarks")}
                      </button>
                    )
                  )}
                </li>
              );
            })}
          </ul>
          <FormError message={save.error?.message} />
          <div data-toast-avoid className="fixed inset-x-0 bottom-16 z-30 border-t bg-card/95 p-3 backdrop-blur lg:bottom-0 lg:start-[272px] no-print">
            <div className="mx-auto flex max-w-5xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
              <p className={cn("text-center text-[13px] sm:block sm:text-start sm:text-sm", changed > 0 ? "font-medium text-[hsl(var(--warning-ink))]" : "hidden text-muted-foreground")} aria-live="polite" data-testid="marks-unsaved">
                {changed > 0 ? t("classroom.marks.unsaved", { n: f.number(changed) }) : t("classroom.marks.entered", { a: f.number(filled), b: f.number(students.length) })}
              </p>
              <Button
                size="lg"
                className="w-full sm:w-auto"
                variant={changed > 0 ? "default" : "outline"}
                onClick={() => {
                  if (invalid) {
                    toast.error(t("classroom.marks.fixFirst", { n: max }));
                    grid.current?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus();
                    return;
                  }
                  if (editableFilled === 0) {
                    toast.error(t("classroom.marks.enterFirst"));
                    grid.current?.querySelector<HTMLInputElement>("input[data-mark]:not(:disabled)")?.focus();
                    return;
                  }
                  void save.run();
                }}
                loading={save.pending}
                data-testid="marks-save"
              >
                <Save /> {t("classroom.marks.saveMarks")}
                {sectionLabel && (
                  <span className="opacity-80">
                    · <bdi className="ltr-nums">{sectionLabel}</bdi>
                  </span>
                )}
              </Button>
            </div>
          </div>
        </>
      )}

      {saved && (
        <Modal open onOpenChange={(o) => !o && setSaved(null)} size="sm" title={t("classroom.marks.savedTitle", { class: iso(saved.section) })} description={exam ? `${shown.subject(pickStr(exam, "subject.name"))} · ${examTitle(exam)}` : undefined}>
          <div className="flex flex-col items-center gap-4 pb-1 text-center" data-testid="marks-saved">
            <DrawnTick size={76} />
            <p className="max-w-xs text-sm text-muted-foreground">
              {t("classroom.marks.savedCount", { n: saved.n })}
              {filled < students.length ? ` ${t("classroom.marks.stillLeft", { n: f.number(students.length - filled) })}` : ` ${t("classroom.marks.gradesMade")}`}
            </p>
            <div className="grid w-full gap-2">
              {nextSection && (
                <Button
                  size="lg"
                  onClick={() => {
                    setSectionId(nextSection.value);
                    if (!exam?.subjectId) setSubjectId("");
                    setSaved(null);
                    window.scrollTo({ top: 0 });
                  }}
                >
                  {t("classroom.marks.nextSection", { class: iso(nextSection.label) })} <ArrowRight className="rtl:rotate-180" />
                </Button>
              )}
              <Button size="lg" variant={nextSection ? "outline" : "default"} onClick={() => setSaved(null)}>
                {t("data.people.done")}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
