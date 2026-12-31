"use client";
/**
 * Parent-teacher meetings (Phase 2, free): teacher agenda + availability, parent booking per
 * child, and the principal/admin PTM day with its bookings report.
 */
import { useUrlTab } from "@/lib/hooks/useUrlTab";
import { useMemo, useState } from "react";
import Link from "next/link";
import { CalendarClock, CalendarPlus, Check, ChevronDown, Clock, MapPin, MessageCircle, NotebookPen, Phone, Plus, Trash2, UserRound, Users, Video, XCircle } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, num } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useTeachersList } from "@/lib/hooks/school";
import { shown } from "@/lib/i18n/names";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn, isoToDateInput, pktToISO, todayISODate } from "@/lib/utils";
import { JoinButton } from "@/components/feature/live/LiveParts";
import { AreaIcon } from "@/components/ui/area-icon";
import { Avatar } from "@/components/ui/avatar";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { DateField } from "@/components/ui/date-field";

export const bookingTone = (s?: string): Tone => (s === "BOOKED" ? "info" : s === "COMPLETED" ? "success" : s === "NO_SHOW" ? "danger" : s === "CANCELLED" ? "warning" : "neutral");
const refreshPtm = () => invalidate("/ptm");
/** PKT calendar day, `plus` days from today (slots are school-time days on the server too). */
const todayLocal = (plus = 0) => todayISODate(new Date(Date.now() + plus * 86400000));

/** Group items by local calendar day (for slot pickers and agendas). */
function byDay<T extends Rec>(items: T[], key = "startAt"): Array<[string, T[]]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = isoToDateInput(String(it[key]));
    m.set(k, [...(m.get(k) ?? []), it]);
  }
  return [...m.entries()];
}

/** "Today · Saturday, 2 January", "Tomorrow · …" or the plain long day. */
function useDayHeading() {
  const { t } = useI18n();
  const f = useFormat();
  return (iso: unknown) => {
    const day = isoToDateInput(String(iso));
    return day === todayLocal() ? `${t("live.day.today")} · ${f.longDay(iso)}` : day === todayLocal(1) ? `${t("live.day.tomorrow")} · ${f.longDay(iso)}` : f.longDay(iso);
  };
}

