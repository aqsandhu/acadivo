"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, Archive, ArchiveRestore, CalendarDays, ChevronDown, GraduationCap, Megaphone, PartyPopper, Pencil, Pin, PinOff, Plus, Trash2, TreePalm, Users, type LucideIcon } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { SOCKET_EVENTS, useSocketEvent } from "@/lib/realtime/RealtimeProvider";
import { cn, dateInputToISO, isoToDateInput, todayISODate } from "@/lib/utils";
import { AREA, type Area } from "@/lib/areas";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { MenuItem, MenuSeparator, RowMenu } from "@/components/feature/school/RowMenu";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { DateField } from "@/components/ui/date-field";
import { ScrollRow } from "@/components/ui/scroll-row";

const CATEGORIES = ["GENERAL", "EXAM", "HOLIDAY", "EVENT"] as const;

/** Each kind of notice keeps one colour and one picture, so the board can be read at a glance. */
const KIND: Record<string, { area: Area; icon: LucideIcon }> = {
  GENERAL: { area: "rose", icon: Megaphone },
  EXAM: { area: "violet", icon: GraduationCap },
  HOLIDAY: { area: "leaf", icon: TreePalm },
  EVENT: { area: "indigo", icon: PartyPopper },
  FEE: { area: "marigold", icon: Megaphone },
};

type Tab = "current" | "pinned" | "archived";

/** Principal and administration have richer noticeboard endpoints; everyone else uses communication. */
function noticeApi(role?: string) {
  if (role === "PRINCIPAL")
    return {
      list: E.principal.notices,
      query: (tab: Tab) => ({ archived: tab === "archived" ? "true" : "false", pinned: tab === "pinned" ? "true" : undefined }),
      create: (b: Rec) => api.post(E.principal.notices, b),
      update: (nid: string, b: Rec) => api.patch(E.principal.notice(nid), b),
      pin: (nid: string, on: boolean) => api.patch(E.principal.noticePin(nid), { isPinned: on }),
      archive: (nid: string) => api.post(E.principal.noticeArchive(nid)),
      restore: (nid: string) => api.post(E.principal.noticeUnarchive(nid)),
      remove: (nid: string) => api.delete(E.principal.notice(nid)),
    };
  if (role === "ADMIN")
    return {
      list: E.schoolAdmin.announcements,
      query: (tab: Tab) => ({ status: tab === "archived" ? "archived" : "active", pinned: tab === "pinned" ? "true" : undefined }),
      create: (b: Rec) => {
        const { targetAudience, targetClassId, targetSectionId, ...rest } = b;
        const map: Record<string, string[]> = { TEACHERS: ["TEACHER"], STUDENTS: ["STUDENT"], PARENTS: ["PARENT"], ADMIN: ["ADMIN"], CLASS: ["STUDENT", "PARENT"] };
        return api.post(E.schoolAdmin.announcements, {
          ...rest,
          audience: targetAudience === "ALL" || !targetAudience ? "ALL" : map[String(targetAudience)] ?? "ALL",
          ...(targetClassId ? { classId: targetClassId } : {}),
          ...(targetSectionId ? { sectionId: targetSectionId } : {}),
        });
      },
      update: (nid: string, b: Rec) => api.patch(E.schoolAdmin.announcement(nid), b),
      pin: (nid: string, on: boolean) => api.post(E.schoolAdmin.announcementAction(nid, on ? "pin" : "unpin")),
      archive: (nid: string) => api.post(E.schoolAdmin.announcementAction(nid, "archive")),
      restore: (nid: string) => api.post(E.schoolAdmin.announcementAction(nid, "unarchive")),
      remove: (nid: string) => api.delete(E.schoolAdmin.announcement(nid)),
    };
  return {
    list: E.communication.announcements,
    query: (tab: Tab) => ({ archived: tab === "archived" ? "true" : "false", pinned: tab === "pinned" ? "true" : undefined }),
    create: (b: Rec) => {
      const { category: _c, ...rest } = b;
      void _c;
      return api.post(E.communication.announcements, rest);
    },
    update: (nid: string, b: Rec) => {
      const { category: _c, ...rest } = b;
      void _c;
      return api.put(E.communication.announcement(nid), rest);
    },
    pin: (nid: string, on: boolean) => api.put(E.communication.pinAnnouncement(nid), { isPinned: on }),
    archive: (nid: string) => api.put(E.communication.announcement(nid), { expiresAt: new Date().toISOString(), isPinned: false }),
    restore: undefined as undefined | ((nid: string) => Promise<unknown>),
    remove: (nid: string) => api.delete(E.communication.announcement(nid)),
  };
}

