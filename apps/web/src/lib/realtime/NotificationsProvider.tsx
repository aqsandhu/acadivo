"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec, Role } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { NARROW_ROLES, ROLE_HOME, isForeignPath } from "@/lib/auth/roles";
import { useToast } from "@/components/ui/toaster";
import { playChime, setCategorySounds, setSoundEnabled } from "@/lib/sound";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { SOCKET_EVENTS, useSocketEvent } from "./RealtimeProvider";

/** Sections that exist for staff roles; anything else falls back to their home. */
const STAFF_SECTIONS: Partial<Record<Role, string[]>> = {
  PRINCIPAL: ["alumni", "billing", "canteen", "cash", "exams", "fees", "grading", "library", "live-classes", "meetings", "parents", "reports", "send", "students", "teachers", "timetable", "transport"],
  ADMIN: ["alumni", "analytics", "attendance", "billing", "canteen", "cash", "classes", "exams", "fees", "grading", "library", "live-classes", "meetings", "parents", "send", "settings", "students", "subjects", "teacher-activity", "teachers", "timetable", "transport"],
  SUPER_ADMIN: ["ads", "analytics", "audit", "broadcast", "cash", "schools", "subscriptions", "team", "users"],
  CASHIER: ["collect", "receipts", "dues", "other", "drawer"],
  SUPER_CASHIER: ["receive", "payments", "schools", "drawer"],
};

/** The office side of the cash: the school office's page, or the super admin's for the platform. */
const CASH_OFFICE: Partial<Record<Role, string>> = { PRINCIPAL: "/principal/cash", ADMIN: "/admin/cash", SUPER_ADMIN: "/super-admin/cash" };

/** Where tapping a notification should take the user. */
/**
 * Some notices travel under a broader type (live classes and PTM as TIMETABLE_CHANGE, alumni and
 * library as ANNOUNCEMENT, canteen as FEE_DUE); label them by what they are (`data.kind`).
 */
export function notifKindLabel(n: Rec): string {
  const data = (n.data as Rec | undefined) ?? {};
  const kind = String(data.kind ?? "");
  if (kind === "live_class") return "LIVE_CLASS";
  if (kind === "ptm" || kind.startsWith("ptm")) return "PTM";
  if (kind === "alumni") return String(data.event ?? "").startsWith("mentorship") ? "MENTORSHIP" : "ALUMNI";
  if (kind.startsWith("library")) return "LIBRARY";
  if (kind.startsWith("canteen")) return "CANTEEN";
  if (kind.startsWith("cash")) return "CASH";
  return String(n.type);
}

/** True when `n` is a chat-message notification for the conversation open (and visible) at `loc`. */
export function isOpenConversation(n: Rec, loc: { pathname: string; search: string }, visibility: string = "visible"): boolean {
  const data = (n.data ?? {}) as Rec;
  if (visibility !== "visible" || !data.conversationId || loc.pathname !== "/messages") return false;
  return new URLSearchParams(loc.search).get("c") === String(data.conversationId);
}

export function notificationHref(n: Rec, role: Role | undefined): string {
  const href = rawHref(n, role);
  // Narrow roles (driver, alumni, the cashiers) have no notices, messages or offers: stay on the list.
  if (role && NARROW_ROLES.includes(role) && isForeignPath(role, href.split("?")[0]!)) return "/notifications";
  const known = role ? STAFF_SECTIONS[role] : undefined;
  if (known && role) {
    const base = ROLE_HOME[role];
    const section = href.startsWith(`${base}/`) ? href.slice(base.length + 1).split(/[/?]/)[0]! : null;
    if (section !== null && !known.includes(section)) return base;
  }
  return href;
}

