import { describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider, toastOverDialog, useToast } from "../toaster";

function Fire() {
  const toast = useToast();
  return <button onClick={() => toast.success("Payment recorded")}>fire</button>;
}
const draw = (extra?: React.ReactNode) =>
  render(
    <I18nProvider>
      <ToastProvider>
        <Fire />
        {extra}
      </ToastProvider>
    </I18nProvider>
  );

describe("toast placement", () => {
  it("stays at the bottom on a plain page", () => {
    draw();
    act(() => screen.getByText("fire").click());
    expect(toastOverDialog()).toBe(false);
    expect(screen.getByText("Payment recorded").closest("[data-toast-place]")).toHaveAttribute("data-toast-place", "bottom");
  });

  it("goes to the top while a dialog is open, so it never covers the dialog's main button", () => {
    draw(
      <div role="dialog" data-state="open">
        <button>Record payment</button>
      </div>
    );
    act(() => screen.getByText("fire").click());
    expect(toastOverDialog()).toBe(true);
    const box = screen.getByText("Payment recorded").closest("[data-toast-place]")!;
    expect(box).toHaveAttribute("data-toast-place", "top");
    expect(box.className).not.toContain("bottom-4");
  });

  it("ignores a dialog that is closing", () => {
    draw(<div role="dialog" data-state="closed" />);
    expect(toastOverDialog()).toBe(false);
  });
});
