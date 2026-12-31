"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarDays, Plus, Printer, Trash2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses, useSubjects, useTeachersList } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { currentAcademicYear } from "@/lib/utils";
import { ClassSectionPicker } from "@/components/feature/ClassSectionPicker";
import { gridDays, normalizeEntries, TimetableGrid } from "@/components/feature/TimetableGrid";
import { useSchoolDays } from "@/components/feature/school/SchoolToday";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { ChipGroup } from "@/components/ui/chips";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/states";
import { NeedFirst } from "@/components/feature/school/SchoolSetup";
import { useConfirm } from "@/components/ui/confirm";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toaster";
import { shown } from "@/lib/i18n/names";

type View = "class" | "school";

/**
 * Timetable builder shared by administration and the principal.
 * "By class": one section's week. "Whole school": every section for one day.
 * Saving is refused by the API on a clash; the clash lines are shown in the form.
 */
export function TimetableBuilder() {
  const { t } = useI18n();
  const { classes, data: classesData } = useClasses();
  const subjectsQ = useSubjects();
  const teachersQ = useTeachersList();
  const schoolDays = useSchoolDays();
  // A new school: say what has to exist first instead of offering an empty class picker.
  const noClasses = Boolean(classesData) && classes.length === 0;
  const noSubjects = Boolean(subjectsQ.data) && subjectsQ.subjects.length === 0;
  const noTeachers = Boolean(teachersQ.data) && teachersQ.teachers.length === 0;
  const [view, setView] = useState<View>("class");
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [edit, setEdit] = useState<{ entry: Rec; classId: string; sectionId: string; siblings: Rec[] } | null>(null);
  const q = useApi<unknown>(view === "class" && classId && sectionId ? E.timetable.list : null, { classId, sectionId });
  const conflicts = useApi<Rec>(E.timetable.conflicts);
  const entries = normalizeEntries(q.data);
  const issues = asList<Rec>(conflicts.data?.issues);
  // Never open on "choose a class": the first class and section are shown straight away.
  useEffect(() => {
    if (classId || !classes.length) return;
    const first = classes.find((c) => c.sections.length) ?? classes[0]!;
    setClassId(first.id);
    setSectionId(first.sections[0]?.id ?? "");
  }, [classes, classId]);
  const picked = classes.find((c) => c.id === classId);
  const pickedLabel = picked ? [picked.name, picked.sections.find((x) => x.id === sectionId)?.name].filter(Boolean).join(" – ") : "";

  return (
    <div className="page-container">
      <PageHeader
        icon={<CalendarDays />}
        title={t("classroom.timetable.title")}
        description={view === "class" ? t("classroom.timetable.builderSub") : t("classroom.timetable.wholeSchoolSub")}
        actions={
          <Button variant="outline" onClick={() => window.print()} className="no-print">
            <Printer /> {t("classroom.timetable.print")}
          </Button>
        }
      />
      <Tabs
        className="mb-4 no-print"
        value={view}
        onChange={setView}
        items={[
          { value: "class", label: t("classroom.timetable.byClass") },
          { value: "school", label: t("classroom.timetable.wholeSchool") },
        ]}
      />
      {issues.length > 0 && (
        <div className="mb-5 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm no-print">
          <p className="mb-1 flex items-center gap-2 font-semibold text-warning">
            <AlertTriangle className="h-4 w-4" /> {t("classroom.timetable.conflicts")} ({pickNum(conflicts.data, "total") || issues.length})
          </p>
          <ul className="list-inside list-disc text-muted-foreground">
            {issues.slice(0, 5).map((i, n) => (
              <li key={n}>{String(i.message ?? i.type ?? "")}</li>
            ))}
          </ul>
        </div>
      )}
      {view === "class" ? (
        <>
          {!noClasses && (
            <div className="mb-4 grid gap-3 no-print sm:grid-cols-2">
              <ClassSectionPicker compact autoSelect={false} value={{ classId, sectionId }} onChange={(v) => { setClassId(v.classId); setSectionId(v.sectionId); }} />
            </div>
          )}
          {!noClasses && (noSubjects || noTeachers) && (
            <div className="surface mb-4 p-2 no-print" data-testid="timetable-needs">
              <NeedFirst
                compact
                title={t("setup.needSubjectsTitle")}
                body={t("setup.needSubjectsTimetable", { s: subjectsQ.subjects.length, t: teachersQ.teachers.length })}
                links={[...(noSubjects ? [{ to: "subjects", label: t("setup.goSubjects") }] : []), ...(noTeachers ? [{ to: "teachers?add=1", label: t("setup.goTeachers") }] : [])]}
              />
            </div>
          )}
          {pickedLabel && sectionId && !q.initialLoading && (
            <p className="mb-3 flex flex-wrap items-baseline gap-x-2 text-sm text-muted-foreground" data-testid="timetable-summary">
              <span className="font-display text-base font-semibold text-foreground">{shown.cls(pickedLabel)}</span>
              <span>{entries.length ? t("classroom.timetable.weeklyPeriods", { n: entries.length }) : t("school.structure.ttEmptyHint")}</span>
            </p>
          )}
          <div className="surface p-3 sm:p-5">
            {noClasses ? (
              <NeedFirst body={t("setup.needClassTimetable")} links={[{ to: "classes", label: t("setup.goClasses") }]} />
            ) : !classId || !sectionId ? (
              <EmptyState icon={<CalendarDays className="h-7 w-7" />} title={t("classroom.timetable.pickClass")} />
            ) : q.initialLoading ? (
              <Spinner />
            ) : q.error && !q.data ? (
              <ErrorState error={q.error} onRetry={() => void q.reload()} />
            ) : (
              <TimetableGrid
                entries={entries}
                workingDays={schoolDays}
                onAdd={(dayOfWeek, periodNumber) => {
                  const prev = entries.filter((e) => Number(e.periodNumber) === periodNumber)[0];
                  const day = entries.filter((e) => Number(e.dayOfWeek) === dayOfWeek);
                  setEdit({ entry: { dayOfWeek, periodNumber, ...slotTimes(periodNumber, prev, day) }, classId, sectionId, siblings: entries });
                }}
                onEdit={(entry) => setEdit({ entry, classId, sectionId, siblings: entries })}
              />
            )}
          </div>
        </>
      ) : (
        <WholeSchool onEdit={(entry, cid, sid, siblings) => setEdit({ entry, classId: cid, sectionId: sid, siblings })} />
      )}
      {edit && <EntryForm entry={edit.entry} classId={edit.classId} sectionId={edit.sectionId} siblings={edit.siblings} onClose={() => setEdit(null)} />}
    </div>
  );
}

