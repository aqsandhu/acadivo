import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_BASE_URL, ApiError, api, buildUrl, extractFieldErrors, onSessionExpired } from "./client";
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
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("unwraps { success, data, meta } and sends the bearer token", async () => {
    tokenStore.setTokens("access-1", "refresh-1");
    fetchMock.mockResolvedValueOnce(json(200, { success: true, message: "ok", data: [{ id: 1 }], meta: { page: 1, limit: 20, total: 1, totalPages: 1 } }));
    const res = await api.get<Array<{ id: number }>>("/homework", { page: 1 });
    expect(res.data).toEqual([{ id: 1 }]);
    expect(res.meta?.total).toBe(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${API_BASE_URL}/homework?page=1`);
    expect((init as RequestInit).headers).toMatchObject({ Authorization: "Bearer access-1" });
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

  it("refreshes once on 401 and retries with the new token", async () => {
    tokenStore.setTokens("old", "refresh-1");
    fetchMock
      .mockResolvedValueOnce(json(401, { success: false, message: "Token expired", error: { code: "TOKEN_EXPIRED" } }))
      .mockResolvedValueOnce(json(200, { success: true, data: { tokens: { accessToken: "new", refreshToken: "refresh-2" } } }))
      .mockResolvedValueOnce(json(200, { success: true, data: { ok: true } }));
    const res = await api.get<{ ok: boolean }>("/auth/me");
    expect(res.data.ok).toBe(true);
    expect(fetchMock.mock.calls[1]![0]).toBe(`${API_BASE_URL}/auth/refresh`);
    expect(JSON.parse(String((fetchMock.mock.calls[1]![1] as RequestInit).body))).toEqual({ refreshToken: "refresh-1" });
    expect((fetchMock.mock.calls[2]![1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer new" });
    expect(tokenStore.getRefresh()).toBe("refresh-2");
  });

  it("clears the session and notifies when the refresh fails", async () => {
    tokenStore.setTokens("old", "refresh-1");
    const expired = vi.fn();
    const off = onSessionExpired(expired);
    fetchMock.mockResolvedValueOnce(json(401, { success: false, message: "Unauthorized" })).mockResolvedValueOnce(json(401, { success: false, message: "Invalid refresh token" }));
    await expect(api.get("/teacher/dashboard")).rejects.toMatchObject({ status: 401 });
    expect(expired).toHaveBeenCalledTimes(1);
    expect(tokenStore.getAccess()).toBeNull();
    off();
  });

  it("does not refresh for auth calls that opt out", async () => {
    tokenStore.setTokens("old", "refresh-1");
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
});
