import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_BASE_URL, ApiError, api, apiOrigin, buildUrl, extractFieldErrors, onSessionExpired } from "./client";
import { tokenStore } from "./tokens";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("buildUrl", () => {
  it("prefixes the API base and skips empty query values", () => {
    expect(buildUrl("/teacher/classes", { page: 1, search: "", classId: undefined, status: null })).toBe(`${API_BASE_URL}/teacher/classes?page=1`);
  });
  it("repeats array values and keeps absolute URLs", () => {
    expect(buildUrl("https://x.test/a?b=1", { ids: ["1", "2"] })).toBe("https://x.test/a?b=1&ids=1&ids=2");
  });
  it("defaults to the local API", () => {
    expect(API_BASE_URL).toBe("http://localhost:5000/api/v1");
  });
});

describe("extractFieldErrors", () => {
  it("reads the API's { field: [messages] } shape", () => {
    expect(extractFieldErrors({ title: ["Too short", "x"], "audience.classIds": ["Required"] })).toEqual({ title: "Too short", "audience.classIds": "Required" });
  });
  it("reads an array of { path, message }", () => {
    expect(extractFieldErrors([{ path: "email", message: "Bad email" }, { field: "phone", msg: "Bad phone" }])).toEqual({ email: "Bad email", phone: "Bad phone" });
  });
  it("is empty for nothing", () => {
    expect(extractFieldErrors(undefined)).toEqual({});
  });
});

