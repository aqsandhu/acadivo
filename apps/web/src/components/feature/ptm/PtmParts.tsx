"use client";
/**
 * Parent-teacher meetings (Phase 2, free): teacher agenda + availability, parent booking per
 * child, and the principal/admin PTM day with its bookings report.
 */
import { useMemo, useState } from "react";
import { CalendarClock, CalendarPlus, Clock, MapPin, NotebookPen, Plus, Trash2, UserRound, Users, Video, XCircle } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, num } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useTeachersList } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { JoinButton } from "@/components/feature/live/LiveParts";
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

export const bookingTone = (s?: string): Tone => (s === "BOOKED" ? "info" : s === "COMPLETED" ? "success" : s === "NO_SHOW" ? "danger" : s === "CANCELLED" ? "warning" : "neutral");
const refreshPtm = () => invalidate("/ptm");
const pad = (n: number) => String(n).padStart(2, "0");
const todayLocal = (plus = 0) => {
  const d = new Date(Date.now() + plus * 86400000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Group items by local calendar day (for slot pickers and agendas). */
function byDay<T extends Rec>(items: T[], key = "startAt"): Array<[string, T[]]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const d = new Date(String(it[key]));
    const k = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    m.set(k, [...(m.get(k) ?? []), it]);
  }
  return [...m.entries()];
}

// ── Booking row (all roles) ──

export function BookingRow({ b, view, actions }: { b: Rec; view: "TEACHER" | "PARENT" | "STAFF"; actions?: React.ReactNode }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const online = b.mode === "ONLINE";
  return (
    <li className="flex flex-wrap items-start gap-3 p-4">
      <div className="mt-0.5 flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl bg-primary/10 text-primary">
        <span className="text-[11px] font-semibold uppercase leading-none">{f.dayMonth(b.startAt)}</span>
        <span className="text-xs font-bold leading-tight ltr-nums">{f.time(b.startAt)}</span>
      </div>
      <div className="min-w-0 flex-1 basis-56">
        <p className="font-semibold leading-snug" dir="auto">
          {view === "PARENT" ? t("ptm.booking.with", { name: String(b.teacherName ?? "") }) : t("ptm.booking.about", { name: String(b.studentName ?? "") })}
          {b.studentClass && view !== "PARENT" ? <span className="font-normal text-muted-foreground"> · {String(b.studentClass)}</span> : null}
        </p>
        <p className="text-sm text-muted-foreground" dir="auto">
          {view === "PARENT" ? t("ptm.booking.about", { name: String(b.studentName ?? "") }) : t("ptm.booking.parent", { name: String(b.parentName ?? "") })}
          {view === "STAFF" ? ` · ${String(b.teacherName ?? "")}` : ""}
          {view !== "PARENT" && b.parentPhone ? ` · ${t("ptm.booking.phone")}: ` : ""}
          {view !== "PARENT" && b.parentPhone ? <span className="ltr-nums">{String(b.parentPhone)}</span> : null}
        </p>
        <p className="mt-1 inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3.5 w-3.5" aria-hidden />
            <span className="ltr-nums">
              {f.longDay(b.startAt)} · {f.time(b.startAt)} – {f.time(b.endAt)}
            </span>
          </span>
          <span className="inline-flex items-center gap-1">
            {online ? <Video className="h-3.5 w-3.5" aria-hidden /> : <MapPin className="h-3.5 w-3.5" aria-hidden />}
            {tx(`ptm.mode.${b.mode}`)}
            {!online && b.location ? ` · ${String(b.location)}` : ""}
          </span>
        </p>
        {b.agenda && (
          <p className="mt-1 text-sm" dir="auto">
            <span className="text-muted-foreground">{t("ptm.booking.agenda")}: </span>
            {String(b.agenda)}
          </p>
        )}
        {b.teacherNotes && (
          <div className="mt-2 rounded-lg bg-muted/60 p-2 text-sm" dir="auto">
            <p className="text-xs font-semibold text-muted-foreground">{t("ptm.booking.notes")}</p>
            <p className="whitespace-pre-line">{String(b.teacherNotes)}</p>
          </div>
        )}
        {view === "PARENT" && b.status === "BOOKED" && (
          <p className={cn("mt-1 text-xs", b.canChange ? "text-muted-foreground" : "text-warning")}>{b.canChange ? t("ptm.booking.deadline", { time: f.dateTime(b.changeDeadline) }) : t("ptm.booking.locked")}</p>
        )}
      </div>
      {/* Phones: status + actions drop under the details instead of squeezing them into a narrow column. */}
      <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto sm:flex-col sm:items-end">
        <Badge tone={bookingTone(String(b.status))}>{tx(`ptm.status.${b.status}`)}</Badge>
        {actions && <div className="flex flex-wrap justify-end gap-2">{actions}</div>}
      </div>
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
        className="text-destructive"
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
        <div role="radiogroup" className="flex gap-2">
          {(["COMPLETED", "NO_SHOW"] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={status === s}
              onClick={() => setStatus(s)}
              className={cn("rounded-full border px-3 py-1.5 text-sm font-medium", status === s ? "border-transparent bg-primary text-primary-foreground" : "hover:bg-muted")}
            >
              {s === "COMPLETED" ? t("ptm.booking.markMet") : t("ptm.booking.markNoShow")}
            </button>
          ))}
        </div>
        <Field label={t("ptm.booking.notes")} optional>
          <Textarea rows={5} value={notes} maxLength={5000} placeholder={t("ptm.booking.notesPh")} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={share} onChange={(e) => setShare(e.target.checked)} /> {t("ptm.booking.share")}
        </label>
        <FormError message={m.error?.message} />
      </div>
    </Modal>
  );
}