const toMin = (hhmm: unknown) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm ?? ""));
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};
const toHHMM = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const overlaps = (aStart: number, aEnd: number, e: Rec) => aStart < toMin(e.endTime) && toMin(e.startTime) < aEnd;

/**
 * Times for a new period, so the form opens with times that can be saved as they are:
 *  1. the times this period number has elsewhere (another day or section), when free on this day;
 *  2. otherwise straight after the latest earlier period of this day (so a break or a long period is respected),
 *     for the school's usual period length, cut short when the next period starts sooner;
 *  3. with nothing to go by: school starts 08:00, 40-minute periods.
 * `day` = the periods this section already has on that day.
 */
export function slotTimes(periodNumber: number, prev?: Rec, day: Rec[] = []): { startTime: string; endTime: string } {
  const taken = day.filter((e) => Number.isFinite(toMin(e.startTime)) && Number.isFinite(toMin(e.endTime)));
  if (prev?.startTime && prev?.endTime && !taken.some((e) => overlaps(toMin(prev.startTime), toMin(prev.endTime), e)))
    return { startTime: String(prev.startTime), endTime: String(prev.endTime) };
  const usual = prev?.startTime && prev?.endTime ? toMin(prev.endTime) - toMin(prev.startTime) : NaN;
  const lengths = taken.map((e) => toMin(e.endTime) - toMin(e.startTime)).filter((n) => n > 0).sort((a, b) => a - b);
  const length = usual > 0 ? usual : (lengths[Math.floor((lengths.length - 1) / 2)] ?? 40);
  const before = taken.filter((e) => Number(e.periodNumber) < periodNumber);
  let start = before.length ? Math.max(...before.map((e) => toMin(e.endTime))) : 8 * 60 + Math.max(0, periodNumber - 1) * 40;
  // Still on top of something (periods numbered out of order): move past it.
  for (let i = 0; i < taken.length; i++) {
    const hit = taken.find((e) => overlaps(start, start + 5, e));
    if (!hit) break;
    start = toMin(hit.endTime);
  }
  const next = Math.min(...taken.map((e) => toMin(e.startTime)).filter((m) => m > start), Infinity);
  return { startTime: toHHMM(start), endTime: toHHMM(Math.min(start + length, next)) };
}

