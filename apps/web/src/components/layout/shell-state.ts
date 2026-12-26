"use client";
/** Small pieces of shell state shared by the side menu, the phone menu and "Find a page". */
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useApi, invalidate } from "@/lib/api/hooks";
import { E } from "@/lib/api/endpoints";
import { pickNum } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useNotifications } from "@/lib/realtime/NotificationsProvider";
import { SOCKET_EVENTS, useSocketEvent } from "@/lib/realtime/RealtimeProvider";
import { NAV, type NavItem } from "./nav";

export type Badges = Record<NonNullable<NavItem["badge"]>, number>;

/** Unread counts shown beside "Messages" and "Notifications". */
export function useBadges(): Badges {
  const { unread } = useNotifications();
  const { user } = useAuth();
  // Only roles that have a Messages link (not super admin, driver or alumni) may read the count.
  const hasMessages = !!user && NAV[user.role].some((g) => g.items.some((i) => i.badge === "messages"));
  const msgs = useApi<Rec | number>(hasMessages ? E.communication.unreadMessages : null);
  useSocketEvent(SOCKET_EVENTS.MESSAGE_NEW, () => invalidate(E.communication.unreadMessages));
  const m = typeof msgs.data === "number" ? msgs.data : pickNum(msgs.data as Rec, "messages", "count", "unreadCount", "unread");
  return { notifications: unread, messages: m };
}

export const countLabel = (n: number) => (n > 99 ? "99+" : String(n));

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback; // private mode, blocked storage or old junk: start fresh
  }
}

function write(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: the choice simply is not remembered */
  }
}

const GROUPS_KEY = "acadivo.nav.groups";

/** Which side-menu groups this person opened or closed (remembered on this device). */
export function useStoredGroups(): [Record<string, boolean>, (label: string, open: boolean) => void] {
  const [stored, setStored] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const v = read<Record<string, boolean>>(GROUPS_KEY, {});
    if (v && typeof v === "object" && !Array.isArray(v)) setStored(v);
  }, []);
  const set = useCallback((label: string, open: boolean) => {
    setStored((prev) => {
      const next = { ...prev, [label]: open };
      write(GROUPS_KEY, next);
      return next;
    });
  }, []);
  return [stored, set];
}

const recentKey = (userId: string) => `acadivo.nav.recent.${userId}`;

/** Menu pages this person opened last, newest first (addresses only). */
export function readRecent(userId: string): string[] {
  const v = read<unknown>(recentKey(userId), []);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 6) : [];
}

export function rememberPage(userId: string, href: string) {
  write(recentKey(userId), [href, ...readRecent(userId).filter((h) => h !== href)].slice(0, 6));
}
