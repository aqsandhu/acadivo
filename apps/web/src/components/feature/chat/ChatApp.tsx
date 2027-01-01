"use client";
/**
 * Messaging: conversation list + thread, realtime delivery, read receipts
 * (seen/unseen), typing indicator and presence.
 */
import { DocumentTitle } from "@/components/ui/document-title";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Check, CheckCheck, ChevronRight, FileText, Loader2, MessageCirclePlus, Paperclip, PenLine, SendHorizontal, Trash2, X } from "lucide-react";
import { api, ApiError, uploadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi } from "@/lib/api/hooks";
import { asList, fullName } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { listComma, shown } from "@/lib/i18n/names";
import { SOCKET_EVENTS, useRealtime, useSocketEvent } from "@/lib/realtime/RealtimeProvider";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { useConfirm } from "@/components/ui/confirm";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { SearchInput } from "@/components/ui/search-input";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";
import { fileHref, toAttachments, type Attachment } from "@/components/ui/file-picker";
import { mergeLatest, replaceOptimistic } from "./mergeLatest";
import { ScrollRow } from "@/components/ui/scroll-row";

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

/** What we know about a person besides the name: what they teach, whose parent they are. */
interface Who {
  subjects: string[];
  classTeacher: boolean;
  children: string[];
}
type People = Map<string, Who>;

/**
 * A chat row must say who the person is in everyday words ("Mathematics · class teacher",
 * "Parent of Hamza"), not a role and an ID code. The conversation API only knows name and role, so
 * the rest comes from the lists this person may already see: their contacts, and for a student or
 * parent the teachers of the class.
 */
function usePeople(): { people: People; classTeacherId: string | null } {
  const { user } = useAuth();
  const role = user?.role;
  const contacts = useApi<unknown>(role ? E.communication.contacts : null, { limit: 100 });
  const own = useApi<unknown>(role === "STUDENT" ? E.student.teachers : null);
  const kids = useApi<unknown>(role === "PARENT" ? E.parent.children : null);
  const [kidTeachers, setKidTeachers] = useState<Rec[]>([]);
  const kidIds = asList<Rec>(kids.data, "children")
    .map((c) => String(c.id ?? ""))
    .filter(Boolean)
    .slice(0, 4)
    .join(",");

  useEffect(() => {
    if (!kidIds) return;
    let alive = true;
    void Promise.all(
      kidIds.split(",").map((id) =>
        api
          .get<unknown>(E.parent.childTeachers(id))
          .then((r) => asList<Rec>(r.data, "teachers"))
          .catch(() => [] as Rec[])
      )
    ).then((lists) => alive && setKidTeachers(lists.flat()));
    return () => {
      alive = false;
    };
  }, [kidIds]);

  return useMemo(() => {
    const people: People = new Map();
    const at = (id: string) => {
      let w = people.get(id);
      if (!w) people.set(id, (w = { subjects: [], classTeacher: false, children: [] }));
      return w;
    };
    let classTeacherId: string | null = null;
    for (const tr of [...asList<Rec>(own.data, "teachers"), ...kidTeachers]) {
      const id = String(tr.id ?? "");
      if (!id) continue;
      const w = at(id);
      for (const s of asList<Rec>(tr.subjects)) {
        const n = String(s?.name ?? "");
        if (n && !w.subjects.includes(n)) w.subjects.push(n);
      }
      if (tr.isClassTeacher) {
        w.classTeacher = true;
        classTeacherId ??= id;
      }
    }
    for (const c of asList<Rec>(contacts.data, "contacts", "users")) {
      const names = asList<Rec>(c.children).map((k) => fullName(k)).filter(Boolean);
      if (names.length) at(String(c.id)).children = names;
    }
    return { people, classTeacherId };
  }, [contacts.data, own.data, kidTeachers]);
}

