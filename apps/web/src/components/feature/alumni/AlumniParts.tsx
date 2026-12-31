"use client";
/**
 * Alumni network building blocks shared by the alumni area, the student "Alumni & careers"
 * page and the staff console: post cards (events / news / jobs) with comments and RSVP, the
 * opt-in directory, mentorship requests and the alumni profile form.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { Briefcase, Building2, CalendarDays, Check, Clock, ExternalLink, GraduationCap, HeartHandshake, Linkedin, MapPin, MessageSquare, Newspaper, Send, Trash2, Users } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useFormat } from "@/lib/i18n/format";
import { useI18n } from "@/lib/i18n/I18nProvider";
import type { Area } from "@/lib/areas";
import { cn, dateInputToISO, isoToDateTimeInput } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { Avatar } from "@/components/ui/avatar";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { shown } from "@/lib/i18n/names";
import { friendlyError } from "@/lib/i18n/validation";
import { ChipGroup } from "@/components/ui/chips";

export const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
export const postTone = (s: string): Tone => (s === "APPROVED" ? "success" : s === "REJECTED" ? "danger" : "warning");
export const requestTone = (s: string): Tone => (s === "ACCEPTED" ? "success" : s === "DECLINED" || s === "REJECTED" ? "danger" : s === "CANCELLED" ? "neutral" : "warning");

/** Only https links are ever rendered as links (the API validates too). */
export function safeHttps(url: unknown): string | null {
  if (typeof url !== "string") return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password ? u.toString() : null;
  } catch {
    return null;
  }
}

/** One required box of a form: its key, the label the user sees and, where needed, a shortest length. */
export type FillRule = { key: string; label: string; min?: number };

/**
 * What is still wrong in a form before it is sent: "empty" or "short" per key, in the order of the rules.
 * The forms here check this themselves so the message comes in the reader's language, next to the box
 * (the browser's own bubble said "Please fill out this field" in English on Urdu screens).
 */
export function unfilled(values: Record<string, string>, rules: FillRule[]): Record<string, "empty" | "short"> {
  const out: Record<string, "empty" | "short"> = {};
  for (const r of rules) {
    const v = (values[r.key] ?? "").trim();
    if (!v) out[r.key] = "empty";
    else if (r.min && v.length < r.min) out[r.key] = "short";
  }
  return out;
}

