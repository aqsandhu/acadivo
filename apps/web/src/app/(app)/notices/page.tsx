"use client";

import { useState, type FormEvent } from "react";
import { Archive, Megaphone, Pencil, Pin, PinOff, Plus, Trash2 } from "lucide-react";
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
import { cn, dateInputToISO, isoToDateInput } from "@/lib/utils";
import { Badge, toneFor } from "@/components/ui/badge";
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
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";

const CATEGORIES = ["GENERAL", "EXAM", "HOLIDAY", "EVENT"] as const;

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

  return (
    <div className="page-container max-w-5xl">
      <PageHeader
        icon={<Megaphone />}
        title={t("comms.notices.title")}
        description={t("comms.notices.subtitle")}
        actions={
          canPost && (
            <Button onClick={() => setEditing(null)}>
              <Plus /> {t("comms.notices.newNotice")}
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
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
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {/* Exams, holidays, events: readers filter the board by kind of notice. */}
          <div className="sm:w-40">
            <Select
              aria-label={t("comms.notices.category")}
              value={category}
              onChange={(e) => { setCategory(e.target.value); setPage(1); }}
              options={CATEGORIES.map((c) => ({ value: c, label: tx(`enums.noticeCategory.${c}`) }))}
              placeholder={t("comms.notices.allCategories")}
              className="h-10"
            />
          </div>
          <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("common.search")} />
        </div>
      </div>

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
          <EmptyState icon={<Megaphone className="h-7 w-7" />} title={t("comms.notices.empty")} description={t("comms.notices.emptyBody")} />
        </div>
      ) : (
        <div className="space-y-3">
          {notices.map((n) => {
            const poster = (n.author ?? n.poster ?? n.postedByUser ?? n.user) as Rec | undefined;
            const pinned = Boolean(n.isPinned);
            return (
              <article key={String(n.id)} className={cn("surface p-5", pinned && "border-primary/40 ring-1 ring-primary/20")}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                      {pinned && (
                        <Badge tone="primary">
                          <Pin className="h-3 w-3" /> {t("common.pinned")}
                        </Badge>
                      )}
                      {n.priority && n.priority !== "NORMAL" && <Badge tone={toneFor(String(n.priority))}>{tx(`enums.priority.${n.priority}`)}</Badge>}
                      {n.category && <Badge tone="info">{tx(`enums.noticeCategory.${n.category}`)}</Badge>}
                      {n.targetAudience && n.targetAudience !== "ALL" && <Badge tone="neutral">{tx(`enums.audience.${n.targetAudience}`)}</Badge>}
                    </div>
                    <h2 className="text-lg font-semibold leading-snug">{String(n.title ?? "")}</h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {poster ? t("comms.notices.postedBy", { name: fullName(poster) }) + " · " : ""}
                      {f.dateTime(n.createdAt)}
                    </p>
                  </div>
                  {mine(n) && (
                    <div className="flex items-center gap-1">
                      {canPin && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={pinned ? t("comms.notices.unpin") : t("comms.notices.pin")}
                          title={pinned ? t("comms.notices.unpin") : t("comms.notices.pin")}
                          onClick={() => void act(() => nApi.pin(String(n.id), !pinned), t("common.savedOk"))}
                        >
                          {pinned ? <PinOff /> : <Pin />}
                        </Button>
                      )}
                      {tab !== "archived" && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("comms.notices.archive")}
                          title={t("comms.notices.archive")}
                          onClick={() => void act(() => nApi.archive(String(n.id)), t("common.savedOk"))}
                        >
                          <Archive />
                        </Button>
                      )}
                      <Button variant="ghost" size="icon-sm" aria-label={t("common.edit")} onClick={() => setEditing(n)}>
                        <Pencil />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("common.delete")}
                        onClick={async () => {
                          if (await confirm({ title: t("common.confirmDelete"), danger: true, confirmLabel: t("common.delete") }))
                            void act(() => nApi.remove(String(n.id)), t("common.deletedOk"));
                        }}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  )}
                </div>
                <p className="mt-3 whitespace-pre-line text-[15px] leading-relaxed text-foreground/90">{String(n.content ?? "")}</p>
                {n.expiresAt && <p className="mt-3 text-xs text-muted-foreground">{t("comms.notices.expiresAt")}: {f.date(n.expiresAt)}</p>}
              </article>
            );
          })}
          {q.meta && (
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

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save.run();
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={notice ? t("comms.notices.editNotice") : t("comms.notices.newNotice")}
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
      <form id="notice-form" onSubmit={submit} className="space-y-4" noValidate>
        <FormError message={save.error && Object.keys(fe).length === 0 ? save.error.message : null} />
        <Field label={t("common.title")} error={fe.title}>
          <Input value={form.title} onChange={(e) => set("title", e.target.value)} maxLength={200} required />
        </Field>
        <Field label={t("comms.notices.content")} error={fe.content}>
          <Textarea rows={6} value={form.content} onChange={(e) => set("content", e.target.value)} required />
        </Field>
        <FormGrid>
          <Field label={t("comms.notices.category")}>
            <Select disabled={user?.role !== "PRINCIPAL" && user?.role !== "ADMIN"} value={form.category} onChange={(e) => set("category", e.target.value)} options={CATEGORIES.map((c) => ({ value: c, label: tx(`enums.noticeCategory.${c}`) }))} />
          </Field>
          <Field label={t("comms.notices.priority")}>
            <Select value={form.priority} onChange={(e) => set("priority", e.target.value)} options={["LOW", "NORMAL", "HIGH", "URGENT"].map((p) => ({ value: p, label: tx(`enums.priority.${p}`) }))} />
          </Field>
        </FormGrid>
        {!notice && (
          <FormGrid>
            <Field label={t("comms.notices.audience")} error={fe.targetAudience}>
              <Select value={form.targetAudience} onChange={(e) => set("targetAudience", e.target.value)} options={audiences.map((a) => ({ value: a, label: tx(`enums.audience.${a}`) }))} />
            </Field>
            {form.targetAudience === "CLASS" && (
              <Field label={t("comms.notices.targetClass")} error={fe.targetClassId}>
                <Select value={form.targetClassId} onChange={(e) => setForm((p) => ({ ...p, targetClassId: e.target.value, targetSectionId: "" }))} options={classOptions} placeholder={t("common.selectClass")} />
              </Field>
            )}
            {form.targetAudience === "CLASS" && form.targetClassId && (
              <Field label={t("common.section")} optional>
                <Select value={form.targetSectionId} onChange={(e) => set("targetSectionId", e.target.value)} options={sectionsOf(form.targetClassId)} placeholder={t("comms.compose.allSections")} />
              </Field>
            )}
          </FormGrid>
        )}
        <Field label={t("comms.notices.expiresAt")} hint={t("comms.notices.expiresHint")} optional>
          <Input type="date" value={form.expiresAt} onChange={(e) => set("expiresAt", e.target.value)} />
        </Field>
        <div className="flex flex-col gap-3 rounded-lg bg-muted/50 p-3">
          {user?.role !== "TEACHER" && (
            <label className="flex items-center gap-3 text-sm font-medium">
              <Checkbox checked={form.isPinned} onChange={(e) => set("isPinned", e.target.checked)} />
              {t("comms.notices.pin")}
            </label>
          )}
          {!notice && (
            <label className="flex items-center gap-3 text-sm font-medium">
              <Checkbox checked={form.notify} onChange={(e) => set("notify", e.target.checked)} />
              {t("comms.notices.notify")}
            </label>
          )}
        </div>
      </form>
    </Modal>
  );
}