function PublishSlotsDialog({ onClose, teacherId }: { onClose: () => void; teacherId?: string }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const events = useApi<Rec[]>(E.ptm.events, { when: "upcoming" });
  const eventOpts = asList<Rec>(events.data).map((e) => ({ value: String(e.id), label: `${String(e.title)} · ${String(e.date)}` }));
  const [form, setForm] = useState({ eventId: "", date: todayLocal(1), startTime: "14:00", durationMinutes: "15", count: "4", gapMinutes: "0", mode: "IN_PERSON", location: "" });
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
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("ptm.slot.publish")}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} disabled={!form.date || !form.startTime} onClick={() => void m.run()}>
            {t("ptm.slot.publish")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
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
        <FormGrid cols={3}>
          <Field label={t("ptm.slot.date")} error={fe.date}>
            <Input type="date" value={form.date} min={todayLocal()} disabled={!!form.eventId} onChange={(e) => set({ date: e.target.value })} />
          </Field>
          <Field label={t("ptm.slot.start")} error={fe.startTime}>
            <Input type="time" value={form.startTime} onChange={(e) => set({ startTime: e.target.value })} />
          </Field>
          <Field label={t("ptm.slot.mode")}>
            <Select value={form.mode} onChange={(e) => set({ mode: e.target.value })} options={["IN_PERSON", "ONLINE"].map((v) => ({ value: v, label: tx(`ptm.mode.${v}`) }))} />
          </Field>
          <Field label={t("ptm.slot.duration")} error={fe.durationMinutes}>
            <Input type="number" inputMode="numeric" min={5} max={120} value={form.durationMinutes} onChange={(e) => set({ durationMinutes: e.target.value })} />
          </Field>
          <Field label={t("ptm.slot.count")} error={fe.count}>
            <Input type="number" inputMode="numeric" min={1} max={40} value={form.count} onChange={(e) => set({ count: e.target.value })} />
          </Field>
          <Field label={t("ptm.slot.gap")}>
            <Input type="number" inputMode="numeric" min={0} max={60} value={form.gapMinutes} onChange={(e) => set({ gapMinutes: e.target.value })} />
          </Field>
        </FormGrid>
        {form.mode === "IN_PERSON" && (
          <Field label={t("ptm.slot.location")}>
            <Input value={form.location} maxLength={200} onChange={(e) => set({ location: e.target.value })} />
          </Field>
        )}
        <FormError message={m.error && !Object.keys(fe).length ? m.error.message : undefined} />
      </div>
    </Modal>
  );
}

