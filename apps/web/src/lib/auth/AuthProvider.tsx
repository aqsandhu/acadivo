"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError, onSessionExpired, refreshSession, type RefreshResult } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { clearApiCache } from "@/lib/api/hooks";
import { tokenStore } from "@/lib/api/tokens";
import { isRole, type Rec, type SessionUser, type Tokens } from "@/lib/api/types";
import { homeFor } from "./roles";

type Status = "loading" | "authenticated" | "anonymous";

export type LoginOutcome = { kind: "ok"; user: SessionUser } | { kind: "2fa"; twoFactorToken: string };

interface AuthValue {
  user: SessionUser | null;
  status: Status;
  /** Page load could not reach the API (offline, server restarting): the session may still be fine. */
  unreachable?: boolean;
  login: (identifier: string, password: string) => Promise<LoginOutcome>;
  verifyTwoFactor: (twoFactorToken: string, code: string) => Promise<SessionUser>;
  /** Start a session from a response that already holds { user, tokens } (e.g. first-login password set). */
  signInWith: (data: Rec | undefined) => SessionUser;
  logout: (opts?: { expired?: boolean }) => Promise<void>;
  refreshUser: () => Promise<void>;
  updateUser: (patch: Partial<SessionUser>) => void;
}

const AuthContext = createContext<AuthValue | null>(null);

/** Tabs tell each other about sign-in / sign-out (same origin only). */
const AUTH_CHANNEL = "acadivo-auth";
type AuthBroadcast = { type: "logout" } | { type: "login"; userId: string };

function openChannel(): BroadcastChannel | null {
  try {
    return typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(AUTH_CHANNEL) : null;
  } catch {
    return null;
  }
}