/** "Mathematics, Science" / "Parent of Hamza" / "Principal": the line under a name. */
function useWhoLine(people: People) {
  const { t, tx } = useI18n();
  return useCallback(
    (p: Rec | undefined, children?: Rec[]): string => {
      if (!p) return "";
      const comma = listComma();
      const w = people.get(String(p.id ?? ""));
      const kids = children?.length ? children.map((c) => fullName(c)).filter(Boolean) : (w?.children ?? []);
      if (kids.length) return t("comms.compose.parentOf", { names: kids.join(comma) });
      const role = p.role ? tx(`enums.role.${p.role}`) : "";
      if (w?.subjects.length) return `${role} · ${w.subjects.slice(0, 2).map((x) => shown.subject(x)).join(comma)}${w.subjects.length > 2 ? " …" : ""}`;
      return role;
    },
    [people, t, tx]
  );
}

/**
 * Height of the chat box. It fills the screen between the app header and the phone tab bar, and
 * follows the *visible* screen: when the on-screen keyboard opens, the box shrinks with it so the
 * writing box is never under the keyboard (and takes the tab bar's room, which the keyboard covers).
 */
function useChatHeight(ref: React.RefObject<HTMLDivElement | null>) {
  const [h, setH] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const vv = window.visualViewport;
    const measure = () => {
      const visible = vv?.height ?? window.innerHeight;
      const keyboard = window.innerHeight - visible > 120;
      const bar = document.querySelector<HTMLElement>("nav[data-toast-avoid]");
      const barH = !keyboard && bar && getComputedStyle(bar).display !== "none" ? bar.offsetHeight : 0;
      const gap = window.matchMedia("(min-width: 768px)").matches ? (barH ? 12 : 24) : 0;
      const top = el.getBoundingClientRect().top;
      setH(Math.max(320, Math.round(visible - Math.max(top, 0) - barH - gap)));
    };
    measure();
    vv?.addEventListener("resize", measure);
    window.addEventListener("resize", measure);
    return () => {
      vv?.removeEventListener("resize", measure);
      window.removeEventListener("resize", measure);
    };
  }, [ref]);
  return h;
}