export function TeacherMeetings() {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [tab, setTab] = useState<"agenda" | "slots" | "past">("agenda");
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
        <Button onClick={() => setPublish(true)}>
          <Plus /> {t("ptm.slot.publish")}
        </Button>
      </div>
      {tab === "slots" ? (
        <Panel bodyClassName="p-0">
          {slots.initialLoading ? (
            <div className="p-4">
              <ListSkeleton rows={4} />
            </div>
          ) : slots.error && !slots.data ? (
            <ErrorState error={slots.error} onRetry={() => void slots.reload()} />
          ) : slotList.length === 0 ? (
            <EmptyState icon={<CalendarClock className="h-7 w-7" />} title={t("ptm.slot.none")} />
          ) : (
            <div className="divide-y">
              {byDay(slotList).map(([day, items]) => (
                <div key={day} className="p-4">
                  <p className="mb-2 text-sm font-semibold">{f.longDay(items[0]!.startAt)}</p>
                  <ul className="flex flex-wrap gap-2">
                    {items.map((s) => (
                      <li key={String(s.id)} className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-sm", s.status === "CANCELLED" && "opacity-50 line-through")}>
                        <span className="font-medium ltr-nums">{f.time(s.startAt)}</span>
                        {s.mode === "ONLINE" && <Video className="h-3.5 w-3.5 text-primary" aria-label={t("ptm.mode.ONLINE")} />}
                        {s.booked ? <Badge tone="info">{String(s.booking?.studentName ?? t("ptm.status.BOOKED"))}</Badge> : s.status === "OPEN" ? <Badge tone="success">{t("ptm.slot.free")}</Badge> : null}
                        {s.status === "OPEN" && new Date(String(s.startAt)).getTime() > Date.now() && (
                          <button
                            type="button"
                            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive"
                            aria-label={t("ptm.slot.remove")}
                            onClick={async () => {
                              if (await confirm({ title: t("ptm.slot.remove"), body: t("ptm.slot.removeConfirm"), danger: true, confirmLabel: t("ptm.slot.remove") })) void removeSlot.run(String(s.id));
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </Panel>
      ) : (
        <Panel bodyClassName="p-0">
          {bookings.initialLoading ? (
            <div className="p-4">
              <ListSkeleton rows={4} />
            </div>
          ) : bookings.error && !bookings.data ? (
            <ErrorState error={bookings.error} onRetry={() => void bookings.reload()} />
          ) : list.length === 0 ? (
            <EmptyState icon={<Users className="h-7 w-7" />} title={t("ptm.booking.none")} />
          ) : (
            <ul className="divide-y">
              {list.map((b) => {
                const started = new Date(String(b.startAt)).getTime() <= Date.now();
                return (
                  <BookingRow
                    key={String(b.id)}
                    b={b}
                    view="TEACHER"
                    actions={
                      <>
                        {b.canJoin && <JoinButton path={E.ptm.bookingJoin(String(b.id))} title={t("ptm.booking.about", { name: String(b.studentName) })} label={t("ptm.booking.join")} />}
                        {started && b.status !== "CANCELLED" && (
                          <Button size="sm" variant="outline" onClick={() => setNotesFor(b)}>
                            <NotebookPen /> {t("ptm.booking.notes")}
                          </Button>
                        )}
                        {!started && b.status === "BOOKED" && <CancelBookingButton b={b} />}
                      </>
                    }
                  />
                );
              })}
            </ul>
          )}
        </Panel>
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
  const q = useApi<Rec[]>(E.ptm.slots, { studentId, teacherId: teacher.teacherId, limit: 200 });
  const slots = asList<Rec>(q.data);
  const [picked, setPicked] = useState<string>("");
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
          <Button loading={m.pending} disabled={!picked} onClick={() => void m.run()}>
            {booking ? t("ptm.booking.reschedule") : t("ptm.book.confirm")}
          </Button>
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
        <div className="space-y-4">
          {byDay(slots).map(([day, items]) => (
            <div key={day}>
              <p className="mb-2 text-sm font-semibold">
                {f.longDay(items[0]!.startAt)}
                {items[0]!.eventTitle ? <span className="font-normal text-muted-foreground"> · {String(items[0]!.eventTitle)}</span> : null}
              </p>
              <div role="radiogroup" className="flex flex-wrap gap-2">
                {items.map((s) => (
                  <button
                    key={String(s.id)}
                    type="button"
                    role="radio"
                    aria-checked={picked === s.id}
                    onClick={() => setPicked(String(s.id))}
                    className={cn("flex min-w-[88px] flex-col items-center rounded-lg border px-3 py-2 text-sm transition-colors", picked === s.id ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}
                  >
                    <span className="font-semibold ltr-nums">{f.time(s.startAt)}</span>
                    <span className="text-[11px] opacity-80">
                      {tx(`ptm.mode.${s.mode}`)} · {t("live.minutes", { n: num(s.durationMinutes) })}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
          <Field label={t("ptm.book.agenda")} optional>
            <Textarea rows={3} maxLength={1000} value={agenda} onChange={(e) => setAgenda(e.target.value)} />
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
  const [tab, setTab] = useState<"book" | "mine" | "past">("book");
  const [picker, setPicker] = useState<{ teacher: Rec; booking?: Rec | null } | null>(null);
  const teachers = useApi<Rec[]>(tab === "book" ? E.ptm.teachers : null, { studentId });
  const bookings = useApi<Rec[]>(tab === "book" ? null : E.ptm.bookings, { studentId, when: tab === "past" ? "past" : "upcoming", limit: 100 });
  const events = useApi<Rec[]>(E.ptm.events, { when: "upcoming" });
  const tl = asList<Rec>(teachers.data);
  const bl = asList<Rec>(bookings.data);
  const nextEvent = asList<Rec>(events.data)[0];
  return (
    <div className="space-y-4">
      {nextEvent && (
        <div className="surface flex flex-wrap items-center gap-3 border-primary/30 bg-primary/5 p-4">
          <CalendarPlus className="h-6 w-6 text-primary" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-semibold" dir="auto">
              {String(nextEvent.title)}
            </p>
            <p className="text-sm text-muted-foreground ltr-nums">
              {f.longDay(nextEvent.startsAt ?? nextEvent.date)}
              {nextEvent.startsAt ? ` · ${f.time(nextEvent.startsAt)} – ${f.time(nextEvent.endsAt)}` : ""}
            </p>
            {nextEvent.description && (
              <p className="mt-1 text-sm" dir="auto">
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
          <div className="grid gap-3 sm:grid-cols-2">
            {tl.map((tr) => (
              <div key={String(tr.teacherId)} className="surface flex flex-col gap-3 p-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <UserRound className="h-5 w-5" aria-hidden />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold" dir="auto">
                      {String(tr.name)}
                    </p>
                    <p className="text-sm text-muted-foreground" dir="auto">
                      {[tr.isClassTeacher ? t("ptm.book.classTeacher") : null, ...asList<Rec>(tr.subjects).map((s) => String(s.name))].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                </div>
                {tr.activeBooking ? (
                  <Badge tone="info" className="self-start">
                    {t("ptm.book.already", { time: `${f.dayMonth(tr.activeBooking.startAt)} ${f.time(tr.activeBooking.startAt)}` })}
                  </Badge>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm text-muted-foreground">{num(tr.openSlots) > 0 ? t("ptm.book.freeTimes", { n: num(tr.openSlots) }) : t("ptm.slot.noneFree")}</span>
                    <Button size="sm" disabled={num(tr.openSlots) === 0} onClick={() => setPicker({ teacher: tr })}>
                      <CalendarPlus /> {t("ptm.book.pick")}
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )
      ) : (
        <Panel bodyClassName="p-0">
          {bookings.initialLoading ? (
            <div className="p-4">
              <ListSkeleton rows={3} />
            </div>
          ) : bookings.error && !bookings.data ? (
            <ErrorState error={bookings.error} onRetry={() => void bookings.reload()} />
          ) : bl.length === 0 ? (
            <EmptyState icon={<CalendarClock className="h-7 w-7" />} title={t("ptm.booking.none")} />
          ) : (
            <ul className="divide-y">
              {bl.map((b) => (
                <BookingRow
                  key={String(b.id)}
                  b={b}
                  view="PARENT"
                  actions={
                    b.status === "BOOKED" ? (
                      <>
                        {b.canJoin && <JoinButton path={E.ptm.bookingJoin(String(b.id))} title={t("ptm.booking.with", { name: String(b.teacherName) })} label={t("ptm.booking.join")} />}
                        {b.canChange && (
                          <Button size="sm" variant="outline" onClick={() => setPicker({ teacher: { teacherId: b.teacherId, name: b.teacherName }, booking: b })}>
                            {t("ptm.booking.reschedule")}
                          </Button>
                        )}
                        {b.canChange && <CancelBookingButton b={b} />}
                      </>
                    ) : undefined
                  }
                />
              ))}
            </ul>
          )}
        </Panel>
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
            <Input type="date" min={todayLocal()} value={form.date} onChange={(e) => set({ date: e.target.value })} />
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
            <ul className="divide-y rounded-lg border">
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
  const [tab, setTab] = useState<"days" | "past">("days");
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
                <div className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <CalendarClock className="h-5 w-5" aria-hidden />
                </div>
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
