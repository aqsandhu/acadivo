/**
 * Helpers for live render checks (see vitest.live.config.ts).
 * Logs in against the real API, renders a page inside the real providers and
 * reports problems a person would see: failed API calls, crashes, raw
 * translation keys, "undefined"/"NaN"/"[object Object]" in the text.
 */
import { act, render, cleanup, type RenderResult } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { Providers } from "@/components/Providers";
import { AppShell } from "@/components/layout/AppShell";
import type { Locale } from "@/lib/i18n/core";
import { clearApiCache } from "@/lib/api/hooks";
import { tokenStore } from "@/lib/api/tokens";

export const API = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:5101/api/v1").replace(/\/+$/, "");
export const PASSWORD = process.env.LIVE_PASSWORD || "Acadivo@123";

import { nav } from "./nav-mock";
export { nav };

export interface Failure {
  method: string;
  url: string;
  status: number;
  body: string;
}
const inflight = { n: 0 };
export const failures: Failure[] = [];
const realFetch = globalThis.fetch.bind(globalThis);

/** Wrap fetch to count in-flight requests and record failed API calls. */
export function installFetchSpy() {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    inflight.n++;
    try {
      const res = await realFetch(input, init);
      const url = String(typeof input === "string" || input instanceof URL ? input : input.url);
      if (res.status >= 400 && url.startsWith(API) && !url.includes("/socket.io")) {
        const body = await res.clone().text();
        failures.push({ method: init?.method ?? "GET", url: url.slice(API.length), status: res.status, body: body.slice(0, 300) });
      }
      return res;
    } finally {
      inflight.n--;
    }
  }) as typeof fetch;
}

const tokenCache = new Map<string, { accessToken: string; refreshToken: string; user: Record<string, unknown> }>();

export async function apiLogin(uniqueId: string, password = PASSWORD) {
  const hit = tokenCache.get(uniqueId);
  if (hit) return hit;
  const res = await realFetch(`${API}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uniqueId, password }) });
  let json = (await res.json()) as {
    data?: { user: Record<string, unknown>; tokens: { accessToken: string; refreshToken: string } };
    error?: { code?: string; details?: { setupToken?: string } };
  };
  // A temporary password (new team member): choose a password with the login's setup token,
  // as the set-password page does, and continue signed in.
  if (json.error?.code === "PASSWORD_SETUP_REQUIRED" && json.error.details?.setupToken) {
    const set = await realFetch(`${API}/auth/first-login/set-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: uniqueId, setupToken: json.error.details.setupToken, newPassword: `${password}x` }),
    });
    json = (await set.json()) as typeof json;
  }
  if (!json.data?.tokens) throw new Error(`login failed for ${uniqueId}: ${JSON.stringify(json)}`);
  const out = { ...json.data.tokens, user: json.data.user };
  tokenCache.set(uniqueId, out);
  return out;
}

/** Call the API directly (to set up or verify data). */
export async function call<T = unknown>(uniqueId: string, method: string, path: string, body?: unknown): Promise<{ status: number; data: T; json: Record<string, unknown> }> {
  const { accessToken } = await apiLogin(uniqueId);
  const res = await realFetch(`${API}${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, data: json.data as T, json };
}

/** Start a session like the app does after sign-in: access token in memory, role hint cookie. */
export async function signIn(uniqueId: string) {
  const s = await apiLogin(uniqueId);
  tokenStore.setAccess(s.accessToken);
  tokenStore.setRoleHint(String(s.user.role));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait until no request has been in flight for `quietMs`. */
export async function settle(quietMs = 400, maxMs = 20_000) {
  const start = Date.now();
  let quietSince = Date.now();
  while (Date.now() - start < maxMs) {
    await act(async () => {
      await sleep(50);
    });
    if (inflight.n > 0) quietSince = Date.now();
    else if (Date.now() - quietSince >= quietMs) return;
  }
}

export async function renderPage(Page: ComponentType, opts: { path: string; params?: Record<string, string>; locale?: Locale; shell?: boolean; layout?: ComponentType<{ children: ReactNode }> }): Promise<RenderResult> {
  cleanup();
  clearApiCache();
  nav.pathname = opts.path;
  nav.params = opts.params ?? {};
  nav.pushed = [];
  document.documentElement.lang = opts.locale ?? "en";
  document.documentElement.dir = opts.locale === "ur" ? "rtl" : "ltr";
  const Layout = opts.layout;
  const inner = (node: ReactNode) => (Layout ? <Layout>{node}</Layout> : node);
  const wrap = (node: ReactNode) => (opts.shell === false ? inner(node) : <AppShell>{inner(node)}</AppShell>);
  let r!: RenderResult;
  await act(async () => {
    r = render(<Providers locale={opts.locale ?? "en"}>{wrap(<Page />)}</Providers>);
  });
  await settle();
  return r;
}

const TOP_KEYS = /\b(common|nav|auth|platform|enums|comms|admin|principal|teacher|student|parent|school|fees|exams|grading|timetable|people|reports|errors|dash|chat|offers|notices|notifications|profile|learner|feature)\.[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*\b/g;

/** Problems visible in the page text. */
export function textProblems(container: HTMLElement): string[] {
  const text = container.textContent ?? "";
  const out: string[] = [];
  for (const bad of ["undefined", "NaN", "[object Object]", "Invalid Date", "null null"]) {
    const i = text.indexOf(bad);
    if (i >= 0) out.push(`"${bad}" near: …${text.slice(Math.max(0, i - 60), i + 40)}…`);
  }
  const pieces: string[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.parentElement?.tagName !== "SCRIPT") pieces.push(n.textContent ?? "");
  container.querySelectorAll("[placeholder],[aria-label],[title]").forEach((el) => {
    for (const a of ["placeholder", "aria-label", "title"]) if (el.getAttribute(a)) pieces.push(el.getAttribute(a)!);
  });
  const keys = Array.from(new Set(pieces.flatMap((p) => p.match(TOP_KEYS) ?? []))).filter((k) => !/\.(pk|com|edu|org|net)\b/.test(k));
  if (keys.length) out.push(`raw keys: ${keys.slice(0, 15).join(", ")}`);
  if (/Something went wrong|کچھ غلط ہو گیا/.test(text)) out.push("error boundary / error state shown");
  return out;
}