const isImage = (a: Attachment) => /\.(png|jpe?g|gif|webp|avif|bmp)(\?|#|$)/i.test(a.url) || /\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(a.name);

export function ChatApp() {
  const { t } = useI18n();
  const f = useFormat();
  const { user } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [contactsOpen, setContactsOpen] = useState(false);
  const activeId = params?.get("c") ?? null;
  const withUser = params?.get("with") ?? null;
  const box = useRef<HTMLDivElement>(null);
  const height = useChatHeight(box);

  const list = useApi<unknown>(E.communication.conversations, { limit: 50, search: search || undefined });
  const conversations = asList<Rec>(list.data, "conversations");
  const { people, classTeacherId } = usePeople();
  const whoLine = useWhoLine(people);
  const family = user?.role === "STUDENT" || user?.role === "PARENT";

  const select = useCallback((id: string | null) => router.replace(id ? `/messages?c=${encodeURIComponent(id)}` : "/messages"), [router]);

  const startWith = useCallback(
    async (userId: string, opts?: { later?: boolean }): Promise<string> => {
      try {
        const { data } = await api.post<Rec>(E.communication.conversations, { participantId: userId });
        const id = String(data?.id ?? data?.conversationId ?? "");
        invalidate(E.communication.conversations);
        if (id && !opts?.later) select(id);
        return id;
      } catch (e) {
        toast.error((e as Error).message);
        return "";
      }
    },
    [select, toast]
  );

  /**
   * Chosen in the "New message" dialog: close the dialog first and open the chat only after the dialog's
   * own step in the browser history is gone. Opening it at once was undone by that step back, so the
   * previously open chat stayed on screen and the message went to the wrong person.
   */
  const pickContact = useCallback(
    async (userId: string) => {
      const id = await startWith(userId, { later: true });
      setContactsOpen(false);
      if (!id) return;
      let done = false;
      const open = () => {
        if (done) return;
        done = true;
        window.removeEventListener("popstate", settle);
        select(id);
      };
      const settle = () => window.setTimeout(open, 60);
      window.addEventListener("popstate", settle);
      window.setTimeout(open, 600);
    },
    [startWith, select]
  );

  // Opened from a notification: /messages?with=<userId>
  useEffect(() => {
    if (withUser && !activeId) void startWith(withUser);
  }, [withUser]); // eslint-disable-line react-hooks/exhaustive-deps

  useSocketEvent(SOCKET_EVENTS.MESSAGE_NEW, () => invalidate(E.communication.conversations, E.communication.unreadMessages));
  useSocketEvent(SOCKET_EVENTS.MESSAGE_READ, () => invalidate(E.communication.conversations));
  // A deleted message must also leave the preview line of the list.
  useSocketEvent(SOCKET_EVENTS.MESSAGE_DELETED, () => invalidate(E.communication.conversations));

  const active = conversations.find((c) => String(c.id) === activeId);
  const stamp = (v: unknown) => {
    const d = new Date(String(v));
    const days = Math.floor((startOfDay(new Date()) - startOfDay(d)) / 86400000);
    return days <= 0 ? f.time(v) : days === 1 ? t("common.yesterday") : f.dayMonth(v);
  };

  // The first step for someone with no conversation yet: the person they most likely want.
  const firstStep = (
    <div className="flex flex-col items-center gap-2">
      {family && classTeacherId && (
        <Button onClick={() => void startWith(classTeacherId)} data-testid="write-class-teacher">
          <PenLine /> {t("comms.chat.writeClassTeacher")}
        </Button>
      )}
      <Button variant={family && classTeacherId ? "ghost" : "default"} onClick={() => setContactsOpen(true)}>
        <MessageCirclePlus /> {family && classTeacherId ? t("comms.chat.someoneElse") : t("comms.chat.newChat")}
      </Button>
    </div>
  );

  return (
    <div className="page-container !px-0 !pb-0 !pt-0 md:!px-6 md:!pt-6 lg:!px-8">
      <div
        ref={box}
        data-testid="chat"
        style={height ? { height } : undefined}
        className="flex h-[calc(100dvh-7.6rem)] overflow-hidden bg-card md:surface md:h-[calc(100dvh-10rem)] lg:h-[calc(100dvh-7.5rem)]"
      >
        {/* Conversation list */}
        <aside className={cn("flex w-full flex-col md:w-[360px] md:shrink-0 md:border-e", activeId && "hidden md:flex")}>
          <div className="space-y-3 px-4 pb-3 pt-4">
            <div className="flex items-center justify-between gap-2">
              <h1 className="font-display text-[22px] font-semibold">{t("comms.chat.title")}</h1>
              <DocumentTitle title={t("comms.chat.title")} />
              <Button size="sm" onClick={() => setContactsOpen(true)}>
                <MessageCirclePlus /> {t("comms.chat.newChat")}
              </Button>
            </div>
            <SearchInput value={search} onChange={setSearch} placeholder={t("comms.chat.searchChats")} className="sm:max-w-none" />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
            {list.initialLoading ? (
              <div className="p-3">
                <ListSkeleton rows={7} />
              </div>
            ) : list.error && !list.data ? (
              <ErrorState error={list.error} onRetry={() => void list.reload()} />
            ) : conversations.length === 0 ? (
              search ? (
                <EmptyState compact area="teal" title={t("comms.chat.noMatch", { q: search })} description={t("comms.chat.noMatchBody")} action={firstStep} />
              ) : (
                <EmptyState area="teal" className="px-4 !py-8" title={t("comms.chat.noChats")} description={family ? t("comms.chat.noChatsFamily") : t("comms.chat.noChatsBody")} action={firstStep} />
              )
            ) : (
              <ul className="space-y-0.5">
                {conversations.map((c) => {
                  const other = otherOf(c);
                  const name = c.title ? String(c.title) : fullName(other);
                  const unread = Number(c.unreadCount ?? 0);
                  const selected = String(c.id) === activeId;
                  const who = c.title ? "" : whoLine(other);
                  const preview = String(c.lastMessagePreview ?? "");
                  return (
                    <li key={String(c.id)}>
                      <button
                        type="button"
                        onClick={() => select(String(c.id))}
                        aria-current={selected ? "true" : undefined}
                        className={cn(
                          "flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-start transition-colors hover:bg-muted/70 active:bg-muted",
                          selected && "bg-area-teal/[.10] hover:bg-area-teal/[.12] dark:bg-area-teal/[.16]"
                        )}
                      >
                        <Avatar name={name} src={other?.avatar as string | undefined} size={48} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <p className={cn("truncate text-[15px]", unread > 0 ? "font-bold" : "font-semibold")}>
                              <bdi>{name}</bdi>
                            </p>
                            <span className={cn("shrink-0 text-xs", unread > 0 ? "font-semibold text-area-teal" : "text-muted-foreground")}>{c.lastMessageAt ? stamp(c.lastMessageAt) : ""}</span>
                          </div>
                          {who && <p className="truncate text-xs text-area-teal">{who}</p>}
                          <div className="flex items-center justify-between gap-2">
                            <p dir="auto" className={cn("min-w-0 flex-1 truncate text-sm", unread > 0 ? "font-medium text-foreground" : "text-muted-foreground")}>
                              {preview || t("comms.chat.noMessagesYet")}
                            </p>
                            {unread > 0 && (
                              <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-area-teal px-1.5 text-[11px] font-bold text-area-on ltr-nums" aria-label={t("comms.chat.unreadCount", { n: unread })}>
                                {unread}
                              </span>
                            )}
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
            <Thread key={activeId} conversationId={activeId} conversation={active} onBack={() => select(null)} whoLine={whoLine} people={people} />
          ) : (
            <EmptyState area="teal" className="h-full bg-muted/30" title={t("comms.chat.pickChat")} description={t("comms.chat.pickChatBody")} action={conversations.length === 0 ? undefined : firstStep} />
          )}
        </section>
      </div>
      <ContactsModal
        open={contactsOpen}
        onOpenChange={setContactsOpen}
        onPick={(id) => void pickContact(id)}
        people={people}
        whoLine={whoLine}
      />
    </div>
  );
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

function Thread({
  conversationId,
  conversation,
  onBack,
  whoLine,
  people,
}: {
  conversationId: string;
  conversation?: Rec;
  onBack: () => void;
  whoLine: (p: Rec | undefined) => string;
  people: People;
}) {
  const { t } = useI18n();
  const { confirm, dialog } = useConfirm();
  const [picked, setPicked] = useState<string | null>(null);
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
  const inputRef = useRef<HTMLTextAreaElement>(null);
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
    setPicked(null);
    if (!(await confirm({ title: t("comms.chat.deleteAsk"), body: t("comms.chat.deleteAskBody"), danger: true, confirmLabel: t("comms.chat.deleteMessage") }))) return;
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

  const dayLabel = (v: string) => {
    const days = Math.floor((startOfDay(new Date()) - startOfDay(new Date(v))) / 86400000);
    return days <= 0 ? t("common.today") : days === 1 ? t("common.yesterday") : f.longDay(v);
  };

  // Keep the newest message in view when the keyboard opens or the box changes size.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => requestAnimationFrame(() => bottomRef.current?.scrollIntoView());
    vv.addEventListener("resize", onResize);
    return () => vv.removeEventListener("resize", onResize);
  }, []);

  const who = conv?.title ? "" : whoLine(other);
  const isClassTeacher = people.get(otherId)?.classTeacher;
  const firstName = String(other?.firstName ?? name ?? "");

  return (
    <>
      <header className="z-[2] flex items-center gap-2.5 border-b bg-card px-2 py-2.5 sm:px-5">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={onBack} aria-label={t("comms.chat.backToList")}>
          <ArrowLeft className="!size-5 rtl:rotate-180" />
        </Button>
        <div className="relative">
          <Avatar name={name} src={other?.avatar as string | undefined} size={44} />
          {online && <span className="absolute bottom-0 end-0 h-3 w-3 rounded-full border-2 border-card bg-success" aria-hidden />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2">
            <bdi className="truncate font-display text-base font-semibold">{name || "…"}</bdi>
            {isClassTeacher && <span className="badge shrink-0 rounded-full bg-area-teal/[.12] px-2 py-0.5 text-xs font-medium text-area-teal">{t("comms.chat.classTeacher")}</span>}
          </p>
          <p className="truncate text-[13px] text-muted-foreground" aria-live="polite">
            {typing ? (
              <span className="font-medium text-area-teal">{t("comms.chat.typing")}</span>
            ) : (
              <span className="inline-flex max-w-full items-center gap-1.5">
                <span className="truncate">{who}</span>
                {online ? (
                  <>
                    <span aria-hidden>·</span>
                    <span className="shrink-0 font-medium text-[hsl(var(--success-ink))]">{t("comms.chat.online")}</span>
                  </>
                ) : !who && other?.uniqueId ? (
                  <span className="ltr-nums">{String(other.uniqueId)}</span>
                ) : null}
              </span>
            )}
          </p>
        </div>
      </header>

      <div className="chat-paper min-h-0 flex-1 overflow-y-auto overscroll-contain bg-muted/40 px-3 py-3 sm:px-6" role="log" aria-live="polite" aria-label={name}>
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
                <Button variant="outline" size="sm" className="rounded-full" onClick={() => void load(msgs[0]!.createdAt)}>
                  {t("comms.chat.loadOlder")}
                </Button>
              </div>
            )}
            {msgs.length === 0 && (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-3 text-center">
                <Avatar name={name} src={other?.avatar as string | undefined} size={72} />
                <div>
                  <p className="font-display text-base font-semibold">
                    <bdi>{name}</bdi>
                  </p>
                  {who && <p className="text-sm text-muted-foreground">{who}</p>}
                </div>
                <p className="max-w-xs text-sm text-muted-foreground">{t("comms.chat.sayHello", { name: firstName })}</p>
                <div className="flex flex-wrap justify-center gap-2">
                  {(["hello1", "hello2"] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        setText(t(`comms.chat.${k}`));
                        inputRef.current?.focus();
                      }}
                      className="min-h-10 rounded-full border bg-card px-4 py-1.5 text-sm font-medium shadow-soft transition hover:border-area-teal/50 active:scale-[0.98] dark:shadow-none"
                    >
                      {t(`comms.chat.${k}`)}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {groups.map((g) => (
              <div key={g.day}>
                <div className="sticky top-0 z-[1] my-3 flex justify-center">
                  <span className="rounded-full border bg-card/95 px-3.5 py-1 text-xs font-medium text-muted-foreground shadow-soft backdrop-blur dark:shadow-none">{dayLabel(g.items[0]!.createdAt)}</span>
                </div>
                {g.items.map((m, i) => {
                  const mine = m.senderId === me;
                  const atts = toAttachments(m.attachments);
                  const seen = Boolean(m.readAt || m.isRead);
                  const prev = g.items[i - 1];
                  const next = g.items[i + 1];
                  const joinsPrev = prev?.senderId === m.senderId;
                  const joinsNext = next?.senderId === m.senderId;
                  const canDelete = mine && !m._tmp && !m.isDeleted;
                  const open = picked === m.id;
                  return (
                    <div key={m.id} className={cn("group flex items-center gap-1.5", mine ? "justify-end" : "justify-start", joinsPrev ? "mt-[3px]" : "mt-2.5")}>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => void remove(m)}
                          aria-label={t("comms.chat.deleteMessage")}
                          className={cn(
                            "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100",
                            open ? "opacity-100" : "pointer-events-none opacity-0 [@media(hover:hover)]:pointer-events-auto [@media(hover:hover)]:group-hover:opacity-100"
                          )}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                      <div
                        className={cn(
                          "relative max-w-[82%] px-3.5 py-2 text-[15px] leading-relaxed sm:max-w-[68%]",
                          "rounded-[20px]",
                          mine
                            ? cn("bg-primary text-primary-foreground", joinsPrev && "rounded-se-md", joinsNext ? "rounded-ee-md" : "rounded-ee-[6px]")
                            : cn("border bg-card shadow-soft dark:shadow-none", joinsPrev && "rounded-ss-md", joinsNext ? "rounded-es-md" : "rounded-es-[6px]"),
                          m._status === "failed" && "cursor-pointer !bg-destructive !text-destructive-foreground",
                          m.isDeleted && "!bg-transparent !text-muted-foreground border border-dashed shadow-none"
                        )}
                        onClick={m._status === "failed" ? () => void send(undefined, m) : canDelete ? () => setPicked(open ? null : m.id) : undefined}
                      >
                        {m.isDeleted ? (
                          <p className="text-sm italic">{t("comms.chat.deleted")}</p>
                        ) : (
                          <>
                            {atts.length > 0 && (
                              <div className={cn("flex flex-col gap-1.5", m.content ? "mb-1.5" : "mb-0.5", "-mx-1.5 mt-0.5")}>
                                {atts.map((a) =>
                                  isImage(a) ? (
                                    <a key={a.url} href={fileHref(a)} target="_blank" rel="noreferrer" aria-label={a.name} onClick={(e) => e.stopPropagation()} className="block overflow-hidden rounded-2xl">
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img src={a.url} alt={a.name} loading="lazy" className="max-h-64 w-full min-w-[160px] bg-muted object-cover" />
                                    </a>
                                  ) : (
                                    <a
                                      key={a.url}
                                      href={fileHref(a)}
                                      target="_blank"
                                      rel="noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className={cn("flex items-center gap-2.5 rounded-2xl px-2.5 py-2 text-sm font-medium", mine ? "bg-white/[.16] hover:bg-white/[.22]" : "bg-muted hover:bg-muted/70")}
                                    >
                                      <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", mine ? "bg-white/20" : "bg-area-teal/[.14] text-area-teal")}>
                                        <FileText className="h-[18px] w-[18px]" aria-hidden />
                                      </span>
                                      <bdi className="min-w-0 break-all">{a.name}</bdi>
                                    </a>
                                  )
                                )}
                              </div>
                            )}
                            {m.content && <p className="whitespace-pre-wrap break-words">{m.content}</p>}
                          </>
                        )}
                        <div className={cn("mt-0.5 flex items-center justify-end gap-1 text-[11px] leading-4", mine && !m.isDeleted ? "text-primary-foreground/80" : "text-muted-foreground")}>
                          <span>{f.time(m.createdAt)}</span>
                          {mine && !m.isDeleted && (
                            <span aria-label={m._status === "failed" ? t("comms.chat.sendingFailed") : seen ? t("comms.chat.seen") : t("comms.chat.delivered")}>
                              {m._status === "sending" ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : m._status === "failed" ? (
                                <X className="h-3.5 w-3.5" />
                              ) : seen ? (
                                <CheckCheck className="h-4 w-4 text-marigold" strokeWidth={2.4} />
                              ) : (
                                <Check className="h-4 w-4" />
                              )}
                            </span>
                          )}
                        </div>
                        {m._status === "failed" && <p className="text-xs">{t("comms.chat.sendingFailed")}</p>}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
            {typing && (
              <div className="mt-2.5 flex">
                <span className="inline-flex items-center gap-1 rounded-[20px] rounded-es-[6px] border bg-card px-3.5 py-3 shadow-soft dark:shadow-none" aria-hidden>
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.2s]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.1s]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground" />
                </span>
              </div>
            )}
            <div ref={bottomRef} className="h-1" />
          </>
        )}
      </div>

      <form onSubmit={(e) => void send(e)} className="border-t bg-card px-2 py-2 sm:px-4 sm:py-3">
        {files.length > 0 && (
          <ul className="mb-2 flex flex-wrap gap-2 px-1">
            {files.map((a, i) => (
              <li key={a.url} className="relative flex items-center gap-2 rounded-2xl border bg-muted/50 py-1.5 pe-9 ps-1.5 text-sm">
                {isImage(a) ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={a.url} alt="" className="h-10 w-10 rounded-xl object-cover" />
                ) : (
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-area-teal/[.14] text-area-teal">
                    <FileText className="h-5 w-5" aria-hidden />
                  </span>
                )}
                <bdi className="max-w-[150px] truncate font-medium">{a.name}</bdi>
                <button
                  type="button"
                  aria-label={t("common.removeFile")}
                  onClick={() => setFiles((p) => p.filter((_, j) => j !== i))}
                  className="absolute end-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-end gap-1.5">
          <input ref={fileRef} type="file" className="sr-only" multiple tabIndex={-1} onChange={(e) => void pickFiles(e.target.files)} />
          <Button type="button" variant="ghost" size="icon" className="shrink-0 rounded-full text-muted-foreground" aria-label={t("common.attachFile")} onClick={() => fileRef.current?.click()} disabled={uploading}>
            {uploading ? <Loader2 className="!size-5 animate-spin" /> : <Paperclip className="!size-5" />}
          </Button>
          <label className="sr-only" htmlFor="chat-input">
            {t("comms.chat.typeMessage")}
          </label>
          <textarea
            id="chat-input"
            ref={inputRef}
            rows={1}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              sendTyping(e.target.value.length > 0);
            }}
            onBlur={() => sendTyping(false)}
            onKeyDown={onKeyDown}
            placeholder={t("comms.chat.typeMessage")}
            className="max-h-36 min-h-[44px] flex-1 resize-none rounded-[22px] border border-input bg-background px-4 py-2.5 text-base focus-visible:border-area-teal/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-area-teal/30 focus-visible:ring-offset-0 sm:text-[15px]"
          />
          <Button type="submit" size="icon" className="h-11 w-11 shrink-0 rounded-full" aria-label={t("comms.chat.send")} disabled={!text.trim() && files.length === 0}>
            <SendHorizontal className="!size-5 rtl:rotate-180" />
          </Button>
        </div>
      </form>
      {dialog}
    </>
  );
}

/** Who a person most likely wants to write to comes first; one heading per kind of person. */
const GROUP_ORDER: Record<string, string[]> = {
  STUDENT: ["CLASS_TEACHER", "TEACHER", "PRINCIPAL", "ADMIN"],
  PARENT: ["CLASS_TEACHER", "TEACHER", "PRINCIPAL", "ADMIN"],
  TEACHER: ["PARENT", "STUDENT", "TEACHER", "PRINCIPAL", "ADMIN"],
  PRINCIPAL: ["TEACHER", "ADMIN", "PARENT", "STUDENT", "PRINCIPAL"],
  ADMIN: ["TEACHER", "PRINCIPAL", "PARENT", "STUDENT", "ADMIN"],
};

function ContactsModal({
  open,
  onOpenChange,
  onPick,
  people: known,
  whoLine,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onPick: (userId: string) => void;
  people: People;
  whoLine: (p: Rec | undefined, children?: Rec[]) => string;
}) {
  const { t, tx } = useI18n();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState<string>("");
  const q = useApi<unknown>(open ? E.communication.contacts : null, { search: search || undefined, role: role || undefined, limit: search || role ? 50 : 100 });
  const people = asList<Rec>(q.data, "contacts", "users");
  const { user } = useAuth();
  // Students and parents can only message school staff (API contact policy), so they get no
  // empty "Parent" / "Student" filters.
  const family = user?.role === "STUDENT" || user?.role === "PARENT";
  const roles = family ? ["", "TEACHER", "PRINCIPAL", "ADMIN"] : ["", "TEACHER", "PARENT", "STUDENT", "PRINCIPAL", "ADMIN"];

  const groups = useMemo(() => {
    const order = GROUP_ORDER[user?.role ?? ""] ?? ["TEACHER", "PARENT", "STUDENT", "PRINCIPAL", "ADMIN"];
    const by = new Map<string, Rec[]>();
    for (const p of people) {
      const key = p.role === "TEACHER" && known.get(String(p.id))?.classTeacher ? "CLASS_TEACHER" : String(p.role ?? "");
      by.set(key, [...(by.get(key) ?? []), p]);
    }
    const keys = [...order.filter((k) => by.has(k)), ...[...by.keys()].filter((k) => !order.includes(k))];
    return keys.map((k) => ({ key: k, items: by.get(k)! }));
  }, [people, known, user?.role]);

  const heading = (k: string) => (k === "CLASS_TEACHER" ? t("comms.chat.classTeacher") : tx(`comms.chat.group.${k}`, tx(`enums.role.${k}`)));

  return (
    <Modal open={open} onOpenChange={onOpenChange} title={t("comms.chat.contactsTitle")} description={family ? t("comms.chat.contactsHintFamily") : undefined} size="md">
      <div className="space-y-3">
        <SearchInput value={search} onChange={setSearch} placeholder={t("comms.chat.searchContacts")} className="sm:max-w-none" />
        <ScrollRow className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="group" aria-label={t("comms.chat.filterByRole")}>
          {roles.map((r) => (
            <button
              key={r || "all"}
              type="button"
              onClick={() => setRole(r)}
              aria-pressed={role === r}
              className={cn(
                "min-h-9 shrink-0 rounded-full border px-3.5 py-1 text-[13px] font-medium transition active:scale-[0.97]",
                role === r ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted"
              )}
            >
              {r ? tx(`enums.role.${r}`) : t("common.all")}
            </button>
          ))}
        </ScrollRow>
        {q.initialLoading ? (
          <ListSkeleton rows={5} />
        ) : q.error && !q.data ? (
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        ) : people.length === 0 ? (
          <EmptyState compact area="teal" title={t("comms.chat.noContacts")} description={search ? t("comms.chat.noContactsBody") : undefined} />
        ) : (
          <div className="-mx-2 max-h-[52vh] space-y-3 overflow-y-auto overscroll-contain px-0.5" data-testid="contact-groups">
            {groups.map((g) => (
              <section key={g.key} aria-label={heading(g.key)}>
                <h3 className="flex items-center gap-2 px-2 pb-1 text-xs font-semibold text-muted-foreground">
                  {heading(g.key)}
                  {g.key !== "CLASS_TEACHER" && <span className="ltr-nums font-normal">{g.items.length}</span>}
                </h3>
                <ul>
                  {g.items.map((p) => {
                    const sub = whoLine(p, asList<Rec>(p.children));
                    const star = g.key === "CLASS_TEACHER";
                    return (
                      <li key={String(p.id)}>
                        <button
                          type="button"
                          onClick={() => onPick(String(p.id))}
                          className={cn(
                            "flex min-h-[60px] w-full items-center gap-3 rounded-2xl px-2 py-2 text-start transition-colors hover:bg-muted active:bg-muted",
                            star && "border border-area-teal/30 bg-area-teal/[.07] hover:bg-area-teal/[.12]"
                          )}
                        >
                          <Avatar name={fullName(p)} src={p.avatar as string | undefined} size={44} />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-semibold">
                              <bdi>{fullName(p)}</bdi>
                            </p>
                            <p className="truncate text-[13px] text-muted-foreground">
                              {sub}
                              {!family && p.uniqueId ? (
                                <>
                                  {" · "}
                                  <span className="ltr-nums">{String(p.uniqueId)}</span>
                                </>
                              ) : null}
                            </p>
                          </div>
                          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/70 rtl:rotate-180" aria-hidden />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