/** The period of this section that the chosen day and times run into (for "Period 6 ends at 12:30"). */
export function clashingPeriod(form: { dayOfWeek: string | number; startTime: string; endTime: string }, siblings: Rec[], selfId?: unknown): Rec | undefined {
  return siblings.find((e) => e.id !== selfId && Number(e.dayOfWeek) === Number(form.dayOfWeek) && overlaps(toMin(form.startTime), toMin(form.endTime), e));
}

/** One day, every class-section: rows are sections, columns are periods. */
function WholeSchool({ onEdit }: { onEdit: (entry: Rec, classId: string, sectionId: string, siblings: Rec[]) => void }) {
  const { t, tx } = useI18n();
  const { classes, initialLoading: classesLoading } = useClasses();
  const today = new Date().getDay();
  // Only the school's own working days are offered (a period on another day stays visible in the class view).
  const schoolDays = useSchoolDays();
  const WEEK = useMemo(() => gridDays([], schoolDays), [schoolDays]);
  const [picked, setDay] = useState<number | null>(null);
  const day = picked !== null && WEEK.includes(picked) ? picked : WEEK.includes(today) ? today : WEEK[0]!;
  const [chosen, setChosen] = useState(false);
  const [tried, setTried] = useState(0);
  const q = useApi<unknown>(E.timetable.list, { dayOfWeek: day });
  const entries = normalizeEntries(q.data);
  // Opened on a day off (a weekend)? Move on to the next day that has periods instead of showing an empty table.
  useEffect(() => {
    if (chosen || q.loading || q.error || !q.data || entries.length > 0 || tried >= WEEK.length - 1) return;
    setTried((n) => n + 1);
    setDay(WEEK[(WEEK.indexOf(day) + 1) % WEEK.length]!);
  }, [chosen, q.loading, q.error, q.data, entries.length, tried, WEEK, day]);
  const rows = classes.flatMap((c) => c.sections.map((s) => ({ classId: c.id, sectionId: s.id, label: shown.clsSec(c.name, s.name) })));
  const periods = Array.from({ length: Math.max(8, ...entries.map((e) => Number(e.periodNumber) || 0)) }, (_, i) => i + 1);
  const ofSection = (sid: string) => entries.filter((e) => String(e.sectionId ?? e.section?.id) === sid);
  const at = (sid: string, p: number) => entries.find((e) => String(e.sectionId ?? e.section?.id) === sid && Number(e.periodNumber) === p);
  const timeOf = (p: number) => {
    const e = entries.find((x) => Number(x.periodNumber) === p);
    return e ? `${e.startTime}–${e.endTime}` : "";
  };
  return (
    <div className="surface p-3 sm:p-5">
      <ChipGroup
        single
        className="mb-4 no-print"
        label={t("classroom.timetable.day")}
        value={[String(day)]}
        onChange={(v) => { setChosen(true); setDay(Number(v[0])); }}
        options={WEEK.map((d) => ({ value: String(d), label: tx(`enums.day.${d}`) + (d === today ? ` · ${t("classroom.timetable.today")}` : "") }))}
      />
      {classesLoading || q.initialLoading ? (
        <Spinner />
      ) : q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      ) : rows.length === 0 ? (
        <NeedFirst body={t("setup.needClassTimetable")} links={[{ to: "classes", label: t("setup.goClasses") }]} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-separate border-spacing-1 text-sm" aria-label={`${t("classroom.timetable.wholeSchool")} — ${tx(`enums.day.${day}`)}`}>
            <thead>
              <tr>
                <th scope="col" className="sticky start-0 z-10 bg-card px-2 py-1 text-start text-xs font-semibold text-muted-foreground">{t("classroom.timetable.classSection")}</th>
                {periods.map((p) => (
                  <th key={p} scope="col" className="px-1 py-1 text-center text-xs font-semibold text-muted-foreground">
                    {t("classroom.timetable.period", { n: p })}
                    <span className="block font-normal ltr-nums">{timeOf(p)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.sectionId}>
                  <th scope="row" className="sticky start-0 z-10 whitespace-nowrap bg-card px-2 text-start font-medium">{r.label}</th>
                  {periods.map((p) => {
                    const e = at(r.sectionId, p);
                    return (
                      <td key={p} className="p-0 align-top">
                        {e ? (
                          <button type="button" onClick={() => onEdit(e, r.classId, r.sectionId, ofSection(r.sectionId))} className="h-full min-h-[56px] w-full rounded-lg border bg-primary/5 p-1.5 text-start transition hover:border-primary">
                            <span className="block truncate text-xs font-semibold">{shown.subject(pickStr(e, "subject.name"))}</span>
                            <span className="block truncate text-[11px] text-muted-foreground">{pickStr(e, "teacher.name")}</span>
                            {e.roomNumber ? <span className="block truncate text-[11px] text-muted-foreground">{String(e.roomNumber)}</span> : null}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onEdit({ dayOfWeek: day, periodNumber: p, ...slotTimes(p, entries.find((x) => Number(x.periodNumber) === p), ofSection(r.sectionId)) }, r.classId, r.sectionId, ofSection(r.sectionId))}
                            className="flex min-h-[56px] w-full items-center justify-center rounded-lg border border-dashed text-muted-foreground transition hover:border-primary hover:bg-primary/5 hover:text-primary no-print"
                            aria-label={`${t("classroom.timetable.addPeriod")} — ${r.label} · ${tx(`enums.day.${day}`)} ${p}`}
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function EntryForm({ entry, classId, sectionId, siblings, onClose }: { entry: Rec; classId: string; sectionId: string; siblings: Rec[]; onClose: () => void }) {
  const { t, tx, locale } = useI18n();
  const toast = useToast();
  const { subjectOptions } = useSubjects();
  const { teacherOptions } = useTeachersList();
  const isNew = !entry.id;
  const [form, setForm] = useState({
    subjectId: String(entry.subjectId ?? ""),
    teacherId: String(entry.teacherId ?? entry.teacher?.id ?? ""),
    dayOfWeek: String(entry.dayOfWeek ?? 1),
    periodNumber: String(entry.periodNumber ?? 1),
    startTime: String(entry.startTime ?? "08:00"),
    endTime: String(entry.endTime ?? "08:40"),
    roomNumber: String(entry.roomNumber ?? ""),
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const body = () => ({
    classId,
    sectionId,
    subjectId: form.subjectId,
    teacherId: form.teacherId,
    dayOfWeek: Number(form.dayOfWeek),
    periodNumber: Number(form.periodNumber),
    startTime: form.startTime,
    endTime: form.endTime,
    roomNumber: form.roomNumber || null,
    academicYear: currentAcademicYear(),
  });
  const done = (msg: string) => {
    toast.success(msg);
    invalidate(E.timetable.list, E.timetable.conflicts);
    onClose();
  };
  const save = useMutation(() => (isNew ? api.post<Rec>(E.timetable.list, body()) : api.put<Rec>(E.timetable.entry(String(entry.id)), body())), {
    onSuccess: ({ data }) => {
      const warnings = asList<string>(data?.warnings);
      if (warnings.length) toast.info(t("classroom.timetable.warnings"), warnings.map(String).join(" · "));
      done(t("common.savedOk"));
    },
  });
  const del = useMutation(() => api.delete(E.timetable.entry(String(entry.id))), { onSuccess: () => done(t("common.deletedOk")) });
  const { confirm, dialog } = useConfirm();
  const [missing, setMissing] = useState(false);
  const fe = { ...save.fieldErrors };
  if (missing && !form.subjectId) fe.subjectId = t("school.structure.ttNeedSubject");
  if (missing && !form.teacherId) fe.teacherId = t("school.structure.ttNeedTeacher");
  const trySave = () => {
    if (!form.subjectId || !form.teacherId) return setMissing(true);
    void save.run();
  };
  const rawClashes = clashMessages(save.error?.details);
  // The section already has a period then: point at the two time boxes and say from when it is free.
  if (rawClashes.some((c) => c.type === "SECTION_SLOT")) {
    const other = clashingPeriod(form, siblings, entry.id);
    fe.startTime = other
      ? t("classroom.timetable.startAfter", { n: Number(other.periodNumber), from: String(other.startTime), to: String(other.endTime) })
      : t("classroom.timetable.changeTime");
  }
  const timeClash = rawClashes.some((c) => c.type === "SECTION_SLOT");
  const clashes = rawClashes.map((c) => (c.type ? tx(`classroom.timetable.clashType.${c.type}`) + (c.text && (locale === "en" || /[\u0600-\u06FF]/.test(c.text)) ? ` ${c.text}` : "") : c.text));
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={isNew ? t("classroom.timetable.addPeriod") : t("classroom.timetable.editPeriod")}
      footer={
        <>
          {!isNew && (
            <Button variant="ghost" className="text-destructive sm:me-auto" loading={del.pending} onClick={async () => { if (await confirm({ title: t("common.confirmDelete"), danger: true, confirmLabel: t("common.delete") })) void del.run(); }}>
              <Trash2 /> {t("common.delete")}
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={save.pending} onClick={trySave}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {/* A clash has its own explained list below; don't repeat it as a second red box. */}
        <FormError message={clashes.length ? del.error?.message : (save.error?.message ?? del.error?.message)} />
        {dialog}
        {clashes.length > 0 && (
          <ul className="space-y-1.5 rounded-lg bg-destructive/10 p-3 text-sm text-destructive" role="alert">
            <li className="font-semibold">{t("classroom.timetable.clashBlocked")}</li>
            {clashes.map((c, i) => (
              <li key={i} className="flex gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span>{c}</span>
              </li>
            ))}
          </ul>
        )}
        <FormGrid>
          <Field label={t("common.subject")} error={fe.subjectId}>
            <Select value={form.subjectId} onChange={set("subjectId")} options={subjectOptions} placeholder={t("common.selectSubject")} />
          </Field>
          <Field label={t("common.teacher")} error={fe.teacherId}>
            <Select value={form.teacherId} onChange={set("teacherId")} options={teacherOptions} placeholder={t("common.selectTeacher")} />
          </Field>
          <Field label={t("classroom.timetable.day")}>
            <Select value={form.dayOfWeek} onChange={set("dayOfWeek")} options={[1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: tx(`enums.day.${d}`) }))} />
          </Field>
          <Field label={t("classroom.timetable.periodNo")} error={fe.periodNumber}>
            <Input type="number" min={0} max={20} value={form.periodNumber} onChange={set("periodNumber")} />
          </Field>
          <Field label={t("classroom.timetable.start")} error={fe.startTime}>
            <Input type="time" value={form.startTime} onChange={set("startTime")} />
          </Field>
          <Field label={t("classroom.timetable.end")} error={fe.endTime}>
            <Input type="time" value={form.endTime} onChange={set("endTime")} className={timeClash && !fe.endTime ? "border-destructive" : undefined} />
          </Field>
          <Field label={t("classroom.timetable.room")} optional>
            <Input value={form.roomNumber} onChange={set("roomNumber")} />
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}

/**
 * Clash details from the API: { clashes: [{ type, message }] } or { "entries.0": ["TEACHER_BUSY: …", …] }.
 * Only real clashes — field validation errors (e.g. a bad time) are shown under their fields instead.
 */
export function clashMessages(details: unknown): Array<{ type: string | null; text: string }> {
  if (!details || typeof details !== "object") return [];
  const d = details as Rec;
  const TYPES = ["SECTION_SLOT", "TEACHER_BUSY", "ROOM_BUSY"];
  if (Array.isArray(d.clashes))
    return (d.clashes as Rec[]).map((c) => ({ type: TYPES.includes(String(c?.type)) ? String(c.type) : null, text: String(c?.message ?? "") })).filter((c) => c.type || c.text);
  return Object.values(d)
    .flatMap((v) => (Array.isArray(v) ? v : []))
    .filter((c): c is string => typeof c === "string")
    .map((c) => /^([A-Z_]+):\s*(.*)$/.exec(c))
    .filter((m): m is RegExpExecArray => !!m && TYPES.includes(m[1]))
    .map((m) => ({ type: m[1], text: m[2] }));
}