describe("request", () => {
  const fetchMock = vi.fn();
  beforeEach(async () => {
    // Let a previous test's single-flight refresh settle.
    await new Promise((r) => setTimeout(r, 5));
    vi.stubGlobal("fetch", fetchMock);
    window.localStorage.clear();
    tokenStore.clear();
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("unwraps { success, data, meta } and sends the bearer token", async () => {
    tokenStore.setAccess("access-1");
    fetchMock.mockResolvedValueOnce(json(200, { success: true, message: "ok", data: [{ id: 1 }], meta: { page: 1, limit: 20, total: 1, totalPages: 1 } }));
    const res = await api.get<Array<{ id: number }>>("/homework", { page: 1 });
    expect(res.data).toEqual([{ id: 1 }]);
    expect(res.meta?.total).toBe(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${API_BASE_URL}/homework?page=1`);
    expect((init as RequestInit).headers).toMatchObject({ Authorization: "Bearer access-1", "X-Requested-With": "acadivo-web" });
    expect((init as RequestInit).credentials).toBe("include");
  });

  it("lifts meta from inside data when the envelope has none", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, data: { items: [], meta: { page: 2, limit: 10, total: 30, totalPages: 3 } } }));
    const res = await api.get("/x");
    expect(res.meta?.page).toBe(2);
  });

  it("sends JSON bodies", async () => {
    fetchMock.mockResolvedValueOnce(json(201, { success: true, data: { id: "a" } }));
    await api.post("/qa/questions", { content: "Why?" });
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ content: "Why?" }));
    expect(init.headers).toMatchObject({ "Content-Type": "application/json" });
  });

  it("throws ApiError with status, code and field errors", async () => {
    fetchMock.mockResolvedValueOnce(json(400, { success: false, message: "Validation failed", error: { code: "VALIDATION_ERROR", details: { title: ["Title is required"] } } }));
    const err = await api.post("/homework", {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const e = err as ApiError;
    expect(e.status).toBe(400);
    expect(e.code).toBe("VALIDATION_ERROR");
    expect(e.message).toBe("Validation failed");
    expect(e.fieldErrors).toEqual({ title: "Title is required" });
  });

  it("does not turn a conflict's details (ids, times) into field errors", async () => {
    fetchMock.mockResolvedValueOnce(
      json(409, { success: false, message: "You already have a pending report request with this teacher", error: { code: "REPORT_ALREADY_REQUESTED", details: { requestId: ["abc"] } } })
    );
    const e = (await api.post("/parent/children/x/report-requests", {}).catch((x: unknown) => x)) as ApiError;
    expect(e.status).toBe(409);
    expect(e.details).toEqual({ requestId: ["abc"] });
    expect(e.fieldErrors).toEqual({});
  });

  it("refreshes once on 401 from the HttpOnly cookie and retries with the new token", async () => {
    tokenStore.setAccess("old");
    fetchMock
      .mockResolvedValueOnce(json(401, { success: false, message: "Token expired", error: { code: "AUTH_TOKEN_EXPIRED" } }))
      .mockResolvedValueOnce(json(200, { success: true, data: { tokens: { accessToken: "new", refreshToken: "ignored" } } }))
      .mockResolvedValueOnce(json(200, { success: true, data: { ok: true } }));
    const res = await api.get<{ ok: boolean }>("/auth/me");
    expect(res.data.ok).toBe(true);
    const [refreshUrl, refreshInit] = fetchMock.mock.calls[1]! as [string, RequestInit];
    expect(refreshUrl).toBe(`${API_BASE_URL}/auth/refresh`);
    // No token in the body: the API reads the cookie, guarded by the custom header.
    expect(JSON.parse(String(refreshInit.body))).toEqual({});
    expect(refreshInit.credentials).toBe("include");
    expect(refreshInit.headers).toMatchObject({ "X-Requested-With": "acadivo-web" });
    expect((fetchMock.mock.calls[2]![1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer new" });
    expect(tokenStore.getAccess()).toBe("new");
  });

  it("never writes a token to web storage", async () => {
    tokenStore.setAccess("old");
    fetchMock
      .mockResolvedValueOnce(json(401, { success: false, message: "Token expired" }))
      .mockResolvedValueOnce(json(200, { success: true, data: { tokens: { accessToken: "new", refreshToken: "r2" } } }))
      .mockResolvedValueOnce(json(200, { success: true, data: {} }));
    await api.get("/x");
    const stored = [window.localStorage, window.sessionStorage].flatMap((st) => Array.from({ length: st.length }, (_, i) => `${st.key(i)}=${st.getItem(st.key(i)!)}`));
    expect(stored.join(" ")).not.toMatch(/new|r2|old/);
  });

  it("clears the session and notifies when the refresh is refused", async () => {
    tokenStore.setAccess("old");
    const expired = vi.fn();
    const off = onSessionExpired(expired);
    fetchMock.mockResolvedValueOnce(json(401, { success: false, message: "Unauthorized" })).mockResolvedValueOnce(json(401, { success: false, message: "Invalid refresh token" }));
    await expect(api.get("/teacher/dashboard")).rejects.toMatchObject({ status: 401 });
    expect(expired).toHaveBeenCalledWith("expired");
    expect(tokenStore.getAccess()).toBeNull();
    off();
  });

  it("signs out at once on 401 AUTH_TOKEN_REVOKED (no refresh attempt)", async () => {
    tokenStore.setAccess("old");
    const expired = vi.fn();
    const off = onSessionExpired(expired);
    fetchMock.mockResolvedValueOnce(json(401, { success: false, message: "Token has been revoked", error: { code: "AUTH_TOKEN_REVOKED" } }));
    await expect(api.get("/teacher/dashboard")).rejects.toMatchObject({ status: 401, code: "AUTH_TOKEN_REVOKED" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(expired).toHaveBeenCalledWith("revoked");
    expect(tokenStore.getAccess()).toBeNull();
    off();
  });

  it("keeps the session when the refresh only failed for network reasons", async () => {
    tokenStore.setAccess("old");
    const expired = vi.fn();
    const off = onSessionExpired(expired);
    fetchMock.mockResolvedValueOnce(json(401, { success: false, message: "Token expired" })).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(api.get("/teacher/dashboard")).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(expired).not.toHaveBeenCalled();
    expect(tokenStore.getAccess()).toBe("old");
    off();
  });

  it("does not try a refresh when nobody is signed in", async () => {
    fetchMock.mockResolvedValueOnce(json(401, { success: false, message: "Authentication required" }));
    await expect(api.get("/auth/me")).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not refresh for auth calls that opt out", async () => {
    tokenStore.setAccess("old");
    fetchMock.mockResolvedValueOnce(json(401, { success: false, message: "Wrong ID or password" }));
    await expect(api.post("/auth/login", {}, { skipAuthRefresh: true })).rejects.toMatchObject({ message: "Wrong ID or password" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("turns network failures into a friendly ApiError", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const e = (await api.get("/x").catch((err: unknown) => err)) as ApiError;
    expect(e.isNetwork).toBe(true);
    expect(e.code).toBe("NETWORK_ERROR");
  });

  it("says 'no connection' in the reader's language (the API cannot answer when it is not reached)", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const en = (await api.get("/x").catch((err: unknown) => err)) as ApiError;
    expect(en.message).toBe("Could not reach Acadivo. Check your internet connection and try again.");
    document.documentElement.lang = "ur";
    try {
      fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      const ur = (await api.get("/x").catch((err: unknown) => err)) as ApiError;
      expect(ur.message).toMatch(/انٹرنیٹ/);
      expect(ur.message).not.toMatch(/[A-Za-z]/);
    } finally {
      document.documentElement.lang = "en";
    }
  });
});

describe("apiOrigin (where Socket.io connects)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("is the origin of an absolute API URL", () => {
    expect(apiOrigin()).toBe("http://localhost:5000");
    expect(apiOrigin("https://api.acadivo.pk/api/v1")).toBe("https://api.acadivo.pk");
    expect(apiOrigin("https://acadivo.pk:8443/api/v1/")).toBe("https://acadivo.pk:8443");
  });

  it("is the page's own origin for a relative API URL (website and API on one address)", () => {
    expect(apiOrigin("/api/v1")).toBe(window.location.origin);
    expect(window.location.origin).toMatch(/^https?:\/\//);
    // anything that is neither absolute nor a rooted path keeps the old fallback
    expect(apiOrigin("//evil.example/api/v1")).toBe("http://localhost:5000");
    expect(apiOrigin("api/v1")).toBe("http://localhost:5000");
  });

  it("NEXT_PUBLIC_API_URL=/api/v1: requests go to the page's own address and the refresh call too", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "/api/v1/");
    vi.resetModules();
    const fresh = await import("./client");
    expect(fresh.API_BASE_URL).toBe("/api/v1");
    expect(fresh.buildUrl("/teacher/classes", { page: 2 })).toBe("/api/v1/teacher/classes?page=2");
    expect(fresh.apiOrigin()).toBe(window.location.origin);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, data: { ok: true } }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await fresh.api.get("/health/live");
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe("/api/v1/health/live");
      expect(init.credentials).toBe("include"); // the refresh cookie travels on the same origin
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
