"use client";
/**
 * Online classes (Phase 2): list + join + schedule + attendance + overview.
 * Video runs on Jitsi Meet, embedded with a plain <iframe> (no third-party script; CSP frame-src
 * and Permissions-Policy allow only the Jitsi origin) or opened in a new tab. External
 * Zoom / Google Meet links always open in a new tab.
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarClock, CheckCircle2, ChevronDown, Clock, ExternalLink, Pencil, PlayCircle, Radio, Repeat, Sparkles, Users, Video, XCircle } from "lucide-react";
import { ApiError, api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, num } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { billingPathFor } from "@/lib/hooks/billing";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn, isHttpUrl, isoToDateInput, isoToTimeInput, pktToISO } from "@/lib/utils";
import { ClassSectionPicker, type ClassSel } from "@/components/feature/ClassSectionPicker";
import { AreaIcon } from "@/components/ui/area-icon";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { shown } from "@/lib/i18n/names";
import { DateField } from "@/components/ui/date-field";

export const liveTone = (s?: string): Tone => (s === "LIVE" ? "danger" : s === "SCHEDULED" ? "info" : s === "ENDED" ? "neutral" : s === "CANCELLED" ? "warning" : "neutral");
export const attTone = (s?: string | null): Tone => (s === "PRESENT" ? "success" : s === "LATE" ? "warning" : s === "ABSENT" ? "danger" : s === "EXCUSED" ? "info" : "neutral");

const refreshLive = () => invalidate("/live-classes");
const isNotInPlan = (e?: ApiError) => !!e && (e.status === 402 || e.code === "FEATURE_NOT_IN_PLAN");

/** True when the school's plan has no online classes (same request as the board's first tab, so it costs nothing extra). */
export function useLiveLocked(): boolean {
  const q = useApi<Rec[]>(E.liveClasses.list, { when: "upcoming", page: 1, limit: 20 });
  return isNotInPlan(q.error);
}

/** Plan upsell shown instead of the page when the school has not enabled online classes (402). */
export function LiveUpsell() {
  const { t } = useI18n();
  const { user } = useAuth();
  const billing = billingPathFor(user?.role);
  return (
    <div className="surface flex flex-col items-center gap-3 p-8 text-center" data-testid="live-upsell">
      <AreaIcon area="teal" solid size={56}>
        <Sparkles aria-hidden />
      </AreaIcon>
      <h2 className="font-display text-lg font-semibold">{t("live.upsell.title")}</h2>
      <p className="max-w-md text-sm text-muted-foreground">{billing ? t("live.upsell.manager") : t("live.upsell.others")}</p>
      {billing && (
        <Button asChild>
          <Link href={billing}>{t("live.upsell.cta")}</Link>
        </Button>
      )}
    </div>
  );
}

// ── Join ──

interface JoinInfo {
  provider: "JITSI" | "EXTERNAL";
  url: string;
  embeddable: boolean;
  displayName?: string;
}

/** Embedded Jitsi room (or a link to an external meeting). */
export function MeetingRoom({ join, title, onClose }: { join: JoinInfo; title: string; onClose: () => void }) {
  const { t } = useI18n();
  const safe = isHttpUrl(join.url) && /^https:\/\//i.test(join.url);
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={title}
      description={join.embeddable ? t("live.roomHint") : undefined}
      size="xl"
      footer={
        <>
          {safe && (
            <Button variant="outline" asChild>
              <a href={join.url} target="_blank" rel="noopener noreferrer">
                <ExternalLink /> {t("live.openNewTab")}
              </a>
            </Button>
          )}
          <Button variant="destructive" onClick={onClose}>
            {t("live.leave")}
          </Button>
        </>
      }
    >
      {join.embeddable && safe ? (
        <iframe
          src={join.url}
          title={title}
          className="h-[65vh] w-full rounded-lg border bg-black"
          allow="camera; microphone; display-capture; fullscreen; autoplay; clipboard-write"
          allowFullScreen
          referrerPolicy="no-referrer"
          data-testid="jitsi-frame"
        />
      ) : safe ? (
        <div className="flex flex-col items-center gap-4 py-8 text-center">
          <Video className="h-10 w-10 text-primary" aria-hidden />
          <Button size="lg" asChild>
            <a href={join.url} target="_blank" rel="noopener noreferrer">
              <ExternalLink /> {t("live.join")}
            </a>
          </Button>
        </div>
      ) : null}
    </Modal>
  );
}