/** Turns `unfilled` into messages and moves the cursor to the first box that needs attention. */
function useFillCheck() {
  const { t, locale } = useI18n();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const check = (form: HTMLFormElement, values: Record<string, string>, rules: FillRule[], extra: Record<string, string> = {}) => {
    const bad = unfilled(values, rules);
    const next: Record<string, string> = { ...extra };
    for (const r of rules) {
      if (bad[r.key] === "empty") next[r.key] = t("platform.schools.fillIn", { field: r.label });
      else if (bad[r.key] === "short") next[r.key] = friendlyError(`String must contain at least ${r.min} character(s)`, locale) ?? "";
    }
    setErrors(next);
    if (Object.keys(next).length === 0) return true;
    requestAnimationFrame(() => form.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
    return false;
  };
  const clear = (key: string) => setErrors((p) => (p[key] ? Object.fromEntries(Object.entries(p).filter(([k]) => k !== key)) : p));
  return { errors, check, clear };
}

const KIND_ICON: Record<string, ReactNode> = { EVENT: <CalendarDays />, NEWS: <Newspaper />, JOB: <Briefcase />, INTERNSHIP: <GraduationCap /> };
const KIND_AREA: Record<string, Area> = { EVENT: "indigo", NEWS: "rose", JOB: "clay", INTERNSHIP: "sky" };

/**
 * "By Farah Naqvi · 4 days ago" as separate pieces. In Urdu a Latin name next to a number used to
 * come out scrambled ("از 4 · Farah Naqvi دن پہلے"); each piece is now its own run of text.
 */
export function Byline({ parts, className }: { parts: Array<ReactNode | null | undefined | false | "">; className?: string }) {
  const shown = parts.filter(Boolean);
  return (
    <p className={cn("flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground", className)}>
      {shown.map((part, i) => (
        <span key={i} className="inline-flex items-center gap-x-1.5">
          {i > 0 && <span aria-hidden>·</span>}
          <bdi>{part}</bdi>
        </span>
      ))}
    </p>
  );
}

/** The day of an event as a calendar leaf: month on top, the day big. */
function DateTile({ iso }: { iso: unknown }) {
  const { locale } = useI18n();
  const d = new Date(String(iso));
  if (Number.isNaN(d.getTime())) return null;
  const loc = locale === "ur" ? "ur-PK" : "en-GB";
  return (
    <div aria-hidden className="flex min-h-[60px] w-14 self-start shrink-0 flex-col overflow-hidden rounded-[14px] border border-area-indigo/30 bg-card text-center shadow-soft dark:shadow-none">
      <span className="bg-area-indigo px-1 py-0.5 text-[11px] font-semibold leading-[18px] text-area-on">{new Intl.DateTimeFormat(loc, { month: "short", timeZone: "Asia/Karachi" }).format(d)}</span>
      <span className="font-display flex flex-1 items-center justify-center py-1.5 text-xl font-semibold leading-none ltr-nums">{new Intl.DateTimeFormat("en-GB", { day: "numeric", timeZone: "Asia/Karachi" }).format(d)}</span>
    </div>
  );
}

function useList<T = Rec>(path: string, query: Record<string, unknown>) {
  const q = useApi<T[]>(path, query);
  return q;
}

function ListState({ q, empty, children }: { q: { data?: unknown[]; error?: Error; initialLoading: boolean; reload: () => Promise<void> }; empty: ReactNode; children: ReactNode }) {
  if (q.initialLoading) return <ListSkeleton />;
  if (q.error && !q.data) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;
  if (!q.data || q.data.length === 0) return <>{empty}</>;
  return <>{children}</>;
}

// ── Posts ────────────────────────────────────────

export function PostCard({ post, actions, decision, canDiscuss }: { post: Rec; actions?: ReactNode; /** Big buttons under the post (staff review: approve / reject). */ decision?: ReactNode; canDiscuss: boolean }) {
  const { t, tx } = useI18n();
  const fmt = useFormat();
  const { user } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const kind = str(post.kind);
  const link = safeHttps(post.applyUrl);
  const author = post.author as Rec | null;
  const rsvp = useMutation((status: string) => api.post(E.alumni.rsvp(str(post.id)), { status }), {
    onSuccess: () => invalidate(E.alumni.posts),
    onError: (e) => toast.error(e.message),
  });
  const isEvent = kind === "EVENT";
  const going = Number(post.goingCount ?? 0);
  return (
    <article className="surface space-y-3.5 p-4 sm:p-5">
      <header className="flex items-start gap-3.5">
        {isEvent && post.eventAt ? (
          <DateTile iso={post.eventAt} />
        ) : (
          <AreaIcon area={KIND_AREA[kind] ?? "indigo"} size={44}>
            {KIND_ICON[kind] ?? <Newspaper />}
          </AreaIcon>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="outline">{tx(`alumni.post.${kind}`, kind)}</Badge>
            {post.status !== "APPROVED" && <Badge tone={postTone(str(post.status))}>{tx(`alumni.post.${post.status}`, str(post.status))}</Badge>}
          </div>
          <h3 dir="auto" className="font-display mt-1.5 text-[17px] font-semibold leading-snug">{str(post.title)}</h3>
          <Byline className="mt-0.5" parts={[author ? t("alumni.post.by", { name: str(author.name) }) : null, fmt.relative(post.createdAt)]} />
        </div>
        {actions && <div className="flex shrink-0 gap-1">{actions}</div>}
      </header>
      {(post.eventAt || post.location || post.company) && (
        <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-foreground/80">
          {post.eventAt ? (
            <li className="flex items-center gap-1.5">
              <Clock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <bdi>{fmt.dateTime(post.eventAt)}</bdi>
            </li>
          ) : null}
          {post.location ? (
            <li className="flex items-center gap-1.5">
              <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <bdi>{str(post.location)}</bdi>
            </li>
          ) : null}
          {post.company ? (
            <li className="flex items-center gap-1.5">
              <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <bdi>{str(post.company)}</bdi>
            </li>
          ) : null}
        </ul>
      )}
      <p dir="auto" className="whitespace-pre-line text-[15px] leading-relaxed">{str(post.content)}</p>
      {post.moderationNote ? <p dir="auto" className="rounded-xl bg-muted p-3 text-sm">{str(post.moderationNote)}</p> : null}
      {isEvent && post.status === "APPROVED" && (
        <div className="rounded-2xl bg-area-indigo/[.06] p-3 dark:bg-area-indigo/[.10]">
          {post.eventOver ? (
            <p className="mb-1.5 text-sm font-semibold">{t("alumni.post.eventOver")}</p>
          ) : user?.role === "ALUMNI" ? (
            <>
              <p className="mb-2 text-sm font-semibold">{t("alumni.post.rsvpAsk")}</p>
              <div role="group" aria-label={t("alumni.post.rsvpAsk")} className="grid grid-cols-3 gap-2">
                {(["GOING", "MAYBE", "NOT_GOING"] as const).map((x) => {
                  const on = post.myRsvp === x;
                  return (
                    <Button key={x} variant={on ? "default" : "outline"} className="min-h-[48px] px-2" aria-pressed={on} disabled={rsvp.pending} onClick={() => void rsvp.run(x)}>
                      {on && <Check strokeWidth={3} aria-hidden />}
                      {t(`alumni.post.${x}`)}
                    </Button>
                  );
                })}
              </div>
            </>
          ) : null}
          <p className={cn("flex items-center gap-1.5 text-sm text-foreground/80", user?.role === "ALUMNI" && !post.eventOver && "mt-2.5")}>
            <Users className="h-4 w-4 shrink-0 text-area-indigo" aria-hidden />
            {t("alumni.post.going", { n: going })}
          </p>
        </div>
      )}
      {(link || (canDiscuss && post.status === "APPROVED")) && (
        <footer className="flex flex-wrap items-center gap-2">
          {link && (
            <Button asChild>
              <a href={link} target="_blank" rel="noopener noreferrer nofollow">
                <ExternalLink /> {t("alumni.post.apply")}
              </a>
            </Button>
          )}
          {canDiscuss && post.status === "APPROVED" && (
            <Button variant="ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              <MessageSquare /> {t("alumni.post.comments", { n: Number(post.commentCount ?? 0) })}
            </Button>
          )}
        </footer>
      )}
      {decision && <div className="grid grid-cols-2 gap-2 border-t pt-3.5 sm:flex sm:justify-end">{decision}</div>}
      {open && <Comments postId={str(post.id)} />}
    </article>
  );
}

function Comments({ postId }: { postId: string }) {
  const { t } = useI18n();
  const fmt = useFormat();
  const { user } = useAuth();
  const toast = useToast();
  const detail = useApi<Rec>(E.alumni.post(postId));
  const [text, setText] = useState("");
  const refresh = () => invalidate(E.alumni.post(postId), E.alumni.posts);
  const add = useMutation(() => api.post(E.alumni.comments(postId), { content: text.trim() }), {
    onSuccess: () => {
      setText("");
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const remove = async (id: string) => {
    try {
      await api.delete(E.alumni.comment(id));
      refresh();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const comments = ((detail.data?.comments as Rec[] | undefined) ?? []) as Rec[];
  const staff = user?.role === "PRINCIPAL" || user?.role === "ADMIN" || user?.role === "SUPER_ADMIN";
  return (
    <div className="space-y-3 border-t pt-3">
      {detail.initialLoading ? (
        <ListSkeleton rows={2} />
      ) : comments.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("alumni.post.noComments")}</p>
      ) : (
        <ul className="space-y-3">
          {comments.map((c) => {
            const a = c.author as Rec | null;
            return (
              <li key={str(c.id)} className="flex items-start gap-3 text-sm">
                <Avatar name={str(a?.name)} size={32} />
                <div className="min-w-0 flex-1">
                  <Byline parts={[<span key="n" className="font-medium text-foreground">{str(a?.name)}</span>, fmt.relative(c.createdAt)]} />
                  <p dir="auto" className="whitespace-pre-line">{str(c.content)}</p>
                </div>
                {(c.isMine || staff) && (
                  <Button size="icon-sm" variant="ghost" aria-label={t("common.delete")} onClick={() => void remove(str(c.id))}>
                    <Trash2 />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void add.run();
        }}
      >
        <Input aria-label={t("alumni.post.addComment")} placeholder={t("alumni.post.addComment")} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} />
        <Button type="submit" size="icon" aria-label={t("common.send")} loading={add.pending} disabled={!text.trim()}>
          <Send />
        </Button>
      </form>
    </div>
  );
}

export function PostFeed({ query, empty, canDiscuss, actionsFor, decisionFor }: { query: Record<string, unknown>; empty: ReactNode; canDiscuss: boolean; actionsFor?: (post: Rec) => ReactNode; decisionFor?: (post: Rec) => ReactNode }) {
  const [page, setPage] = useState(1);
  const posts = useList(E.alumni.posts, { ...query, page, limit: 10 });
  return (
    <ListState q={posts} empty={empty}>
      <div className="space-y-4">
        {(posts.data ?? []).map((p) => (
          <PostCard key={str(p.id)} post={p} canDiscuss={canDiscuss} actions={actionsFor?.(p)} decision={decisionFor?.(p)} />
        ))}
        {posts.meta && posts.meta.totalPages > 1 && <Pagination page={posts.meta.page} totalPages={posts.meta.totalPages} total={posts.meta.total} onPage={setPage} />}
      </div>
    </ListState>
  );
}

export function PostForm({ post, kinds, onClose }: { post?: Rec | null; kinds: string[]; onClose: () => void }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const [form, setForm] = useState({
    kind: str(post?.kind) || kinds[0]!,
    title: str(post?.title),
    content: str(post?.content),
    eventAt: post?.eventAt ? isoToDateTimeInput(str(post.eventAt)) : "",
    location: str(post?.location),
    company: str(post?.company),
    applyUrl: str(post?.applyUrl),
  });
  const fill = useFillCheck();
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm((p) => ({ ...p, [k]: e.target.value }));
    fill.clear(k);
  };
  const isEvent = form.kind === "EVENT";
  const isJob = form.kind === "JOB" || form.kind === "INTERNSHIP";
  const m = useMutation(
    () => {
      const body = {
        title: form.title,
        content: form.content,
        eventAt: isEvent && form.eventAt ? dateInputToISO(form.eventAt) ?? null : null,
        location: form.location || null,
        company: isJob ? form.company || null : null,
        applyUrl: form.applyUrl || null,
      };
      return post ? api.put<Rec>(E.alumni.post(str(post.id)), body) : api.post<Rec>(E.alumni.posts, { ...body, kind: form.kind });
    },
    {
      onSuccess: (res) => {
        const saved = ((res as { data?: Rec } | undefined)?.data ?? res) as Rec | undefined;
        toast.success(saved?.status === "PENDING" ? t("alumni.post.sentForReview") : t("common.savedOk"));
        invalidate(E.alumni.posts);
        onClose();
      },
    }
  );
  const fe = (k: string) => fill.errors[k] || m.fieldErrors[k];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const rules: FillRule[] = [{ key: "title", label: t("common.title"), min: 3 }, ...(isEvent ? [{ key: "eventAt", label: t("alumni.post.eventAt") }] : []), { key: "content", label: t("alumni.post.content") }];
    const link = form.applyUrl.trim();
    if (!fill.check(e.currentTarget as HTMLFormElement, form, rules, link && !safeHttps(link) ? { applyUrl: t("common.httpUrlOnly") } : {})) return;
    void m.run();
  };
  return (
    <Modal
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={post ? t("common.edit") : kinds.includes("EVENT") ? t("alumni.post.add") : t("alumni.post.shareJob")}
      description={kinds.includes("EVENT") ? undefined : t("alumni.post.shareJobHint")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="alumni-post-form" loading={m.pending}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="alumni-post-form" onSubmit={submit} className="space-y-4" noValidate>
        <FormError message={m.error?.message} />
        <FormGrid>
          {!post && (
            <div className="sm:col-span-2">
              <p className="mb-1.5 text-sm font-medium">{t("alumni.post.kind")}</p>
              <ChipGroup single label={t("alumni.post.kind")} value={[form.kind]} onChange={(v) => v[0] && setForm((p) => ({ ...p, kind: v[0]! }))} options={kinds.map((k) => ({ value: k, label: tx(`alumni.post.${k}`, k) }))} />
            </div>
          )}
          <Field label={t("common.title")} error={fe("title")}>
            <Input required minLength={3} maxLength={160} value={form.title} onChange={set("title")} />
          </Field>
          {isEvent && (
            <Field label={t("alumni.post.eventAt")} error={fe("eventAt")}>
              <Input required type="datetime-local" value={form.eventAt} onChange={set("eventAt")} />
            </Field>
          )}
          {(isEvent || isJob) && (
            <Field label={t("alumni.post.location")} optional error={fe("location")}>
              <Input maxLength={200} value={form.location} onChange={set("location")} />
            </Field>
          )}
          {isJob && (
            <Field label={t("alumni.post.company")} optional error={fe("company")}>
              <Input maxLength={160} value={form.company} onChange={set("company")} />
            </Field>
          )}
          <Field label={t("alumni.post.applyUrl")} optional hint={t("common.httpUrlOnly")} error={fe("applyUrl")}>
            <Input type="url" dir="ltr" pattern="https://.*" maxLength={500} value={form.applyUrl} onChange={set("applyUrl")} placeholder="https://" />
          </Field>
        </FormGrid>
        <Field label={t("alumni.post.content")} error={fe("content")}>
          <Textarea required rows={6} maxLength={5000} value={form.content} onChange={set("content")} />
        </Field>
      </form>
    </Modal>
  );
}

// ── Directory + mentors ──────────────────────────

export function AlumnusCard({ person, action }: { person: Rec; action?: ReactNode }) {
  const { t } = useI18n();
  const linkedin = safeHttps(person.linkedinUrl);
  const line = [person.occupation, person.organization].filter(Boolean).map(str).join(" · ");
  return (
    <div className="surface flex h-full flex-col gap-3 p-4">
      <div className="flex items-center gap-3">
        <Avatar name={str(person.name)} size={48} />
        <div className="min-w-0 flex-1">
          <p className="font-display truncate text-base font-semibold leading-snug">
            <bdi>{str(person.name)}</bdi>
          </p>
          <p className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-area-indigo/[.10] px-2 py-0.5 text-xs font-medium text-area-indigo dark:bg-area-indigo/[.16]">
            <GraduationCap className="h-3 w-3" aria-hidden />
            {t("alumni.batchOf", { year: str(person.batchYear) })}
          </p>
        </div>
      </div>
      <ul className="flex-1 space-y-1.5 text-sm">
        {line && (
          <li className="flex items-start gap-2">
            <Briefcase className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <bdi className="min-w-0">{line}</bdi>
          </li>
        )}
        {person.university ? (
          <li className="flex items-start gap-2 text-foreground/80">
            <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <bdi className="min-w-0">{str(person.university)}</bdi>
          </li>
        ) : null}
        {person.currentCity ? (
          <li className="flex items-start gap-2 text-foreground/80">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <bdi className="min-w-0">{str(person.currentCity)}</bdi>
          </li>
        ) : null}
        {person.mentorshipOptIn ? (
          <li className="rounded-xl bg-area-coral/[.07] p-2.5 dark:bg-area-coral/[.12]">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-area-coral">
              <HeartHandshake className="h-3.5 w-3.5" aria-hidden /> {t("alumni.directory.mentor")}
            </span>
            {person.mentorshipTopics ? <bdi className="mt-0.5 block text-[13px] text-foreground/80">{str(person.mentorshipTopics)}</bdi> : null}
          </li>
        ) : null}
      </ul>
      {(linkedin || action) && (
        <div className="flex flex-wrap items-center gap-2">
          {action}
          {linkedin && (
            <Button asChild size="sm" variant="outline">
              <a href={linkedin} target="_blank" rel="noopener noreferrer nofollow">
                <Linkedin /> {t("alumni.directory.openLinkedin")}
              </a>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function AlumniDirectory() {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [city, setCity] = useState("");
  const [profession, setProfession] = useState("");
  const [batch, setBatch] = useState("");
  const [page, setPage] = useState(1);
  const batches = useApi<Rec[]>(E.alumni.batches);
  const people = useList(E.alumni.directory, { q: q || undefined, city: city || undefined, profession: profession || undefined, batch: batch || undefined, page, limit: 24 });
  const reset = (fn: (v: string) => void) => (v: string) => {
    fn(v);
    setPage(1);
  };
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SearchInput className="col-span-2 lg:col-span-1" value={q} onChange={reset(setQ)} placeholder={t("alumni.directory.search")} />
        <div className="col-span-2 lg:col-span-1">
          <Select aria-label={t("alumni.batch")} value={batch} onChange={(e) => reset(setBatch)(e.target.value)} options={(batches.data ?? []).map((b) => ({ value: str(b.batchYear), label: `${str(b.batchYear)} (${str(b.count)})` }))} placeholder={t("alumni.allBatches")} />
        </div>
        <SearchInput value={city} onChange={reset(setCity)} placeholder={t("alumni.directory.city")} />
        <SearchInput value={profession} onChange={reset(setProfession)} placeholder={t("alumni.directory.profession")} />
      </div>
      <ListState
        q={people}
        empty={
          q || city || profession || batch ? (
            <EmptyState
              area="indigo"
              icon={<Users className="h-7 w-7" aria-hidden />}
              title={t("alumni.directory.noMatch")}
              description={t("alumni.directory.noMatchHint")}
              action={
                <Button
                  variant="outline"
                  onClick={() => {
                    setQ("");
                    setCity("");
                    setProfession("");
                    setBatch("");
                    setPage(1);
                  }}
                >
                  {t("alumni.directory.clear")}
                </Button>
              }
            />
          ) : (
            <EmptyState area="indigo" icon={<Users className="h-7 w-7" aria-hidden />} title={t("alumni.directory.none")} description={t("alumni.directory.noneHint")} />
          )
        }
      >
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {(people.data ?? []).map((p) => (
            <li key={str(p.id)}>
              <AlumnusCard person={p} />
            </li>
          ))}
        </ul>
        {people.meta && people.meta.totalPages > 1 && <Pagination page={people.meta.page} totalPages={people.meta.totalPages} total={people.meta.total} onPage={setPage} />}
      </ListState>
    </div>
  );
}

/** Mentors list for current students, with "Ask for guidance". */
export function MentorList() {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const mentors = useList(E.alumni.mentors, { q: q || undefined, limit: 48 });
  // A student may have one open request per mentor: show it instead of a button that would fail.
  const mine = useList(E.alumni.requests, { limit: 100 });
  const openWith = new Set(((mine.data ?? []) as Rec[]).filter((r) => r.status === "PENDING_ADMIN" || r.status === "PENDING_MENTOR").map((r) => str((r.mentor as Rec | null)?.id)));
  const [ask, setAsk] = useState<Rec | null>(null);
  return (
    <div className="space-y-5">
      <SearchInput value={q} onChange={setQ} placeholder={t("common.search")} className="w-full sm:w-72" />
      <ListState q={mentors} empty={<EmptyState area="coral" icon={<HeartHandshake className="h-7 w-7" aria-hidden />} title={t("alumni.mentor.none")} description={t("alumni.mentor.noneHint")} />}>
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {(mentors.data ?? []).map((p) => (
            <li key={str(p.id)}>
              <AlumnusCard
                person={p}
                action={
                  openWith.has(str(p.id)) ? (
                    <Badge tone="info">{t("alumni.mentor.requestOpen")}</Badge>
                  ) : (
                    <Button className="w-full sm:w-auto" onClick={() => setAsk(p)}>
                      <HeartHandshake /> {t("alumni.mentor.ask")}
                    </Button>
                  )
                }
              />
            </li>
          ))}
        </ul>
      </ListState>
      {ask && <AskMentor mentor={ask} onClose={() => setAsk(null)} />}
    </div>
  );
}

function AskMentor({ mentor, onClose }: { mentor: Rec; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [topic, setTopic] = useState("");
  const [message, setMessage] = useState("");
  const fill = useFillCheck();
  const m = useMutation(() => api.post(E.alumni.requests, { mentorId: str(mentor.id), topic: topic.trim(), message: message.trim() }), {
    onSuccess: () => {
      toast.success(t("alumni.mentor.sent"));
      invalidate(E.alumni.requests);
      onClose();
    },
  });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("alumni.mentor.askTitle", { name: str(mentor.name) })}
      description={t("alumni.mentor.askHint")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="ask-mentor-form" loading={m.pending}>
            {t("common.send")}
          </Button>
        </>
      }
    >
      <form
        id="ask-mentor-form"
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!fill.check(e.currentTarget, { topic, message }, [{ key: "topic", label: t("alumni.mentor.topic"), min: 3 }, { key: "message", label: t("alumni.mentor.message"), min: 10 }])) return;
          void m.run();
        }}
      >
        <FormError message={m.error?.message} />
        <Field label={t("alumni.mentor.topic")} error={fill.errors.topic || m.fieldErrors.topic}>
          <Input required minLength={3} maxLength={160} value={topic} onChange={(e) => { setTopic(e.target.value); fill.clear("topic"); }} />
        </Field>
        <Field label={t("alumni.mentor.message")} hint={t("alumni.mentor.messageHint")} error={fill.errors.message || m.fieldErrors.message}>
          <Textarea required minLength={10} maxLength={1500} rows={5} value={message} onChange={(e) => { setMessage(e.target.value); fill.clear("message"); }} />
        </Field>
      </form>
    </Modal>
  );
}

// ── Mentorship requests (student / mentor / staff views) ──

export function RequestList({ status, emptyAction }: { status?: string; emptyAction?: ReactNode }) {
  const { t, tx } = useI18n();
  const fmt = useFormat();
  const { user } = useAuth();
  const toast = useToast();
  const [page, setPage] = useState(1);
  const list = useList(E.alumni.requests, { status, page, limit: 15 });
  const [answer, setAnswer] = useState<{ req: Rec; accept: boolean } | null>(null);
  const [decide, setDecide] = useState<{ req: Rec; decision: "APPROVE" | "REJECT" } | null>(null);
  const role = user?.role;
  const staff = role === "PRINCIPAL" || role === "ADMIN" || role === "SUPER_ADMIN";
  const cancel = async (id: string) => {
    try {
      await api.post(E.alumni.requestCancel(id), {});
      invalidate(E.alumni.requests);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <ListState q={list} empty={
        <EmptyState
          area="coral"
          icon={<HeartHandshake className="h-7 w-7" aria-hidden />}
          title={t("alumni.mentor.noRequests")}
          description={role === "STUDENT" ? t("alumni.mentor.noRequestsStudent") : role === "ALUMNI" ? t("alumni.mentor.noRequestsMentor") : undefined}
          action={
            <>
              {role === "ALUMNI" && (
                <div className="mt-1 w-full max-w-sm" data-testid="mentor-topics">
                  <p className="mb-2 text-sm font-medium text-muted-foreground">{t("alumni.mentor.mentorTopics")}</p>
                  <ul className="flex flex-wrap justify-center gap-2">
                    {[t("alumni.mentor.mentorTopic1"), t("alumni.mentor.mentorTopic2"), t("alumni.mentor.mentorTopic3")].map((x) => (
                      <li key={x} className="rounded-full bg-area-coral/[.1] px-3 py-1 text-sm text-foreground">{x}</li>
                    ))}
                  </ul>
                </div>
              )}
              {emptyAction}
            </>
          }
        />
      }
    >
      <ul className="space-y-4">
        {(list.data ?? []).map((r) => {
          const student = r.student as Rec;
          const mentor = r.mentor as Rec;
          const s = str(r.status);
          return (
            <li key={str(r.id)} className="surface space-y-3 p-4 sm:p-5">
              <div className="flex items-start gap-3">
                <AreaIcon area="coral" size={40}>
                  <HeartHandshake />
                </AreaIcon>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                    <p dir="auto" className="font-display min-w-0 text-base font-semibold leading-snug">{str(r.topic)}</p>
                    <Badge tone={requestTone(s)}>{tx(`alumni.mentor.${s}`, s)}</Badge>
                  </div>
                  <Byline
                    className="mt-0.5"
                    parts={[
                      role !== "STUDENT" ? `${t("alumni.mentor.from", { name: str(student?.name) })}${student?.className ? ` (${shown.cls(str(student.className))})` : ""}` : null,
                      role !== "ALUMNI" ? t("alumni.mentor.to", { name: str(mentor?.name) }) : null,
                      fmt.relative(r.createdAt),
                    ]}
                  />
                </div>
              </div>
              <p dir="auto" className="whitespace-pre-line text-[15px] leading-relaxed">{str(r.message)}</p>
              {r.adminNote ? (
                <div className="rounded-xl bg-muted p-3 text-sm">
                  <p className="text-xs font-semibold text-muted-foreground">{t("alumni.mentor.adminNote")}</p>
                  <p dir="auto" className="mt-0.5 whitespace-pre-line">{str(r.adminNote)}</p>
                </div>
              ) : null}
              {r.mentorReply ? (
                <div className="rounded-xl bg-primary/[.06] p-3 text-sm">
                  <p className="text-xs font-semibold text-[hsl(var(--primary-ink))]">{t("alumni.mentor.mentorReply")}</p>
                  <p dir="auto" className="mt-0.5 whitespace-pre-line">{str(r.mentorReply)}</p>
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {staff && s === "PENDING_ADMIN" && (
                  <>
                    <Button onClick={() => setDecide({ req: r, decision: "APPROVE" })}>
                      {t("alumni.mentor.approve")}
                    </Button>
                    <Button variant="outline" onClick={() => setDecide({ req: r, decision: "REJECT" })}>
                      {t("alumni.mentor.reject")}
                    </Button>
                  </>
                )}
                {role === "ALUMNI" && s === "PENDING_MENTOR" && (
                  <>
                    <Button onClick={() => setAnswer({ req: r, accept: true })}>
                      {t("alumni.mentor.accept")}
                    </Button>
                    <Button variant="outline" onClick={() => setAnswer({ req: r, accept: false })}>
                      {t("alumni.mentor.decline")}
                    </Button>
                  </>
                )}
                {role === "STUDENT" && (s === "PENDING_ADMIN" || s === "PENDING_MENTOR") && (
                  <Button variant="outline" onClick={() => void cancel(str(r.id))}>
                    {t("alumni.mentor.cancel")}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {list.meta && list.meta.totalPages > 1 && <Pagination page={list.meta.page} totalPages={list.meta.totalPages} total={list.meta.total} onPage={setPage} />}
      {answer && (
        <NoteDialog
          title={answer.accept ? t("alumni.mentor.accept") : t("alumni.mentor.decline")}
          label={t("alumni.mentor.reply")}
          hint={answer.accept ? t("alumni.mentor.replyHint") : undefined}
          required={answer.accept}
          confirmLabel={answer.accept ? t("alumni.mentor.accept") : t("alumni.mentor.decline")}
          onClose={() => setAnswer(null)}
          onSubmit={(note) => api.post(E.alumni.requestRespond(str(answer.req.id)), { accept: answer.accept, reply: note || null })}
          refresh={[E.alumni.requests]}
        />
      )}
      {decide && (
        <NoteDialog
          title={decide.decision === "APPROVE" ? t("alumni.mentor.approve") : t("alumni.mentor.reject")}
          label={t("alumni.mentor.adminNote")}
          confirmLabel={decide.decision === "APPROVE" ? t("alumni.mentor.approve") : t("alumni.mentor.reject")}
          onClose={() => setDecide(null)}
          onSubmit={(note) => api.post(E.alumni.requestDecide(str(decide.req.id)), { decision: decide.decision, note: note || null })}
          refresh={[E.alumni.requests]}
        />
      )}
    </ListState>
  );
}

/** Small "confirm with an optional note" dialog (moderation, mentorship answers). */
export function NoteDialog({ title, label, hint, confirmLabel, required, onClose, onSubmit, refresh }: { title: string; label: string; hint?: string; confirmLabel: string; required?: boolean; onClose: () => void; onSubmit: (note: string) => Promise<unknown>; refresh: string[] }) {
  const { t } = useI18n();
  const toast = useToast();
  const [note, setNote] = useState("");
  const [missing, setMissing] = useState(false);
  const m = useMutation(() => onSubmit(note.trim()), {
    onSuccess: () => {
      toast.success(t("common.savedOk"));
      invalidate(...refresh);
      onClose();
    },
  });
  return (
    <Modal
      open
      size="sm"
      onOpenChange={(o) => !o && onClose()}
      title={title}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            loading={m.pending}
            onClick={() => {
              // A mentor who accepts must say how to get in touch: nothing can be written afterwards.
              if (required && !note.trim()) return setMissing(true);
              void m.run();
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <FormError message={m.error?.message} />
        <Field label={label} optional={!required} hint={hint} error={missing && !note.trim() ? t("alumni.mentor.replyRequired") : undefined}>
          <Textarea rows={3} maxLength={300} value={note} aria-invalid={missing && !note.trim() ? true : undefined} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

// ── Own profile ──────────────────────────────────

const PRIVACY = ["showInDirectory", "showCity", "showOccupation", "showOrganization", "showUniversity", "showLinkedin"] as const;
type PrivacyKey = (typeof PRIVACY)[number];

export function AlumniProfileForm() {
  const me = useApi<Rec>(E.alumni.me);
  if (me.initialLoading) return <ListSkeleton />;
  if (!me.data) return <ErrorState error={me.error} onRetry={() => void me.reload()} />;
  return <ProfileEditor key={str(me.data.id)} profile={me.data} />;
}

function ProfileEditor({ profile }: { profile: Rec }) {
  const { t } = useI18n();
  const toast = useToast();
  const privacy = (profile.privacy ?? {}) as Record<PrivacyKey, boolean>;
  const [form, setForm] = useState({
    currentCity: str(profile.currentCity),
    occupation: str(profile.occupation),
    organization: str(profile.organization),
    university: str(profile.university),
    linkedinUrl: str(profile.linkedinUrl),
    bio: str(profile.bio),
    mentorshipTopics: str(profile.mentorshipTopics),
  });
  const [flags, setFlags] = useState<Record<PrivacyKey | "mentorshipOptIn", boolean>>({
    showInDirectory: !!privacy.showInDirectory,
    showCity: !!privacy.showCity,
    showOccupation: !!privacy.showOccupation,
    showOrganization: !!privacy.showOrganization,
    showUniversity: !!privacy.showUniversity,
    showLinkedin: !!privacy.showLinkedin,
    mentorshipOptIn: !!profile.mentorshipOptIn,
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation(
    () =>
      api.put(E.alumni.me, {
        currentCity: form.currentCity || null,
        occupation: form.occupation || null,
        organization: form.organization || null,
        university: form.university || null,
        linkedinUrl: form.linkedinUrl || null,
        bio: form.bio || null,
        mentorshipTopics: form.mentorshipTopics || null,
        ...flags,
      }),
    {
      onSuccess: () => {
        toast.success(t("common.savedOk"));
        invalidate(E.alumni.me, E.alumni.directory, E.alumni.mentors, E.alumni.batches);
      },
    }
  );
  const preview = {
    id: profile.id,
    name: profile.name,
    batchYear: profile.batchYear,
    currentCity: flags.showCity ? form.currentCity : null,
    occupation: flags.showOccupation ? form.occupation : null,
    organization: flags.showOrganization ? form.organization : null,
    university: flags.showUniversity ? form.university : null,
    linkedinUrl: flags.showLinkedin ? form.linkedinUrl : null,
    mentorshipOptIn: flags.mentorshipOptIn,
    mentorshipTopics: flags.mentorshipOptIn ? form.mentorshipTopics : null,
  };
  return (
    <form
      className="grid gap-6 lg:grid-cols-3"
      onSubmit={(e) => {
        e.preventDefault();
        void m.run();
      }}
    >
      <div className="space-y-6 lg:col-span-2">
        <div className="surface flex items-center gap-3 p-4">
          <Avatar name={str(profile.name)} size={48} />
          <div className="min-w-0">
            <p className="font-display truncate text-base font-semibold">
              <bdi>{str(profile.name)}</bdi>
            </p>
            <p className="text-sm text-muted-foreground">{t("alumni.profile.yourId", { id: str(profile.uniqueId), old: str(profile.formerStudentId) })}</p>
          </div>
        </div>
        <Panel title={t("alumni.navProfile")}>
          <div className="space-y-4">
            <FormError message={m.error?.message} />
            <FormGrid>
              <Field label={t("alumni.profile.city")} optional error={m.fieldErrors.currentCity}>
                <Input maxLength={80} value={form.currentCity} onChange={set("currentCity")} />
              </Field>
              <Field label={t("alumni.profile.occupation")} optional error={m.fieldErrors.occupation}>
                <Input maxLength={120} value={form.occupation} onChange={set("occupation")} />
              </Field>
              <Field label={t("alumni.profile.organization")} optional error={m.fieldErrors.organization}>
                <Input maxLength={160} value={form.organization} onChange={set("organization")} />
              </Field>
              <Field label={t("alumni.profile.university")} optional error={m.fieldErrors.university}>
                <Input maxLength={160} value={form.university} onChange={set("university")} />
              </Field>
            </FormGrid>
            <Field label={t("alumni.profile.linkedin")} optional hint={t("alumni.profile.linkedinHint")} error={m.fieldErrors.linkedinUrl}>
              <Input type="url" dir="ltr" pattern="https://.*" maxLength={300} value={form.linkedinUrl} onChange={set("linkedinUrl")} placeholder="https://www.linkedin.com/in/…" />
            </Field>
            <Field label={t("alumni.profile.bio")} optional error={m.fieldErrors.bio}>
              <Textarea rows={4} maxLength={1000} value={form.bio} onChange={set("bio")} />
            </Field>
          </div>
        </Panel>
        <Panel title={t("alumni.profile.privacy")} description={t("alumni.profile.privacyHint")}>
          <ul className="space-y-3">
            {PRIVACY.map((k) => (
              <li key={k} className="flex min-h-[44px] items-center justify-between gap-4">
                <span id={`privacy-${k}`} className="text-[15px]">
                  {t(`alumni.profile.${k}`)}
                </span>
                <Switch aria-labelledby={`privacy-${k}`} checked={flags[k]} disabled={k !== "showInDirectory" && !flags.showInDirectory && !flags.mentorshipOptIn} onCheckedChange={(v) => setFlags((p) => ({ ...p, [k]: v }))} />
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title={t("alumni.profile.mentorship")} description={t("alumni.profile.mentorHint")}>
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-4">
              <span id="mentor-optin" className="text-sm">
                {t("alumni.profile.mentorOptIn")}
              </span>
              <Switch aria-labelledby="mentor-optin" checked={flags.mentorshipOptIn} onCheckedChange={(v) => setFlags((p) => ({ ...p, mentorshipOptIn: v }))} />
            </div>
            {flags.mentorshipOptIn && (
              <Field label={t("alumni.profile.topics")} hint={t("alumni.profile.topicsHint")} error={m.fieldErrors.mentorshipTopics}>
                <Input maxLength={300} value={form.mentorshipTopics} onChange={set("mentorshipTopics")} />
              </Field>
            )}
          </div>
        </Panel>
        <Button type="submit" size="lg" className="w-full sm:w-auto" loading={m.pending}>
          {t("common.saveChanges")}
        </Button>
      </div>
      <aside className="space-y-3 lg:sticky lg:top-24 lg:self-start">
        <h2 className="text-sm font-semibold">{t("alumni.profile.preview")}</h2>
        {flags.showInDirectory || flags.mentorshipOptIn ? <AlumnusCard person={preview} /> : <EmptyState compact title={t("alumni.profile.hidden")} />}
      </aside>
    </form>
  );
}