function rawHref(n: Rec, role: Role | undefined): string {
  const base = role ? ROLE_HOME[role] : "";
  const data = (n.data ?? {}) as Rec;
  if (typeof data.link === "string" && data.link.startsWith("/") && !data.link.startsWith("//")) return data.link;
  const kind = String(data.kind ?? "");
  // Parents with several children land on the right child's page.
  const child = role === "PARENT" && data.studentId ? `?child=${encodeURIComponent(String(data.studentId))}` : "";
  const withChild = (p: string) => `${p}${child}`;
  switch (kind) {
    case "transport":
      // Van updates: families open the live map, staff the fleet, the driver their own page.
      if (role === "PARENT" || role === "STUDENT") return withChild(`${base}/transport`);
      return role === "PRINCIPAL" || role === "ADMIN" ? `${base}/transport` : role === "DRIVER" ? base : "/notifications";
    case "alumni": {
      const event = String(data.event ?? "");
      if (role === "ALUMNI") return event.startsWith("mentorship") ? "/alumni/mentorship" : event === "post_moderated" ? "/alumni/jobs" : "/alumni";
      if (role === "PRINCIPAL" || role === "ADMIN") return `${base}/alumni`;
      return role === "STUDENT" ? "/student/alumni" : "/notifications";
    }
    case "REPORT_REQUESTED":
      return role === "TEACHER" ? `${base}/reports` : withChild(`${base}/reports`);
    case "REPORT_REJECTED":
    case "REPORT_READY":
      return role === "STUDENT" ? `${base}` : withChild(`${base}/reports`);
    case "QA_QUESTION":
      return role === "TEACHER" ? `${base}/questions` : "/notifications";
    case "QA_ANSWERED":
    case "QA_SHARED":
    case "STUDENT_AI_ACTIVE":
    case "STUDENT_AI_ENDED":
      // Q&A notices are of type MESSAGE with a sender, but they are not a chat.
      if (role === "PARENT" && kind.startsWith("STUDENT_AI")) return withChild(`${base}/ai`);
      return role === "STUDENT" ? `${base}/questions` : "/notifications";
    // Direct notifications sent by the school (not noticeboard posts): the full text lives in
    // the notification list, so open that instead of the noticeboard where it never appears.
    case "BROADCAST":
    case "SCHOOL_NOTIFICATION":
    case "PRINCIPAL_NOTICE":
      return "/notifications";
    case "CHILD_LINKED":
      return role === "PARENT" ? withChild(base) : "/notifications";
    case "AI_REVIEW_SUGGESTED":
    case "AI_SAFEGUARDING":
      return role === "TEACHER" ? `${base}/questions` : "/notifications";
    case "ptm_booking":
    case "ptm_event":
      return role === "STUDENT" ? "/notifications" : withChild(`${base}/meetings`);
    case "live_class":
      return withChild(`${base}/live-classes`);
    // A drawer was closed (→ the office confirms it) or confirmed (→ the cashier sees it).
    case "cash-session":
      if (role === "CASHIER" || role === "SUPER_CASHIER") return `${base}/drawer`;
      return role && CASH_OFFICE[role] ? `${CASH_OFFICE[role]}?tab=drawers` : "/notifications";
    // A receipt take-back was asked for (→ the office decides) or decided (→ the cashier sees the answer).
    case "cash-reversal":
      if (role === "CASHIER") return "/cashier/receipts?tab=asked";
      if (role === "SUPER_CASHIER") return "/super-cashier/payments";
      return role && CASH_OFFICE[role] ? `${CASH_OFFICE[role]}?tab=reversals` : "/notifications";
    case "MESSAGE":
      if (data.conversationId) return `/messages?c=${encodeURIComponent(String(data.conversationId))}`;
      break;
    default:
      break;
  }
  switch (String(n.type ?? "")) {
    case "ADVERTISEMENT":
      return data.adId ? `/offers?ad=${encodeURIComponent(String(data.adId))}` : "/offers";
    case "MESSAGE":
      if (data.conversationId) return `/messages?c=${encodeURIComponent(String(data.conversationId))}`;
      return data.senderId || n.senderId ? `/messages?with=${encodeURIComponent(String(data.senderId ?? n.senderId))}` : "/messages";
    case "ANNOUNCEMENT":
      return "/notices";
    case "REPORT_READY":
      return role === "TEACHER" ? `${base}/reports` : role === "PARENT" ? withChild(`${base}/reports`) : `${base}`;
    case "FEE_DUE":
      if (role === "CASHIER") return "/cashier/dues";
      return role === "PARENT" || role === "STUDENT" ? withChild(`${base}/fees`) : `${base}/fees`;
    case "ATTENDANCE_ALERT":
      return withChild(`${base}/attendance`);
    case "HOMEWORK":
      if (role === "TEACHER" && data.homeworkId) return `${base}/homework/${encodeURIComponent(String(data.homeworkId))}`;
      return withChild(`${base}/homework`);
    case "RESULT":
      return role === "TEACHER" ? `${base}/marks` : withChild(`${base}/results`);
    case "TIMETABLE_CHANGE":
      return withChild(`${base}/timetable`);
    default:
      return "/notifications";
  }
}

interface NotificationsValue {
  unread: number;
  recent: Rec[];
  refresh: () => Promise<void>;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  open: (n: Rec) => void;
}

