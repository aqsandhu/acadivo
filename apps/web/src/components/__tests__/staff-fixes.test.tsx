/** Fixes from the "after" reviews on the staff side: add-student Next, the phone back button and dialogs. */
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider } from "@/components/ui/toaster";
import { clearApiCache } from "@/lib/api/hooks";
import { ok, routeFetch } from "@/test/fetchRouter";

const auth = { user: { id: "a1", role: "ADMIN", firstName: "Ayesha", lastName: "Office", uniqueId: "ADM-X-1", permissions: [] } as Record<string, unknown> };
vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => auth, useAuthOptional: () => auth }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/admin/students",
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

import { RadixModal } from "@/components/ui/dialog-impl";
import { AdminPeople } from "@/components/feature/admin/People";

const wrap = (ui: React.ReactElement) =>
  render(
    <I18nProvider initialLocale="en">
      <ToastProvider>{ui}</ToastProvider>
    </I18nProvider>
  );

/** jsdom walks the history a moment later, like a browser. */
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 30)));
const back = async () => {
  window.history.back();
  await settle();
};

beforeEach(() => {
  clearApiCache();
  window.history.replaceState(null, "", "/admin/students");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("add student (two steps)", () => {
  it("Next shows the parent step clean: the same click must not also press Save", async () => {
    window.history.replaceState(null, "", "/admin/students?add=1");
    routeFetch({
      "GET /school-admin/students": ok([], { page: 1, limit: 25, total: 0, totalPages: 1 }),
      "GET /school-admin/classes": ok([{ id: "c5", name: "Class 5", sections: [{ id: "s5b", name: "B" }] }]),
    });
    wrap(<AdminPeople kind="STUDENT" />);
    const next = await screen.findByRole("button", { name: /next/i });
    await waitFor(() => expect(screen.getByRole("option", { name: "Class 5" })).toBeInTheDocument());
    const dialog = screen.getByRole("dialog");
    const [cls, sec] = Array.from(dialog.querySelectorAll("select"));
    fireEvent.change(cls, { target: { value: "c5" } });
    fireEvent.change(sec, { target: { value: "s5b" } });
    fireEvent.change(dialog.querySelector<HTMLInputElement>('[data-step="1"] input')!, { target: { value: "Zara" } });
    fireEvent.click(next);
    // Step 2 is showing, with a real Save button, and nothing has been complained about yet.
    const save = await screen.findByRole("button", { name: /^save$/i });
    expect(save).toHaveAttribute("type", "submit");
    expect(save).not.toBe(next);
    expect(dialog.querySelector('[data-step="2"]')).not.toHaveAttribute("hidden");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(dialog.querySelector('[aria-invalid="true"]')).toBeNull();
  });
});

function Sheet({ title, children, onClosed }: { title: string; children?: React.ReactNode; onClosed?: () => void }) {
  const [open, setOpen] = useState(true);
  return (
    <RadixModal
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) onClosed?.();
      }}
      title={title}
    >
      <input aria-label={`${title} box`} />
      {children}
    </RadixModal>
  );
}

describe("dialogs and the phone's back button", () => {
  it("Back closes the open dialog and stays on the page", async () => {
    const closed = vi.fn();
    const before = window.history.length;
    wrap(<Sheet title="Answer" onClosed={closed} />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(window.history.length).toBe(before + 1);
    await back();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.pathname).toBe("/admin/students");
  });

  it("closing by hand takes the dialog's step out of the history again", async () => {
    wrap(<Sheet title="Answer" />);
    expect((window.history.state as Record<string, unknown>).acadivoDialog).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect((window.history.state as Record<string, unknown> | null)?.acadivoDialog).toBeUndefined();
  });

  it("closing by hand does not look like a 'back' to the router (it would drop a page that is still loading)", async () => {
    // Stands in for the framework's router: a plain popstate listener added before the dialog opened.
    const router = vi.fn();
    window.addEventListener("popstate", router);
    try {
      wrap(<Sheet title="Answer" />);
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await settle();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(router).not.toHaveBeenCalled();
      // The person's own Back is still the router's business.
      window.history.pushState(null, "", "/admin/teachers");
      await back();
      expect(router).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("popstate", router);
    }
  });

  it("with a dialog on top of a dialog, Back closes only the top one", async () => {
    function Nested() {
      const [ask, setAsk] = useState(false);
      return (
        <Sheet title="Form">
          <button onClick={() => setAsk(true)}>Delete</button>
          {ask && <Sheet title="Sure?" />}
        </Sheet>
      );
    }
    wrap(<Nested />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getAllByRole("dialog", { hidden: true })).toHaveLength(2);
    await back();
    expect(screen.getAllByRole("dialog", { hidden: true })).toHaveLength(1);
    expect(screen.getByRole("dialog")).toHaveTextContent("Form");
    await back();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a dialog removed by its page (after Save) leaves no dead Back step, and its successor reuses the step", async () => {
    const { rerender } = wrap(<Sheet key="a" title="Form" />);
    const withForm = window.history.length;
    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <Sheet key="b" title="Saved" />
        </ToastProvider>
      </I18nProvider>
    );
    await settle();
    expect(screen.getByRole("dialog")).toHaveTextContent("Saved");
    expect(window.history.length).toBe(withForm);
    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <p>page</p>
        </ToastProvider>
      </I18nProvider>
    );
    await settle();
    expect((window.history.state as Record<string, unknown> | null)?.acadivoDialog).toBeUndefined();
  });

  it("a dialog that opens while the form's step is still being removed stays open (login IDs after adding a student)", async () => {
    const page = (node: React.ReactNode) => (
      <I18nProvider initialLocale="en">
        <ToastProvider>{node}</ToastProvider>
      </I18nProvider>
    );
    const { rerender } = wrap(<Sheet key="a" title="Form" />);
    rerender(page(<p>page</p>));
    // The tidying step back has been asked for, but its popstate has not arrived.
    const realBack = window.history.back.bind(window.history);
    const asked = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    await settle();
    expect(asked).toHaveBeenCalledTimes(1);
    asked.mockRestore();
    rerender(page(<Sheet key="b" title="Login IDs created" />));
    realBack();
    await settle();
    expect(screen.getByRole("dialog")).toHaveTextContent("Login IDs created");
    // And the user's own Back still closes it.
    await back();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

function Opener() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Give homework
      </button>
      <RadixModal open={open} onOpenChange={setOpen} title="New homework">
        <input aria-label="Title box" />
      </RadixModal>
    </>
  );
}

describe("dialogs and the keyboard", () => {
  it("closing a dialog puts the focus back on the button that opened it", async () => {
    wrap(<Opener />);
    const opener = screen.getByRole("button", { name: "Give homework" });
    opener.focus();
    fireEvent.click(opener);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await back();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });
});
