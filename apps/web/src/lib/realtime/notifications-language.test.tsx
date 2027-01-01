import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ lang: "en", lists: 0 }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/admin" }));
vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => ({ status: "authenticated", user: { id: "u1", role: "ADMIN" } }), useAuthOptional: () => null }));
vi.mock("@/components/ui/toaster", () => ({ useToast: () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }) }));
vi.mock("./RealtimeProvider", () => ({ SOCKET_EVENTS: {}, useSocketEvent: () => undefined }));
vi.mock("@/lib/api/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/client")>()),
  api: {
    get: vi.fn(async (url: string) => {
      if (String(url).includes("preferences")) return { data: null };
      if (String(url).includes("count")) return { data: { count: 1 } };
      h.lists += 1;
      return { data: [{ id: "n1", title: h.lang === "ur" ? "کیش دراز بند" : "Cash drawer closed", isRead: false }] };
    }),
    put: vi.fn(async (_url: string, body: { language?: string }) => {
      if (body?.language) h.lang = body.language;
      return { data: {} };
    }),
  },
}));

import { I18nProvider, useI18n } from "@/lib/i18n/I18nProvider";
import { NotificationsProvider, useNotifications } from "./NotificationsProvider";

function Bell() {
  const { recent } = useNotifications();
  const { setLocale } = useI18n();
  return (
    <div>
      <button onClick={() => setLocale("ur")}>ur</button>
      {recent.map((n) => (
        <p key={String(n.id)}>{String(n.title)}</p>
      ))}
    </div>
  );
}

describe("the bell follows the language at once", () => {
  beforeEach(() => {
    h.lang = "en";
    window.localStorage.clear();
  });

  it("fetches its list again when the language is switched", async () => {
    render(
      <I18nProvider>
        <NotificationsProvider>
          <Bell />
        </NotificationsProvider>
      </I18nProvider>
    );
    expect(await screen.findByText("Cash drawer closed")).toBeTruthy();
    const before = h.lists;
    act(() => screen.getByText("ur").click());
    await waitFor(() => expect(screen.getByText("کیش دراز بند")).toBeTruthy());
    expect(h.lists).toBeGreaterThan(before);
  });
});
