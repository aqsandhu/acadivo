import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider } from "@/components/ui/toaster";
import { clearApiCache } from "@/lib/api/hooks";
import { E } from "@/lib/api/endpoints";
import { todayISODate } from "@/lib/utils";
import { fail, ok, routeFetch } from "@/test/fetchRouter";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/admin/settings",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => ({ user: { id: "a1", role: "ADMIN", firstName: "Saima", lastName: "Rehman" } }) }));

import { checkHoliday, HolidaysPanel, readHolidays } from "../SchoolHolidays";
import { TodayAttendanceBody } from "../SchoolToday";

const wrap = (ui: React.ReactElement, locale: "en" | "ur" = "en") =>
  render(
    <I18nProvider initialLocale={locale}>
      <ToastProvider>{ui}</ToastProvider>
    </I18nProvider>
  );

const today = todayISODate();
const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const eid = { id: "h1", name: "Eid-ul-Fitr", startDate: plus(10), endDate: plus(12), days: 3 };
const pakDay = { id: "h2", name: "Pakistan Day", startDate: plus(30), endDate: plus(30), days: 1 };
const old = { id: "h0", name: "Iqbal Day", startDate: plus(-40), endDate: plus(-40), days: 1 };

beforeEach(() => clearApiCache());
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("holiday helpers", () => {
  it("builds API paths that match the server routes", () => {
    expect(E.schoolAdmin.holidays).toBe("/school-admin/holidays");
    expect(E.schoolAdmin.holiday("a/b")).toBe("/school-admin/holidays/a%2Fb");
  });

  it("reads rows earliest first and drops unusable ones", () => {
    expect(readHolidays([pakDay, { id: "x", name: "", startDate: plus(1) }, { id: "y", name: "Bad", startDate: "soon" }, { ...eid, days: undefined, endDate: `${eid.endDate}T00:00:00.000Z` }]).map((h) => [h.name, h.days])).toEqual([
      ["Eid-ul-Fitr", 3],
      ["Pakistan Day", 1],
    ]);
    expect(readHolidays(undefined)).toEqual([]);
  });

  it("names the first thing missing in the form", () => {
    expect(checkHoliday({ name: " ", startDate: "", endDate: "" })?.field).toBe("name");
    expect(checkHoliday({ name: "Eid", startDate: "", endDate: "" })?.field).toBe("startDate");
    expect(checkHoliday({ name: "Eid", startDate: "2027-03-10", endDate: "2027-03-09" })).toEqual({ field: "endDate", key: "school.settings.holidayToBeforeFrom" });
    expect(checkHoliday({ name: "Eid", startDate: "2027-03-10", endDate: "" })).toBeNull();
    expect(checkHoliday({ name: "Eid", startDate: "2027-03-10", endDate: "2027-03-12" })).toBeNull();
  });
});

