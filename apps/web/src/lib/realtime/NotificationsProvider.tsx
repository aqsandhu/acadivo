"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate } from "@/lib/api/hooks";
import { asList, pickNum } from "@/lib/api/normalize";
import type { Rec, Role } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { ROLE_HOME } from "@/lib/auth/roles";
import { useToast } from "@/components/ui/toaster";
import { playChime } from "@/lib/sound";
import { SOCKET_EVENTS, useSocketEvent } from "./RealtimeProvider";

/** Where tapping a notification should take the user. */
export function notificationHref(n: Rec, role: Role | undefined): string {
  const base = role ? ROLE_HOME[role] : "";
  const data = (n.data ?? {}) as Rec;
  if (typeof data.link === "string" && data.link.startsWith("/")) return data.link;
  switch (String(n.type ?? "")) {
    case "ADVERTISEMENT":
      return data.adId ? `/offers?ad=${encodeURIComponent(String(data.adId))}` : "/offers";
    case "MESSAGE":
      return data.senderId ? `/messages?with=${encodeURIComponent(String(data.senderId))}` : "/messages";
    case "ANNOUNCEMENT":
      return "/notices";
    case "REPORT_READY":
      return role === "TEACHER" ? `${base}/reports` : role === "PARENT" ? `${base}/reports` : `${base}`;
    case "FEE_DUE":
      return role === "PARENT" || role === "STUDENT" ? `${base}/fees` : `${base}/fees`;
    case "ATTENDANCE_ALERT":
      return `${base}/attendance`;
    case "HOMEWORK":
      return `${base}/homework`;
    case "RESULT":
      return role === "TEACHER" ? `${base}/marks` : `${base}/results`;
    case "TIMETABLE_CHANGE":
      return `${base}/timetable`;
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
    setRecent((rs) => [n, ...rs.filter((r) => r.id !== n.id)].slice(0, 8));
    setUnread((u) => u + 1);
    invalidate(E.notifications.list);
    playChime();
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
