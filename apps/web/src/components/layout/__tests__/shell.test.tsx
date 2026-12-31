/** The shell pieces a person touches: folding side-menu groups, the phone menu sheet, "Find a page". */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

const auth = {
  user: { id: "u1", role: "PRINCIPAL", firstName: "Farah", lastName: "Naqvi", uniqueId: "PRN-X-1", tenant: { id: "t1", name: "Iqbal School" } } as Record<string, unknown>,
  logout: vi.fn(),
};
vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => auth }));
const nav = { pathname: "/principal", push: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, replace: vi.fn() }),
  usePathname: () => nav.pathname,
}));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "light", setTheme: vi.fn() }) }));

import { Sidebar } from "../Sidebar";
import { MenuSheet } from "../MenuSheet";
import { QuickSearch } from "../QuickSearch";
import { rememberPage } from "../shell-state";

const badges = { notifications: 3, messages: 2 };

beforeEach(() => {
  localStorage.clear();
  nav.pathname = "/principal";
  nav.push.mockClear();
  auth.user = { ...auth.user, role: "PRINCIPAL" };
  window.history.replaceState(null, "");
});

describe("side menu", () => {
  it("keeps the everyday groups open and folds the rest; opening one is remembered", () => {
    render(<Sidebar badges={badges} onSearch={() => undefined} />);
    const menu = screen.getByRole("navigation", { name: "Menu" });
    expect(within(menu).getByRole("link", { name: /Fees/ })).toBeVisible();
    const academics = within(menu).getByRole("button", { name: /Academics/ });
    expect(academics).toHaveAttribute("aria-expanded", "false");
    expect(within(menu).queryByRole("link", { name: "Timetable" })).toBeNull();
    fireEvent.click(academics);
    expect(academics).toHaveAttribute("aria-expanded", "true");
    expect(within(menu).getByRole("link", { name: "Timetable" })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("acadivo.nav.groups") ?? "{}")).toEqual({ "nav.groupAcademics": true });
  });

  it("opens the group of the page you are on and marks the page", () => {
    nav.pathname = "/principal/exams";
    render(<Sidebar badges={badges} onSearch={() => undefined} />);
    expect(screen.getByRole("button", { name: /Academics/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Exams" })).toHaveAttribute("aria-current", "page");
  });

  it("does not fold a short menu, shows unread counts and opens the search", () => {
    auth.user = { ...auth.user, role: "TEACHER" };
    nav.pathname = "/teacher";
    const onSearch = vi.fn();
    render(<Sidebar badges={badges} onSearch={onSearch} />);
    const menu = screen.getByRole("navigation", { name: "Menu" });
    expect(within(menu).queryAllByRole("button")).toHaveLength(0);
    expect(within(menu).getByRole("link", { name: /Messages/ })).toHaveTextContent("2");
    fireEvent.click(screen.getByRole("button", { name: /Find a page/ }));
    expect(onSearch).toHaveBeenCalled();
  });

  it("survives junk in storage", () => {
    localStorage.setItem("acadivo.nav.groups", "{not json");
    render(<Sidebar badges={badges} onSearch={() => undefined} />);
    expect(screen.getByRole("button", { name: /Academics/ })).toHaveAttribute("aria-expanded", "false");
  });
});

describe("phone menu sheet", () => {
  it("gives a super admin a direct way to two-step verification; school roles find it in the profile", () => {
    auth.user = { ...auth.user, role: "SUPER_ADMIN" };
    const { unmount } = render(<MenuSheet open onOpenChange={() => undefined} badges={badges} />);
    expect(screen.getByRole("link", { name: "Two-step verification" })).toHaveAttribute("href", "/profile#two-step");
    unmount();
    auth.user = { ...auth.user, role: "PRINCIPAL" };
    render(<MenuSheet open onOpenChange={() => undefined} badges={badges} />);
    expect(screen.queryByRole("link", { name: "Two-step verification" })).toBeNull();
  });

  it("shows every page as a tile under its group, with profile, language, look and log out", () => {
    render(<MenuSheet open onOpenChange={() => undefined} badges={badges} />);
    const sheet = screen.getByRole("dialog", { name: "Menu" });
    expect(within(sheet).getByRole("link", { name: "Timetable" })).toHaveAttribute("href", "/principal/timetable");
    expect(within(sheet).getByRole("heading", { name: "Academics" })).toBeInTheDocument();
    expect(within(sheet).getByRole("link", { name: /Notifications/ })).toHaveTextContent("3");
    expect(within(sheet).getByRole("link", { name: /My profile/ })).toHaveAttribute("href", "/profile");
    expect(within(sheet).getByRole("radio", { name: "اردو" })).toBeInTheDocument();
    expect(within(sheet).getByRole("radio", { name: "Dark" })).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Log out" }));
    expect(auth.logout).toHaveBeenCalled();
  });

  it("closes on Escape and on the phone's back gesture", () => {
    const onOpenChange = vi.fn();
    render(<MenuSheet open onOpenChange={onOpenChange} badges={badges} />);
    expect((window.history.state as Record<string, unknown>).acadivoMenu).toBe(true);
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    onOpenChange.mockClear();
    const back = vi.spyOn(window.history, "back").mockImplementation(() => window.dispatchEvent(new PopStateEvent("popstate")));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    back.mockRestore();
  });

  it("filters the tiles as you type", () => {
    render(<MenuSheet open onOpenChange={() => undefined} badges={badges} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Find a page" }), { target: { value: "nateeja" } });
    const found = screen.getByRole("navigation", { name: "Pages found" });
    expect(within(found).getByRole("link", { name: "Exams" })).toBeInTheDocument();
    expect(within(found).queryByRole("link", { name: "Fees" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Find a page" }), { target: { value: "qqqq" } });
    expect(screen.getByText(/Nothing found/)).toBeInTheDocument();
  });
});

describe("find a page dialog", () => {
  it("starts with recent and everyday pages, then finds by plain words and opens with Enter", () => {
    rememberPage("u1", "/principal/exams");
    const onOpenChange = vi.fn();
    render(<QuickSearch open onOpenChange={onOpenChange} badges={badges} />);
    expect(within(screen.getByRole("group", { name: "Opened recently" })).getByRole("option", { name: /Exams/ })).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Used every day" })).getAllByRole("option").length).toBeGreaterThan(1);
    const box = screen.getByRole("combobox", { name: "Find a page" });
    fireEvent.change(box, { target: { value: "who has not paid" } });
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("Fees");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(nav.push).toHaveBeenCalledWith("/principal/fees");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("moves with the arrow keys and wraps around", () => {
    render(<QuickSearch open onOpenChange={() => undefined} badges={badges} />);
    const box = screen.getByRole("combobox", { name: "Find a page" });
    fireEvent.change(box, { target: { value: "teacher" } });
    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThan(1);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "ArrowUp" });
    const again = screen.getAllByRole("option");
    expect(again[again.length - 1]).toHaveAttribute("aria-selected", "true");
  });

  it("Enter opens what was named, not a job or page that only resembles it", () => {
    auth.user = { ...auth.user, role: "TEACHER" };
    for (const [typed, page] of [["marks", "/teacher/marks"], ["log out", "/profile"], ["give homework", "/teacher/homework?new=1"], ["attendance", "/teacher/attendance"]] as const) {
      nav.push.mockClear();
      const { unmount } = render(<QuickSearch open onOpenChange={() => undefined} badges={badges} />);
      const box = screen.getByRole("combobox", { name: "Find a page" });
      fireEvent.change(box, { target: { value: typed } });
      fireEvent.keyDown(box, { key: "Enter" });
      expect(nav.push, typed).toHaveBeenCalledWith(page);
      unmount();
    }
    auth.user = { ...auth.user, role: "ADMIN" };
    render(<QuickSearch open onOpenChange={() => undefined} badges={badges} />);
    const box = screen.getByRole("combobox", { name: "Find a page" });
    fireEvent.change(box, { target: { value: "collect fee" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(nav.push).toHaveBeenCalledWith("/admin/fees?tab=collect");
  });

  it("says so when nothing fits", () => {
    render(<QuickSearch open onOpenChange={() => undefined} badges={badges} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Find a page" }), { target: { value: "zzzz" } });
    expect(screen.getByText("Nothing found for “zzzz”")).toBeInTheDocument();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });
});