describe("Holidays card in school settings", () => {
  it("empty: says so and offers the first step", async () => {
    routeFetch({ "GET /school-admin/holidays": ok([]) });
    wrap(<HolidaysPanel />);
    expect(await screen.findByText("No holidays added yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /add holiday/i })).toBeInTheDocument();
  });

  it("lists upcoming holidays with their length and keeps past ones folded away", async () => {
    routeFetch({ "GET /school-admin/holidays": ok([pakDay, old, eid]) });
    wrap(<HolidaysPanel />);
    const list = await screen.findByRole("list", { name: "Coming up" });
    expect(within(list).getAllByTestId("holiday-row").map((r) => within(r).getByText(/Eid|Pakistan/).textContent)).toEqual(["Eid-ul-Fitr", "Pakistan Day"]);
    expect(within(list).getByText(/3 days/)).toBeInTheDocument();
    expect(screen.getByText("Past holidays (1)")).toBeInTheDocument();
  });

  it("adds a one-day holiday: the last day follows the first, a quick chip fills the name", async () => {
    const { calls } = routeFetch({
      "GET /school-admin/holidays": ok([]),
      "POST /school-admin/holidays": (req) => ok({ id: "n1", ...(req.body as object), days: 1 }),
    });
    wrap(<HolidaysPanel />);
    fireEvent.click(await screen.findByTestId("holiday-add"));
    const dialog = await screen.findByRole("dialog");
    // Nothing typed yet: the form points at the missing field and nothing is sent.
    fireEvent.click(screen.getByTestId("holiday-save"));
    expect(await within(dialog).findByText("Write the holiday's name.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Pakistan Day" }));
    expect(within(dialog).getByLabelText("Holiday name")).toHaveValue("Pakistan Day");
    fireEvent.change(within(dialog).getByLabelText("First day"), { target: { value: plus(30) } });
    expect(within(dialog).getByLabelText("Last day")).toHaveValue(plus(30));
    fireEvent.click(screen.getByTestId("holiday-save"));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ name: "Pakistan Day", startDate: plus(30), endDate: plus(30) });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.filter((c) => c.method === "GET" && c.path === "/school-admin/holidays").length).toBeGreaterThan(1); // list reloaded
  });

  it("changes a holiday and shows the API's own words when the dates overlap another", async () => {
    const { calls } = routeFetch({
      "GET /school-admin/holidays": ok([eid, pakDay]),
      "PUT /school-admin/holidays/h1": fail(409, "HOLIDAY_OVERLAP", 'These dates overlap the holiday "Pakistan Day" (23 Mar 2027)'),
    });
    wrap(<HolidaysPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Eid-ul-Fitr" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Holiday name")).toHaveValue("Eid-ul-Fitr");
    expect(within(dialog).getByLabelText("First day")).toHaveValue(eid.startDate);
    fireEvent.change(within(dialog).getByLabelText("Last day"), { target: { value: plus(30) } });
    fireEvent.click(screen.getByTestId("holiday-save"));
    expect(await within(dialog).findByText(/overlap the holiday "Pakistan Day"/)).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PUT")!.body).toEqual({ name: "Eid-ul-Fitr", startDate: eid.startDate, endDate: plus(30) });
    expect(screen.getByRole("dialog")).toBeInTheDocument(); // stays open so the dates can be fixed
  });

  it("deletes only after a confirm that names the holiday", async () => {
    const { calls } = routeFetch({ "GET /school-admin/holidays": ok([eid]), "DELETE /school-admin/holidays/h1": ok({ deleted: true }) });
    wrap(<HolidaysPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove Eid-ul-Fitr" }));
    expect(await screen.findByText("Remove this holiday?")).toBeInTheDocument();
    expect(screen.getByText(/Eid-ul-Fitr \(.+\) will count as ordinary school days again/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByTestId("confirm-accept"));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === "/school-admin/holidays/h1")).toBe(true));
  });

  it("Urdu: title, empty state and buttons are in Urdu", async () => {
    routeFetch({ "GET /school-admin/holidays": ok([]) });
    wrap(<HolidaysPanel />, "ur");
    expect(await screen.findByText("ابھی کوئی چھٹی شامل نہیں")).toBeInTheDocument();
    expect(screen.getByText("چھٹیاں")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("holiday-add"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("چھٹی کا نام")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "عید الفطر" })).toBeInTheDocument();
  });
});

describe("staff home follows the API's rule (working days and holidays)", () => {
  const base = {
    "GET /school-admin/classes": ok([{ id: "c1", name: "Class 5", grade: "5", sections: [{ id: "s1", name: "A" }] }]),
    "GET /school-admin/reports/attendance": ok({ bySection: [], overall: {} }),
    // Every weekday is a working day here: only the API's holiday can make today a rest day.
    "GET /school-admin/settings": ok({ school_days: { value: "SUN,MON,TUE,WED,THU,FRI,SAT" } }),
  };
  const dash = (schoolDay: object) => ok({ counts: {}, schoolDay: { date: today, dayOfWeek: 3, workingDays: [], nextSchoolDay: plus(3), ...schoolDay } });

  it("on a holiday it names the holiday and does not ask for attendance", async () => {
    routeFetch({ ...base, "GET /school-admin/dashboard": dash({ isSchoolDay: false, holidayName: "Eid-ul-Fitr" }) });
    wrap(<TodayAttendanceBody />);
    expect(await screen.findByText("Today is a holiday (Eid-ul-Fitr), so there is no attendance.")).toBeInTheDocument();
    expect(screen.queryByText("Not marked")).not.toBeInTheDocument();
  });

  it("in Urdu too", async () => {
    routeFetch({ ...base, "GET /school-admin/dashboard": dash({ isSchoolDay: false, holidayName: "عید الفطر" }) });
    wrap(<TodayAttendanceBody />, "ur");
    expect(await screen.findByText("آج عید الفطر کی چھٹی ہے، اس لیے حاضری نہیں۔")).toBeInTheDocument();
  });

  it("on an ordinary day it still asks; a payload from another day is ignored", async () => {
    routeFetch({ ...base, "GET /school-admin/dashboard": dash({ isSchoolDay: false, holidayName: "Eid-ul-Fitr", date: plus(-1) }) });
    wrap(<TodayAttendanceBody />);
    expect(await screen.findByText("No class has marked attendance yet today.")).toBeInTheDocument();
    expect(screen.getByText("Not marked")).toBeInTheDocument();
  });
});
