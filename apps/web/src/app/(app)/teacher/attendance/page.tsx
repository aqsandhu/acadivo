"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, CalendarCheck, CalendarDays, CheckCheck, Lock, MessageSquarePlus, PenSquare, Save, Sun } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { useUnsavedGuard } from "@/lib/hooks/useUnsavedGuard";
import { dayAtNoon, restDayToday } from "@/lib/school-day";
import { cn, todayISODate } from "@/lib/utils";
import { ClassSectionPicker, shortClassLabel, type ClassSel } from "@/components/feature/ClassSectionPicker";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";
import { iso, NoClassesYet, SplitBar, useNoClasses } from "../_lib/parts";
import { listComma, classSection, shown } from "@/lib/i18n/names";
import { DateField } from "@/components/ui/date-field";

const STATUSES = ["PRESENT", "ABSENT", "LATE", "LEAVE"] as const;
type Status = (typeof STATUSES)[number] | "HALF_DAY" | "EXCUSED";

/** Colour + letter + word: three ways to tell the buttons apart. */
const STATUS_ON: Record<(typeof STATUSES)[number], string> = {
  PRESENT: "data-[on=true]:border-success data-[on=true]:bg-success data-[on=true]:text-success-foreground",
  ABSENT: "data-[on=true]:border-destructive data-[on=true]:bg-destructive data-[on=true]:text-destructive-foreground",
  LATE: "data-[on=true]:border-warning data-[on=true]:bg-warning data-[on=true]:text-warning-foreground",
  LEAVE: "data-[on=true]:border-info data-[on=true]:bg-info data-[on=true]:text-info-foreground",
};
const STATUS_BAR: Record<(typeof STATUSES)[number], string> = { PRESENT: "bg-success", LATE: "bg-warning", LEAVE: "bg-info", ABSENT: "bg-destructive" };
const STATUS_DOT: Record<(typeof STATUSES)[number], string> = STATUS_BAR;

interface Row {
  studentId: string;
  status: Status | "";
  remarks: string;
}

interface Saved {
  classId: string;
  sectionId: string;
  label: string;
  counts: { st: (typeof STATUSES)[number]; n: number }[];
  total: number;
}

