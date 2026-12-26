import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";

const router = { push: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { useUnsavedGuard } from "../useUnsavedGuard";

function Page({ when, onSave, onSwitch }: { when: boolean; onSave?: () => Promise<boolean>; onSwitch?: () => void }) {
  const g = useUnsavedGuard({ when, onSave });
  return (
    <>
      <a href="/teacher">Home</a>
      <a href="https://example.org/x">Outside</a>
      <button onClick={() => g.guard(() => onSwitch?.())}>Other class</button>
      {g.dialog}
    </>
  );
}
const wrap = (p: Parameters<typeof Page>[0]) => render(<I18nProvider initialLocale="en"><Page {...p} /></I18nProvider>);

beforeEach(() => {
  router.push.mockReset();
  router.replace.mockReset();
  window.history.replaceState(null, "", "/teacher/attendance");
});

describe("useUnsavedGuard", () => {
  it("does nothing while there is no unsaved work", () => {
    const onSwitch = vi.fn();
    wrap({ when: false, onSwitch });
    const click = fireEvent.click(screen.getByText("Home"));
    expect(click).toBe(true); // not prevented
    expect(screen.queryByTestId("unsaved-guard")).toBeNull();
    fireEvent.click(screen.getByText("Other class"));
    expect(onSwitch).toHaveBeenCalled();
  });

  it("asks before an in-app link is followed; Save stores the work and then goes there", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    wrap({ when: true, onSave });
    const notPrevented = fireEvent.click(screen.getByText("Home"));
    expect(notPrevented).toBe(false);
    expect(await screen.findByTestId("unsaved-guard")).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("unsaved-save"));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/teacher"));
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("stays on the page when saving fails, and when the user chooses to stay", async () => {
    const onSave = vi.fn().mockResolvedValue(false);
    wrap({ when: true, onSave });
    fireEvent.click(screen.getByText("Home"));
    fireEvent.click(await screen.findByTestId("unsaved-save"));
    await waitFor(() => expect(screen.queryByTestId("unsaved-guard")).toBeNull());
    expect(router.replace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Home"));
    fireEvent.click(await screen.findByTestId("unsaved-stay"));
    await waitFor(() => expect(screen.queryByTestId("unsaved-guard")).toBeNull());
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("leaves without saving only when asked to", async () => {
    const onSave = vi.fn();
    wrap({ when: true, onSave });
    fireEvent.click(screen.getByText("Home"));
    fireEvent.click(await screen.findByTestId("unsaved-leave"));
    expect(router.replace).toHaveBeenCalledWith("/teacher");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("leaves outside links to the browser's own question", () => {
    wrap({ when: true });
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
    ev.preventDefault = vi.fn();
    // jsdom would try to navigate: stop it after our capture listener has had its say.
    const stop = (e: Event) => e.stopImmediatePropagation();
    screen.getByText("Outside").addEventListener("click", stop);
    screen.getByText("Outside").dispatchEvent(ev);
    expect(ev.preventDefault).not.toHaveBeenCalled();
    expect(screen.queryByTestId("unsaved-guard")).toBeNull();
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
  });

  it("catches the back button with one extra history step", async () => {
    wrap({ when: true });
    expect((window.history.state as Record<string, unknown>).acadivoUnsaved).toBe(true);
    // "Back" takes our step away: the state is the page's own again.
    act(() => {
      window.history.replaceState(null, "");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(await screen.findByTestId("unsaved-guard")).toBeTruthy();
    // No save handler was given: only stay / leave.
    expect(screen.queryByTestId("unsaved-save")).toBeNull();
    fireEvent.click(screen.getByTestId("unsaved-stay"));
    expect((window.history.state as Record<string, unknown>).acadivoUnsaved).toBe(true);
  });

  it("asks before an in-page switch (another class)", async () => {
    const onSwitch = vi.fn();
    wrap({ when: true, onSwitch });
    fireEvent.click(screen.getByText("Other class"));
    expect(onSwitch).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByTestId("unsaved-leave"));
    expect(onSwitch).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });
});
