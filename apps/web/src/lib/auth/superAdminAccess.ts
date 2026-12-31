"use client";
/**
 * What a super admin may open. The list is not part of the session (/auth/me): it is asked for
 * once per page load, here, for the whole shell — so the menu is complete on every page a super
 * admin can be on (their own area, Notifications, My profile), not only inside /super-admin.
 */
import { useEffect, useLayoutEffect, useState } from "react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "./AuthProvider";
import { SUPER_ADMIN_PERMISSIONS } from "./roles";

/** A type (not an interface): it is handed to the session user as a patch. */
export type SuperAdminAccess = {
  permissions: string[];
  isOwner: boolean;
};

const key = (userId: string) => `acadivo.sa.access.${userId}`;

/** The list as it was on the last page load on this device (names of permissions only; the API decides access). */
export function rememberedAccess(userId: string): SuperAdminAccess | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(key(userId)) ?? "null") as SuperAdminAccess | null;
    return v && Array.isArray(v.permissions) && v.permissions.every((p) => typeof p === "string") ? { permissions: v.permissions, isOwner: Boolean(v.isOwner) } : null;
  } catch {
    return null; // blocked storage or old junk
  }
}

const inFlight = new Map<string, Promise<SuperAdminAccess>>();
/** The answer of the last few seconds: the shell asks first, the super-admin area right after it. */
let fresh: { userId: string; at: number; access: SuperAdminAccess } | null = null;
const FRESH_MS = 10_000;

/** For tests. */
export function forgetSuperAdminAccess() {
  inFlight.clear();
  fresh = null;
}

/** Ask the server (one request, however many parts of the page ask around the same moment). */
export function loadSuperAdminAccess(userId: string): Promise<SuperAdminAccess> {
  if (fresh && fresh.userId === userId && Date.now() - fresh.at < FRESH_MS) return Promise.resolve(fresh.access);
  const running = inFlight.get(userId);
  if (running) return running;
  const request = api
    .get<Rec>(E.superAdmin.me)
    .then(({ data }) => {
      const isOwner = Boolean(data?.isOwner);
      const access: SuperAdminAccess = { isOwner, permissions: isOwner ? [...SUPER_ADMIN_PERMISSIONS] : Array.isArray(data?.permissions) ? (data.permissions as string[]) : [] };
      try {
        window.localStorage.setItem(key(userId), JSON.stringify(access));
      } catch {
        /* not remembered: the next page load simply waits for the answer */
      }
      fresh = { userId, at: Date.now(), access };
      return access;
    })
    .finally(() => inFlight.delete(userId));
  inFlight.set(userId, request);
  return request;
}

/**
 * Keeps the signed-in super admin's permission list on the session user. Returns false only
 * while a super admin's list is not known yet (first page load on this device): the shell waits
 * with its outline instead of showing a two-link menu that grows a moment later.
 */
export function useSuperAdminAccess(): boolean {
  const { user, updateUser } = useAuth();
  const [failed, setFailed] = useState(false);
  const id = user?.role === "SUPER_ADMIN" ? user.id : null;
  const known = Array.isArray(user?.permissions);

  // Before the first paint: what this device saw last time.
  useLayoutEffect(() => {
    if (!id || known) return;
    const last = rememberedAccess(id);
    if (last) updateUser(last);
  }, [id, known, updateUser]);

  // Then the truth from the server (a permission given or taken away since then shows at once).
  useEffect(() => {
    if (!id) return;
    let stale = false;
    setFailed(false);
    loadSuperAdminAccess(id)
      .then((access) => {
        if (!stale) updateUser(access);
      })
      .catch(() => {
        if (!stale) setFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [id, updateUser]);

  return !id || known || failed;
}
