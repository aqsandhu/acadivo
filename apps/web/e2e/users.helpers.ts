/**
 * Helpers for the teacher / student / parent end-to-end specs (users-*.spec.ts).
 * They talk to the real API (E2E_API_URL, default http://localhost:5000/api/v1)
 * with the seeded demo accounts (prisma/seed.ts, password Acadivo@123).
 */
import { expect, request as pwRequest, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";

export const API_URL = (process.env.E2E_API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api/v1").replace(/\/+$/, "");
export const PASSWORD = process.env.E2E_PASSWORD || "Acadivo@123";

/** Seeded demo IDs (LHR001). Override with env if your seed differs. */
export const IDS = {
  admin: process.env.E2E_ADMIN_ID || "ADM-LHR001-0001",
  principal: process.env.E2E_PRINCIPAL_ID || "PRN-LHR001-0001",
  teacher: process.env.E2E_TEACHER_ID || "TCH-LHR001-0001",
  teacher2: process.env.E2E_TEACHER2_ID || "TCH-LHR001-0002",
  student: process.env.E2E_STUDENT_ID || "STD-LHR001-0001",
  classmate: process.env.E2E_CLASSMATE_ID || "STD-LHR001-0002",
  parent: process.env.E2E_PARENT_ID || "PRT-LHR001-0001",
  otherParent: process.env.E2E_OTHER_PARENT_ID || "PRT-LHR001-0002",
  superAdmin: process.env.E2E_SUPER_ADMIN_ID || "SA-0001",
};

export type Json = Record<string, any>;

export interface Session {
  uniqueId: string;
  user: Json;
  token: string;
  refreshToken: string;
  api: APIRequestContext;
  get: (path: string, params?: Record<string, string | number | boolean>) => Promise<Json>;
  send: (method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown) => Promise<Json>;
  raw: APIRequestContext;
}

/** Log in through the API and return a small authenticated client. */
export async function apiLogin(uniqueId: string, password = PASSWORD): Promise<Session> {
  const raw = await pwRequest.newContext();
  const res = await raw.post(`${API_URL}/auth/login`, { data: { identifier: uniqueId, password } });
  const body = (await res.json()) as Json;
  expect(res.ok(), `login ${uniqueId}: ${JSON.stringify(body).slice(0, 300)}`).toBeTruthy();
  const token = body.data?.tokens?.accessToken as string;
  expect(token, `login ${uniqueId} returned no token (2FA on?)`).toBeTruthy();
  const headers = { Authorization: `Bearer ${token}` };
  const api = await pwRequest.newContext({ extraHTTPHeaders: headers });
  const call = async (method: string, path: string, opts: { data?: unknown; params?: Record<string, string | number | boolean> } = {}) => {
    const r = await api.fetch(`${API_URL}${path}`, { method, data: opts.data as never, params: opts.params });
    const text = await r.text();
    let json: Json = {};
    try {
      json = JSON.parse(text) as Json;
    } catch {
      json = { raw: text };
    }
    expect(r.ok(), `${method} ${path} -> ${r.status()} ${text.slice(0, 400)}`).toBeTruthy();
    return json;
  };
  return {
    uniqueId,
    user: body.data.user as Json,
    token,
    refreshToken: body.data?.tokens?.refreshToken as string,
    api,
    raw,
    get: (path, params) => call("GET", path, { params }),
    send: (method, path, data) => call(method, path, { data }),
  };
}

/** The list inside a response ({ data: [] } or { data: { items|records|... } }). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function list(json: Json, ...keys: string[]): any[] {
  const d = json?.data ?? json;
  if (Array.isArray(d)) return d;
  for (const k of [...keys, "items", "data", "records", "results", "rows", "notifications", "conversations", "messages"]) {
    if (Array.isArray(d?.[k])) return d[k];
  }
  return [];
}

// The school day is Pakistan's, whatever clock the test machine has.
process.env.TZ = "Asia/Karachi";
export function isoDate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Previous school days (Mon–Sat) before `from`, newest first. */
export function previousSchoolDays(from: Date, n: number): string[] {
  const out: string[] = [];
  const d = new Date(from);
  while (out.length < n) {
    d.setDate(d.getDate() - 1);
    if (d.getDay() !== 0) out.push(isoDate(d));
  }
  return out;
}

/** Poll until fn returns a truthy value (API side effects like notifications are async). */
export async function eventually<T>(fn: () => Promise<T | undefined | null | false>, timeoutMs = 10_000, label = "condition"): Promise<T> {
  const start = Date.now();
  let last: unknown;
  while (Date.now() - start < timeoutMs) {
    try {
      const v = await fn();
      if (v) return v as T;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${label}${last ? `: ${String(last)}` : ""}`);
}

/** A tiny but valid PDF, for upload tests. */
export function tinyPdf(text = "Acadivo homework"): Buffer {
  const content = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

/** True when a buffer looks like a complete PDF file. */
export function looksLikePdf(buf: Buffer): boolean {
  const head = buf.subarray(0, 5).toString("latin1");
  const tail = buf.subarray(Math.max(0, buf.length - 1024)).toString("latin1");
  return head === "%PDF-" && tail.includes("%%EOF") && buf.length > 500;
}

// ── Browser helpers ──

export const HOME = { TEACHER: "/teacher", STUDENT: "/student", PARENT: "/parent", ADMIN: "/admin", PRINCIPAL: "/principal" } as const;

/**
 * Sign a browser context in without typing (the login form is covered by
 * WEB-ADMIN's specs): give the browser the session the way the API does —
 * the HttpOnly refresh cookie (Path=/api/v1/auth) plus the role routing hint.
 * The app restores the in-memory access token with POST /auth/refresh on load.
 */
export async function signInContext(browser: Browser, uniqueId: string, opts: { locale?: "en" | "ur"; theme?: "light" | "dark"; viewport?: { width: number; height: number } } = {}): Promise<{ ctx: BrowserContext; page: Page; session: Session }> {
  const session = await apiLogin(uniqueId);
  const ctx = await browser.newContext({ viewport: opts.viewport, colorScheme: opts.theme === "dark" ? "dark" : "light" });
  const api = new URL(API_URL);
  await ctx.addCookies([
    { name: "acadivo_rt", value: session.refreshToken, domain: api.hostname, path: "/api/v1/auth", httpOnly: true, sameSite: "Lax", secure: api.protocol === "https:" },
    { name: "acadivo_role", value: String(session.user.role), url: process.env.WEB_URL || "http://localhost:3000" },
  ]);
  await ctx.addInitScript(
    ([locale, theme]) => {
      try {
        if (!sessionStorage.getItem("__e2e_seeded")) {
          if (locale) localStorage.setItem("acadivo.locale", locale);
          if (theme) localStorage.setItem("theme", theme);
          sessionStorage.setItem("__e2e_seeded", "1");
        }
      } catch {
        /* storage blocked */
      }
    },
    [opts.locale ?? "", opts.theme ?? ""] as const
  );
  const page = await ctx.newPage();
  return { ctx, page, session };
}

/** Collects uncaught page errors so a test can assert there were none. */
export function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

export async function expectNoCrash(page: Page) {
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Something went wrong|کچھ غلط ہو گیا/)).toHaveCount(0);
}
