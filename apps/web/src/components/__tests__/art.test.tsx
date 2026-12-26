import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { SchoolSky, phaseForHour } from "@/components/art/SchoolSky";
import { EmptyState, ErrorState } from "@/components/ui/states";

let path = "/parent/fees";
vi.mock("next/navigation", () => ({ usePathname: () => path }));

describe("SchoolSky", () => {
  it("follows the local hour", () => {
    expect([4, 5, 7, 8, 15, 16, 18, 19, 23].map(phaseForHour)).toEqual(["night", "dawn", "dawn", "day", "day", "dusk", "dusk", "night", "night"]);
  });

  it("is decorative and draws the fixed phase", () => {
    render(<SchoolSky phase="night" />);
    const sky = screen.getByTestId("school-sky");
    expect(sky).toHaveAttribute("aria-hidden", "true");
    expect(sky).toHaveAttribute("data-phase", "night");
    expect(sky.querySelectorAll("*").length).toBeLessThan(420);
  });
});

describe("EmptyState", () => {
  const wrap = (ui: React.ReactNode) => render(<I18nProvider initialLocale="en">{ui}</I18nProvider>);

  it("takes the colour of the page's area and still shows title, text and action", () => {
    path = "/parent/fees";
    wrap(<EmptyState title="No fees yet" description="They will appear here." action={<button>Add</button>} />);
    const box = screen.getByTestId("empty-state");
    expect(box.querySelector("[aria-hidden]")).toHaveClass("text-area-marigold");
    expect(screen.getByText("No fees yet")).toBeInTheDocument();
    expect(screen.getByText("They will appear here.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument();
  });

  it("keeps a caller's own icon and accepts an area", () => {
    wrap(<EmptyState area="teal" icon={<svg data-testid="own-icon" />} />);
    expect(screen.getByTestId("own-icon")).toBeInTheDocument();
    expect(screen.getByTestId("empty-state").querySelector("[aria-hidden]")).toHaveClass("text-area-teal");
  });

  it("ErrorState still alerts and offers a retry", () => {
    const onRetry = vi.fn();
    wrap(<ErrorState error={new Error("Boom")} onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Boom");
    screen.getByRole("button", { name: /try again/i }).click();
    expect(onRetry).toHaveBeenCalled();
  });
});
