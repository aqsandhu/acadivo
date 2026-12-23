/** Tiny fetch stub for component tests: route "METHOD /path" (path after /api/v1, no query) to a response. */
import { vi } from "vitest";
import { API_BASE_URL } from "@/lib/api/client";

export type Reply =
  | { status?: number; body: unknown }
  | ((req: { method: string; path: string; query: URLSearchParams; body: unknown }) => {
      status?: number;
      body: unknown;
    });

export function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export const ok = (data: unknown, meta?: unknown) => ({
  status: 200,
  body: { success: true, data, ...(meta ? { meta } : {}) },
});
export const fail = (status: number, code: string, message = "Error", details?: unknown) => ({
  status,
  body: { success: false, message, error: { code, details } },
});

export function routeFetch(routes: Record<string, Reply>) {
  const calls: Array<{ method: string; path: string; query: URLSearchParams; body: unknown }> = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(new URL(API_BASE_URL).pathname, "");
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const req = { method, path, query: url.searchParams, body };
    calls.push(req);
    const r = routes[`${method} ${path}`];
    if (!r)
      return json(404, {
        success: false,
        message: `No route ${method} ${path}`,
        error: { code: "NOT_FOUND" },
      });
    const out = typeof r === "function" ? r(req) : r;
    return json(out.status ?? 200, out.body);
  });
  vi.stubGlobal("fetch", fn);
  return { fn, calls };
}
