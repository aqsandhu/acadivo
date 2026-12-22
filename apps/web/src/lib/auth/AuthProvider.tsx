"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError, onSessionExpired } from "@/lib/api/client";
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
  login: (identifier: string, password: string) => Promise<LoginOutcome>;
  verifyTwoFactor: (twoFactorToken: string, code: string) => Promise<SessionUser>;
  /** Start a session from a response that already holds { user, tokens } (e.g. first-login password set). */
  signInWith: (data: Rec | undefined) => SessionUser;
  logout: (opts?: { expired?: boolean }) => Promise<void>;
  refreshUser: () => Promise<void>;
  updateUser: (patch: Partial<SessionUser>) => void;
}

const AuthContext = createContext<AuthValue | null>(null);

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
    tenant: (u.tenant as SessionUser["tenant"]) ?? null,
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

  const applySession = useCallback((data: Rec | undefined): SessionUser => {
    const tokens = readTokens(data);
    const u = toSessionUser(data?.user as Rec);
    if (!tokens || !u) throw new ApiError("Unexpected login response", 500, "BAD_RESPONSE");
    tokenStore.setTokens(tokens.accessToken, tokens.refreshToken || null);
    tokenStore.setUser(u);
    setUser(u);
    setStatus("authenticated");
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
          tokenStore.setUser(u);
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

  useEffect(() => {
    const stored = tokenStore.getUser();
    if (stored && tokenStore.getAccess()) {
      setUser(stored);
      setStatus("authenticated");
      void refreshUser();
    } else {
      setStatus("anonymous");
    }
  }, [refreshUser]);

  const logout = useCallback(
    async (opts?: { expired?: boolean }) => {
      const refreshToken = tokenStore.getRefresh();
      if (refreshToken && !opts?.expired) {
        try {
          await api.post(E.auth.logout, { refreshToken }, { skipAuthRefresh: true });
        } catch {
          /* logging out locally anyway */
        }
      }
      tokenStore.clear();
      clearApiCache();
      setUser(null);
      setStatus("anonymous");
      router.replace(opts?.expired ? "/login?expired=1" : "/login");
    },
    [router]
  );

  useEffect(() => onSessionExpired(() => void logout({ expired: true })), [logout]);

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
      const next = { ...prev, ...patch } as SessionUser;
      tokenStore.setUser(next);
      return next;
    });
  }, []);

  const value = useMemo<AuthValue>(
    () => ({ user, status, login, verifyTwoFactor, signInWith: applySession, logout, refreshUser, updateUser }),
    [user, status, login, verifyTwoFactor, applySession, logout, refreshUser, updateUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

export { homeFor };
