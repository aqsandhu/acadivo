/**
 * The one HTTP client for the Acadivo API.
 *  - base URL from NEXT_PUBLIC_API_URL (default http://localhost:5000/api/v1)
 *  - attaches the bearer access token
 *  - on 401 refreshes once with the refresh token (single flight) and retries
 *  - unwraps { success, data, meta } and throws ApiError with field details
 */
import { tokenStore } from "./tokens";
import type { ApiEnvelope, ApiResult, PageMeta, Tokens } from "./types";

export const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api/v1").replace(/\/+$/, "");

/** Origin of the API (used for Socket.io). */
export function apiOrigin(): string {
  try {
    return new URL(API_BASE_URL).origin;
  } catch {
    return "http://localhost:5000";
  }
}

const DEFAULT_TIMEOUT_MS = 30_000;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(message: string, status: number, code = "ERROR", details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }

  /** Field -> first message, for showing errors beside form inputs. */
  get fieldErrors(): Record<string, string> {
    return extractFieldErrors(this.details);
  }

  get isNetwork() {
    return this.status === 0;
  }
}

export function extractFieldErrors(details: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!details) return out;
  if (Array.isArray(details)) {
    for (const d of details as Array<Record<string, unknown>>) {
      const key = String(d?.path ?? d?.param ?? d?.field ?? "root");
      const msg = String(d?.msg ?? d?.message ?? "Invalid value");
      if (!out[key]) out[key] = msg;
    }
    return out;
  }
  if (typeof details === "object") {
    for (const [k, v] of Object.entries(details as Record<string, unknown>)) {
      if (Array.isArray(v)) out[k] = String(v[0] ?? "Invalid value");
      else if (typeof v === "string") out[k] = v;
    }
  }
  return out;
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface RequestOptions {
  query?: Record<string, unknown>;
  body?: unknown;
  signal?: AbortSignal;
  /** Do not try a token refresh on 401 (auth endpoints). */
  skipAuthRefresh?: boolean;
  timeoutMs?: number;
  headers?: Record<string, string>;
}

let refreshPromise: Promise<boolean> | null = null;
type Listener = () => void;
const sessionExpiredListeners = new Set<Listener>();

/** Called when the refresh token is no longer valid — the app logs the user out. */
export function onSessionExpired(fn: Listener): () => void {
  sessionExpiredListeners.add(fn);
  return () => sessionExpiredListeners.delete(fn);
}

export function buildUrl(path: string, query?: Record<string, unknown>): string {
  const url = path.startsWith("http") ? path : `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
  if (!query) return url;
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) v.forEach((item) => sp.append(k, String(item)));
    else sp.set(k, String(v));
  }
  const qs = sp.toString();
  return qs ? `${url}${url.includes("?") ? "&" : "?"}${qs}` : url;
}

export async function refreshTokens(): Promise<boolean> {
  const refreshToken = tokenStore.getRefresh();
  if (!refreshToken) return false;
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ refreshToken }),
        });
        if (!res.ok) return false;
        const json = (await res.json()) as ApiEnvelope<{ tokens?: Partial<Tokens>; accessToken?: string; refreshToken?: string }>;
        const t = json.data?.tokens ?? json.data;
        const access = t?.accessToken;
        if (!access) return false;
        tokenStore.setTokens(access, t?.refreshToken ?? refreshToken);
        return true;
      } catch {
        return false;
      } finally {
        setTimeout(() => {
          refreshPromise = null;
        }, 0);
      }
    })();
  }
  return refreshPromise;
}

async function rawRequest(method: Method, path: string, opts: RequestOptions): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json", ...(opts.headers ?? {}) };
  const token = tokenStore.getAccess();
  if (token) headers.Authorization = `Bearer ${token}`;

  let body: BodyInit | undefined;
  if (opts.body instanceof FormData) {
    body = opts.body;
  } else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener("abort", onAbort);
  try {
    return await fetch(buildUrl(path, opts.query), { method, headers, body, signal: controller.signal });
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    throw new ApiError(
      (err as Error)?.name === "AbortError" ? "Request timed out" : "Network error — please check your internet connection",
      0,
      "NETWORK_ERROR"
    );
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}

async function parseError(res: Response): Promise<ApiError> {
  let json: ApiEnvelope<unknown> | null = null;
  try {
    json = (await res.json()) as ApiEnvelope<unknown>;
  } catch {
    /* not JSON */
  }
  const message = json?.message || res.statusText || "Request failed";
  const code = json?.error?.code || (res.status === 401 ? "UNAUTHORIZED" : res.status === 403 ? "FORBIDDEN" : "ERROR");
  const details = json?.error?.details ?? json?.errors;
  return new ApiError(message, res.status, code, details);
}

export async function request<T>(method: Method, path: string, opts: RequestOptions = {}): Promise<ApiResult<T>> {
  let res = await rawRequest(method, path, opts);

  if (res.status === 401 && !opts.skipAuthRefresh && tokenStore.getRefresh()) {
    const ok = await refreshTokens();
    if (ok) {
      res = await rawRequest(method, path, opts);
    } else {
      tokenStore.clear();
      sessionExpiredListeners.forEach((fn) => fn());
    }
  }

  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return { data: undefined as T };

  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    return { data: (await res.blob()) as unknown as T };
  }
  const json = (await res.json()) as ApiEnvelope<T> | T;
  if (json && typeof json === "object" && "success" in (json as object)) {
    const env = json as ApiEnvelope<T>;
    if (env.success === false) throw new ApiError(env.message || "Request failed", res.status, env.error?.code, env.error?.details ?? env.errors);
    let meta = env.meta as PageMeta | undefined;
    const inner = env.data as unknown as { meta?: PageMeta } | undefined;
    if (!meta && inner && typeof inner === "object" && !Array.isArray(inner) && inner.meta && typeof inner.meta === "object" && "totalPages" in inner.meta) meta = inner.meta;
    return { data: env.data as T, meta, message: env.message };
  }
  return { data: json as T };
}

/** Download a binary file (PDF, CSV export) with auth, and save it in the browser. */
export async function downloadFile(path: string, filename: string, query?: Record<string, unknown>): Promise<void> {
  let res = await rawRequest("GET", path, { query, timeoutMs: 120_000 });
  if (res.status === 401 && (await refreshTokens())) res = await rawRequest("GET", path, { query, timeoutMs: 120_000 });
  if (!res.ok) throw await parseError(res);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const api = {
  get: <T>(path: string, query?: Record<string, unknown>, opts?: Omit<RequestOptions, "query">) =>
    request<T>("GET", path, { ...opts, query }),
  post: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>("POST", path, { ...opts, body }),
  put: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>("PUT", path, { ...opts, body }),
  patch: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>("PATCH", path, { ...opts, body }),
  delete: <T>(path: string, opts?: RequestOptions) => request<T>("DELETE", path, opts),
};

/** Upload one file; returns the stored file's URL (field names vary between providers). */
export async function uploadFile(file: File, kind: "image" | "document" = "document"): Promise<{ url: string; name: string }> {
  const fd = new FormData();
  fd.append("file", file);
  const { data } = await request<Record<string, unknown>>("POST", kind === "image" ? "/upload/image" : "/upload/document", {
    body: fd,
    timeoutMs: 120_000,
  });
  const d = (data ?? {}) as Record<string, unknown>;
  const url = String(d.url ?? d.secureUrl ?? d.secure_url ?? d.location ?? d.path ?? "");
  return { url, name: file.name };
}