const Ctx = createContext<NotificationsValue | null>(null);

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { status, user } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const [unread, setUnread] = useState(0);
  const [recent, setRecent] = useState<Rec[]>([]);

  const refresh = useCallback(async () => {
    try {
      const [countRes, listRes] = await Promise.allSettled([
        api.get<Rec | number>(E.notifications.unreadCount),
        api.get<unknown>(E.notifications.list, { page: 1, limit: 8 }),
      ]);
      if (countRes.status === "fulfilled") {
        const d = countRes.value.data;
        setUnread(typeof d === "number" ? d : pickNum(d as Rec, "count", "unreadCount", "unread"));
      }
      if (listRes.status === "fulfilled") setRecent(asList(listRes.value.data, "notifications"));
    } catch {
      /* bell stays as it was */
    }
  }, []);

  const { locale, setLocale } = useI18n();
  // Once per sign-in: take the user's sound settings from the server (set in Profile on any
  // device), and keep the server's language in step with the language chosen on this device.
  useEffect(() => {
    if (status !== "authenticated" || !user?.id) return;
    let cancelled = false;
    void api
      .get<Rec>(E.notifications.preferences)
      .then(({ data }) => {
        if (cancelled || !data) return;
        if (typeof data.soundEnabled === "boolean") setSoundEnabled(data.soundEnabled);
        const cats = asList<Rec>(data.categories);
        if (cats.length) setCategorySounds(Object.fromEntries(cats.map((c) => [String(c.category), c.soundEnabled !== false])));
      })
      .catch(() => undefined);
    void api
      .get<Rec>(E.me.preferences)
      .then(({ data }) => {
        if (cancelled || !data || !data.language || data.language === locale) return;
        // A device where no language was ever picked (new phone, cleared browser) follows the
        // language saved on the account; a language picked on this device updates the account.
        let pickedHere = true;
        try {
          pickedHere = window.localStorage.getItem("acadivo.locale") !== null;
        } catch {
          /* private mode: keep this device's language */
        }
        if (!pickedHere && (data.language === "ur" || data.language === "en")) setLocale(data.language);
        else void api.put(E.me.preferences, { language: locale }).catch(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [status, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Language switched on this device (header toggle, profile, login page): save it on the account
  // too, so notifications written while the person is away arrive in the language they use.
  const lastLocale = useRef(locale);
  useEffect(() => {
    if (lastLocale.current === locale) return;
    lastLocale.current = locale;
    if (status !== "authenticated") return;
    // The server writes each notification in the language asked for: fetch the bell's list again,
    // or it stays in the old language until the page is loaded anew.
    void api
      .put(E.me.preferences, { language: locale })
      .catch(() => undefined)
      .then(() => {
        invalidate(E.notifications.list);
        return refresh();
      });
  }, [locale, status, refresh]);

  useEffect(() => {
    if (status === "authenticated") void refresh();
    else {
      setUnread(0);
      setRecent([]);
    }
  }, [status, refresh]);

  const open = useCallback(
    (n: Rec) => {
      if (!n.isRead && n.id) {
        setUnread((u) => Math.max(0, u - 1));
        setRecent((rs) => rs.map((r) => (r.id === n.id ? { ...r, isRead: true } : r)));
        void api.put(E.notifications.read(String(n.id))).catch(() => undefined);
      }
      router.push(notificationHref(n, user?.role));
    },
    [router, user?.role]
  );

  useSocketEvent(SOCKET_EVENTS.NOTIFICATION_NEW, (payload) => {
    const n = ((payload as Rec)?.notification ?? payload) as Rec;
    if (!n || typeof n !== "object") return;
    // A chat message in the conversation that is open on screen: the person is reading it
    // already, so no toast over the composer, no chime and no unread badge.
    if (typeof window !== "undefined" && isOpenConversation(n, window.location, document.visibilityState)) {
      if (n.id) void api.put(E.notifications.read(String(n.id))).catch(() => undefined);
      invalidate(E.notifications.list);
      return;
    }
    setRecent((rs) => [n, ...rs.filter((r) => r.id !== n.id)].slice(0, 8));
    setUnread((u) => u + 1);
    invalidate(E.notifications.list);
    playChime(n.type);
    toast.info(String(n.title ?? ""), n.body ? String(n.body) : undefined, () => open(n));
  });

  const markRead = useCallback(async (id: string) => {
    setRecent((rs) => rs.map((r) => (r.id === id ? { ...r, isRead: true } : r)));
    setUnread((u) => Math.max(0, u - 1));
    await api.put(E.notifications.read(id));
    invalidate(E.notifications.list);
  }, []);

  const markAllRead = useCallback(async () => {
    setRecent((rs) => rs.map((r) => ({ ...r, isRead: true })));
    setUnread(0);
    await api.put(E.notifications.readAll);
    invalidate(E.notifications.list);
  }, []);

  const value = useMemo(() => ({ unread, recent, refresh, markRead, markAllRead, open }), [unread, recent, refresh, markRead, markAllRead, open]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useNotifications(): NotificationsValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useNotifications must be used inside <NotificationsProvider>");
  return ctx;
}
