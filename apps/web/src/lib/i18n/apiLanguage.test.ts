import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api/client";
import { tokenStore } from "@/lib/api/tokens";
import { notifKindLabel } from "@/lib/realtime/NotificationsProvider";
import { messages } from "@/lib/i18n/messages";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("the API hears the app's language", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    tokenStore.clear();
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    document.documentElement.lang = "en";
  });

  it("sends Accept-Language matching the UI language, and shows the API's Urdu message as sent", async () => {
    document.documentElement.lang = "ur";
    fetchMock.mockResolvedValueOnce(json(404, { success: false, message: "ہوم ورک موجود نہیں۔", error: { code: "HOMEWORK_NOT_FOUND" } }));
    await expect(api.get("/homework/x")).rejects.toMatchObject({ message: "ہوم ورک موجود نہیں۔", code: "HOMEWORK_NOT_FOUND" });
    expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toMatchObject({ "Accept-Language": "ur" });

    document.documentElement.lang = "en";
    fetchMock.mockResolvedValueOnce(json(200, { success: true, data: [] }));
    await api.get("/homework");
    expect((fetchMock.mock.calls[1][1] as RequestInit).headers).toMatchObject({ "Accept-Language": "en" });
  });
});

describe("notification labels", () => {
  it("labels notices by what they are, with English and Urdu text for each", () => {
    expect(notifKindLabel({ type: "ANNOUNCEMENT", data: { kind: "alumni", event: "mentorship_request" } })).toBe("MENTORSHIP");
    expect(notifKindLabel({ type: "ANNOUNCEMENT", data: { kind: "alumni", event: "post" } })).toBe("ALUMNI");
    expect(notifKindLabel({ type: "ANNOUNCEMENT", data: { kind: "library-loan" } })).toBe("LIBRARY");
    expect(notifKindLabel({ type: "FEE_DUE", data: { kind: "canteen-order" } })).toBe("CANTEEN");
    expect(notifKindLabel({ type: "TIMETABLE_CHANGE", data: { kind: "live_class" } })).toBe("LIVE_CLASS");
    expect(notifKindLabel({ type: "HOMEWORK", data: { kind: "homework" } })).toBe("HOMEWORK");
    const labels = (messages as unknown as { enums: { notificationType: Record<string, [string, string]> } }).enums.notificationType;
    for (const k of ["MENTORSHIP", "ALUMNI", "LIBRARY", "CANTEEN", "LIVE_CLASS", "PTM", "TRANSPORT"]) {
      expect(labels[k][0]).toBeTruthy();
      expect(labels[k][1]).toMatch(/[\u0600-\u06FF]/);
    }
  });
});
