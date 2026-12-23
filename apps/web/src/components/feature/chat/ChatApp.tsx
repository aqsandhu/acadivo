"use client";
/**
 * Messaging: conversation list + thread, realtime delivery, read receipts
 * (seen/unseen), typing indicator and presence.
 */
import { DocumentTitle } from "@/components/ui/document-title";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Check, CheckCheck, Loader2, MessageCirclePlus, Paperclip, SendHorizontal, Trash2, X } from "lucide-react";
import { api, ApiError, uploadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi } from "@/lib/api/hooks";
import { asList, fullName } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { SOCKET_EVENTS, useRealtime, useSocketEvent } from "@/lib/realtime/RealtimeProvider";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { SearchInput } from "@/components/ui/search-input";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";
import { toAttachments, type Attachment } from "@/components/ui/file-picker";
import { mergeLatest, replaceOptimistic } from "./mergeLatest";

interface Msg extends Rec {
  id: string;
  senderId: string;
  content: string;
  createdAt: string;
  readAt?: string | null;
  isRead?: boolean;
  isDeleted?: boolean;
  _status?: "sending" | "failed";
  _tmp?: boolean;
}

function otherOf(conv: Rec | undefined): Rec | undefined {
  if (!conv) return undefined;
  return (conv.participant as Rec) ?? (asList<Rec>(conv.participants)[0] as Rec | undefined);
}

