// O35: on a holiday or the weekly day off the teacher's and the student's home say
// "No school today: <name>" and do not list today's periods as if they ran.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider } from "@/components/ui/toaster";
import { clearApiCache } from "@/lib/api/hooks";
import { todayISODate } from "@/lib/utils";
import { ok, routeFetch } from "@/test/fetchRouter";

const auth = vi.hoisted(() => ({ role: "TEACHER" }));
vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => ({ user: { id: "u1", role: auth.role, firstName: "Ayesha", lastName: "Khan" } }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import TeacherHome from "@/app/(app)/teacher/page";
import StudentHome from "@/app/(app)/student/page";

const period = { id: "p1", classId: "c1", sectionId: "s1", className: "Class 5", sectionName: "A", subjectName: "Mathematics", subject: { name: "Mathematics" }, startTime: "08:00", endTime: "08:40", periodNumber: 1 };
const dash = (schoolDay: unknown) => ({ today: { classes: [period] }, classes: [], schoolDay });
const holiday = () => ({ date: todayISODate(), dayOfWeek: 5, isSchoolDay: false, holidayName: "New Year", nextSchoolDay: "2027-01-04" });
const wrap = (ui: React.ReactNode) =>
  render(
    <I18nProvider initialLocale="en">
      <ToastProvider>{ui}</ToastProvider>
    </I18nProvider>
  );

beforeEach(() => clearApiCache());
afterEach(() => void vi.unstubAllGlobals());

describe("home on a day without school (O35)", () => {
  it("teacher: 'No school today: New Year', no period listed", async () => {
    auth.role = "TEACHER";
    routeFetch({ "GET /teacher/dashboard": () => ok(dash(holiday())) });
    wrap(<TeacherHome />);
    const note = await screen.findByTestId("no-school-today");
    expect(note.textContent).toContain("No school today: New Year");
    expect(screen.queryByText("Mathematics")).toBeNull();
  });

  it("teacher: an ordinary day still lists the periods", async () => {
    auth.role = "TEACHER";
    routeFetch({ "GET /teacher/dashboard": () => ok(dash({ ...holiday(), isSchoolDay: true, holidayName: null })) });
    wrap(<TeacherHome />);
    expect((await screen.findAllByText(/Mathematics/)).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("no-school-today")).toBeNull();
  });

  it("student: the weekly day off says 'No school today', no period listed", async () => {
    auth.role = "STUDENT";
    routeFetch({ "GET /student/dashboard": () => ok(dash({ ...holiday(), holidayName: null })) });
    wrap(<StudentHome />);
    const note = await screen.findByTestId("no-school-today");
    expect(note.textContent).toContain("No school today");
    expect(screen.queryByText("Mathematics")).toBeNull();
  });
});

import ParentHome from "@/app/(app)/parent/page";
import { ChildProvider } from "@/components/learner/ChildContext";

describe("parent home: a child who graduated (V19)", () => {
  it("says 'Graduated' and shows no attendance, homework or timetable for that child", async () => {
    auth.role = "PARENT";
    const kid = { id: "k1", firstName: "Hamza", lastName: "Khan", leftSchool: "GRADUATED", status: "GRADUATED", class: { id: "c1", name: "Class 10" }, section: { id: "s1", name: "A" }, stats: { homework: { pending: 2, overdue: 1 }, fees: { outstanding: 0 }, attendance: { total: 0 } } };
    const { calls } = routeFetch({
      "GET /parent/dashboard": () => ok({ children: [kid], totals: { children: 1, feesOutstanding: 0 }, reports: [], announcements: [], unread: { messages: 0 } }),
      "GET /parent/children": () => ok([kid]),
    });
    wrap(
      <ChildProvider>
        <ParentHome />
      </ChildProvider>
    );
    const card = await screen.findByTestId("child-graduated");
    expect(card.textContent).toContain("Graduated");
    expect(screen.queryByTestId("child-card")).toBeNull();
    expect(screen.queryByTestId("today-attendance")).toBeNull();
    expect(screen.queryByText("Timetable")).toBeNull();
    expect(screen.queryByText("Homework")).toBeNull();
    expect(calls.some((c) => c.path.includes("/homework"))).toBe(false);
  });
});
