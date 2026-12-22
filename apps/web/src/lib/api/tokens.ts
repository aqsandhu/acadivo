/**
 * Session storage for the access/refresh tokens and the signed-in user.
 * Tokens live in localStorage (the API is on another origin and uses
 * bearer auth). A tiny non-secret cookie with the role lets the Next.js
 * middleware send people to the right area before any JS runs.
 */
import type { SessionUser } from "./types";

const ACCESS = "acadivo.accessToken";
const REFRESH = "acadivo.refreshToken";
const USER = "acadivo.user";
export const ROLE_COOKIE = "acadivo_role";

const hasWindow = () => typeof window !== "undefined";

function safeGet(key: string): string | null {
  if (!hasWindow()) return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string | null) {
  if (!hasWindow()) return;
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* storage disabled — session lasts for this page only */
  }
}

export const tokenStore = {
  getAccess: () => safeGet(ACCESS),
  getRefresh: () => safeGet(REFRESH),
  setTokens(access: string, refresh?: string | null) {
    safeSet(ACCESS, access);
    if (refresh !== undefined) safeSet(REFRESH, refresh);
  },
  getUser(): SessionUser | null {
    const raw = safeGet(USER);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as SessionUser;
    } catch {
      return null;
    }
  },
  setUser(user: SessionUser | null) {
    safeSet(USER, user ? JSON.stringify(user) : null);
    if (!hasWindow()) return;
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    if (user) {
      document.cookie = `${ROLE_COOKIE}=${encodeURIComponent(user.role)}; Path=/; Max-Age=${60 * 60 * 24 * 30}; SameSite=Lax${secure}`;
    } else {
      document.cookie = `${ROLE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
    }
  },
  clear() {
    safeSet(ACCESS, null);
    safeSet(REFRESH, null);
    this.setUser(null);
  },
};
