/**
 * The one HTTP client for the Acadivo API.
 *  - base URL from NEXT_PUBLIC_API_URL (default http://localhost:5000/api/v1); a relative
 *    "/api/v1" works when the website and the API are served from one address
 *  - attaches the in-memory bearer access token (see tokens.ts — nothing is stored on disk)
 *  - credentials: "include" so the API's HttpOnly refresh cookie (`acadivo_rt`, Path=/api/v1/auth)
 *    is set at sign-in and sent to /auth/refresh and /auth/logout; the API's CORS allows
 *    credentials for the web origin only
 *  - every request carries `X-Requested-With: acadivo-web` (the API requires it for a
 *    cookie-based refresh — a CSRF guard, since a plain cross-site form cannot send it)
 *  - on 401 refreshes once (single flight in this tab, Web Lock across tabs so two tabs never
 *    present the same rotating refresh token) and retries; 401 AUTH_TOKEN_REVOKED signs out
 *  - unwraps { success, data, meta } and throws ApiError with field details
 */
import { tokenStore } from "./tokens";
import type { ApiEnvelope, ApiResult, PageMeta, Tokens } from "./types";
import { documentLocale, knownErrorMessage } from "./errors";

/** The request never got an answer: say so in the reader's language (the API cannot). */
const offlineMessage = (code: "NETWORK_ERROR" | "REQUEST_TIMEOUT") => knownErrorMessage(code, null, documentLocale()) || "Could not reach Acadivo.";

export const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api/v1").replace(/\/+$/, "");

/**
 * Origin of the API (used for Socket.io). With a relative base ("/api/v1" — the website and the
 * API share one address) it is the page's own origin, so the realtime connection goes to the
 * same host the page came from, whatever domain that is.
 */
export function apiOrigin(base: string = API_BASE_URL): string {
  try {
    return new URL(base).origin;
  } catch {
    if (base.startsWith("/") && !base.startsWith("//") && typeof window !== "undefined" && window.location?.origin) return window.location.origin;
    return "http://localhost:5000";
  }
}

const DEFAULT_TIMEOUT_MS = 30_000;
const REFRESH_TIMEOUT_MS = 20_000;

/** Header the API requires on cookie-based refresh (CSRF guard). */
export const WEB_CLIENT_HEADER = { "X-Requested-With": "acadivo-web" } as const;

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

  /**
   * Field -> first message, for showing errors beside form inputs. Only validation errors
   * (400/422) carry per-field messages; other errors' details are data (a conflicting id, an
   * opening time…) and must not hide the main message behind "field errors".
   */
  get fieldErrors(): Record<string, string> {
    if (this.status !== 400 && this.status !== 422) return {};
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

/** Why a session ended without the user pressing "Sign out". */
export type SessionEndReason = "expired" | "revoked";
type Listener = (reason: SessionEndReason) => void;
const sessionExpiredListeners = new Set<Listener>();

/** Called when the session can no longer be used (refresh refused, or token revoked) — the app signs out. */
export function onSessionExpired(fn: Listener): () => void {
  sessionExpiredListeners.add(fn);
  return () => sessionExpiredListeners.delete(fn);
}

function endSession(reason: SessionEndReason) {
  tokenStore.clear();
  sessionExpiredListeners.forEach((fn) => fn(reason));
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

/** ok: new access token in memory · invalid: no usable session · network: could not reach the API. */
export type RefreshResult = "ok" | "invalid" | "network";

let refreshPromise: Promise<RefreshResult> | null = null;

/**
 * Serialise refreshes across tabs. The API rotates the refresh token on every use and treats a
 * second use of an old one as theft (whole session revoked) — two tabs refreshing at once with
 * the same cookie would sign the user out. Inside the lock the browser already holds the newest
 * cookie from the previous tab's refresh.
 */
function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (locks && typeof locks.request === "function") return locks.request("acadivo-auth-refresh", fn) as Promise<T>;
  return fn();
}

async function doRefresh(): Promise<RefreshResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "application/json", ...WEB_CLIENT_HEADER },
      body: "{}",
      signal: controller.signal,
    });
    if (res.status >= 500 || res.status === 429 || res.status === 408) return "network";
    if (!res.ok) return "invalid";
    const json = (await res.json()) as ApiEnvelope<{ tokens?: Partial<Tokens>; accessToken?: string }>;
    const access = json.data?.tokens?.accessToken ?? json.data?.accessToken;
    if (!access) return "invalid";
    tokenStore.setAccess(access);
    return "ok";
  } catch {
    return "network";
  } finally {
    clearTimeout(timer);
  }
}