export function ChatApp() {
  const { t, tx } = useI18n();
  const f = useFormat();
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [contactsOpen, setContactsOpen] = useState(false);
  const activeId = params?.get("c") ?? null;
  const withUser = params?.get("with") ?? null;

  const list = useApi<unknown>(E.communication.conversations, { limit: 50, search: search || undefined });
  const conversations = asList<Rec>(list.data, "conversations");

  const select = useCallback((id: string | null) => router.replace(id ? `/messages?c=${encodeURIComponent(id)}` : "/messages"), [router]);

  const startWith = useCallback(
    async (userId: string) => {
      try {
        const { data } = await api.post<Rec>(E.communication.conversations, { participantId: userId });
        const id = String(data?.id ?? data?.conversationId ?? "");
        invalidate(E.communication.conversations);
        if (id) select(id);
      } catch (e) {
        toast.error((e as Error).message);
      }
    },
    [select, toast]
  );

  // Opened from a notification: /messages?with=<userId>
  useEffect(() => {
    if (withUser && !activeId) void startWith(withUser);
  }, [withUser]); // eslint-disable-line react-hooks/exhaustive-deps

  useSocketEvent(SOCKET_EVENTS.MESSAGE_NEW, () => invalidate(E.communication.conversations, E.communication.unreadMessages));
  useSocketEvent(SOCKET_EVENTS.MESSAGE_READ, () => invalidate(E.communication.conversations));

  const active = conversations.find((c) => String(c.id) === activeId);

  return (
    <div className="page-container !pb-4 lg:!pb-6">
      <div className="surface flex h-[calc(100vh-9.5rem)] overflow-hidden supports-[height:100dvh]:h-[calc(100dvh-9.5rem)] lg:h-[calc(100vh-7.5rem)] lg:supports-[height:100dvh]:h-[calc(100dvh-7.5rem)]">
        {/* Conversation list */}
        <aside className={cn("flex w-full flex-col border-e md:w-[340px] md:shrink-0", activeId && "hidden md:flex")}>
          <div className="space-y-3 border-b p-4">
            <div className="flex items-center justify-between gap-2">
              <h1 className="text-xl font-bold">{t("comms.chat.title")}</h1>
              <DocumentTitle title={t("comms.chat.title")} />
              <Button size="sm" onClick={() => setContactsOpen(true)}>
                <MessageCirclePlus /> {t("comms.chat.newChat")}
              </Button>
            </div>
            <SearchInput value={search} onChange={setSearch} placeholder={t("comms.chat.searchChats")} className="sm:max-w-none" />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {list.initialLoading ? (
              <div className="p-4">
                <ListSkeleton rows={7} />
              </div>
            ) : list.error && !list.data ? (
              <ErrorState error={list.error} onRetry={() => void list.reload()} />
            ) : conversations.length === 0 ? (
              <EmptyState
                compact
                title={t("comms.chat.noChats")}
                description={t("comms.chat.noChatsBody")}
                action={
                  <Button variant="outline" onClick={() => setContactsOpen(true)}>
                    {t("comms.chat.newChat")}
                  </Button>
                }
              />
            ) : (
              <ul>
                {conversations.map((c) => {
                  const other = otherOf(c);
                  const name = c.title ? String(c.title) : fullName(other);
                  const unread = Number(c.unreadCount ?? 0);
                  const selected = String(c.id) === activeId;
                  return (
                    <li key={String(c.id)}>
                      <button
                        type="button"
                        onClick={() => select(String(c.id))}
                        aria-current={selected ? "true" : undefined}
                        className={cn("flex w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-muted/60", selected && "bg-primary/10")}
                      >
                        <Avatar name={name} src={other?.avatar as string | undefined} size={44} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <p className={cn("truncate text-[15px]", unread > 0 ? "font-bold" : "font-medium")}>{name}</p>
                            <span className="shrink-0 text-[11px] text-muted-foreground">{c.lastMessageAt ? f.relative(c.lastMessageAt) : ""}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <p className={cn("truncate text-sm", unread > 0 ? "text-foreground" : "text-muted-foreground")}>
                              {other?.role ? `${tx(`enums.role.${other.role}`)} · ` : ""}
                              {String(c.lastMessagePreview ?? "")}
                            </p>
                            {unread > 0 && <span className="shrink-0 rounded-full bg-primary px-1.5 text-[11px] font-bold text-primary-foreground ltr-nums">{unread}</span>}
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        {/* Thread */}
        <section className={cn("min-w-0 flex-1 flex-col", activeId ? "flex" : "hidden md:flex")}>
          {activeId ? (
            <Thread key={activeId} conversationId={activeId} conversation={active} onBack={() => select(null)} />
          ) : (
            <EmptyState className="h-full" title={t("comms.chat.pickChat")} description={t("comms.chat.pickChatBody")} />
          )}
        </section>
      </div>
      <ContactsModal open={contactsOpen} onOpenChange={setContactsOpen} onPick={(id) => void startWith(id).then(() => setContactsOpen(false))} />
    </div>
  );
}

function Thread({ conversationId, conversation, onBack }: { conversationId: string; conversation?: Rec; onBack: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const { user } = useAuth();
  const { emit, connected } = useRealtime();
  const toast = useToast();
  const me = user?.id ?? "";
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [typing, setTyping] = useState(false);
  const [online, setOnline] = useState<boolean | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastTypingSent = useRef(0);

  const meta = useApi<Rec>(conversation ? null : E.communication.conversation(conversationId));
  const conv = conversation ?? meta.data;
  const other = otherOf(conv);
  const otherId = String(other?.id ?? "");
  const name = conv?.title ? String(conv.title) : fullName(other);

  const markRead = useCallback(() => {
    void api
      .put(E.communication.conversationRead(conversationId))
      .then(() => invalidate(E.communication.conversations, E.communication.unreadMessages))
      .catch(() => undefined);
  }, [conversationId]);

  const load = useCallback(
    async (before?: string) => {
      try {
        const { data, meta: m } = await api.get<unknown>(E.communication.conversationMessages(conversationId), { limit: 30, before });
        const items = asList<Msg>(data, "messages").slice().reverse();
        setMsgs((prev) => (before ? [...items, ...prev] : mergeLatest(items, prev)));
        setHasMore(m ? m.page < m.totalPages : items.length >= 30);
        setError(null);
      } catch (e) {
        setError(e as ApiError);
      } finally {
        setLoading(false);
      }
    },
    [conversationId]
  );

  useEffect(() => {
    setLoading(true);
    void load().then(() => {
      markRead();
      requestAnimationFrame(() => bottomRef.current?.scrollIntoView());
    });
  }, [load, markRead]);

  // Presence of the other person
  useEffect(() => {
    if (!otherId || !connected) return;
    emit(SOCKET_EVENTS.PRESENCE_SUBSCRIBE, { userIds: [otherId] }, (res) => {
      const p = asList<Rec>((res as Rec)?.presence)[0];
      if (p) setOnline(Boolean(p.online));
    });
  }, [otherId, connected, emit]);

  useSocketEvent(SOCKET_EVENTS.PRESENCE, (p) => {
    const r = p as Rec;
    if (String(r?.userId) === otherId) setOnline(Boolean(r.online));
  });

  useSocketEvent(SOCKET_EVENTS.MESSAGE_NEW, (p) => {
    const m = ((p as Rec)?.message ?? p) as Msg;
    if (String(m?.conversationId ?? (p as Rec)?.conversationId) !== conversationId) return;
    setMsgs((prev) => {
      if (prev.some((x) => x.id === m.id)) return prev;
      // Replace my optimistic copy if this is the echo of my send
      const tmpIdx = m.senderId === me ? prev.findIndex((x) => x._tmp && x.content === m.content) : -1;
      if (tmpIdx >= 0) {
        const copy = prev.slice();
        copy[tmpIdx] = m;
        return copy;
      }
      return [...prev, m];
    });
    if (m.senderId !== me) {
      setTyping(false);
      markRead();
    }
    requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }));
  });

  useSocketEvent(SOCKET_EVENTS.MESSAGE_READ, (p) => {
    const r = p as Rec;
    if (r.conversationId && String(r.conversationId) !== conversationId) return;
    if (String(r.readerId) === me) return;
    const ids = new Set(asList<string>(r.messageIds).map(String));
    const readAt = String(r.readAt ?? new Date().toISOString());
    setMsgs((prev) => prev.map((m) => (m.senderId === me && (ids.size === 0 || ids.has(m.id)) ? { ...m, readAt: m.readAt ?? readAt, isRead: true } : m)));
  });

  useSocketEvent(SOCKET_EVENTS.MESSAGE_DELETED, (p) => {
    const r = p as Rec;
    const id = String(r.id ?? r.messageId ?? "");
    setMsgs((prev) => prev.map((m) => (m.id === id ? { ...m, isDeleted: true, content: "" } : m)));
  });

  useSocketEvent(SOCKET_EVENTS.TYPING, (p) => {
    const r = p as Rec;
    if (String(r.from) !== otherId) return;
    if (r.conversationId && String(r.conversationId) !== conversationId) return;
    setTyping(Boolean(r.isTyping));
    clearTimeout(typingTimer.current);
    if (r.isTyping) typingTimer.current = setTimeout(() => setTyping(false), 5000);
  });

  const sendTyping = (isTyping: boolean) => {
    if (!otherId) return;
    const now = Date.now();
    if (isTyping && now - lastTypingSent.current < 2500) return;
    lastTypingSent.current = isTyping ? now : 0;
    emit(SOCKET_EVENTS.TYPING, { to: otherId, isTyping, conversationId });
  };

  const send = async (e?: FormEvent, retry?: Msg) => {
    e?.preventDefault();
    const content = retry ? retry.content : text.trim();
    const attachments = retry ? toAttachments(retry.attachments) : files;
    if (!content && attachments.length === 0) return;
    const tmp: Msg = retry ?? {
      id: `tmp-${Date.now()}`,
      senderId: me,
      content,
      attachments,
      createdAt: new Date().toISOString(),
      _status: "sending",
      _tmp: true,
    };
    if (!retry) {
      setMsgs((prev) => [...prev, tmp]);
      setText("");
      setFiles([]);
      sendTyping(false);
      requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }));
    } else {
      setMsgs((prev) => prev.map((m) => (m.id === tmp.id ? { ...m, _status: "sending" } : m)));
    }
    try {
      const { data } = await api.post<Rec>(E.communication.conversationMessages(conversationId), {
        content,
        ...(attachments.length ? { attachments: attachments.map((a) => ({ url: a.url, name: a.name })) } : {}),
      });
      const saved = ((data?.message as Rec) ?? data) as Msg;
      setMsgs((prev) => replaceOptimistic(prev, tmp.id, saved));
      invalidate(E.communication.conversations);
    } catch (err) {
      setMsgs((prev) => prev.map((m) => (m.id === tmp.id ? { ...m, _status: "failed" } : m)));
      toast.error((err as Error).message);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  const pickFiles = async (fl: FileList | null) => {
    if (!fl?.length) return;
    setUploading(true);
    try {
      const out: Attachment[] = [];
      for (const file of Array.from(fl).slice(0, 3)) out.push(await uploadFile(file, file.type.startsWith("image/") ? "image" : "document"));
      setFiles((prev) => [...prev, ...out]);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const remove = async (m: Msg) => {
    try {
      await api.delete(E.communication.deleteMessage(m.id));
      setMsgs((prev) => prev.map((x) => (x.id === m.id ? { ...x, isDeleted: true, content: "" } : x)));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const groups = useMemo(() => {
    const out: { day: string; items: Msg[] }[] = [];
    for (const m of msgs) {
      const day = new Date(m.createdAt).toDateString();
      const last = out[out.length - 1];
      if (last && last.day === day) last.items.push(m);
      else out.push({ day, items: [m] });
    }
    return out;
  }, [msgs]);

  return (
    <>
      <header className="flex items-center gap-3 border-b px-3 py-3 sm:px-5">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={onBack} aria-label={t("comms.chat.backToList")}>
          <ArrowLeft className="rtl:rotate-180" />
        </Button>
        <div className="relative">
          <Avatar name={name} src={other?.avatar as string | undefined} size={42} />
          {online && <span className="absolute bottom-0 end-0 h-3 w-3 rounded-full border-2 border-card bg-success" aria-hidden />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{name || "…"}</p>
          <p className="truncate text-xs text-muted-foreground" aria-live="polite">
            {typing ? (
              <span className="font-medium text-primary">{t("comms.chat.typing")}</span>
            ) : (
              <>
                {other?.role ? tx(`enums.role.${other.role}`) : ""}
                {other?.uniqueId ? <span className="ltr-nums"> · {String(other.uniqueId)}</span> : null}
                {online ? ` · ${t("comms.chat.online")}` : ""}
              </>
            )}
          </p>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto bg-muted/30 px-3 py-4 sm:px-6" role="log" aria-live="polite" aria-label={name}>
        {loading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : error ? (
          <ErrorState error={error} onRetry={() => void load()} />
        ) : (
          <>
            {hasMore && msgs[0] && (
              <div className="mb-4 flex justify-center">
                <Button variant="outline" size="sm" onClick={() => void load(msgs[0]!.createdAt)}>
                  {t("comms.chat.loadOlder")}
                </Button>
              </div>
            )}
            {groups.map((g) => (
              <div key={g.day} className="space-y-1.5">
                <div className="sticky top-0 z-[1] my-3 flex justify-center">
                  <span className="rounded-full bg-card px-3 py-1 text-xs font-medium text-muted-foreground shadow-soft">{f.date(g.items[0]!.createdAt)}</span>
                </div>
                {g.items.map((m) => {
                  const mine = m.senderId === me;
                  const atts = toAttachments(m.attachments);
                  const seen = Boolean(m.readAt || m.isRead);
                  return (
                    <div key={m.id} className={cn("group flex", mine ? "justify-end" : "justify-start")}>
                      <div
                        className={cn(
                          "relative max-w-[82%] rounded-2xl px-3.5 py-2 text-[15px] shadow-soft sm:max-w-[70%]",
                          mine ? "rounded-ee-md bg-primary text-primary-foreground" : "rounded-es-md bg-card",
                          m._status === "failed" && "cursor-pointer bg-destructive/90"
                        )}
                        onClick={m._status === "failed" ? () => void send(undefined, m) : undefined}
                      >
                        {m.isDeleted ? (
                          <p className="italic opacity-70">{t("comms.chat.deleted")}</p>
                        ) : (
                          <>
                            {m.content && <p className="whitespace-pre-wrap break-words">{m.content}</p>}
                            {atts.map((a) => (
                              <a key={a.url} href={a.url} target="_blank" rel="noreferrer" className={cn("mt-1 flex items-center gap-1.5 text-sm underline", mine ? "text-primary-foreground" : "text-primary")}>
                                <Paperclip className="h-3.5 w-3.5" aria-hidden /> {a.name}
                              </a>
                            ))}
                          </>
                        )}
                        <div className={cn("mt-0.5 flex items-center justify-end gap-1 text-[11px]", mine ? "text-primary-foreground/75" : "text-muted-foreground")}>
                          <span>{f.time(m.createdAt)}</span>
                          {mine && !m.isDeleted && (
                            <span aria-label={m._status === "failed" ? t("comms.chat.sendingFailed") : seen ? t("comms.chat.seen") : t("comms.chat.delivered")}>
                              {m._status === "sending" ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : m._status === "failed" ? (
                                <X className="h-3.5 w-3.5" />
                              ) : seen ? (
                                <CheckCheck className="h-3.5 w-3.5 text-sky-200" />
                              ) : (
                                <Check className="h-3.5 w-3.5" />
                              )}
                            </span>
                          )}
                        </div>
                        {m._status === "failed" && <p className="text-[11px]">{t("comms.chat.sendingFailed")}</p>}
                        {mine && !m._tmp && !m.isDeleted && (
                          <button
                            type="button"
                            onClick={() => void remove(m)}
                            aria-label={t("comms.chat.deleteMessage")}
                            className="absolute -start-8 top-1/2 hidden -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted group-hover:block"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
            {typing && (
              <div className="mt-2 flex">
                <span className="inline-flex items-center gap-1 rounded-2xl bg-card px-3 py-2 shadow-soft" aria-hidden>
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.2s]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.1s]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground" />
                </span>
              </div>
            )}
            <div ref={bottomRef} />
          </>
        )}
      </div>

      <form onSubmit={(e) => void send(e)} className="border-t bg-card p-3 sm:p-4">
        {files.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {files.map((a, i) => (
              <Badge key={a.url} tone="primary" className="gap-1.5 py-1">
                <Paperclip className="h-3 w-3" /> <span className="max-w-[160px] truncate">{a.name}</span>
                <button type="button" aria-label={t("common.removeFile")} onClick={() => setFiles((p) => p.filter((_, j) => j !== i))}>
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <input ref={fileRef} type="file" className="sr-only" multiple tabIndex={-1} onChange={(e) => void pickFiles(e.target.files)} />
          <Button type="button" variant="ghost" size="icon" aria-label={t("common.attachFile")} onClick={() => fileRef.current?.click()} disabled={uploading}>
            {uploading ? <Loader2 className="animate-spin" /> : <Paperclip />}
          </Button>
          <label className="sr-only" htmlFor="chat-input">
            {t("comms.chat.typeMessage")}
          </label>
          <textarea
            id="chat-input"
            rows={1}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              sendTyping(e.target.value.length > 0);
            }}
            onBlur={() => sendTyping(false)}
            onKeyDown={onKeyDown}
            placeholder={t("comms.chat.typeMessage")}
            className="max-h-36 min-h-[44px] flex-1 resize-none rounded-xl border border-input bg-background px-3.5 py-2.5 text-[15px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <Button type="submit" size="icon" className="h-11 w-11 rounded-xl" aria-label={t("comms.chat.send")} disabled={!text.trim() && files.length === 0}>
            <SendHorizontal className="rtl:rotate-180" />
          </Button>
        </div>
      </form>
    </>
  );
}

function ContactsModal({ open, onOpenChange, onPick }: { open: boolean; onOpenChange: (o: boolean) => void; onPick: (userId: string) => void }) {
  const { t, tx } = useI18n();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState<string>("");
  const q = useApi<unknown>(open ? E.communication.contacts : null, { search: search || undefined, role: role || undefined, limit: 50 });
  const people = asList<Rec>(q.data, "contacts", "users");
  const { user } = useAuth();
  // Students and parents can only message school staff (API contact policy), so they get no
  // empty "Parent" / "Student" filters.
  const family = user?.role === "STUDENT" || user?.role === "PARENT";
  const roles = family ? ["", "TEACHER", "PRINCIPAL", "ADMIN"] : ["", "TEACHER", "PARENT", "STUDENT", "PRINCIPAL", "ADMIN"];
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={t("comms.chat.contactsTitle")} size="md">
      <div className="space-y-3">
        <SearchInput value={search} onChange={setSearch} placeholder={t("comms.chat.searchContacts")} className="sm:max-w-none" />
        <div className="flex flex-wrap gap-1.5">
          {roles.map((r) => (
            <button
              key={r || "all"}
              type="button"
              onClick={() => setRole(r)}
              aria-pressed={role === r}
              className={cn("rounded-full border px-3 py-1 text-xs font-medium", role === r ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}
            >
              {r ? tx(`enums.role.${r}`) : t("common.all")}
            </button>
          ))}
        </div>
        {q.initialLoading ? (
          <ListSkeleton rows={5} />
        ) : q.error && !q.data ? (
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        ) : people.length === 0 ? (
          <EmptyState compact title={t("comms.chat.noContacts")} />
        ) : (
          <ul className="-mx-2 max-h-[50vh] divide-y overflow-y-auto">
            {people.map((p) => (
              <li key={String(p.id)}>
                <button type="button" onClick={() => onPick(String(p.id))} className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-start hover:bg-muted">
                  <Avatar name={fullName(p)} src={p.avatar as string | undefined} size={40} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{fullName(p)}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {tx(`enums.role.${p.role}`)} · <span className="ltr-nums">{String(p.uniqueId ?? "")}</span>
                      {asList<Rec>(p.children).length > 0 && ` · ${t("comms.compose.parentOf", { names: asList<Rec>(p.children).map((c) => fullName(c)).join(", ") })}`}
                    </p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