function broadcast(msg: AuthBroadcast) {
  const ch = openChannel();
  if (!ch) return;
  try {
    ch.postMessage(msg);
  } finally {
    ch.close();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Restore the session from the refresh cookie; retries a dropped connection twice (slow mobile internet). */
async function restoreAccessToken(): Promise<RefreshResult> {
  let outcome = await refreshSession();
  for (let i = 0; outcome === "network" && i < 2; i++) {
    await sleep(1500 * (i + 1));
    outcome = await refreshSession();
  }
  return outcome;
}

/** Normalise the user object from the login / me responses. */
export function toSessionUser(raw: Rec | null | undefined): SessionUser | null {
  if (!raw || typeof raw !== "object") return null;
  const u = (raw.user && typeof raw.user === "object" && !raw.role ? raw.user : raw) as Rec;
  const role = String(u.role ?? "").toUpperCase();
  if (!isRole(role)) return null;
  const permissions = Array.isArray(u.permissions)
    ? (u.permissions as string[])
    : Array.isArray(u.superAdmin?.permissions)
      ? (u.superAdmin.permissions as string[])
      : Array.isArray(u.admin?.permissions)
        ? (u.admin.permissions as string[])
        : null;
  return {
    ...u,
    id: String(u.id ?? u.userId ?? ""),
    uniqueId: String(u.uniqueId ?? ""),
    role,
    tenantId: (u.tenantId as string | undefined) ?? null,
    firstName: String(u.firstName ?? ""),
    lastName: String(u.lastName ?? ""),
    permissions,
    // /auth/me and login call the school "school"; older payloads "tenant".
    tenant: ((u.tenant ?? u.school) as SessionUser["tenant"]) ?? null,
  };
}

function readTokens(data: Rec | undefined): Tokens | null {
  const t = (data?.tokens ?? data) as Rec | undefined;
  if (t?.accessToken) return { accessToken: String(t.accessToken), refreshToken: String(t.refreshToken ?? "") };
  return null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [unreachable, setUnreachable] = useState(false);

  const applySession = useCallback((data: Rec | undefined): SessionUser => {
    const tokens = readTokens(data);
    const u = toSessionUser(data?.user as Rec);
    if (!tokens || !u) throw new ApiError("Unexpected login response", 500, "BAD_RESPONSE");
    // Only the access token is kept, in memory; the refresh token arrives as an HttpOnly cookie.
    tokenStore.setAccess(tokens.accessToken);
    tokenStore.setRoleHint(u.role);
    setUser(u);
    setStatus("authenticated");
    broadcast({ type: "login", userId: u.id });
    return u;
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const { data } = await api.get<Rec>(E.auth.me);
      const fresh = toSessionUser(data);
      if (fresh) {
        // /auth/me carries no super-admin permission list: keep the one loaded separately.
        setUser((prev) => {
          const u = fresh.permissions == null && prev?.id === fresh.id ? ({ ...fresh, permissions: prev.permissions, isOwner: prev.isOwner } as SessionUser) : fresh;
          tokenStore.setRoleHint(u.role);
          return u;
        });
      }
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        tokenStore.clear();
        setUser(null);
        setStatus("anonymous");
      }
    }
  }, []);

  /** Load the signed-in user; false when the token is not accepted. */
  const loadMe = useCallback(async (): Promise<SessionUser | null> => {
    try {
      const { data } = await api.get<Rec>(E.auth.me);
      return toSessionUser(data);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) return null;
      throw err;
    }
  }, []);

  // Page load: the access token only lives in memory, so restore it from the HttpOnly refresh
  // cookie (one request), then load the user. A visitor who never signed in on this browser
  // (no role hint) skips the request entirely.
  useEffect(() => {
    let cancelled = false;
    tokenStore.purgeLegacyStorage();
    void (async () => {
      try {
        if (!tokenStore.getAccess()) {
          if (!tokenStore.hasSessionHint()) {
            if (!cancelled) setStatus("anonymous");
            return;
          }
          const outcome = await restoreAccessToken();
          if (outcome !== "ok") {
            // "network": keep the hint so the next load tries again; "invalid": the session is over.
            if (outcome === "invalid") tokenStore.clear();
            if (!cancelled) {
              setUnreachable(outcome === "network");
              setStatus("anonymous");
            }
            return;
          }
        }
        const u = await loadMe();
        if (cancelled) return;
        if (!u) {
          tokenStore.clear();
          setStatus("anonymous");
          return;
        }
        tokenStore.setRoleHint(u.role);
        setUser(u);
        setStatus("authenticated");
      } catch {
        // /auth/me failed without a 401 (network / 5xx): not signed out, just not reachable now.
        if (!cancelled) {
          setUnreachable(tokenStore.hasSessionHint());
          setStatus("anonymous");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadMe]);

  /** Forget the session in this tab (memory, caches, role hint) and go to the sign-in page. */
  const endLocally = useCallback(
    (reason: "user" | "expired") => {
      tokenStore.clear();
      clearApiCache();
      setUser(null);
      setStatus("anonymous");
      router.replace(reason === "expired" ? "/login?expired=1" : "/login");
    },
    [router]
  );

  const loggingOut = useRef(false);
  const logout = useCallback(
    async (opts?: { expired?: boolean }) => {
      // One sign-out at a time: the API's own "session revoked" socket event and 401s that
      // arrive while a sign-out is running must not turn it into "session expired".
      if (loggingOut.current) return;
      loggingOut.current = true;
      try {
        if (!opts?.expired && tokenStore.getAccess()) {
          // The API revokes the refresh cookie's session, blacklists this access token and clears
          // the cookie. If the access token has just expired, refresh once and try again.
          const post = () => api.post(E.auth.logout, {}, { skipAuthRefresh: true });
          try {
            await post();
          } catch (err) {
            if (err instanceof ApiError && err.status === 401 && err.code !== "AUTH_TOKEN_REVOKED" && (await refreshSession()) === "ok") {
              await post().catch(() => undefined);
            }
          }
        }
        endLocally(opts?.expired ? "expired" : "user");
        broadcast({ type: "logout" });
      } finally {
        loggingOut.current = false;
      }
    },
    [endLocally]
  );

  useEffect(() => onSessionExpired(() => void logout({ expired: true })), [logout]);

  // Other tabs: sign out here when one signs out; reload when another account signs in.
  useEffect(() => {
    const ch = openChannel();
    if (!ch) return;
    ch.onmessage = (ev: MessageEvent<AuthBroadcast>) => {
      const msg = ev.data;
      if (msg?.type === "logout" && tokenStore.getAccess()) endLocally("user");
      else if (msg?.type === "login" && user && msg.userId !== user.id) window.location.reload();
    };
    return () => ch.close();
  }, [endLocally, user]);

  const login = useCallback(
    async (identifier: string, password: string): Promise<LoginOutcome> => {
      const id = identifier.trim();
      const body = { identifier: id.includes("@") ? id.toLowerCase() : id.toUpperCase(), password };
      const { data } = await api.post<Rec>(E.auth.login, body, { skipAuthRefresh: true });
      if (data?.requires2FA || data?.requiresTwoFactor) {
        return { kind: "2fa", twoFactorToken: String(data.twoFactorToken ?? data.tempToken ?? "") };
      }
      clearApiCache();
      return { kind: "ok", user: applySession(data) };
    },
    [applySession]
  );

  const verifyTwoFactor = useCallback(
    async (twoFactorToken: string, code: string) => {
      const { data } = await api.post<Rec>(E.auth.login2fa, { twoFactorToken, code }, { skipAuthRefresh: true });
      clearApiCache();
      return applySession(data);
    },
    [applySession]
  );

  const updateUser = useCallback((patch: Partial<SessionUser>) => {
    setUser((prev) => {
      if (!prev) return prev;
      return { ...prev, ...patch } as SessionUser;
    });
  }, []);

  const value = useMemo<AuthValue>(
    () => ({ user, status, unreachable: status === "anonymous" && unreachable, login, verifyTwoFactor, signInWith: applySession, logout, refreshUser, updateUser }),
    [user, status, unreachable, login, verifyTwoFactor, applySession, logout, refreshUser, updateUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

export { homeFor };