/** Get a new access token from the HttpOnly refresh cookie (single flight per tab). */
export function refreshSession(): Promise<RefreshResult> {
  if (!refreshPromise) {
    refreshPromise = withRefreshLock(doRefresh).finally(() => {
      setTimeout(() => {
        refreshPromise = null;
      }, 0);
    });
  }
  return refreshPromise;
}

/** Boolean form of refreshSession (socket hand-over, older callers). */
export async function refreshTokens(): Promise<boolean> {
  return (await refreshSession()) === "ok";
}

async function rawRequest(method: Method, path: string, opts: RequestOptions): Promise<Response> {
  // The API writes error messages in this language (error codes never change).
  const headers: Record<string, string> = { Accept: "application/json", "Accept-Language": documentLocale(), ...WEB_CLIENT_HEADER, ...(opts.headers ?? {}) };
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
    return await fetch(buildUrl(path, opts.query), { method, headers, body, signal: controller.signal, credentials: "include" });
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    throw new ApiError(
      (err as Error)?.name === "AbortError" ? offlineMessage("REQUEST_TIMEOUT") : offlineMessage("NETWORK_ERROR"),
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
  const code = json?.error?.code || (res.status === 401 ? "UNAUTHORIZED" : res.status === 403 ? "FORBIDDEN" : "ERROR");
  const details = json?.error?.details ?? json?.errors;
  // Codes the apps explain themselves (expired checkout, rate limits, wait times…) get a short
  // sentence in the reader's language; everything else keeps the API's message.
  const message = knownErrorMessage(code, details, documentLocale()) || json?.message || res.statusText || "Request failed";
  return new ApiError(message, res.status, code, details);
}

async function errorCodeOf(res: Response): Promise<string | undefined> {
  try {
    const json = (await res.clone().json()) as ApiEnvelope<unknown>;
    return json?.error?.code;
  } catch {
    return undefined;
  }
}

/**
 * Send, and on 401: sign out if the token was revoked; otherwise refresh once and retry.
 * A refresh that fails for network reasons keeps the session (slow / dropped mobile internet
 * must not sign people out) and surfaces as a network error.
 */
async function send(method: Method, path: string, opts: RequestOptions): Promise<Response> {
  const res = await rawRequest(method, path, opts);
  if (res.status !== 401 || opts.skipAuthRefresh) return res;
  if (!tokenStore.getAccess() && !tokenStore.hasSessionHint()) return res;
  if ((await errorCodeOf(res)) === "AUTH_TOKEN_REVOKED") {
    endSession("revoked");
    return res;
  }
  const outcome = await refreshSession();
  if (outcome === "ok") return rawRequest(method, path, opts);
  if (outcome === "invalid") {
    endSession("expired");
    return res;
  }
  throw new ApiError(offlineMessage("NETWORK_ERROR"), 0, "NETWORK_ERROR");
}

export async function request<T>(method: Method, path: string, opts: RequestOptions = {}): Promise<ApiResult<T>> {
  const res = await send(method, path, opts);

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
  const res = await send("GET", path, { query, timeoutMs: 120_000 });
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
export async function uploadFile(
  file: File,
  kind: "image" | "document" = "document",
  /** `logo` stores a world-readable image (school logo on PDFs and the app header); staff only. */
  opts: { purpose?: "logo" } = {}
): Promise<{ url: string; name: string }> {
  const fd = new FormData();
  fd.append("file", file);
  const { data } = await request<Record<string, unknown>>("POST", kind === "image" ? "/upload/image" : "/upload/document", {
    body: fd,
    timeoutMs: 120_000,
    ...(opts.purpose ? { query: { purpose: opts.purpose } } : {}),
  });
  const d = (data ?? {}) as Record<string, unknown>;
  const url = String(d.url ?? d.secureUrl ?? d.secure_url ?? d.location ?? d.path ?? "");
  return { url, name: file.name };
}
