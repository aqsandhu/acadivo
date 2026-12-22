/**
 * Live check of the web session against a REAL running API (see vitest.live.config.ts):
 * sign-in → HttpOnly refresh cookie (never a token in web storage) → "reload" restores the
 * session from the cookie → refresh rotation → sign-out clears the cookie and revokes the
 * access token (401 AUTH_TOKEN_REVOKED signs the client out).
 * Node's fetch keeps no cookies, so a small browser-like cookie jar stands in for the browser.
 */
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Providers } from "@/components/Providers";
import { api, onSessionExpired, refreshSession, WEB_CLIENT_HEADER } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { tokenStore } from "@/lib/api/tokens";
import { useAuth } from "@/lib/auth/AuthProvider";
import { createCookieJar } from "../cookieJar";
import { nav } from "./setup";

const API = (process.env.LIVE_API_URL || "http://localhost:5000/api/v1").replace(/\/+$/, "");
const PASSWORD = process.env.E2E_PASSWORD || "Acadivo@123";
const TEACHER = process.env.E2E_TEACHER_ID || "TCH-LHR001-0001";

const jar = createCookieJar();
const realFetch = globalThis.fetch.bind(globalThis);
let auth: ReturnType<typeof useAuth> | null = null;

function Probe() {
  const value = useAuth();
  useEffect(() => {
    auth = value;
  });
  return <div data-testid="status">{`${value.status}:${value.user?.uniqueId ?? ""}`}</div>;
}

/** A fresh page load: memory is gone, cookies (jar + document.cookie) stay. */
async function reload() {
  cleanup();
  auth = null;
  tokenStore.setAccess(null);
  await act(async () => {
    render(
      <Providers locale="en">
        <Probe />
      </Providers>
    );
  });
}

function storedText(): string {
  return [window.localStorage, window.sessionStorage]
    .flatMap((st) => Array.from({ length: st.length }, (_, i) => `${st.key(i)}=${st.getItem(st.key(i)!)}`))
    .join("\n");
}

beforeAll(() => {
  globalThis.fetch = jar.wrap(realFetch);
});
afterAll(() => {
  cleanup();
  globalThis.fetch = realFetch;
  tokenStore.clear();
});
beforeEach(() => {
  nav.pushed = [];
});

describe("web session (HttpOnly refresh cookie, access token in memory)", () => {
  let accessAfterLogin = "";
  let cookieAfterLogin = "";

  it("a first visit with no sign-in hint stays signed out without calling the API", async () => {
    jar.clear();
    tokenStore.clear();
    await reload();
    await waitFor(() => expect(auth?.status).toBe("anonymous"));
    expect(jar.all()).toHaveLength(0);
  });

  it("sign-in sets the HttpOnly refresh cookie and keeps every token out of web storage", async () => {
    // A token left behind by an older build is wiped on load.
    window.localStorage.setItem("acadivo.refreshToken", "legacy-token");
    await reload();
    expect(window.localStorage.getItem("acadivo.refreshToken")).toBeNull();

    let outcome: Awaited<ReturnType<NonNullable<typeof auth>["login"]>> | undefined;
    await act(async () => {
      outcome = await auth!.login(TEACHER, PASSWORD);
    });
    expect(outcome?.kind).toBe("ok");
    await waitFor(() => expect(auth?.status).toBe("authenticated"));
    expect(auth?.user?.uniqueId).toBe(TEACHER);

    const rt = jar.get("acadivo_rt");
    expect(rt, "API sets the acadivo_rt cookie on sign-in").toBeTruthy();
    expect(rt!.httpOnly).toBe(true);
    expect(rt!.path).toBe("/api/v1/auth");
    expect(rt!.sameSite?.toLowerCase()).toBe("lax");

    accessAfterLogin = tokenStore.getAccess()!;
    cookieAfterLogin = rt!.value;
    expect(accessAfterLogin).toBeTruthy();
    expect(storedText()).not.toContain(accessAfterLogin);
    expect(storedText()).not.toContain(cookieAfterLogin);
    expect(document.cookie).toContain("acadivo_role=TEACHER");
    expect(document.cookie).not.toContain("acadivo_rt");
  });

  it("a reload restores the session from the cookie (the refresh token rotates)", async () => {
    await reload();
    await waitFor(() => expect(auth?.status).toBe("authenticated"), { timeout: 15_000 });
    expect(auth?.user?.uniqueId).toBe(TEACHER);
    const access = tokenStore.getAccess();
    expect(access).toBeTruthy();
    expect(jar.get("acadivo_rt")!.value).not.toBe(cookieAfterLogin);
    expect(storedText()).not.toContain(access!);
  });

  it("refresh without the web client header is refused and does not use up the session", async () => {
    const rt = jar.get("acadivo_rt")!;
    const res = await realFetch(`${API}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `acadivo_rt=${rt.value}`, Origin: location.origin },
      body: "{}",
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    // The real client (with the header) still refreshes fine.
    expect(await refreshSession()).toBe("ok");
  });

  it("parallel refreshes in one tab make a single request (no reuse detection)", async () => {
    const [a, b, c] = await Promise.all([refreshSession(), refreshSession(), refreshSession()]);
    expect([a, b, c]).toEqual(["ok", "ok", "ok"]);
    const me = await api.get<{ uniqueId?: string; user?: { uniqueId?: string } }>(E.auth.me);
    expect(me.data.uniqueId ?? me.data.user?.uniqueId).toBe(TEACHER);
  });

  it("sign-out clears the cookie, ends the refresh session and revokes the access token", async () => {
    // Testing Library unmounts after each test: load the app again (session restored from the cookie).
    await reload();
    await waitFor(() => expect(auth?.status).toBe("authenticated"), { timeout: 15_000 });
    const access = tokenStore.getAccess()!;
    const cookie = jar.get("acadivo_rt")!.value;
    await act(async () => {
      await auth!.logout();
    });
    expect(auth?.status).toBe("anonymous");
    expect(nav.pushed).toContain("/login");
    expect(jar.get("acadivo_rt"), "API clears the cookie on logout").toBeNull();
    expect(document.cookie).not.toContain("acadivo_role=TEACHER");

    const again = await realFetch(`${API}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `acadivo_rt=${cookie}`, Origin: location.origin, ...WEB_CLIENT_HEADER },
      body: "{}",
    });
    expect(again.status).toBe(401);

    // The old access token is revoked: the client signs out cleanly on 401 AUTH_TOKEN_REVOKED.
    const reasons: string[] = [];
    const off = onSessionExpired((r) => reasons.push(r));
    tokenStore.setAccess(access);
    const err = (await api.get(E.auth.me).catch((e: unknown) => e)) as { status?: number; code?: string };
    off();
    expect(err.status).toBe(401);
    expect(err.code).toBe("AUTH_TOKEN_REVOKED");
    expect(reasons).toEqual(["revoked"]);
    expect(tokenStore.getAccess()).toBeNull();
  });

  it("after sign-out a reload stays signed out", async () => {
    await reload();
    await waitFor(() => expect(auth?.status).toBe("anonymous"));
  });
});
