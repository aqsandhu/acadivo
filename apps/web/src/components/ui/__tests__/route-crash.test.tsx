import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";

vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => ({ user: { role: "PARENT" } }) }));

import { isStaleBuild, RouteCrash } from "@/components/ui/route-crash";

const show = (error: Error, reset = vi.fn(), locale: "en" | "ur" = "en") => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  render(
    <I18nProvider initialLocale={locale}>
      <RouteCrash error={error} reset={reset} />
    </I18nProvider>
  );
  return reset;
};

describe("the page shown when a screen breaks", () => {
  it("uses plain words, never the program's own error text", () => {
    show(new TypeError("Cannot read properties of undefined (reading 'map')"));
    expect(screen.getByRole("alert")).toHaveTextContent("This page could not be shown");
    expect(screen.queryByText(/Cannot read properties/)).toBeNull();
  });

  it("offers a second try and the way home", () => {
    const reset = show(new Error("boom"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "Go to my dashboard" })).toHaveAttribute("href", "/parent");
  });

  it("asks for a reload when the site was updated under an open tab", () => {
    const stale = Object.assign(new Error("Failed to load chunk /_next/static/chunks/a.js"), { name: "ChunkLoadError" });
    expect(isStaleBuild(stale)).toBe(true);
    expect(isStaleBuild(new Error("Loading chunk 12 failed."))).toBe(true);
    expect(isStaleBuild(new Error("boom"))).toBe(false);
    show(stale);
    expect(screen.getByRole("alert")).toHaveTextContent("Acadivo has been updated");
    expect(screen.getByRole("button", { name: "Reload the page" })).toBeInTheDocument();
  });

  it("speaks Urdu on an Urdu screen", () => {
    show(new Error("boom"), vi.fn(), "ur");
    expect(screen.getByRole("alert")).toHaveTextContent("یہ صفحہ نہیں دکھایا جا سکا");
  });
});