/** Join button: asks the API for a join link (only inside the join window) and opens the room. */
export function JoinButton({ path, title, label, size = "sm", variant = "default", body, className }: { path: string; title: string; label: string; size?: "sm" | "default" | "lg"; variant?: "default" | "outline" | "soft"; body?: Rec; className?: string }) {
  const toast = useToast();
  const [room, setRoom] = useState<JoinInfo | null>(null);
  const m = useMutation(() => api.post<JoinInfo>(path, body ?? {}), {
    onSuccess: (r) => {
      setRoom(r.data);
      refreshLive();
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <>
      <Button size={size} variant={variant} className={className} loading={m.pending} onClick={() => void m.run()}>
        <PlayCircle /> {label}
      </Button>
      {room && <MeetingRoom join={room} title={title} onClose={() => setRoom(null)} />}
    </>
  );
}

// ── Rows ──

/** Calendar day in Pakistan ("2026-12-27"): what "today" and "tomorrow" mean to the school. */
const pktDayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" });
const pktDay = (v: unknown) => {
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? "" : pktDayFmt.format(d);
};
const DAY_MS = 86400000;
/** 0 = today, 1 = tomorrow, -1 = yesterday (Pakistan days). */
const dayOffset = (v: unknown, now = Date.now()) => Math.round((Date.parse(pktDay(v)) - Date.parse(pktDay(new Date(now)))) / DAY_MS);

/** Re-render every 30 s so "starts in 12 min" stays true. */
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

/** "Today", "Tomorrow" or "Monday, 28 December". */
function useDayLabel() {
  const { t } = useI18n();
  const f = useFormat();
  return (v: unknown) => {
    const off = dayOffset(v);
    return off === 0 ? `${t("live.day.today")} · ${f.dayMonth(v)}` : off === 1 ? `${t("live.day.tomorrow")} · ${f.dayMonth(v)}` : f.longDay(v);
  };
}

/** How long until the class, in words: "Starts in 25 min", "Tomorrow", "In 3 days". Null once it is over. */
function Countdown({ lc }: { lc: Rec }) {
  const { t } = useI18n();
  const status = String(lc.status);
  const start = new Date(String(lc.startAt)).getTime();
  const now = useNow(status === "SCHEDULED" && start - Date.now() < DAY_MS);
  if (status !== "SCHEDULED" || !Number.isFinite(start)) return null;
  const mins = Math.round((start - now) / 60000);
  const off = dayOffset(lc.startAt, now);
  const text =
    mins <= 0
      ? t("live.in.now")
      : mins < 60
        ? t("live.in.minutes", { n: mins })
        : off === 0
          ? mins % 60 === 0
            ? t("live.in.hours", { h: Math.floor(mins / 60) })
            : t("live.in.hoursMinutes", { h: Math.floor(mins / 60), m: mins % 60 })
          : off === 1
            ? t("live.day.tomorrow")
            : t("live.in.days", { n: off });
  const soon = mins < 60;
  return (
    <span data-testid="live-countdown" className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold", soon ? "bg-area-teal text-white dark:text-background" : "bg-area-teal/[.12] text-area-teal dark:bg-area-teal/[.16]")}>
      <Clock className="h-3.5 w-3.5" aria-hidden />
      {text}
    </span>
  );
}

export function LiveClassRow({ lc, actions, extra, showDay = true }: { lc: Rec; actions?: React.ReactNode; extra?: React.ReactNode; showDay?: boolean }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const dayLabel = useDayLabel();
  const status = String(lc.status);
  const live = status === "LIVE";
  const off = status === "CANCELLED" || status === "ENDED";
  const mins = Math.round((new Date(String(lc.endAt)).getTime() - new Date(String(lc.startAt)).getTime()) / 60000);
  return (
    <li className={cn("surface relative overflow-hidden p-4 sm:p-5", live && "border-destructive/40 bg-destructive/[.04]")}>
      <span aria-hidden className={cn("absolute inset-y-0 start-0 w-1", live ? "bg-destructive" : off ? "bg-border" : "bg-area-teal")} />
      <div className="flex items-start gap-3.5">
        {live ? (
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-destructive text-destructive-foreground">
            <Radio className="h-5 w-5 animate-pulse motion-reduce:animate-none" aria-hidden />
          </div>
        ) : (
          <AreaIcon area={off ? "slate" : "teal"} size={44} className="shrink-0">
            <Video aria-hidden />
          </AreaIcon>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
            <p className={cn("min-w-0 font-display text-base font-semibold leading-snug", status === "CANCELLED" && "text-muted-foreground line-through")} dir="auto">
              {String(lc.title ?? "")}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              {status === "SCHEDULED" ? <Countdown lc={lc} /> : <Badge tone={liveTone(status)}>{tx(`live.status.${status}`)}</Badge>}
              {lc.seriesId && (
                <Badge tone="outline">
                  <Repeat className="h-3 w-3" aria-hidden /> {t("live.weekly")}
                </Badge>
              )}
              {lc.provider === "EXTERNAL" && <Badge tone="outline">{t("live.external")}</Badge>}
            </div>
          </div>
          <p className="mt-0.5 flex flex-wrap gap-x-1.5 text-sm text-muted-foreground">
            {[shown.subject(lc.subject?.name), lc.class?.name && shown.clsSec(lc.class.name, lc.section?.name), lc.teacher?.name].filter(Boolean).map((x, i) => (
              <span key={i} className="inline-flex gap-x-1.5">
                {i > 0 && <span aria-hidden>·</span>}
                <bdi>{String(x)}</bdi>
              </span>
            ))}
          </p>
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium">
            <CalendarClock className="h-4 w-4 shrink-0 text-area-teal" aria-hidden />
            {showDay && <span>{dayLabel(lc.startAt)}</span>}
            <bdi className="font-display font-semibold">
              {f.time(lc.startAt)} – {f.time(lc.endAt)}
            </bdi>
            {mins > 0 && <span className="font-normal text-muted-foreground">({t("live.minutes", { n: mins })})</span>}
          </p>
          {lc.description && (
            <p className="mt-2 line-clamp-2 text-sm text-muted-foreground" dir="auto">
              {String(lc.description)}
            </p>
          )}
          {lc.cancelReason && status === "CANCELLED" && (
            <p className="mt-2 text-sm text-warning" dir="auto">
              {t("live.cancelReason")}: {String(lc.cancelReason)}
            </p>
          )}
          {extra}
        </div>
      </div>
      {actions && <div className="mt-3.5 flex flex-wrap items-center gap-2 empty:hidden sm:ps-[58px]">{actions}</div>}
    </li>
  );
}

/** Own (student) / children's (parent) attendance chips under a row. */
function MyAttendance({ lc }: { lc: Rec }) {
  const { t, tx } = useI18n();
  const items = asList<Rec>(lc.myAttendance);
  if (!items.length || !items.some((a) => a.status)) return null;
  const names = new Map(asList<Rec>(lc.forStudents).map((s) => [String(s.id), String(s.name)]));
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {items
        .filter((a) => a.status)
        .map((a) => (
          <Badge key={String(a.studentId)} tone={attTone(a.status)}>
            {names.get(String(a.studentId)) ? `${names.get(String(a.studentId))}: ` : `${t("live.myStatus")}: `}
            {tx(`live.att.${a.status}`)}
          </Badge>
        ))}
    </div>
  );
}

// ── Board (list with tabs) ──

type When = "upcoming" | "today" | "past";

/** `upsell={false}`: the page already shows the plan upsell once (staff pages, via LiveOverview), so show nothing here. */
export function LiveClassBoard({ query, studentId, manage, upsell = true }: { query?: Rec; studentId?: string; manage?: boolean; upsell?: boolean }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const role = user?.role;
  const [tab, setTab] = useState<When>("upcoming");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Rec | null>(null);
  const [attendanceFor, setAttendanceFor] = useState<Rec | null>(null);
  const q = useApi<Rec[]>(E.liveClasses.list, { ...(query ?? {}), ...(studentId ? { studentId } : {}), when: tab, page, limit: 20 });
  const items = asList<Rec>(q.data);
  const dayLabel = useDayLabel();
  // One heading per day ("Today", "Tomorrow", "Monday, 28 December"), in the order the API sends.
  const groups: { day: string; label: string; items: Rec[] }[] = [];
  for (const lc of items) {
    const day = pktDay(lc.startAt);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(lc);
    else groups.push({ day, label: dayLabel(lc.startAt), items: [lc] });
  }

  if (isNotInPlan(q.error)) return upsell ? <LiveUpsell /> : null;
  return (
    <div className="space-y-4">
      <Tabs
        label={t("live.title")}
        value={tab}
        onChange={(v) => {
          setTab(v);
          setPage(1);
        }}
        items={[
          { value: "upcoming", label: t("live.tabs.upcoming") },
          { value: "today", label: t("live.tabs.today") },
          { value: "past", label: t("live.tabs.past") },
        ]}
      />
      {q.initialLoading ? (
        <Panel>
          <ListSkeleton rows={4} />
        </Panel>
      ) : q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={() => void q.reload()} className="surface" />
      ) : items.length === 0 ? (
        <EmptyState
          className="surface"
          area="teal"
          icon={<Video className="h-7 w-7" />}
          title={tab === "today" ? t("live.noneToday") : tab === "past" ? t("live.nonePast") : t("live.none")}
          description={role === "TEACHER" && tab !== "past" ? t("live.noneTeacher") : tab === "today" ? t("live.noneTodayHint") : undefined}
          action={
            tab === "today" ? (
              <Button variant="outline" onClick={() => setTab("upcoming")}>
                {t("live.seeUpcoming")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-5">
          {groups.map((g) => (
            <section key={g.day} aria-label={g.label}>
              {tab !== "today" && <h2 className="mb-2 ps-1 font-display text-sm font-semibold text-muted-foreground">{g.label}</h2>}
              <ul className="space-y-3">
                {g.items.map((lc) => (
              <LiveClassRow
                key={String(lc.id)}
                lc={lc}
                showDay={false}
                extra={
                  <>
                    <MyAttendance lc={lc} />
                    {lc.recordingUrl && isHttpUrl(String(lc.recordingUrl)) && (
                      <a className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline" href={String(lc.recordingUrl)} target="_blank" rel="noopener noreferrer">
                        <PlayCircle className="h-4 w-4" aria-hidden /> {t("live.recording")}
                      </a>
                    )}
                  </>
                }
                actions={<RowActions lc={lc} role={role} userId={user?.id} manage={manage} studentId={studentId} onEdit={() => setEditing(lc)} onAttendance={() => setAttendanceFor(lc)} />}
              />
            ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {q.meta && q.meta.totalPages > 1 && <Pagination page={page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />}
      {editing && <LiveClassForm lc={editing} onClose={() => setEditing(null)} />}
      {attendanceFor && <AttendanceModal lc={attendanceFor} onClose={() => setAttendanceFor(null)} />}
    </div>
  );
}

/** The join-window opening time while it is still in the future (re-checked every 20 s), else null. */
function useJoinOpensAt(value: unknown): string | null {
  const at = value ? new Date(String(value)).getTime() : NaN;
  const [now, setNow] = useState(() => Date.now());
  const waiting = Number.isFinite(at) && at > now;
  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(() => setNow(Date.now()), 20_000);
    return () => window.clearInterval(id);
  }, [waiting]);
  return waiting ? new Date(at).toISOString() : null;
}

function RowActions({ lc, role, userId, manage, studentId, onEdit, onAttendance }: { lc: Rec; role?: string; userId?: string; manage?: boolean; studentId?: string; onEdit: () => void; onAttendance: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const status = String(lc.status);
  const isOwner = role === "TEACHER" && !!userId && lc.teacherId === userId;
  const canManage = manage || isOwner;
  // Other teachers of the section see the class but only its own teacher can start it.
  const open = (status === "SCHEDULED" || status === "LIVE") && (role !== "TEACHER" || isOwner);
  const joinPath = E.liveClasses.join(String(lc.id));
  const end = useMutation(() => api.post(E.liveClasses.end(String(lc.id))), {
    onSuccess: () => {
      toast.success(t("live.ended"));
      refreshLive();
    },
    onError: (e) => toast.error(e.message),
  });
  const [cancelOpen, setCancelOpen] = useState(false);
  const joinLabel = role === "TEACHER" ? t("live.start") : role === "PRINCIPAL" || role === "ADMIN" || role === "SUPER_ADMIN" ? t("live.observe") : t("live.join");
  const parentKids = asList<Rec>(lc.forStudents);
  // Students and parents can only join inside the join window: before it, show when it opens
  // (in their language) instead of a Join button that only answers with an English error.
  const opensAt = useJoinOpensAt(status === "SCHEDULED" && (role === "STUDENT" || role === "PARENT") ? lc.joinOpensAt : null);
  // Teachers (start) and principal/admin (observe) have a wider window; before it the button
  // would only answer "not open yet", so show when it opens instead and keep Edit / Cancel.
  const staffStartsAt = status === "SCHEDULED" && open && role !== "STUDENT" && role !== "PARENT" ? (lc.startOpensAt ?? (lc.startAt ? new Date(new Date(String(lc.startAt)).getTime() - 30 * 60000).toISOString() : null)) : null;
  const staffOpensAt = useJoinOpensAt(staffStartsAt);
  const whenLabel = (at: string) => (new Date(at).toDateString() === new Date().toDateString() ? f.time(at) : f.dateTime(at));
  const main = "w-full sm:w-auto sm:min-w-40";
  /** Not a greyed-out button: a plain line that says when the button will be here. */
  const waitLine = (testId: string, text: string) => (
    <p data-testid={testId} className="inline-flex min-h-11 w-full items-center gap-2 rounded-xl bg-muted px-3.5 py-2 text-sm font-medium text-muted-foreground sm:w-auto">
      <CalendarClock className="h-4 w-4 shrink-0" aria-hidden />
      <span>{text}</span>
    </p>
  );
  if (opensAt) return waitLine("live-opens-at", t("live.opensAt", { time: whenLabel(opensAt) }));
  return (
    <>
      {staffOpensAt
        ? waitLine("live-starts-from", role === "TEACHER" ? t("live.startsFrom", { time: whenLabel(staffOpensAt) }) : t("live.opensAt", { time: whenLabel(staffOpensAt) }))
        : open && role === "PARENT" && parentKids.length > 1 && !studentId
          ? parentKids.map((k) => <JoinButton key={String(k.id)} size="default" className={main} path={joinPath} title={String(lc.title)} label={t("live.joinAs", { name: String(k.name).split(" ")[0] ?? "" })} body={{ studentId: k.id }} />)
          : open && <JoinButton size={status === "LIVE" ? "lg" : "default"} className={main} path={joinPath} title={String(lc.title)} label={joinLabel} body={role === "PARENT" && studentId ? { studentId } : undefined} />}
      {canManage && role === "TEACHER" && status !== "CANCELLED" && (
        <Button size="sm" variant="outline" onClick={onAttendance}>
          <Users /> {t("live.att.title")}
        </Button>
      )}
      {canManage && status !== "CANCELLED" && (
        <Button size="sm" variant="outline" onClick={onEdit}>
          <Pencil /> {status === "ENDED" ? (lc.recordingUrl ? t("live.changeRecording") : t("live.addRecording")) : t("common.edit")}
        </Button>
      )}
      {canManage && status === "LIVE" && (
        <Button
          size="sm"
          variant="outline"
          loading={end.pending}
          onClick={async () => {
            if (await confirm({ title: t("live.end"), body: t("live.endConfirm"), danger: true, confirmLabel: t("live.end") })) void end.run();
          }}
        >
          <CheckCircle2 /> {t("live.end")}
        </Button>
      )}
      {canManage && status === "SCHEDULED" && (
        <Button size="sm" variant="ghost" className="ms-auto text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => setCancelOpen(true)}>
          <XCircle /> {t("live.cancel")}
        </Button>
      )}
      {cancelOpen && <CancelLiveDialog lc={lc} onClose={() => setCancelOpen(false)} />}
      {dialog}
    </>
  );
}

function CancelLiveDialog({ lc, onClose }: { lc: Rec; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [series, setSeries] = useState(false);
  const m = useMutation(() => api.post(E.liveClasses.cancel(String(lc.id)), { reason: reason.trim() || null, applyToSeries: series }), {
    onSuccess: () => {
      toast.success(t("live.cancelled"));
      refreshLive();
      onClose();
    },
  });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("live.cancel")}
      description={t("live.cancelConfirm")}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="destructive" loading={m.pending} onClick={() => void m.run()}>
            {t("live.cancel")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t("live.cancelReason")} optional>
          <Input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {lc.seriesId && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={series} onChange={(e) => setSeries(e.target.checked)} /> {t("live.cancelSeries")}
          </label>
        )}
        <FormError message={m.error?.message} />
      </div>
    </Modal>
  );
}

// ── Schedule / edit ──

// Typed dates/times are Pakistan time, like everything the app shows (device zone does not matter).
const localDate = (d: Date) => isoToDateInput(d);
const localTime = (d: Date) => isoToTimeInput(d);
/** PKT date + HH:mm → ISO instant. */
export const toIso = (date: string, time: string) => pktToISO(date, time);

export function LiveClassForm({ lc, onClose }: { lc?: Rec | null; onClose: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const editing = !!lc;
  const ended = lc?.status === "ENDED";
  const start = lc ? new Date(String(lc.startAt)) : (() => {
    const d = new Date(Date.now() + 60 * 60000);
    d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
    return d;
  })();
  const endD = lc ? new Date(String(lc.endAt)) : new Date(start.getTime() + 40 * 60000);
  const [sel, setSel] = useState<ClassSel>({ classId: String(lc?.classId ?? ""), sectionId: String(lc?.sectionId ?? ""), subjectId: String(lc?.subjectId ?? "") });
  const [form, setForm] = useState({
    title: String(lc?.title ?? ""),
    description: String(lc?.description ?? ""),
    date: localDate(start),
    start: localTime(start),
    end: localTime(endD),
    provider: String(lc?.provider ?? "JITSI") as "JITSI" | "EXTERNAL",
    externalUrl: "",
    repeat: false,
    weeks: "4",
    recordingUrl: String(lc?.recordingUrl ?? ""),
    applyToSeries: false,
  });
  const set = (p: Partial<typeof form>) => setForm((f) => ({ ...f, ...p }));
  const m = useMutation(
    () => {
      if (editing) {
        const body: Rec = { title: form.title.trim(), description: form.description.trim() || null };
        if (ended) {
          body.recordingUrl = form.recordingUrl.trim() || null;
        } else {
          const s = toIso(form.date, form.start);
          const e = toIso(form.date, form.end);
          if (s !== new Date(String(lc!.startAt)).toISOString()) body.startAt = s;
          if (e !== new Date(String(lc!.endAt)).toISOString()) body.endAt = e;
          if (form.provider !== lc!.provider || (form.provider === "EXTERNAL" && form.externalUrl)) {
            body.provider = form.provider;
            if (form.provider === "EXTERNAL") body.externalUrl = form.externalUrl.trim();
          }
          if (lc!.seriesId) body.applyToSeries = form.applyToSeries;
        }
        return api.patch(E.liveClasses.one(String(lc!.id)), body);
      }
      return api.post(E.liveClasses.list, {
        ...sel,
        title: form.title.trim(),
        description: form.description.trim() || null,
        startAt: toIso(form.date, form.start),
        endAt: toIso(form.date, form.end),
        provider: form.provider,
        ...(form.provider === "EXTERNAL" ? { externalUrl: form.externalUrl.trim() } : {}),
        ...(form.repeat ? { repeatWeeks: Math.max(1, Math.min(26, Number(form.weeks) || 1)) } : {}),
      });
    },
    {
      onSuccess: () => {
        toast.success(editing ? t("common.savedOk") : t("live.scheduled"));
        refreshLive();
        onClose();
      },
    }
  );
  const fe = m.fieldErrors;
  const urlOk = form.provider !== "EXTERNAL" || (editing && !form.externalUrl && lc?.provider === "EXTERNAL") || (isHttpUrl(form.externalUrl) && /^https:/i.test(form.externalUrl.trim()));
  // The button stays enabled: a tap with something missing points at the first missing thing.
  const missing: { key: string; text: string } | null =
    !editing && !(sel.classId && sel.sectionId && sel.subjectId)
      ? { key: "class", text: t("live.need.class") }
      : form.title.trim().length < 2
        ? { key: "title", text: t("live.need.title") }
        : !ended && !(form.date && form.start && form.end)
          ? { key: "time", text: t("live.need.time") }
          : !ended && form.end <= form.start
            ? { key: "time", text: t("live.need.endAfter") }
            : !ended && !urlOk
              ? { key: "url", text: t("live.need.url") }
              : null;
  const [asked, setAsked] = useState(false);
  const need = (key: string) => (asked && missing?.key === key ? missing.text : undefined);
  const submit = () => {
    if (missing) {
      setAsked(true);
      window.setTimeout(() => document.querySelector<HTMLElement>(`[data-need="${missing.key}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 0);
      return;
    }
    void m.run();
  };
  // Date as three taps: today, tomorrow, or another day.
  const today = localDate(new Date());
  const tomorrow = localDate(new Date(Date.now() + 86400000));
  const [otherDate, setOtherDate] = useState(form.date !== today && form.date !== tomorrow);
  // Length as chips; "other" shows the end time box.
  const toMin = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
  const length = form.start && form.end ? toMin(form.end) - toMin(form.start) : 0;
  const LENGTHS = [30, 40, 60];
  const [otherLength, setOtherLength] = useState(!LENGTHS.includes(length));
  const addMin = (start: string, n: number) => {
    const v = Math.min(toMin(start) + n, 23 * 60 + 59);
    return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
  };
  const [more, setMore] = useState(form.provider === "EXTERNAL" || (editing && !!lc?.seriesId));
  const chip = (on: boolean) =>
    cn(
      "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 py-1.5 text-sm font-medium transition duration-150 active:scale-[0.97]",
      on ? "border-primary bg-primary text-primary-foreground shadow-soft dark:shadow-none" : "border-border bg-card text-foreground/85 hover:border-primary/40 hover:bg-primary/[.05]"
    );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={editing ? t("live.edit") : t("live.schedule")}
      description={editing ? undefined : t("live.form.intro")}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={submit} loading={m.pending}>
            {editing ? t("common.saveChanges") : t("live.schedule")}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {!editing && (
          <div data-need="class">
            <FormGrid cols={3}>
              <ClassSectionPicker value={sel} onChange={setSel} withSubject />
            </FormGrid>
            {need("class") && <FormError message={need("class")} />}
          </div>
        )}
        <div data-need="title">
          <Field label={t("live.form.title")} error={fe.title ?? need("title")}>
            <Input value={form.title} maxLength={200} placeholder={t("live.form.titlePh")} onChange={(e) => set({ title: e.target.value })} />
          </Field>
        </div>
        {ended ? (
          <>
            <Field label={t("live.form.description")} optional error={fe.description}>
              <Textarea rows={2} value={form.description} maxLength={5000} onChange={(e) => set({ description: e.target.value })} />
            </Field>
            <Field label={t("live.form.recording")} hint={t("live.form.recordingHint")} error={fe.recordingUrl}>
              <Input type="url" inputMode="url" placeholder="https://" value={form.recordingUrl} onChange={(e) => set({ recordingUrl: e.target.value })} />
            </Field>
          </>
        ) : (
          <>
            <div data-need="time" className="space-y-4">
              <div>
                <p className="mb-1.5 text-sm font-medium">{t("live.form.day")}</p>
                <div role="radiogroup" aria-label={t("live.form.day")} className="flex flex-wrap gap-2">
                  <button type="button" role="radio" aria-checked={!otherDate && form.date === today} className={chip(!otherDate && form.date === today)} onClick={() => (setOtherDate(false), set({ date: today }))}>
                    {t("live.day.today")}
                  </button>
                  <button type="button" role="radio" aria-checked={!otherDate && form.date === tomorrow} className={chip(!otherDate && form.date === tomorrow)} onClick={() => (setOtherDate(false), set({ date: tomorrow }))}>
                    {t("live.day.tomorrow")}
                  </button>
                  <button type="button" role="radio" aria-checked={otherDate} className={chip(otherDate)} onClick={() => setOtherDate(true)}>
                    {t("live.form.otherDay")}
                  </button>
                </div>
                {otherDate && (
                  <Field label={t("live.form.date")} error={fe.startAt} className="mt-3 max-w-56">
                    <DateField value={form.date} min={editing ? undefined : today} onChange={(e) => set({ date: e.target.value })} />
                  </Field>
                )}
              </div>
              <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
                <Field label={t("live.form.start")} error={otherDate ? undefined : fe.startAt} className="w-36">
                  <Input type="time" value={form.start} onChange={(e) => set({ start: e.target.value, ...(otherLength || !e.target.value ? {} : { end: addMin(e.target.value, length > 0 ? length : 40) }) })} />
                </Field>
                <div className="min-w-0">
                  <p className="mb-1.5 text-sm font-medium">{t("live.form.length")}</p>
                  <div role="radiogroup" aria-label={t("live.form.length")} className="flex flex-wrap gap-2">
                    {LENGTHS.map((n) => (
                      <button key={n} type="button" role="radio" aria-checked={!otherLength && length === n} className={chip(!otherLength && length === n)} onClick={() => (setOtherLength(false), form.start && set({ end: addMin(form.start, n) }))}>
                        {t("live.minutes", { n })}
                      </button>
                    ))}
                    <button type="button" role="radio" aria-checked={otherLength} className={chip(otherLength)} onClick={() => setOtherLength(true)}>
                      {t("live.form.otherLength")}
                    </button>
                  </div>
                </div>
              </div>
              {otherLength && (
                <Field label={t("live.form.end")} error={fe.endAt} className="w-36">
                  <Input type="time" value={form.end} onChange={(e) => set({ end: e.target.value })} />
                </Field>
              )}
              {need("time") ? (
                <FormError message={need("time")} />
              ) : (
                form.date &&
                form.start &&
                form.end > form.start && (
                  <p className="flex flex-wrap items-center gap-x-2 rounded-xl bg-area-teal/[.08] px-3.5 py-2.5 text-sm font-medium" data-testid="live-form-summary">
                    <CalendarClock className="h-4 w-4 shrink-0 text-area-teal" aria-hidden />
                    <span>{f.longDay(toIso(form.date, form.start))}</span>
                    <bdi className="font-display font-semibold">
                      {f.time(toIso(form.date, form.start))} – {f.time(toIso(form.date, form.end))}
                    </bdi>
                  </p>
                )
              )}
              {!otherLength && fe.endAt && <FormError message={fe.endAt} />}
            </div>
            <Field label={t("live.form.description")} optional error={fe.description}>
              <Textarea rows={2} value={form.description} maxLength={5000} onChange={(e) => set({ description: e.target.value })} />
            </Field>
            <div className="rounded-2xl border">
              <button type="button" aria-expanded={more} onClick={() => setMore((v) => !v)} className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-start text-sm font-semibold">
                <span>
                  {t("live.form.more")}
                  <span className="ms-2 font-normal text-muted-foreground">{t("live.form.moreHint")}</span>
                </span>
                <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", more && "rotate-180")} aria-hidden />
              </button>
              {more && (
                <div className="space-y-4 border-t p-4">
                  <Field label={t("live.form.video")}>
                    <Select
                      value={form.provider}
                      onChange={(e) => set({ provider: e.target.value as "JITSI" | "EXTERNAL" })}
                      options={[
                        { value: "JITSI", label: t("live.form.jitsi") },
                        { value: "EXTERNAL", label: t("live.form.external") },
                      ]}
                    />
                  </Field>
                  {form.provider === "EXTERNAL" && (
                    <div data-need="url">
                      <Field label={t("live.form.externalUrl")} error={fe.externalUrl ?? need("url")}>
                        <Input type="url" inputMode="url" placeholder="https://meet.google.com/…" value={form.externalUrl} onChange={(e) => set({ externalUrl: e.target.value })} />
                      </Field>
                    </div>
                  )}
                  {!editing && (
                    <div className="flex flex-wrap items-end gap-4">
                      <label className="flex min-h-11 items-center gap-2 text-sm">
                        <Checkbox checked={form.repeat} onChange={(e) => set({ repeat: e.target.checked })} /> {t("live.form.repeat")}
                      </label>
                      {form.repeat && (
                        <Field label={t("live.form.weeks")} className="w-40">
                          <Input type="number" inputMode="numeric" min={2} max={26} value={form.weeks} onChange={(e) => set({ weeks: e.target.value })} />
                        </Field>
                      )}
                    </div>
                  )}
                  {editing && lc?.seriesId && (
                    <label className="flex min-h-11 items-center gap-2 text-sm">
                      <Checkbox checked={form.applyToSeries} onChange={(e) => set({ applyToSeries: e.target.checked })} /> {t("live.form.applySeries")}
                    </label>
                  )}
                </div>
              )}
            </div>
          </>
        )}
        <FormError message={m.error && !Object.keys(fe).length ? m.error.message : undefined} />
      </div>
    </Modal>
  );
}

// ── Attendance ──

export function AttendanceModal({ lc, onClose }: { lc: Rec; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const q = useApi<Rec>(E.liveClasses.attendance(String(lc.id)));
  const students = asList<Rec>(q.data?.students);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const save = useMutation(() => api.put(E.liveClasses.attendance(String(lc.id)), { entries: Object.entries(edits).map(([studentId, status]) => ({ studentId, status })) }), {
    onSuccess: () => {
      toast.success(t("common.savedOk"));
      setEdits({});
      invalidate(E.liveClasses.attendance(String(lc.id)));
      refreshLive();
    },
    onError: (e) => toast.error(e.message),
  });
  const s = (q.data?.summary ?? {}) as Rec;
  const statuses = ["PRESENT", "LATE", "ABSENT", "EXCUSED"];
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${t("live.att.title")} — ${String(lc.title)}`}
      description={t("live.att.auto")}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.close")}
          </Button>
          <Button loading={save.pending} disabled={Object.keys(edits).length === 0} onClick={() => void save.run()}>
            {t("live.att.save")}
          </Button>
        </>
      }
    >
      {q.initialLoading ? (
        <ListSkeleton rows={5} />
      ) : q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground ltr-nums">{t("live.att.summary", { present: num(s.present), late: num(s.late), absent: num(s.absent) })}</p>
          <ul className="divide-y rounded-2xl border">
            {students.map((st) => {
              const sid = String(st.studentId);
              const cur = edits[sid] ?? (st.status ? String(st.status) : "");
              return (
                <li key={sid} className="flex flex-wrap items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium" dir="auto">
                      {String(st.name)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {st.rollNumber ? `#${st.rollNumber}` : ""}
                      {st.firstJoinedAt ? ` · ${t("live.att.joined", { time: f.time(st.firstJoinedAt) })}` : ""}
                      {num(st.joinCount) > 1 ? ` · ${t("live.att.joins", { n: num(st.joinCount) })}` : ""}
                      {st.joinedVia === "PARENT" ? ` · ${t("live.att.byParent")}` : ""}
                    </p>
                  </div>
                  <div role="radiogroup" aria-label={String(st.name)} className="flex flex-wrap gap-1">
                    {statuses.map((v) => (
                      <button
                        key={v}
                        type="button"
                        role="radio"
                        aria-checked={cur === v}
                        onClick={() => setEdits((e) => ({ ...e, [sid]: v }))}
                        className={cn("min-h-9 rounded-full border px-3 py-1 text-[13px] font-medium transition-colors", cur === v ? (v === "ABSENT" ? "border-transparent bg-destructive text-destructive-foreground" : v === "LATE" ? "border-transparent bg-warning text-warning-foreground" : "border-transparent bg-primary text-primary-foreground") : "hover:bg-muted")}
                      >
                        {tx(`live.att.${v}`)}
                      </button>
                    ))}
                  </div>
                  {!cur && <Badge tone="neutral">{t("live.att.notJoined")}</Badge>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Modal>
  );
}

// ── Principal / admin overview ──

export function LiveOverview() {
  const { t } = useI18n();
  const f = useFormat();
  const q = useApi<Rec>(E.liveClasses.overview);
  const d = q.data ?? {};
  const totals = (d.totals ?? {}) as Rec;
  const teachers = useMemo(() => asList<Rec>(d.teachers).sort((a, b) => num(b.held) - num(a.held)), [d.teachers]);
  if (isNotInPlan(q.error)) return <LiveUpsell />;
  if (q.error && !q.data) return <ErrorState error={q.error} onRetry={() => void q.reload()} className="surface" />;
  const loading = q.initialLoading;
  return (
    <div className="space-y-6">
      <StatGrid cols={4}>
        <StatCard loading={loading} tone="rose" icon={<Radio />} label={t("live.overview.liveNow")} value={f.number(totals.liveNow)} />
        <StatCard loading={loading} icon={<CalendarClock />} label={t("live.overview.upcoming")} value={f.number(totals.upcoming)} />
        <StatCard loading={loading} tone="blue" icon={<Video />} label={t("live.overview.held")} value={f.number(totals.held)} />
        <StatCard loading={loading} tone="violet" icon={<Users />} label={t("live.overview.attendance")} value={totals.averageAttendancePercent == null ? "—" : f.percent(totals.averageAttendancePercent)} />
      </StatGrid>
      {teachers.length > 0 && (
        <Panel title={t("live.overview.byTeacher")} bodyClassName="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-start text-xs text-muted-foreground">
                <tr>
                  <th className="p-3 text-start font-medium">{t("live.overview.teacher")}</th>
                  <th className="p-3 text-end font-medium">{t("live.overview.scheduledN")}</th>
                  <th className="p-3 text-end font-medium">{t("live.overview.heldN")}</th>
                  <th className="p-3 text-end font-medium">{t("live.overview.cancelledN")}</th>
                  <th className="p-3 text-end font-medium">{t("live.overview.attendance")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {teachers.map((r) => (
                  <tr key={String(r.teacherId)}>
                    <td className="p-3 font-medium" dir="auto">
                      {String(r.name)}
                    </td>
                    <td className="p-3 text-end ltr-nums">{f.number(r.scheduled)}</td>
                    <td className="p-3 text-end ltr-nums">{f.number(r.held)}</td>
                    <td className="p-3 text-end ltr-nums">{f.number(r.cancelled)}</td>
                    <td className="p-3 text-end ltr-nums">{r.averageAttendancePercent == null ? "—" : f.percent(r.averageAttendancePercent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