function DayHeading({ children, note }: { children: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 ps-1">
      <h2 className="font-display text-sm font-semibold">{children}</h2>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

const chipClass = (on: boolean) =>
  cn(
    "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 py-1.5 text-sm font-medium transition duration-150 active:scale-[0.97]",
    on ? "border-primary bg-primary text-primary-foreground shadow-soft dark:shadow-none" : "border-border bg-card text-foreground/85 hover:border-primary/40 hover:bg-primary/[.05]"
  );

// ── Booking row (all roles) ──

export function BookingRow({ b, view, actions, showDay = true }: { b: Rec; view: "TEACHER" | "PARENT" | "STAFF"; actions?: React.ReactNode; showDay?: boolean }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const online = b.mode === "ONLINE";
  const status = String(b.status);
  const cancelled = status === "CANCELLED";
  return (
    <li className={cn("surface relative overflow-hidden p-4 sm:p-5", cancelled && "opacity-75")}>
      <span aria-hidden className={cn("absolute inset-y-0 start-0 w-1", status === "BOOKED" ? "bg-area-indigo" : status === "COMPLETED" ? "bg-success" : status === "NO_SHOW" ? "bg-destructive" : "bg-border")} />
      <div className="flex items-start gap-3.5">
        <div className="flex w-[72px] shrink-0 flex-col items-center justify-center rounded-[14px] bg-area-indigo/[.12] px-1.5 py-2 text-center text-area-indigo dark:bg-area-indigo/[.16]">
          <bdi className="font-display text-[15px] font-semibold leading-tight">{f.time(b.startAt)}</bdi>
          {showDay && <span className="mt-0.5 text-[11px] font-medium leading-tight">{f.dayMonth(b.startAt)}</span>}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
            <p className={cn("min-w-0 font-display text-base font-semibold leading-snug", cancelled && "line-through")} dir="auto">
              {view === "PARENT" ? t("ptm.booking.with", { name: String(b.teacherName ?? "") }) : t("ptm.booking.about", { name: String(b.studentName ?? "") })}
              {b.studentClass && view !== "PARENT" ? (
                <span className="block font-sans text-sm font-normal text-muted-foreground sm:inline">
                  <span className="max-sm:hidden">{" · "}</span>
                  <bdi className="whitespace-nowrap">{b.studentClassName ? shown.clsSec(b.studentClassName, b.studentSectionName) : String(b.studentClass)}</bdi>
                </span>
              ) : null}
            </p>
            <Badge tone={bookingTone(status)}>
              {(status === "BOOKED" || status === "COMPLETED") && <Check className="h-3 w-3" strokeWidth={3} aria-hidden />}
              {tx(`ptm.status.${b.status}`)}
            </Badge>
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground" dir="auto">
            {view === "PARENT" ? t("ptm.booking.about", { name: String(b.studentName ?? "") }) : t("ptm.booking.parent", { name: String(b.parentName ?? "") })}
            {view === "STAFF" ? ` · ${String(b.teacherName ?? "")}` : ""}
          </p>
          <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-4 w-4 shrink-0 text-area-indigo" aria-hidden />
              {showDay && <span>{f.longDay(b.startAt)}</span>}
              <bdi className="font-medium">
                {f.time(b.startAt)} – {f.time(b.endAt)}
              </bdi>
            </span>
            <span className="inline-flex items-center gap-1.5">
              {online ? <Video className="h-4 w-4 shrink-0 text-area-indigo" aria-hidden /> : <MapPin className="h-4 w-4 shrink-0 text-area-indigo" aria-hidden />}
              <span dir="auto">
                {tx(`ptm.mode.${b.mode}`)}
                {!online && b.location ? ` · ${String(b.location)}` : ""}
              </span>
            </span>
          </p>
          {b.agenda && (
            <p className="mt-2 text-sm" dir="auto">
              <span className="text-muted-foreground">{t("ptm.booking.agenda")}: </span>
              {String(b.agenda)}
            </p>
          )}
          {b.teacherNotes && (
            <div className="mt-2 rounded-xl bg-muted/60 p-3 text-sm" dir="auto">
              <p className="text-xs font-semibold text-muted-foreground">{t("ptm.booking.notes")}</p>
              <p className="whitespace-pre-line">{String(b.teacherNotes)}</p>
            </div>
          )}
          {view === "PARENT" && status === "BOOKED" && (
            <p className={cn("mt-2 text-xs", b.canChange ? "text-muted-foreground" : "text-warning")}>{b.canChange ? t("ptm.booking.deadline", { time: f.dateTime(b.changeDeadline) }) : t("ptm.booking.locked")}</p>
          )}
        </div>
      </div>
      {(actions || (view !== "PARENT" && b.parentPhone)) && (
        <div className="mt-3.5 flex flex-wrap items-center gap-2 empty:hidden sm:ps-[86px]">
          {view !== "PARENT" && b.parentPhone ? (
            <Button size="sm" variant="outline" asChild>
              <a href={`tel:${String(b.parentPhone).replace(/[^\d+]/g, "")}`} aria-label={`${t("ptm.booking.phone")}: ${String(b.parentPhone)}`}>
                <Phone /> <bdi className="ltr-nums">{String(b.parentPhone)}</bdi>
              </a>
            </Button>
          ) : null}
          {actions}
        </div>
      )}
    </li>
  );
}

function CancelBookingButton({ b }: { b: Rec }) {
  const { t } = useI18n();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const m = useMutation(() => api.post(E.ptm.bookingCancel(String(b.id)), {}), {
    onSuccess: () => {
      toast.success(t("ptm.booking.cancelled"));
      refreshPtm();
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="ms-auto text-destructive hover:bg-destructive/10 hover:text-destructive"
        loading={m.pending}
        onClick={async () => {
          if (await confirm({ title: t("ptm.booking.cancel"), body: t("ptm.booking.cancelConfirm"), danger: true, confirmLabel: t("ptm.booking.cancel"), cancelLabel: t("ptm.booking.keep") })) void m.run();
        }}
      >
        <XCircle /> {t("ptm.booking.cancel")}
      </Button>
      {dialog}
    </>
  );
}

/** Bookings under one heading per day. */
function BookingDays({ items, view, actionsFor }: { items: Rec[]; view: "TEACHER" | "PARENT"; actionsFor: (b: Rec) => React.ReactNode }) {
  const heading = useDayHeading();
  return (
    <div className="space-y-5">
      {byDay(items).map(([day, list]) => (
        <section key={day}>
          <DayHeading>{heading(list[0]!.startAt)}</DayHeading>
          <ul className="space-y-3">
            {list.map((b) => (
              <BookingRow key={String(b.id)} b={b} view={view} showDay={false} actions={actionsFor(b)} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

// ── Teacher ──

function NotesDialog({ b, onClose }: { b: Rec; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [notes, setNotes] = useState(String(b.teacherNotes ?? ""));
  const [share, setShare] = useState(!!b.notesVisibleToParent);
  const [status, setStatus] = useState<string>(b.status === "BOOKED" ? "COMPLETED" : String(b.status));
  const m = useMutation(() => api.patch(E.ptm.booking(String(b.id)), { status, teacherNotes: notes.trim() || null, notesVisibleToParent: share }), {
    onSuccess: () => {
      toast.success(t("common.savedOk"));
      refreshPtm();
      onClose();
    },
  });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("ptm.booking.notes")}
      description={t("ptm.booking.about", { name: String(b.studentName ?? "") })}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} onClick={() => void m.run()}>
            {t("ptm.booking.saveNotes")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div role="radiogroup" aria-label={t("ptm.booking.didMeet")} className="flex flex-wrap gap-2">
          {(["COMPLETED", "NO_SHOW"] as const).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={status === s} onClick={() => setStatus(s)} className={chipClass(status === s)}>
              {status === s && <Check className="h-4 w-4" strokeWidth={2.5} aria-hidden />}
              {s === "COMPLETED" ? t("ptm.booking.markMet") : t("ptm.booking.markNoShow")}
            </button>
          ))}
        </div>
        <Field label={t("ptm.booking.notes")} optional>
          <Textarea rows={5} value={notes} maxLength={5000} placeholder={t("ptm.booking.notesPh")} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <Checkbox checked={share} onChange={(e) => setShare(e.target.checked)} /> {t("ptm.booking.share")}
        </label>
        <FormError message={m.error?.message} />
      </div>
    </Modal>
  );
}

/** A number picked from a few chips; "Other" opens a number box. */
function NumberChips({ label, options, value, onChange, unit, min, max, error }: { label: string; options: number[]; value: string; onChange: (v: string) => void; unit?: (n: number) => string; min: number; max: number; error?: string }) {
  const { t } = useI18n();
  const [other, setOther] = useState(!options.includes(Number(value)));
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium">{label}</p>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
        {options.map((n) => {
          const on = !other && Number(value) === n;
          return (
            <button key={n} type="button" role="radio" aria-checked={on} className={chipClass(on)} onClick={() => (setOther(false), onChange(String(n)))}>
              {unit ? unit(n) : n}
            </button>
          );
        })}
        <button type="button" role="radio" aria-checked={other} className={chipClass(other)} onClick={() => setOther(true)}>
          {t("ptm.slot.other")}
        </button>
        {other && <Input aria-label={label} className="w-24" type="number" inputMode="numeric" min={min} max={max} value={value} onChange={(e) => onChange(e.target.value)} />}
      </div>
      {error && <FormError message={error} />}
    </div>
  );
}

function PublishSlotsDialog({ onClose, teacherId }: { onClose: () => void; teacherId?: string }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const events = useApi<Rec[]>(E.ptm.events, { when: "upcoming" });
  const eventOpts = asList<Rec>(events.data).map((e) => ({ value: String(e.id), label: `${String(e.title)} · ${String(e.date)}` }));
  const [form, setForm] = useState({ eventId: "", date: todayLocal(1), startTime: "14:00", durationMinutes: "15", count: "4", gapMinutes: "0", mode: "IN_PERSON", location: "" });
  const [more, setMore] = useState(false);
  const [asked, setAsked] = useState(false);
  const set = (p: Partial<typeof form>) => setForm((f) => ({ ...f, ...p }));
  const m = useMutation(
    () =>
      api.post<Rec[]>(E.ptm.slots, {
        ...(form.eventId ? { eventId: form.eventId } : {}),
        ...(teacherId ? { teacherId } : {}),
        date: form.date,
        startTime: form.startTime,
        durationMinutes: Number(form.durationMinutes),
        count: Number(form.count),
        gapMinutes: Number(form.gapMinutes) || 0,
        mode: form.mode,
        location: form.location.trim() || null,
      }),
    {
      onSuccess: (r) => {
        toast.success(t("ptm.slot.published", { n: asList(r.data).length }));
        refreshPtm();
        onClose();
      },
    }
  );
  const fe = m.fieldErrors;
  const ready = !!form.date && !!form.startTime;
  const dur = Number(form.durationMinutes);
  const count = Number(form.count);
  const total = count > 0 && dur > 0 ? count * dur + (count - 1) * (Number(form.gapMinutes) || 0) : 0;
  const startIso = ready ? pktToISO(form.date, form.startTime) : null;
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("ptm.slot.publish")}
      description={t("ptm.slot.intro")}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} onClick={() => (ready ? void m.run() : setAsked(true))}>
            {t("ptm.slot.publish")}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {eventOpts.length > 0 && (
          <Field label={t("ptm.slot.ptmDay")}>
            <Select
              value={form.eventId}
              onChange={(e) => {
                const ev = asList<Rec>(events.data).find((x) => String(x.id) === e.target.value);
                set({ eventId: e.target.value, ...(ev ? { date: String(ev.date) } : {}) });
              }}
              options={eventOpts}
              placeholder={t("ptm.slot.noneDay")}
            />
          </Field>
        )}
        <FormGrid cols={2}>
          <Field label={t("ptm.slot.date")} error={fe.date}>
            <DateField value={form.date} min={todayLocal()} disabled={!!form.eventId} onChange={(e) => set({ date: e.target.value })} />
          </Field>
          <Field label={t("ptm.slot.start")} error={fe.startTime}>
            <Input type="time" value={form.startTime} onChange={(e) => set({ startTime: e.target.value })} />
          </Field>
        </FormGrid>
        {asked && !ready && <FormError message={t("ptm.slot.needDate")} />}
        <NumberChips label={t("ptm.slot.count")} options={[2, 4, 6, 8]} value={form.count} onChange={(v) => set({ count: v })} min={1} max={40} error={fe.count} />
        <NumberChips label={t("ptm.slot.duration")} options={[10, 15, 20, 30]} value={form.durationMinutes} onChange={(v) => set({ durationMinutes: v })} unit={(n) => t("live.minutes", { n })} min={5} max={120} error={fe.durationMinutes} />
        <div>
          <p className="mb-1.5 text-sm font-medium">{t("ptm.slot.mode")}</p>
          <div role="radiogroup" aria-label={t("ptm.slot.mode")} className="flex flex-wrap gap-2">
            {(["IN_PERSON", "ONLINE"] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={form.mode === v} className={chipClass(form.mode === v)} onClick={() => set({ mode: v })}>
                {v === "ONLINE" ? <Video className="h-4 w-4" aria-hidden /> : <MapPin className="h-4 w-4" aria-hidden />}
                {tx(`ptm.mode.${v}`)}
              </button>
            ))}
          </div>
        </div>
        {startIso && total > 0 && (
          <p className="flex flex-wrap items-center gap-x-2 rounded-xl bg-area-indigo/[.08] px-3.5 py-2.5 text-sm font-medium" data-testid="ptm-slots-summary">
            <CalendarClock className="h-4 w-4 shrink-0 text-area-indigo" aria-hidden />
            <span>{t("ptm.slot.summary", { n: count, day: f.longDay(startIso) })}</span>
            <bdi className="font-display font-semibold">
              {f.time(startIso)} – {f.time(new Date(new Date(startIso).getTime() + total * 60000))}
            </bdi>
          </p>
        )}
        <div className="rounded-2xl border">
          <button type="button" aria-expanded={more} onClick={() => setMore((v) => !v)} className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-start text-sm font-semibold">
            <span>
              {t("live.form.more")}
              <span className="ms-2 font-normal text-muted-foreground">{t("ptm.slot.moreHint")}</span>
            </span>
            <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", more && "rotate-180")} aria-hidden />
          </button>
          {more && (
            <div className="space-y-4 border-t p-4">
              <Field label={t("ptm.slot.gap")} className="max-w-48">
                <Input type="number" inputMode="numeric" min={0} max={60} value={form.gapMinutes} onChange={(e) => set({ gapMinutes: e.target.value })} />
              </Field>
              {form.mode === "IN_PERSON" && (
                <Field label={t("ptm.slot.location")}>
                  <Input value={form.location} maxLength={200} onChange={(e) => set({ location: e.target.value })} />
                </Field>
              )}
            </div>
          )}
        </div>
        <FormError message={m.error && !Object.keys(fe).length ? m.error.message : undefined} />
      </div>
    </Modal>
  );
}

export function TeacherMeetings() {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const heading = useDayHeading();
  const { confirm, dialog } = useConfirm();
  const [tab, setTab] = useUrlTab<"agenda" | "slots" | "past">("agenda", ["agenda", "slots", "past"]);
  const [notesFor, setNotesFor] = useState<Rec | null>(null);
  const [publish, setPublish] = useState(false);
  const bookings = useApi<Rec[]>(tab === "slots" ? null : E.ptm.bookings, { when: tab === "past" ? "past" : "upcoming", limit: 100 });
  const slots = useApi<Rec[]>(tab === "slots" ? E.ptm.slots : null, { limit: 200 });
  const removeSlot = useMutation((id: string) => api.post(E.ptm.slotCancel(id), {}), {
    onSuccess: () => {
      toast.success(t("common.savedOk"));
      refreshPtm();
    },
    onError: (e) => toast.error(e.message),
  });
  const list = asList<Rec>(bookings.data);
  const slotList = asList<Rec>(slots.data);
  const addTimes = (
    <Button onClick={() => setPublish(true)}>
      <Plus /> {t("ptm.slot.publish")}
    </Button>
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={tab}
          onChange={setTab}
          label={t("ptm.title")}
          items={[
            { value: "agenda", label: t("ptm.tabs.agenda") },
            { value: "slots", label: t("ptm.tabs.slots") },
            { value: "past", label: t("ptm.tabs.past") },
          ]}
        />
        {addTimes}
      </div>
      {tab === "slots" ? (
        slots.initialLoading ? (
          <Panel>
            <ListSkeleton rows={4} />
          </Panel>
        ) : slots.error && !slots.data ? (
          <ErrorState error={slots.error} onRetry={() => void slots.reload()} className="surface" />
        ) : slotList.length === 0 ? (
          <EmptyState className="surface" icon={<CalendarClock className="h-7 w-7" />} title={t("ptm.slot.none")} description={t("ptm.slot.noneHint")} action={addTimes} />
        ) : (
          <div className="space-y-3">
            {byDay(slotList).map(([day, items]) => {
              const live = items.filter((s) => s.status !== "CANCELLED");
              const booked = live.filter((s) => s.booked).length;
              return (
                <section key={day} className="surface p-4 sm:p-5">
                  <DayHeading note={t("ptm.slot.dayCount", { free: live.length - booked, booked })}>{heading(items[0]!.startAt)}</DayHeading>
                  <ul className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                    {items.map((s) => {
                      const canRemove = s.status === "OPEN" && new Date(String(s.startAt)).getTime() > Date.now();
                      return (
                        <li
                          key={String(s.id)}
                          className={cn(
                            "flex min-h-12 items-center gap-2 rounded-[14px] border py-1 ps-3.5 text-sm",
                            s.booked && "col-span-2",
                            canRemove ? "pe-1" : "pe-3.5",
                            s.status === "CANCELLED" ? "border-dashed opacity-50 line-through" : s.booked ? "border-area-indigo/35 bg-area-indigo/[.10] dark:bg-area-indigo/[.16]" : "border-dashed bg-card"
                          )}
                        >
                          <bdi className="font-display font-semibold">{f.time(s.startAt)}</bdi>
                          {s.mode === "ONLINE" && <Video className="h-4 w-4 text-area-indigo" aria-label={t("ptm.mode.ONLINE")} />}
                          {s.booked ? (
                            <span className="inline-flex items-center gap-1 font-medium text-area-indigo">
                              <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />
                              <bdi>{String(s.booking?.studentName ?? t("ptm.status.BOOKED"))}</bdi>
                            </span>
                          ) : s.status === "OPEN" ? (
                            <span className="text-muted-foreground">{t("ptm.slot.free")}</span>
                          ) : null}
                          {canRemove && (
                            <button
                              type="button"
                              className="ms-auto flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                              aria-label={`${t("ptm.slot.remove")}: ${f.time(s.startAt)}`}
                              onClick={async () => {
                                if (await confirm({ title: t("ptm.slot.remove"), body: t("ptm.slot.removeConfirm"), danger: true, confirmLabel: t("ptm.slot.remove") })) void removeSlot.run(String(s.id));
                              }}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        )
      ) : bookings.initialLoading ? (
        <Panel>
          <ListSkeleton rows={4} />
        </Panel>
      ) : bookings.error && !bookings.data ? (
        <ErrorState error={bookings.error} onRetry={() => void bookings.reload()} className="surface" />
      ) : list.length === 0 ? (
        <EmptyState
          className="surface"
          icon={<Users className="h-7 w-7" />}
          title={t("ptm.booking.none")}
          description={tab === "agenda" ? t("ptm.booking.noneHintTeacher") : undefined}
          action={
            tab === "agenda" ? (
              <Button variant="outline" onClick={() => setTab("slots")}>
                {t("ptm.tabs.slots")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <BookingDays
          items={list}
          view="TEACHER"
          actionsFor={(b) => {
            const started = new Date(String(b.startAt)).getTime() <= Date.now();
            return (
              <>
                {b.canJoin && <JoinButton size="default" path={E.ptm.bookingJoin(String(b.id))} title={t("ptm.booking.about", { name: String(b.studentName) })} label={t("ptm.booking.join")} />}
                {started && b.status !== "CANCELLED" && (
                  <Button size="sm" variant="outline" onClick={() => setNotesFor(b)}>
                    <NotebookPen /> {t("ptm.booking.notes")}
                  </Button>
                )}
                {!started && b.status === "BOOKED" && <CancelBookingButton b={b} />}
              </>
            );
          }}
        />
      )}
      {publish && <PublishSlotsDialog onClose={() => setPublish(false)} />}
      {notesFor && <NotesDialog b={notesFor} onClose={() => setNotesFor(null)} />}
      {dialog}
    </div>
  );
}

// ── Parent ──

function SlotPicker({ studentId, teacher, booking, onClose }: { studentId: string; teacher: Rec; booking?: Rec | null; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const heading = useDayHeading();
  const q = useApi<Rec[]>(E.ptm.slots, { studentId, teacherId: teacher.teacherId, limit: 200 });
  const slots = asList<Rec>(q.data);
  const [picked, setPicked] = useState<string>("");
  const [asked, setAsked] = useState(false);
  const [agenda, setAgenda] = useState(String(booking?.agenda ?? ""));
  const m = useMutation(
    () =>
      booking
        ? api.post(E.ptm.bookingReschedule(String(booking.id)), { slotId: picked, agenda: agenda.trim() || null })
        : api.post(E.ptm.bookings, { slotId: picked, studentId, agenda: agenda.trim() || null }),
    {
      onSuccess: () => {
        toast.success(booking ? t("ptm.booking.moved") : t("ptm.book.booked"));
        refreshPtm();
        onClose();
      },
      onError: () => void q.reload(),
    }
  );
  const chosen = slots.find((s) => String(s.id) === picked);
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={booking ? t("ptm.booking.reschedule") : t("ptm.book.pick")}
      description={t("ptm.booking.with", { name: String(teacher.name ?? teacher.teacherName ?? "") })}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          {slots.length > 0 && (
            <Button loading={m.pending} onClick={() => (picked ? void m.run() : setAsked(true))}>
              {booking ? t("ptm.booking.reschedule") : t("ptm.book.confirm")}
            </Button>
          )}
        </>
      }
    >
      {q.initialLoading ? (
        <ListSkeleton rows={3} />
      ) : q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      ) : slots.length === 0 ? (
        <EmptyState compact icon={<CalendarClock className="h-7 w-7" />} title={t("ptm.slot.noneFree")} />
      ) : (
        <div className="space-y-5">
          {byDay(slots).map(([day, items]) => (
            <div key={day}>
              <DayHeading note={items[0]!.eventTitle ? <bdi>{String(items[0]!.eventTitle)}</bdi> : undefined}>{heading(items[0]!.startAt)}</DayHeading>
              <div role="radiogroup" aria-label={heading(items[0]!.startAt)} className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-3 sm:grid-cols-4">
                {items.map((s) => {
                  const on = picked === s.id;
                  return (
                    <button
                      key={String(s.id)}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setPicked(String(s.id))}
                      className={cn(
                        "relative flex min-h-[64px] flex-col items-center justify-center rounded-[14px] border px-2 py-2 text-sm transition duration-150 active:scale-[0.97]",
                        on ? "border-primary bg-primary text-primary-foreground shadow-soft dark:shadow-none" : "bg-card hover:border-primary/40 hover:bg-primary/[.05]"
                      )}
                    >
                      {on && <Check className="absolute end-1.5 top-1.5 h-4 w-4" strokeWidth={3} aria-hidden />}
                      <bdi className="font-display text-base font-semibold">{f.time(s.startAt)}</bdi>
                      <span className={cn("inline-flex items-center gap-1 text-xs", on ? "opacity-90" : "text-muted-foreground")}>
                        {s.mode === "ONLINE" ? <Video className="h-3 w-3" aria-hidden /> : <MapPin className="h-3 w-3" aria-hidden />}
                        {tx(`ptm.mode.${s.mode}`)} · {t("live.minutes", { n: num(s.durationMinutes) })}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {chosen ? (
            <p className="flex flex-wrap items-center gap-x-2 rounded-xl bg-area-indigo/[.08] px-3.5 py-2.5 text-sm font-medium" data-testid="ptm-picked">
              <Check className="h-4 w-4 shrink-0 text-area-indigo" strokeWidth={3} aria-hidden />
              <span>{t("ptm.book.youPicked")}</span>
              <span>{f.longDay(chosen.startAt)}</span>
              <bdi className="font-display font-semibold">
                {f.time(chosen.startAt)} – {f.time(chosen.endAt)}
              </bdi>
            </p>
          ) : (
            asked && <FormError message={t("ptm.book.pickFirst")} />
          )}
          <Field label={t("ptm.book.agenda")} optional>
            <Textarea rows={2} maxLength={1000} value={agenda} onChange={(e) => setAgenda(e.target.value)} />
          </Field>
          <FormError message={m.error?.message} />
        </div>
      )}
    </Modal>
  );
}

export function ParentMeetings({ studentId }: { studentId: string }) {
  const { t } = useI18n();
  const f = useFormat();
  const [tab, setTab] = useUrlTab<"book" | "mine" | "past">("book", ["book", "mine", "past"]);
  const [picker, setPicker] = useState<{ teacher: Rec; booking?: Rec | null } | null>(null);
  const teachers = useApi<Rec[]>(tab === "book" ? E.ptm.teachers : null, { studentId });
  const bookings = useApi<Rec[]>(tab === "book" ? null : E.ptm.bookings, { studentId, when: tab === "past" ? "past" : "upcoming", limit: 100 });
  const events = useApi<Rec[]>(E.ptm.events, { when: "upcoming" });
  // Class teacher first, then teachers already booked, then those with free times; the rest last.
  const tl = useMemo(() => {
    const rank = (r: Rec) => (r.activeBooking ? 0 : num(r.openSlots) > 0 ? 1 : 2);
    return [...asList<Rec>(teachers.data)].sort((a, b) => rank(a) - rank(b) || Number(!!b.isClassTeacher) - Number(!!a.isClassTeacher));
  }, [teachers.data]);
  const open = tl.filter((r) => r.activeBooking || num(r.openSlots) > 0);
  const noTimes = tl.filter((r) => !r.activeBooking && num(r.openSlots) === 0);
  const bl = asList<Rec>(bookings.data);
  const nextEvent = asList<Rec>(events.data)[0];
  const who = (tr: Rec) => [tr.isClassTeacher ? t("ptm.book.classTeacher") : null, ...asList<Rec>(tr.subjects).map((s) => shown.subject(s.name))].filter(Boolean).join(" · ");
  return (
    <div className="space-y-4">
      {nextEvent && (
        <div className="surface relative flex items-start gap-3.5 overflow-hidden border-area-indigo/35 bg-area-indigo/[.06] p-4 sm:p-5">
          <AreaIcon area="indigo" solid size={44} className="shrink-0">
            <CalendarPlus aria-hidden />
          </AreaIcon>
          <div className="min-w-0 flex-1">
            <p className="font-display text-base font-semibold" dir="auto">
              {String(nextEvent.title)}
            </p>
            <p className="flex flex-wrap gap-x-2 text-sm font-medium">
              <span>{f.longDay(nextEvent.startsAt ?? nextEvent.date)}</span>
              {nextEvent.startsAt ? (
                <bdi>
                  {f.time(nextEvent.startsAt)} – {f.time(nextEvent.endsAt)}
                </bdi>
              ) : null}
            </p>
            {nextEvent.description && (
              <p className="mt-1 text-sm text-muted-foreground" dir="auto">
                {String(nextEvent.description)}
              </p>
            )}
          </div>
        </div>
      )}
      <Tabs
        value={tab}
        onChange={setTab}
        label={t("ptm.title")}
        items={[
          { value: "book", label: t("ptm.tabs.book") },
          { value: "mine", label: t("ptm.tabs.mine") },
          { value: "past", label: t("ptm.tabs.past") },
        ]}
      />
      {tab === "book" ? (
        teachers.initialLoading ? (
          <div className="surface p-4">
            <ListSkeleton rows={3} />
          </div>
        ) : teachers.error && !teachers.data ? (
          <ErrorState error={teachers.error} onRetry={() => void teachers.reload()} className="surface" />
        ) : tl.length === 0 ? (
          <div className="surface">
            <EmptyState icon={<UserRound className="h-7 w-7" />} title={t("ptm.book.noTeachers")} />
          </div>
        ) : (
          <div className="space-y-4">
            {open.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                {open.map((tr) => (
                  <div key={String(tr.teacherId)} className={cn("surface flex flex-col gap-3.5 p-4 sm:p-5", tr.activeBooking && "border-success/40 bg-success/[.05]")}>
                    <div className="flex items-center gap-3">
                      <Avatar name={String(tr.name)} size={44} />
                      <div className="min-w-0 flex-1">
                        <p className="font-display text-base font-semibold leading-snug" dir="auto">
                          {String(tr.name)}
                        </p>
                        <p className="text-sm text-muted-foreground" dir="auto">
                          {who(tr)}
                        </p>
                      </div>
                    </div>
                    {tr.activeBooking ? (
                      <>
                        <p className="flex items-center gap-2 rounded-xl bg-success/10 px-3.5 py-2.5 text-sm font-semibold text-success" data-testid="ptm-booked">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-success text-success-foreground">
                            <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />
                          </span>
                          <span>{t("ptm.book.already", { time: `${f.dayMonth(tr.activeBooking.startAt)} ${f.time(tr.activeBooking.startAt)}` })}</span>
                        </p>
                        <Button variant="outline" className="w-full" onClick={() => setTab("mine")}>
                          {t("ptm.book.seeBooking")}
                        </Button>
                      </>
                    ) : (
                      <>
                        <p className="text-sm text-muted-foreground">{t("ptm.book.freeTimes", { n: num(tr.openSlots) })}</p>
                        <Button className="w-full" onClick={() => setPicker({ teacher: tr })}>
                          <CalendarPlus /> {t("ptm.book.pick")}
                        </Button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
            {noTimes.length > 0 && (
              <Panel
                title={t("ptm.book.noTimesTitle")}
                description={t("ptm.book.noTimesHint")}
                action={
                  <Button size="sm" variant="outline" asChild>
                    <Link href="/messages">
                      <MessageCircle /> {t("ptm.book.message")}
                    </Link>
                  </Button>
                }
                bodyClassName="p-0"
              >
                <ul className="divide-y">
                  {noTimes.map((tr) => (
                    <li key={String(tr.teacherId)} className="flex items-center gap-3 px-5 py-3">
                      <Avatar name={String(tr.name)} size={36} />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium leading-snug" dir="auto">
                          {String(tr.name)}
                        </p>
                        <p className="text-sm text-muted-foreground" dir="auto">
                          {who(tr)}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
          </div>
        )
      ) : bookings.initialLoading ? (
        <Panel>
          <ListSkeleton rows={3} />
        </Panel>
      ) : bookings.error && !bookings.data ? (
        <ErrorState error={bookings.error} onRetry={() => void bookings.reload()} className="surface" />
      ) : bl.length === 0 ? (
        <EmptyState
          className="surface"
          icon={<CalendarClock className="h-7 w-7" />}
          title={t("ptm.booking.none")}
          description={tab === "mine" ? t("ptm.booking.noneHintParent") : undefined}
          action={
            tab === "mine" ? (
              <Button onClick={() => setTab("book")}>
                <CalendarPlus /> {t("ptm.tabs.book")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <BookingDays
          items={bl}
          view="PARENT"
          actionsFor={(b) =>
            b.status === "BOOKED" ? (
              <>
                {b.canJoin && <JoinButton size="default" path={E.ptm.bookingJoin(String(b.id))} title={t("ptm.booking.with", { name: String(b.teacherName) })} label={t("ptm.booking.join")} />}
                {b.canChange && (
                  <Button size="sm" variant="outline" onClick={() => setPicker({ teacher: { teacherId: b.teacherId, name: b.teacherName }, booking: b })}>
                    <CalendarClock /> {t("ptm.booking.reschedule")}
                  </Button>
                )}
                {b.canChange && <CancelBookingButton b={b} />}
              </>
            ) : undefined
          }
        />
      )}
      {picker && <SlotPicker studentId={studentId} teacher={picker.teacher} booking={picker.booking} onClose={() => setPicker(null)} />}
    </div>
  );
}

// ── Principal / admin ──

function CreateEventDialog({ onClose }: { onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const { teacherOptions } = useTeachersList();
  const [form, setForm] = useState({ title: "", description: "", date: todayLocal(7), startTime: "09:00", endTime: "12:00", slotMinutes: "10", breakMinutes: "0", mode: "IN_PERSON", location: "", cancelCutoffHours: "6" });
  const [all, setAll] = useState(true);
  const [chosen, setChosen] = useState<string[]>([]);
  const set = (p: Partial<typeof form>) => setForm((f) => ({ ...f, ...p }));
  const m = useMutation(
    () =>
      api.post<Rec>(E.ptm.events, {
        title: form.title.trim(),
        description: form.description.trim() || null,
        date: form.date,
        startTime: form.startTime,
        endTime: form.endTime,
        slotMinutes: Number(form.slotMinutes),
        breakMinutes: Number(form.breakMinutes) || 0,
        mode: form.mode,
        location: form.location.trim() || null,
        cancelCutoffHours: Number(form.cancelCutoffHours) || 0,
        ...(all ? {} : { teacherIds: chosen }),
      }),
    {
      onSuccess: (r) => {
        toast.success(t("ptm.event.created", { n: num(r.data?.slotsCreated) }));
        refreshPtm();
        onClose();
      },
    }
  );
  const fe = m.fieldErrors;
  const ready = form.title.trim().length >= 2 && form.date && form.endTime > form.startTime && (all || chosen.length > 0);
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("ptm.event.create")}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} disabled={!ready} onClick={() => void m.run()}>
            {t("ptm.event.create")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t("ptm.event.title")} error={fe.title}>
          <Input value={form.title} maxLength={200} placeholder={t("ptm.event.titlePh")} onChange={(e) => set({ title: e.target.value })} />
        </Field>
        <FormGrid cols={3}>
          <Field label={t("ptm.event.date")} error={fe.date}>
            <DateField min={todayLocal()} value={form.date} onChange={(e) => set({ date: e.target.value })} />
          </Field>
          <Field label={t("ptm.event.from")} error={fe.startTime}>
            <Input type="time" value={form.startTime} onChange={(e) => set({ startTime: e.target.value })} />
          </Field>
          <Field label={t("ptm.event.to")} error={fe.endTime}>
            <Input type="time" value={form.endTime} onChange={(e) => set({ endTime: e.target.value })} />
          </Field>
          <Field label={t("ptm.event.slotMinutes")} error={fe.slotMinutes}>
            <Input type="number" inputMode="numeric" min={5} max={120} value={form.slotMinutes} onChange={(e) => set({ slotMinutes: e.target.value })} />
          </Field>
          <Field label={t("ptm.event.breakMinutes")}>
            <Input type="number" inputMode="numeric" min={0} max={60} value={form.breakMinutes} onChange={(e) => set({ breakMinutes: e.target.value })} />
          </Field>
          <Field label={t("ptm.event.cutoff")}>
            <Input type="number" inputMode="numeric" min={0} max={168} value={form.cancelCutoffHours} onChange={(e) => set({ cancelCutoffHours: e.target.value })} />
          </Field>
        </FormGrid>
        <FormGrid>
          <Field label={t("ptm.slot.mode")}>
            <Select value={form.mode} onChange={(e) => set({ mode: e.target.value })} options={["IN_PERSON", "ONLINE"].map((v) => ({ value: v, label: tx(`ptm.mode.${v}`) }))} />
          </Field>
          {form.mode === "IN_PERSON" && (
            <Field label={t("ptm.event.location")} optional>
              <Input value={form.location} maxLength={200} placeholder={t("ptm.event.locationPh")} onChange={(e) => set({ location: e.target.value })} />
            </Field>
          )}
        </FormGrid>
        <Field label={t("ptm.event.description")} optional>
          <Textarea rows={2} maxLength={2000} value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </Field>
        <div className="space-y-2">
          <p className="text-sm font-medium">{t("ptm.event.teachers")}</p>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={all} onChange={(e) => setAll(e.target.checked)} /> {t("ptm.event.allTeachers", { n: teacherOptions.length })}
          </label>
          {!all && (
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border p-2">
              {teacherOptions.map((o) => (
                <label key={o.value} className="flex items-center gap-2 rounded p-1 text-sm hover:bg-muted">
                  <Checkbox checked={chosen.includes(o.value)} onChange={(e) => setChosen((c) => (e.target.checked ? [...c, o.value] : c.filter((x) => x !== o.value)))} />
                  <span dir="auto">{o.label}</span>
                </label>
              ))}
            </div>
          )}
        </div>
        <FormError message={m.error && !Object.keys(fe).length ? m.error.message : undefined} />
      </div>
    </Modal>
  );
}

function EventReport({ ev, onClose }: { ev: Rec; onClose: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.ptm.eventReport(String(ev.id)));
  const totals = (q.data?.totals ?? {}) as Rec;
  const teachers = asList<Rec>(q.data?.teachers);
  const bookings = asList<Rec>(q.data?.bookings).filter((b) => b.status !== "CANCELLED");
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`${t("ptm.event.report")} — ${String(ev.title)}`} size="xl">
      {q.initialLoading ? (
        <ListSkeleton rows={5} />
      ) : q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      ) : (
        <div className="space-y-5">
          <StatGrid cols={4}>
            <StatCard icon={<CalendarClock />} label={t("ptm.event.totalSlots")} value={f.number(totals.slots)} />
            <StatCard tone="blue" icon={<Users />} label={t("ptm.status.BOOKED")} value={f.number(num(totals.booked) + num(totals.completed) + num(totals.noShow))} />
            <StatCard tone="violet" icon={<NotebookPen />} label={t("ptm.status.COMPLETED")} value={f.number(totals.completed)} />
            <StatCard tone="amber" icon={<CalendarPlus />} label={t("ptm.event.utilisation")} value={f.percent(totals.utilisationPercent)} />
          </StatGrid>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th className="p-3 text-start font-medium">{t("live.overview.teacher")}</th>
                  <th className="p-3 text-end font-medium">{t("ptm.event.totalSlots")}</th>
                  <th className="p-3 text-end font-medium">{t("ptm.status.BOOKED")}</th>
                  <th className="p-3 text-end font-medium">{t("ptm.status.COMPLETED")}</th>
                  <th className="p-3 text-end font-medium">{t("ptm.status.NO_SHOW")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {teachers.map((r) => (
                  <tr key={String(r.teacherId)}>
                    <td className="p-3 font-medium" dir="auto">
                      {String(r.name)}
                    </td>
                    <td className="p-3 text-end ltr-nums">{f.number(r.slots)}</td>
                    <td className="p-3 text-end ltr-nums">{f.number(r.booked)}</td>
                    <td className="p-3 text-end ltr-nums">{f.number(r.completed)}</td>
                    <td className="p-3 text-end ltr-nums">{f.number(r.noShow)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {bookings.length > 0 && (
            <ul className="space-y-3">
              {bookings.map((b) => (
                <BookingRow key={String(b.id)} b={b} view="STAFF" />
              ))}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
}

export function StaffMeetings() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [tab, setTab] = useUrlTab<"days" | "past">("days", ["days", "past"]);
  const [create, setCreate] = useState(false);
  const [report, setReport] = useState<Rec | null>(null);
  const q = useApi<Rec[]>(E.ptm.events, { when: tab === "past" ? "past" : "upcoming", limit: 50 });
  const events = asList<Rec>(q.data);
  const cancel = useMutation((id: string) => api.post(E.ptm.eventCancel(id), {}), {
    onSuccess: () => {
      toast.success(t("ptm.booking.cancelled"));
      refreshPtm();
    },
    onError: (e) => toast.error(e.message),
  });
  const sorted = useMemo(() => events, [events]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={tab}
          onChange={setTab}
          label={t("ptm.title")}
          items={[
            { value: "days", label: t("ptm.tabs.days") },
            { value: "past", label: t("ptm.tabs.past") },
          ]}
        />
        <Button onClick={() => setCreate(true)}>
          <CalendarPlus /> {t("ptm.event.create")}
        </Button>
      </div>
      <Panel bodyClassName="p-0">
        {q.initialLoading ? (
          <div className="p-4">
            <ListSkeleton rows={3} />
          </div>
        ) : q.error && !q.data ? (
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        ) : sorted.length === 0 ? (
          <EmptyState icon={<CalendarPlus className="h-7 w-7" />} title={t("ptm.event.none")} />
        ) : (
          <ul className="divide-y">
            {sorted.map((ev) => (
              <li key={String(ev.id)} className="flex flex-wrap items-start gap-3 p-4">
                <AreaIcon area="indigo" size={44} className="shrink-0">
                  <CalendarClock aria-hidden />
                </AreaIcon>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold" dir="auto">
                    {String(ev.title)}
                  </p>
                  <p className="text-sm text-muted-foreground ltr-nums">
                    {f.longDay(ev.startsAt ?? ev.date)}
                    {ev.startsAt ? ` · ${f.time(ev.startsAt)} – ${f.time(ev.endsAt)}` : ""}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground ltr-nums">{t("ptm.event.slotsBooked", { booked: num(ev.booked), slots: num(ev.slots) })}</p>
                </div>
                <div className="flex flex-col items-end gap-2">
                  <Badge tone={ev.status === "CANCELLED" ? "warning" : "success"}>{tx(`ptm.status.${ev.status === "CANCELLED" ? "CANCELLED" : "ACTIVE"}`)}</Badge>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button size="sm" variant="outline" onClick={() => setReport(ev)}>
                      {t("ptm.event.report")}
                    </Button>
                    {ev.status === "ACTIVE" && tab === "days" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive"
                        onClick={async () => {
                          if (await confirm({ title: t("ptm.event.cancel"), body: t("ptm.event.cancelConfirm"), danger: true, confirmLabel: t("ptm.event.cancel") })) void cancel.run(String(ev.id));
                        }}
                      >
                        <XCircle /> {t("ptm.event.cancel")}
                      </Button>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {create && <CreateEventDialog onClose={() => setCreate(false)} />}
      {report && <EventReport ev={report} onClose={() => setReport(null)} />}
      {dialog}
    </div>
  );
}