export default function TeacherAttendance() {
  const { t, tx, locale } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const sp = useSearchParams();
  const today = todayISODate();
  const [sel, setSel] = useState<ClassSel>({ classId: sp.get("classId") ?? "", sectionId: sp.get("sectionId") ?? "" });
  const [date, setDate] = useState(today);
  const [pickDate, setPickDate] = useState(false);
  const isToday = date === today;
  const { classes } = useClasses();
  const noClasses = useNoClasses();
  const pairs = useMemo(() => classes.flatMap((c) => c.sections.map((s) => ({ classId: c.id, sectionId: s.id, label: shortClassLabel(c.name, s.name, locale), full: classSection(c.name, s.name, locale) }))), [classes, locale]);
  const sheet = useApi<Rec>(sel.classId && sel.sectionId ? E.attendance.classSheet : null, { classId: sel.classId, sectionId: sel.sectionId, date });
  const students = useMemo(() => asList<Rec>(sheet.data?.students), [sheet.data]);
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [openRemark, setOpenRemark] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  /** True once the teacher has changed something on this sheet by hand (an untouched "all present" sheet is not work to lose). */
  const [touched, setTouched] = useState(false);

  // Which of the teacher's sections already have attendance for the chosen day (tick on the chip).
  const [done, setDone] = useState<Record<string, boolean>>({});
  const pairKey = pairs.map((p) => p.sectionId).join(",");
  useEffect(() => {
    if (!pairs.length || pairs.length > 12) return;
    let stale = false;
    setDone({});
    void Promise.all(
      pairs.map((p) =>
        api
          .get<Rec>(E.attendance.classSheet, { classId: p.classId, sectionId: p.sectionId, date })
          .then((r) => [p.sectionId, r.data?.isMarked === true] as const)
          .catch(() => [p.sectionId, false] as const)
      )
    ).then((list) => {
      if (!stale) setDone((prev) => ({ ...Object.fromEntries(list), ...Object.fromEntries(Object.entries(prev).filter(([, v]) => v)) }));
    });
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairKey, date]);
  useEffect(() => {
    if (sheet.data?.isMarked && sheet.data.sectionId) setDone((p) => (p[String(sheet.data!.sectionId)] ? p : { ...p, [String(sheet.data!.sectionId)]: true }));
  }, [sheet.data]);

  const editable = sheet.data?.editable !== false;
  // The school's weekly rest day: a friendly note first, never a block. Some schools open anyway,
  // so one press on "Mark anyway" brings the usual sheet (for every class, until the page is left).
  const [markAnyway, setMarkAnyway] = useState(false);
  const restDay = isToday && editable && !sheet.data?.isMarked && !markAnyway ? restDayToday(sheet.data, today) : null;
  // A day nobody has marked yet starts with everyone Present (the usual case): the teacher only
  // changes the exceptions. Nothing is stored until Save, and the page says so.
  const freshDay = !!sheet.data && !sheet.data.isMarked && editable && !restDay;
  useEffect(() => {
    const next: Record<string, Row> = {};
    for (const s of students) next[String(s.studentId)] = { studentId: String(s.studentId), status: (s.status as Status) || (freshDay ? "PRESENT" : ""), remarks: String(s.remarks ?? "") };
    setRows(next);
    setOpenRemark(null);
    setTouched(false);
  }, [students, freshDay]);

  const changed = students.filter((s) => {
    const r = rows[String(s.studentId)];
    return r && (r.status !== (s.status ?? "") || r.remarks !== String(s.remarks ?? ""));
  }).length;
  const counts = STATUSES.map((st) => ({ st, n: Object.values(rows).filter((r) => r.status === st).length }));
  const unmarked = Object.values(rows).filter((r) => !r.status).length;
  const total = Object.keys(rows).length;
  const dirty = freshDay || changed > 0;

  const setStatus = (id: string, status: Status) => {
    setTouched(true);
    setRows((p) => ({ ...p, [id]: { ...p[id]!, status } }));
  };
  const allPresent = () => setRows((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, { ...v, status: v.status || "PRESENT" }])));

  const current = pairs.find((p) => p.sectionId === sel.sectionId);
  const save = useMutation(
    () =>
      api.post(E.attendance.mark, {
        classId: sel.classId,
        sectionId: sel.sectionId,
        date,
        records: Object.values(rows)
          .filter((r) => r.status)
          .map((r) => ({ studentId: r.studentId, status: r.status, remarks: r.remarks.trim() || undefined })),
      }),
    {
      onSuccess: () => {
        const n = Object.values(rows).filter((r) => r.status).length;
        // The sheet below says what was saved (and that parents are told): no toast on top of it.
        setTouched(false);
        setDone((p) => ({ ...p, [sel.sectionId]: true }));
        setSaved({ classId: sel.classId, sectionId: sel.sectionId, label: current?.label ?? "", counts, total: n });
        invalidate(E.attendance.classSheet, E.teacher.dashboard);
      },
    }
  );

  // Leaving with unsaved ticks (bottom bar, back button, closing the tab): ask "save first?".
  const unsaved = useUnsavedGuard({
    when: editable && touched && changed > 0 && !save.pending,
    onSave: async () => (await save.run()) !== undefined,
    title: t("classroom.attendance.leaveTitle"),
    body: t("classroom.attendance.leaveBody", { class: iso(current?.label ?? "") }),
  });

  const nextClass = saved ? pairs.find((p) => p.sectionId !== saved.sectionId && !done[p.sectionId]) : undefined;

  return (
    <div className="page-container pb-36 lg:pb-28">
      <PageHeader icon={<CalendarCheck />} title={t("classroom.attendance.title")} description={t("classroom.attendance.sub")} />
      {restDay && (
        <section className="surface mb-4 flex flex-col gap-4 border-area-marigold/30 bg-area-marigold/[.06] p-4 sm:flex-row sm:items-center sm:p-5" role="status" data-testid="attendance-holiday">
          <div className="flex min-w-0 flex-1 items-start gap-3.5">
            <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-area-marigold/[.16] text-area-marigold">
              <Sun className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-xl font-semibold leading-tight">{restDay.holidayName ? t("classroom.attendance.holidayNamedTitle", { name: shown.holiday(restDay.holidayName) }) : t("classroom.attendance.holidayTitle")}</h2>
              {restDay.nextSchoolDay && <p className="mt-1 text-[15px] text-muted-foreground">{t("classroom.attendance.holidayBody", { day: f.longDay(dayAtNoon(restDay.nextSchoolDay)) })}</p>}
              <p className="mt-1 text-sm text-muted-foreground">{t("classroom.attendance.holidayOpen")}</p>
            </div>
          </div>
          <Button variant="outline" size="lg" className="w-full shrink-0 bg-card sm:w-auto" onClick={() => setMarkAnyway(true)} data-testid="attendance-mark-anyway">
            <CalendarCheck /> {t("classroom.attendance.markAnyway")}
          </Button>
        </section>
      )}
      {noClasses && <NoClassesYet />}
      <div className={cn("surface mb-4 grid gap-4 p-4 sm:p-5", noClasses && "hidden")}>
        <ClassSectionPicker value={sel} onChange={(v) => (v.sectionId !== sel.sectionId ? unsaved.guard(() => setSel(v)) : setSel(v))} done={done} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t pt-3">
          <span className="inline-flex items-center gap-2 text-sm font-medium">
            <CalendarDays className="h-4 w-4 text-area-leaf" aria-hidden />
            {isToday ? `${t("common.today")}${listComma()}` : ""}
            {f.longDay(`${date}T12:00:00`)}
          </span>
          {pickDate ? (
            <DateField
              className="h-10"
              wrapClassName="w-[10.5rem]"
              aria-label={t("common.date")}
              value={date}
              max={today}
              autoFocus
              onChange={(e) => setDate(e.target.value || today)}
            />
          ) : (
            <Button variant="ghost" size="sm" className="-my-1 text-[hsl(var(--primary-ink))]" onClick={() => setPickDate(true)} data-testid="attendance-change-date">
              {t("classroom.attendance.changeDate")}
            </Button>
          )}
          {!isToday && (
            <Button variant="soft" size="sm" onClick={() => { setDate(today); setPickDate(false); }}>
              {t("classroom.attendance.backToToday")}
            </Button>
          )}
        </div>
      </div>

      {noClasses ? null : !sel.classId || !sel.sectionId ? (
        <div className="surface">
          <EmptyState illustration="calendar" title={t("classroom.attendance.pickClass")} />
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
      ) : restDay ? null : (
        <>
          {sheet.data?.isMarked && editable && (
            <p className="mb-3 flex items-center gap-2.5 rounded-2xl bg-success/[.10] px-3.5 py-2.5 text-sm text-[hsl(var(--success-ink))]">
              <DrawnTick size={26} /> {t("classroom.attendance.alreadyMarked")}
            </p>
          )}
          {freshDay && (
            <p className="mb-3 rounded-2xl border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-sm font-medium text-[hsl(var(--warning-ink))]" role="status" data-testid="attendance-not-saved">
              {t("classroom.attendance.defaultPresent")}
            </p>
          )}
          {!editable && (
            <p className="mb-3 flex items-center gap-2 rounded-2xl bg-muted px-3.5 py-2.5 text-sm text-muted-foreground">
              <Lock className="h-4 w-4 shrink-0" />{" "}
              {date > today
                ? t("classroom.attendance.lockedFuture")
                : sheet.data?.selectedDay && sheet.data.selectedDay.isSchoolDay === false && !sheet.data?.isMarked
                  ? sheet.data.selectedDay.holidayName
                    ? t("classroom.attendance.lockedHoliday", { name: shown.holiday(sheet.data.selectedDay.holidayName) })
                    : t("classroom.attendance.lockedRestDay")
                  : t("classroom.attendance.locked")}
            </p>
          )}

          {/* Live count: moves with every tap. */}
          <div className="surface mb-3 p-4" data-testid="attendance-count">
            <SplitBar parts={[...counts.map(({ st, n }) => ({ key: st, value: n, className: STATUS_BAR[st] })), { key: "none", value: unmarked, className: "bg-border" }]} className="h-3" />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm" aria-live="polite">
                {counts.map(({ st, n }) => (
                  <span key={st} className={cn("inline-flex items-center gap-1.5", n === 0 && "text-muted-foreground")}>
                    <span className={cn("h-2.5 w-2.5 rounded-full", STATUS_DOT[st])} aria-hidden />
                    {tx(`enums.attendance.${st}`)} <b className="font-display text-base font-semibold ltr-nums">{f.number(n)}</b>
                  </span>
                ))}
                {unmarked > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-[hsl(var(--warning-ink))]">
                    <span className="h-2.5 w-2.5 rounded-full border border-current" aria-hidden />
                    {t("classroom.attendance.notMarked")} <b className="font-display text-base font-semibold ltr-nums">{f.number(unmarked)}</b>
                  </span>
                )}
              </div>
              {editable && unmarked > 0 && (
                <Button variant="outline" size="sm" onClick={allPresent}>
                  <CheckCheck /> {t("classroom.attendance.allPresent")}
                </Button>
              )}
            </div>
          </div>

          <ul className="surface divide-y overflow-hidden">
            {students.map((s) => {
              const id = String(s.studentId);
              const r = rows[id];
              const other = r?.status && !(STATUSES as readonly string[]).includes(r.status) ? r.status : null;
              return (
                <li key={id} className={cn("p-3 transition-colors sm:px-4", r?.status === "ABSENT" && "bg-destructive/[.04]", r?.status === "LATE" && "bg-warning/[.05]", r?.status === "LEAVE" && "bg-info/[.04]")}>
                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <Avatar name={String(s.name)} src={s.avatar as string | undefined} size={38} />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium leading-snug">
                          <bdi>{String(s.name)}</bdi>
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {t("classroom.attendance.roll")} <span className="ltr-nums">{String(s.rollNumber ?? "—")}</span>
                        </p>
                      </div>
                      {other && <Badge tone="neutral">{tx(`enums.attendance.${other}`)}</Badge>}
                      {editable && (
                        <Button size="icon-sm" variant="ghost" className="sm:hidden" aria-label={t("classroom.attendance.addRemark")} aria-expanded={openRemark === id} onClick={() => setOpenRemark(openRemark === id ? null : id)}>
                          <MessageSquarePlus className={cn(r?.remarks && "text-primary")} />
                        </Button>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5" role="radiogroup" aria-label={String(s.name)}>
                      {STATUSES.map((st) => {
                        const on = r?.status === st;
                        return (
                          <button
                            key={st}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            data-on={on}
                            disabled={!editable}
                            onClick={() => setStatus(id, st)}
                            className={cn(
                              "group flex h-[62px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-[14px] border bg-card px-1 text-[13px] font-semibold sm:flex-row sm:gap-1.5 transition duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-95 disabled:opacity-60 data-[on=true]:shadow-tile sm:h-11 sm:w-[5.75rem] sm:flex-none",
                              STATUS_ON[st]
                            )}
                          >
                            <span
                              aria-hidden
                              className={cn(
                                "flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-display text-xs font-bold leading-none transition-transform duration-150",
                                on ? "scale-110 bg-white/25" : cn("text-white", STATUS_DOT[st], "opacity-80")
                              )}
                            >
                              {t(`classroom.attendance.letter.${st}`)}
                            </span>
                            <span className="max-w-full whitespace-nowrap !leading-tight">{tx(`enums.attendance.${st}`)}</span>
                          </button>
                        );
                      })}
                      {editable && (
                        <Button size="icon-sm" variant="ghost" className="hidden sm:inline-flex" aria-label={t("classroom.attendance.addRemark")} aria-expanded={openRemark === id} onClick={() => setOpenRemark(openRemark === id ? null : id)}>
                          <MessageSquarePlus className={cn(r?.remarks && "text-primary")} />
                        </Button>
                      )}
                    </div>
                  </div>
                  {(openRemark === id || !!r?.remarks) && (
                    <Input
                      className="mt-2 h-10"
                      placeholder={t("classroom.attendance.remarkPh")}
                      aria-label={t("classroom.attendance.addRemark")}
                      value={r?.remarks ?? ""}
                      disabled={!editable}
                      maxLength={500}
                      autoFocus={openRemark === id}
                      onChange={(e) => {
                        setTouched(true);
                        setRows((p) => ({ ...p, [id]: { ...p[id]!, remarks: e.target.value } }));
                      }}
                    />
                  )}
                </li>
              );
            })}
          </ul>
          <FormError message={save.error?.message} />
          {editable && (
            <div data-toast-avoid className="fixed inset-x-0 bottom-16 z-30 border-t bg-card/95 p-3 backdrop-blur lg:bottom-0 lg:start-[272px] no-print">
              <div className="mx-auto flex max-w-5xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <p className={cn("text-center text-[13px] text-muted-foreground sm:block sm:text-start sm:text-sm", !dirty && "hidden")} aria-live="polite">
                  {freshDay ? (
                    <span className="font-medium text-[hsl(var(--warning-ink))]">{t("classroom.attendance.notSavedYet")}</span>
                  ) : changed > 0 ? (
                    <span className="font-medium text-[hsl(var(--warning-ink))]">{t("classroom.attendance.unsaved", { n: f.number(changed) })}</span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5">
                      <DrawnTick size={18} /> {t("classroom.attendance.allSaved")}
                    </span>
                  )}
                </p>
                <Button
                  size="lg"
                  variant={dirty ? "default" : "outline"}
                  className="w-full sm:w-auto"
                  onClick={() => {
                    if (Object.values(rows).every((r) => !r.status)) return toast.error(t("classroom.attendance.nothingMarked"));
                    void save.run();
                  }}
                  loading={save.pending}
                  data-testid="attendance-save"
                >
                  <Save /> {t("classroom.attendance.saveAttendance")}
                  {current && (
                    <span className="opacity-80">
                      · <bdi className="ltr-nums">{current.label}</bdi>
                    </span>
                  )}
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      {unsaved.dialog}
      {saved && (
        <Modal open onOpenChange={(o) => !o && setSaved(null)} size="sm" title={t("classroom.attendance.savedTitle", { class: iso(saved.label) })} description={`${isToday ? `${t("common.today")}${listComma()}` : ""}${f.longDay(`${date}T12:00:00`)}`}>
          <div className="flex flex-col items-center gap-4 pb-1 text-center" data-testid="attendance-saved">
            <DrawnTick size={76} />
            <div className="flex flex-wrap justify-center gap-2">
              {saved.counts
                .filter((c) => c.n > 0)
                .map(({ st, n }) => (
                  <span key={st} className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1.5 text-sm">
                    <span className={cn("h-2.5 w-2.5 rounded-full", STATUS_DOT[st])} aria-hidden />
                    {tx(`enums.attendance.${st}`)} <b className="font-display ltr-nums">{f.number(n)}</b>
                  </span>
                ))}
            </div>
            {saved.counts.some((c) => c.st === "ABSENT" && c.n > 0) && <p className="max-w-xs text-sm text-muted-foreground">{t("classroom.attendance.parentsTold")}</p>}
            <div className="grid w-full gap-2">
              {nextClass && (
                <Button
                  size="lg"
                  onClick={() => {
                    setSel({ classId: nextClass.classId, sectionId: nextClass.sectionId });
                    setSaved(null);
                    window.scrollTo({ top: 0 });
                  }}
                  data-testid="attendance-next-class"
                >
                  {t("classroom.attendance.nextClass", { class: iso(nextClass.label) })} <ArrowRight className="rtl:rotate-180" />
                </Button>
              )}
              <Button asChild size="lg" variant={nextClass ? "outline" : "default"}>
                <Link href={`/teacher/homework?new=1&classId=${saved.classId}&sectionId=${saved.sectionId}`}>
                  <PenSquare /> {t("classroom.attendance.giveHomeworkTo", { class: iso(saved.label) })}
                </Link>
              </Button>
              <Button size="lg" variant="ghost" onClick={() => setSaved(null)}>
                {t("data.people.done")}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
