"use client";
/**
 * Extra duties a school gives a teacher (today: running the canteen). They are not part of the
 * session (/auth/me), so the shell asks once per page load and keeps the answer on the session
 * user as `permissions`: the menu shows "Canteen" only to the teachers who run it. The page
 * itself stays reachable by link and explains; the API decides what anyone may do.
 */
import { useEffect, useLayoutEffect } from "react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "./AuthProvider";

export const CANTEEN_MANAGER = "CANTEEN_MANAGER";

const key = (userId: string) => `acadivo.duties.${userId}`;

/** The duties as this device saw them on the last page load (names only). */
export function rememberedDuties(userId: string): string[] | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(key(userId)) ?? "null") as unknown;
    return Array.isArray(v) && v.every((d) => typeof d === "string") ? (v as string[]) : null;
  } catch {
    return null; // blocked storage or old junk
  }
}

const inFlight = new Map<string, Promise<string[]>>();

/** For tests. */
export function forgetStaffDuties() {
  inFlight.clear();
}

/** Ask the server (one request, however many parts of the page ask at the same moment). */
export function loadStaffDuties(userId: string): Promise<string[]> {
  const running = inFlight.get(userId);
  if (running) return running;
  const request = api
    .get<Rec>(E.canteen.access)
    .then(({ data }) => {
      const duties = data?.canManage ? [CANTEEN_MANAGER] : [];
      try {
        window.localStorage.setItem(key(userId), JSON.stringify(duties));
      } catch {
        /* not remembered: the next page load asks again */
      }
      return duties;
    })
    .finally(() => inFlight.delete(userId));
  inFlight.set(userId, request);
  return request;
}

const same = (a: string[] | null | undefined, b: string[]) => Array.isArray(a) && a.length === b.length && a.every((d, i) => d === b[i]);

/** Keeps a signed-in teacher's duties on the session user. Other roles: nothing happens. */
export function useStaffDuties(): void {
  const { user, updateUser } = useAuth();
  const id = user?.role === "TEACHER" ? user.id : null;
  const current = user?.permissions;
  const known = Array.isArray(current);

  // Before the first paint: what this device saw last time, so the menu does not grow a link later.
  useLayoutEffect(() => {
    if (!id || known) return;
    const last = rememberedDuties(id);
    if (last) updateUser({ permissions: last });
  }, [id, known, updateUser]);

  // Then the truth from the server (a duty given or taken away since then shows on this page load).
  useEffect(() => {
    if (!id) return;
    let stale = false;
    loadStaffDuties(id)
      .then((duties) => {
        if (!stale && !same(current, duties)) updateUser({ permissions: duties });
      })
      .catch(() => {
        /* offline or server error: the remembered answer (or no extra link) stays */
      });
    return () => {
      stale = true;
    };
    // `current` is read only to skip a no-op update; re-asking on its change would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, updateUser]);
}
