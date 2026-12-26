"use client";
/** Create or edit a homework assignment (teacher). */
import { useRef, useState } from "react";
import { CalendarClock, ChevronDown, PenSquare } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useMutation } from "@/lib/api/hooks";
import type { Rec } from "@/lib/api/types";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { ClassSectionPicker, shortClassLabel, type ClassSel } from "@/components/feature/ClassSectionPicker";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { FilePicker, toAttachments, type Attachment } from "@/components/ui/file-picker";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { cn, dateInputToISO, fieldErrorUnder, isoToDateTimeInput, todayISODate } from "@/lib/utils";

/** Evening of the day `days` from today, in Pakistan time, for the datetime-local input. */
function dueIn(days: number): string {
  return `${todayISODate(new Date(Date.now() + days * 86400000))}T20:00`;
}

/** Due date for the datetime-local input, in Pakistan time (default: tomorrow 8:00 pm PKT). */
function toLocalInput(v?: unknown): string {
  if (v) return isoToDateTimeInput(String(v));
  return dueIn(1);
}

type Quick = "1" | "2" | "7" | "own";
type Missing = "class" | "subject" | "title" | "description" | "dueDate";

export function HomeworkForm({ homework, initial, onClose }: { homework?: Rec | null; initial?: Partial<ClassSel>; onClose: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const editing = !!homework;
  const { classes } = useClasses();
  const [sel, setSel] = useState<ClassSel>({
    classId: String(homework?.classId ?? homework?.class?.id ?? initial?.classId ?? ""),
    sectionId: String(homework?.sectionId ?? homework?.section?.id ?? initial?.sectionId ?? ""),
    subjectId: String(homework?.subjectId ?? homework?.subject?.id ?? initial?.subjectId ?? ""),
  });
  const [form, setForm] = useState({
    title: String(homework?.title ?? ""),
    description: String(homework?.description ?? ""),
    dueDate: toLocalInput(homework?.dueDate),
    maxMarks: homework?.maxMarks != null ? String(homework.maxMarks) : "",
  });
  const [quick, setQuick] = useState<Quick>(editing ? "own" : "1");
  const [files, setFiles] = useState<Attachment[]>(toAttachments(homework?.attachments));
  const [more, setMore] = useState(editing && (homework?.maxMarks != null || toAttachments(homework?.attachments).length > 0));
  const [missing, setMissing] = useState<Missing | null>(null);
  const body = useRef<HTMLDivElement>(null);

  const cls = classes.find((c) => c.id === sel.classId);
  const classLabel = cls ? shortClassLabel(cls.name, cls.sections.find((s) => s.id === sel.sectionId)?.name) : "";

  const m = useMutation(
    () => {
      const base = {
        title: form.title.trim(),
        description: form.description.trim(),
        dueDate: dateInputToISO(form.dueDate),
        maxMarks: form.maxMarks ? Number(form.maxMarks) : null,
        attachments: files,
      };
      return editing
        ? api.put(E.homework.one(String(homework!.id)), base)
        : api.post(E.homework.list, { ...base, classId: sel.classId, sectionId: sel.sectionId, subjectId: sel.subjectId });
    },
    {
      onSuccess: () => {
        if (editing) toast.success(t("common.savedOk"));
        else toast.success(t("classroom.homework.givenTo", { class: `\u2068${classLabel}\u2069` }), t("classroom.homework.givenBody", { date: f.dateTime(dateInputToISO(form.dueDate)) }));
        invalidate(E.homework.list, E.teacher.dashboard);
        onClose();
      },
    }
  );
  const fe = m.fieldErrors;

  /** The button is always live: a tap with something missing points at the first gap. */
  const submit = () => {
    const gap: Missing | null =
      !editing && (!sel.classId || !sel.sectionId)
        ? "class"
        : !editing && !sel.subjectId
          ? "subject"
          : form.title.trim().length < 2
            ? "title"
            : !form.description.trim()
              ? "description"
              : !form.dueDate
                ? "dueDate"
                : null;
    setMissing(gap);
    if (gap) {
      requestAnimationFrame(() => {
        const el = body.current?.querySelector<HTMLElement>(`[data-field="${gap}"]`);
        el?.scrollIntoView({ block: "center", behavior: "smooth" });
        el?.querySelector<HTMLElement>("input,textarea,button")?.focus({ preventScroll: true });
      });
      return;
    }
    void m.run();
  };
  const need = (k: Missing, msg: string) => (missing === k ? msg : undefined);

  const quickOptions: { value: Quick; label: string }[] = [
    { value: "1", label: t("classroom.homework.dueTomorrow") },
    { value: "2", label: t("classroom.homework.dueIn2") },
    { value: "7", label: t("classroom.homework.dueWeek") },
    { value: "own", label: t("classroom.homework.dueOwn") },
  ];

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={editing ? t("classroom.homework.edit") : t("classroom.homework.give")}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={submit} loading={m.pending} data-testid="homework-submit">
            <PenSquare />
            {editing ? t("common.saveChanges") : classLabel ? t("classroom.homework.giveTo", { class: `\u2068${classLabel}\u2069` }) : t("classroom.homework.give")}
          </Button>
        </>
      }
    >
      <div className="space-y-5" ref={body}>
        {!editing && (
          <div data-field={missing === "subject" ? "subject" : "class"}>
            <FormGrid cols={3}>
              <ClassSectionPicker
                value={sel}
                onChange={(v) => {
                  setSel(v);
                  if (missing === "class" || missing === "subject") setMissing(null);
                }}
                withSubject
              />
            </FormGrid>
            {(missing === "class" || missing === "subject") && (
              <p role="alert" className="mt-1.5 text-[13px] font-medium text-destructive">
                {missing === "class" ? t("classroom.homework.needClass") : t("classroom.homework.needSubject")}
              </p>
            )}
          </div>
        )}
        <div data-field="title">
          <Field label={t("classroom.homework.what")} error={fe.title ?? need("title", t("classroom.homework.needTitle"))}>
            <Input value={form.title} maxLength={200} placeholder={t("classroom.homework.titlePh")} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </Field>
        </div>
        <div data-field="description">
          <Field label={t("classroom.homework.instructions")} error={fe.description ?? need("description", t("classroom.homework.needInstructions"))}>
            <Textarea rows={4} value={form.description} maxLength={10000} placeholder={t("classroom.homework.instructionsPh")} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
        </div>
        <div data-field="dueDate">
          <p className="mb-1.5 flex items-center gap-1.5 text-sm font-medium">
            <CalendarClock className="h-4 w-4 text-area-sky" aria-hidden /> {t("classroom.homework.handInBy")}
          </p>
          <ChipGroup
            single
            label={t("classroom.homework.handInBy")}
            options={quickOptions}
            value={[quick]}
            onChange={([v]) => {
              if (!v) return;
              setQuick(v);
              if (v !== "own") setForm((p) => ({ ...p, dueDate: dueIn(Number(v)) }));
            }}
          />
          {quick === "own" ? (
            <Field label={t("common.dueDate")} className="mt-3" error={fe.dueDate ?? need("dueDate", t("classroom.homework.needDue"))}>
              <Input type="datetime-local" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
            </Field>
          ) : (
            <p className="mt-2 text-[13px] text-muted-foreground">
              {t("classroom.homework.dueAt", { date: f.dateTime(dateInputToISO(form.dueDate)) })}
              {fe.dueDate && <span className="ms-2 font-medium text-destructive">{fe.dueDate}</span>}
            </p>
          )}
        </div>

        <div className="rounded-2xl border">
          <button
            type="button"
            aria-expanded={more}
            onClick={() => setMore(!more)}
            className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl px-4 py-2.5 text-start text-sm font-medium hover:bg-muted/50"
            data-testid="homework-more"
          >
            <span>
              {t("classroom.homework.moreOptions")}
              <span className="ms-2 font-normal text-muted-foreground">{t("classroom.homework.moreOptionsHint")}</span>
            </span>
            <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", more && "rotate-180")} aria-hidden />
          </button>
          {(more || !!fe.maxMarks || !!fieldErrorUnder(fe, "attachments")) && (
            <div className="space-y-4 border-t p-4">
              <Field label={t("classroom.homework.maxMarks")} optional error={fe.maxMarks} hint={t("classroom.homework.maxMarksHint")}>
                <Input type="number" inputMode="numeric" className="sm:w-40" min={1} max={1000} value={form.maxMarks} onChange={(e) => setForm({ ...form, maxMarks: e.target.value })} />
              </Field>
              <div>
                <p className="mb-1.5 text-sm font-medium">{t("classroom.homework.attachments")}</p>
                <FilePicker value={files} onChange={setFiles} max={5} />
                {fieldErrorUnder(fe, "attachments") && <p role="alert" className="mt-1.5 text-xs font-medium text-destructive">{fieldErrorUnder(fe, "attachments")}</p>}
              </div>
            </div>
          )}
        </div>
        <FormError message={m.error && !Object.keys(fe).length ? m.error.message : undefined} />
      </div>
    </Modal>
  );
}