export default function NoticesPage() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const { user } = useAuth();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [tab, setTab] = useState<Tab>("current");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Rec | null | undefined>(undefined);
  const canPost = user?.role === "PRINCIPAL" || user?.role === "ADMIN" || user?.role === "TEACHER";
  const canPin = user?.role === "PRINCIPAL" || user?.role === "ADMIN";
  const nApi = noticeApi(user?.role);
  // ?new=1 (quick search "post a notice", dashboard tiles) opens the form; the address is tidied so a refresh does not reopen it.
  useEffect(() => {
    if (!canPost || new URLSearchParams(window.location.search).get("new") !== "1") return;
    setEditing(null);
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }, [canPost]);

  const q = useApi<unknown>(nApi.list, { page, limit: 15, search: search || undefined, category: category || undefined, ...nApi.query(tab) });
  const notices = asList<Rec>(q.data, "announcements", "notices");
  useSocketEvent(SOCKET_EVENTS.ANNOUNCEMENT_NEW, () => invalidate(nApi.list));

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
      invalidate(nApi.list);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const mine = (n: Rec) => user && (String(n.postedBy ?? n.author?.id ?? n.poster?.id ?? "") === user.id || canPin);

  const card = (n: Rec, i: number, onBoard: boolean) => {
    const poster = (n.author ?? n.poster ?? n.postedByUser ?? n.user) as Rec | undefined;
    const pinned = Boolean(n.isPinned);
    const kind = KIND[String(n.category ?? "GENERAL")] ?? KIND.GENERAL!;
    const area = AREA[kind.area];
    const Icon = kind.icon;
    const urgent = n.priority === "HIGH" || n.priority === "URGENT";
    return (
      <article
        key={String(n.id)}
        data-testid="notice"
        data-pinned={pinned || undefined}
        className={cn(
          "relative flex flex-col overflow-hidden rounded-[20px] border bg-card p-5 shadow-soft transition-transform duration-200 dark:shadow-none",
          onBoard
            ? cn("notice-paper border-marigold/40 bg-marigold/[.08] pe-12 ps-6 dark:bg-marigold/[.07]", board.length > 1 ? cn("hover:rotate-0", i % 2 ? "rotate-[0.5deg]" : "-rotate-[0.6deg]") : "max-sm:-rotate-[0.5deg]")
            : "ps-6"
        )}
      >
        {/* Every notice keeps its kind's coloured edge; a pinned one also wears its pin in the top corner. */}
        <span aria-hidden className={cn("absolute inset-y-0 start-0 w-1.5", area.bar)} />
        {onBoard && (
          <span aria-hidden className="absolute end-3.5 top-3.5 flex h-7 w-7 rotate-[18deg] items-center justify-center rounded-full bg-area-rose text-area-on shadow-tile rtl:-rotate-[18deg]">
            <Pin className="h-3.5 w-3.5" />
          </span>
        )}
        <div className="flex items-start gap-3">
          <span aria-hidden className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px]", area.soft, area.text)}>
            <Icon className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-medium">
              <span className={area.text}>{tx(`enums.noticeCategory.${n.category ?? "GENERAL"}`)}</span>
              {urgent && (
                <span className="inline-flex items-center gap-1 text-[hsl(var(--destructive-ink))]">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> {n.priority === "URGENT" ? tx("enums.priority.URGENT") : t("comms.notices.important")}
                </span>
              )}
              {pinned && !onBoard && (
                <span className="inline-flex items-center gap-1 text-area-rose">
                  <Pin className="h-3.5 w-3.5" aria-hidden /> {t("common.pinned")}
                </span>
              )}
            </p>
            <h2 dir="auto" className="mt-0.5 text-start font-display text-[17px] font-semibold leading-snug sm:text-lg">
              {String(n.title ?? "")}
            </h2>
          </div>
        </div>
        <p className="mt-3 whitespace-pre-line text-start text-[15px] leading-relaxed text-foreground/90">{String(n.content ?? "")}</p>
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays className="h-3.5 w-3.5" aria-hidden />
            <span>{f.longDay(n.createdAt)}</span>
          </span>
          {poster && (
            <span className="inline-flex items-center gap-1.5">
              <Avatar name={fullName(poster)} src={poster.avatar as string | undefined} size={20} />
              <bdi>{fullName(poster)}</bdi>
            </span>
          )}
          {n.targetAudience && n.targetAudience !== "ALL" && (
            <span className="inline-flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5" aria-hidden /> {t("comms.notices.forWhom", {
                who:
                  n.targetAudience === "CLASS" && (n.targetClass as Rec | null)?.name
                    ? [String((n.targetClass as Rec).name), (n.targetSection as Rec | null)?.name ? String((n.targetSection as Rec).name) : ""].filter(Boolean).join(" – ")
                    : tx(`enums.audience.${n.targetAudience}`),
              })}
            </span>
          )}
          {n.expiresAt && (
            <span>
              {t("comms.notices.expiresAt")}: {f.date(n.expiresAt)}
            </span>
          )}
        </div>
        {mine(n) && (
          <div className="-mx-2 -mb-2 mt-3 flex flex-wrap items-center gap-0.5 border-t pt-2">
            <Button variant="ghost" size="sm" onClick={() => setEditing(n)} aria-label={t("common.edit")}>
              <Pencil /> {t("common.edit")}
            </Button>
            {canPin && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={pinned ? t("comms.notices.unpin") : t("comms.notices.pin")}
                onClick={() => void act(() => nApi.pin(String(n.id), !pinned), pinned ? t("comms.notices.unpinnedOk") : t("comms.notices.pinnedOk"))}
              >
                {pinned ? <PinOff /> : <Pin />} {pinned ? t("comms.notices.unpin") : t("comms.notices.pin")}
              </Button>
            )}
            {/* Archive and Delete are rare and not the same thing: both are spelled out in the menu, Delete last and red. */}
            <span className="ms-auto">
              <RowMenu label={`${t("common.more")} — ${String(n.title ?? "")}`} words>
                {tab !== "archived" && (
                  <MenuItem icon={<Archive />} onSelect={() => void act(() => nApi.archive(String(n.id)), t("comms.notices.archivedOk"))}>
                    {t("comms.notices.archive")}
                  </MenuItem>
                )}
                {tab === "archived" && nApi.restore && (
                  <MenuItem icon={<ArchiveRestore />} onSelect={() => void act(() => nApi.restore!(String(n.id)), t("comms.notices.restored"))}>
                    {t("comms.notices.restore")}
                  </MenuItem>
                )}
                {(tab !== "archived" || nApi.restore) && <MenuSeparator />}
                <MenuItem
                  danger
                  icon={<Trash2 />}
                  onSelect={async () => {
                    if (await confirm({ title: t("common.confirmDelete"), danger: true, confirmLabel: t("common.delete") }))
                      void act(() => nApi.remove(String(n.id)), t("common.deletedOk"));
                  }}
                >
                  {t("common.delete")}
                </MenuItem>
              </RowMenu>
            </span>
          </div>
        )}
      </article>
    );
  };

  // On the "Current" board the pinned notices hang on top like paper notes; the rest follow by date.
  const board = tab === "current" && !search ? notices.filter((n) => n.isPinned) : [];
  const rest = board.length ? notices.filter((n) => !n.isPinned) : notices;
  const filtered = Boolean(search || category);

  return (
    <div className="page-container [&>*]:max-w-[60rem]">
      <PageHeader
        icon={<Megaphone />}
        title={t("comms.notices.title")}
        description={t("comms.notices.subtitle")}
        actions={
          canPost && (
            <Button onClick={() => setEditing(null)} className="max-sm:h-12 max-sm:w-full">
              <Plus /> {t("comms.notices.newNotice")}
            </Button>
          )
        }
      />
      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs
          value={tab}
          onChange={(v) => {
            setTab(v);
            setPage(1);
          }}
          items={[
            { value: "current", label: t("comms.notices.current") },
            { value: "pinned", label: t("comms.notices.pinnedOnly") },
            { value: "archived", label: t("comms.notices.archived") },
          ]}
        />
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("comms.notices.searchPh")} />
      </div>
      {/* Exams, holidays, events: readers filter the board by kind of notice. */}
      <ScrollRow role="group" aria-label={t("comms.notices.category")} className="-mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        {["", ...CATEGORIES].map((c) => {
          const on = category === c;
          const kind = c ? KIND[c]! : null;
          const Icon = kind?.icon;
          return (
            <button
              key={c || "all"}
              type="button"
              aria-pressed={on}
              onClick={() => { setCategory(c); setPage(1); }}
              className={cn(
                "inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border px-4 py-1.5 text-sm font-medium transition active:scale-[0.97]",
                on ? (kind ? cn(AREA[kind.area].solid, "border-transparent text-area-on") : "border-primary bg-primary text-primary-foreground") : "bg-card hover:bg-muted"
              )}
            >
              {Icon && <Icon className={cn("h-4 w-4", !on && AREA[kind.area].text)} aria-hidden />}
              {c ? tx(`enums.noticeCategory.${c}`) : t("comms.notices.allCategories")}
            </button>
          );
        })}
      </ScrollRow>

      {q.initialLoading ? (
        <div className="surface p-5">
          <ListSkeleton />
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : notices.length === 0 ? (
        <div className="surface">
          <EmptyState
            title={filtered ? t("comms.notices.emptyFiltered") : tab === "archived" ? t("comms.notices.emptyArchive") : tab === "pinned" ? t("comms.notices.emptyPinned") : t("comms.notices.empty")}
            description={filtered ? undefined : tab === "current" ? t("comms.notices.emptyBody") : undefined}
            action={
              filtered ? (
                <Button variant="outline" onClick={() => { setSearch(""); setCategory(""); setPage(1); }}>
                  {t("comms.notices.showAll")}
                </Button>
              ) : canPost && tab === "current" ? (
                <Button onClick={() => setEditing(null)}>
                  <Plus /> {t("comms.notices.newNotice")}
                </Button>
              ) : tab !== "current" ? (
                <Button variant="outline" onClick={() => setTab("current")}>
                  {t("comms.notices.backToCurrent")}
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-4">
          {board.length > 0 && (
            <section aria-label={t("comms.notices.pinnedOnly")} className={cn("grid gap-4", board.length > 1 && "sm:grid-cols-2")}>
              {board.map((n, i) => card(n, i, true))}
            </section>
          )}
          {rest.map((n, i) => card(n, i, false))}
          {q.meta && q.meta.totalPages > 1 && (
            <div className="surface">
              <Pagination page={q.meta.page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />
            </div>
          )}
        </div>
      )}
      {editing !== undefined && <NoticeForm notice={editing} onClose={() => setEditing(undefined)} />}
      {dialog}
    </div>
  );
}

function NoticeForm({ notice, onClose }: { notice: Rec | null; onClose: () => void }) {
  const { t, tx } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const { classOptions, sectionsOf } = useClasses();
  const isTeacher = user?.role === "TEACHER";
  const nApi = noticeApi(user?.role);
  const [form, setForm] = useState({
    title: String(notice?.title ?? ""),
    content: String(notice?.content ?? ""),
    priority: String(notice?.priority ?? "NORMAL"),
    category: String(notice?.category ?? "GENERAL"),
    targetAudience: String(notice?.targetAudience ?? (isTeacher ? "CLASS" : "ALL")),
    targetClassId: String(notice?.targetClassId ?? ""),
    targetSectionId: String(notice?.targetSectionId ?? ""),
    expiresAt: isoToDateInput(notice?.expiresAt as string | undefined),
    isPinned: Boolean(notice?.isPinned),
    notify: true,
  });
  const set = (k: keyof typeof form, v: string | boolean) => setForm((p) => ({ ...p, [k]: v }));

  const save = useMutation(
    async () => {
      const base = {
        title: form.title.trim(),
        content: form.content.trim(),
        priority: form.priority,
        category: form.category,
        expiresAt: form.expiresAt ? dateInputToISO(form.expiresAt) : null,
        ...(user?.role !== "TEACHER" ? { isPinned: form.isPinned } : {}),
      };
      if (notice) return nApi.update(String(notice.id), base);
      return nApi.create({
        ...base,
        targetAudience: form.targetAudience,
        targetClassId: form.targetAudience === "CLASS" ? form.targetClassId || null : null,
        targetSectionId: form.targetAudience === "CLASS" ? form.targetSectionId || null : null,
        notify: form.notify,
      });
    },
    {
      onSuccess: () => {
        toast.success(t("comms.notices.posted"));
        invalidate(nApi.list);
        onClose();
      },
    }
  );

  const audiences = isTeacher ? ["CLASS"] : ["ALL", "TEACHERS", "STUDENTS", "PARENTS", "ADMIN", "CLASS"];
  const fe = save.fieldErrors;
  const canCategory = user?.role === "PRINCIPAL" || user?.role === "ADMIN";
  const [missing, setMissing] = useState<{ title?: string; content?: string; targetClassId?: string; expiresAt?: string }>({});
  const [more, setMore] = useState(Boolean(notice && (notice.expiresAt || (notice.priority && notice.priority !== "NORMAL") || notice.isPinned)));

  // The button stays enabled: a tap with something missing points at the first empty box.
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const m: typeof missing = {};
    if (!form.title.trim()) m.title = t("comms.notices.needTitle");
    if (!form.content.trim()) m.content = t("comms.notices.needContent");
    // Anyone who chose "One class" must say which class (the server's own words for this are not for people).
    if (!notice && form.targetAudience === "CLASS" && !form.targetClassId) m.targetClassId = t("comms.notices.needClass");
    // A new notice that is already over would go straight to the archive without a word.
    if (!notice && form.expiresAt && form.expiresAt < todayISODate()) {
      m.expiresAt = t("comms.notices.expiresPast");
      setMore(true);
    }
    setMissing(m);
    const first = Object.keys(m)[0];
    if (first) {
      document.getElementById(`notice-${first}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
      document.querySelector<HTMLElement>(`#notice-${first} :is(input, textarea, select)`)?.focus({ preventScroll: true });
      return;
    }
    void save.run();
  };

  const chip = (on: boolean) =>
    cn(
      "inline-flex min-h-10 items-center gap-1.5 rounded-full border px-4 py-1.5 text-sm font-medium transition active:scale-[0.97]",
      on ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted"
    );

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={notice ? t("comms.notices.editNotice") : t("comms.notices.newNotice")}
      description={notice ? undefined : t("comms.notices.formHint")}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="notice-form" loading={save.pending}>
            {notice ? t("common.saveChanges") : t("comms.notices.newNotice")}
          </Button>
        </>
      }
    >
      <form id="notice-form" onSubmit={submit} className="space-y-5" noValidate>
        <FormError message={save.error && Object.keys(fe).length === 0 ? save.error.message : null} />
        <div id="notice-title">
          <Field label={t("common.title")} error={missing.title ?? fe.title}>
            <Input value={form.title} onChange={(e) => set("title", e.target.value)} maxLength={200} required placeholder={t("comms.notices.titlePh")} />
          </Field>
        </div>
        <div id="notice-content">
          <Field label={t("comms.notices.content")} error={missing.content ?? fe.content}>
            <Textarea rows={5} value={form.content} onChange={(e) => set("content", e.target.value)} required placeholder={t("comms.notices.contentPh")} />
          </Field>
        </div>
        {canCategory && (
          <div role="group" aria-label={t("comms.notices.category")}>
            <p className="mb-2 text-sm font-medium">{t("comms.notices.categoryAsk")}</p>
            <div className="flex flex-wrap gap-2">
              {CATEGORIES.map((c) => {
                const on = form.category === c;
                const kind = KIND[c]!;
                const Icon = kind.icon;
                return (
                  <button key={c} type="button" aria-pressed={on} onClick={() => set("category", c)} className={cn(chip(false), on && cn(AREA[kind.area].solid, "border-transparent text-area-on hover:bg-none"))}>
                    <Icon className={cn("h-4 w-4", !on && AREA[kind.area].text)} aria-hidden />
                    {tx(`enums.noticeCategory.${c}`)}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {!notice && (
          <div className="space-y-3">
            {audiences.length > 1 && (
              <div role="group" aria-label={t("comms.notices.audience")}>
                <p className="mb-2 text-sm font-medium">{t("comms.notices.audience")}</p>
                <div className="flex flex-wrap gap-2">
                  {audiences.map((a) => (
                    <button key={a} type="button" aria-pressed={form.targetAudience === a} onClick={() => set("targetAudience", a)} className={chip(form.targetAudience === a)}>
                      {tx(`enums.audience.${a}`)}
                    </button>
                  ))}
                </div>
                {fe.targetAudience && <p className="mt-1 text-sm text-destructive">{fe.targetAudience}</p>}
              </div>
            )}
            {form.targetAudience === "CLASS" && (
              <FormGrid>
                <div id="notice-targetClassId">
                  <Field label={isTeacher ? t("comms.notices.whichClass") : t("comms.notices.targetClass")} error={missing.targetClassId ?? fe.targetClassId}>
                    <Select value={form.targetClassId} onChange={(e) => setForm((p) => ({ ...p, targetClassId: e.target.value, targetSectionId: "" }))} options={classOptions} placeholder={t("common.selectClass")} />
                  </Field>
                </div>
                {form.targetClassId && (
                  <Field label={t("common.section")} optional>
                    <Select value={form.targetSectionId} onChange={(e) => set("targetSectionId", e.target.value)} options={sectionsOf(form.targetClassId)} placeholder={t("comms.compose.allSections")} />
                  </Field>
                )}
              </FormGrid>
            )}
          </div>
        )}
        {!notice && (
          <label className="flex min-h-11 items-center gap-3 rounded-2xl bg-muted/50 px-3.5 py-2.5 text-sm font-medium">
            <Checkbox checked={form.notify} onChange={(e) => set("notify", e.target.checked)} />
            {t("comms.notices.notify")}
          </label>
        )}
        <div className="rounded-2xl border">
          <button type="button" aria-expanded={more} onClick={() => setMore((v) => !v)} className="flex min-h-12 w-full items-center justify-between gap-2 rounded-2xl px-3.5 text-sm font-semibold hover:bg-muted/50">
            {t("comms.notices.moreOptions")}
            <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", more && "rotate-180")} aria-hidden />
          </button>
          {more && (
            <div className="space-y-4 border-t p-3.5">
              <div role="group" aria-label={t("comms.notices.priority")}>
                <p className="mb-2 text-sm font-medium">{t("comms.notices.priority")}</p>
                <div className="flex flex-wrap gap-2">
                  {["LOW", "NORMAL", "HIGH", "URGENT"].map((p) => (
                    <button key={p} type="button" aria-pressed={form.priority === p} onClick={() => set("priority", p)} className={chip(form.priority === p)}>
                      {tx(`enums.priority.${p}`)}
                    </button>
                  ))}
                </div>
              </div>
              <div id="notice-expiresAt">
                <Field label={t("comms.notices.expiresAt")} hint={t("comms.notices.expiresHint")} error={missing.expiresAt} optional>
                  <DateField value={form.expiresAt} onChange={(e) => set("expiresAt", e.target.value)} />
                </Field>
              </div>
              {user?.role !== "TEACHER" && (
                <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
                  <Checkbox checked={form.isPinned} onChange={(e) => set("isPinned", e.target.checked)} />
                  {t("comms.notices.pin")}
                </label>
              )}
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
}
