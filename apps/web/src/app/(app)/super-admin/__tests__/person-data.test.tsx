import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";

let data: Record<string, unknown> | null = null;
vi.mock("@/lib/api/hooks", () => ({ useApi: () => ({ data, initialLoading: false, loading: false, error: null }) }));

import { PersonData } from "../users/PersonData";

const show = (d: Record<string, unknown> | null, locale: "en" | "ur" = "en") => {
  data = d;
  const onOpen = vi.fn();
  const r = render(
    <I18nProvider initialLocale={locale}>
      <PersonData id="p1" onOpenPerson={onOpen} />
    </I18nProvider>
  );
  return { ...r, onOpen };
};

describe("super admin: a person's school record (plan 13: everyone's data is accessible)", () => {
  it("student: attendance, latest result, fees and parents; a parent opens with one tap", () => {
    const { onOpen } = show({
      user: { role: "STUDENT" },
      student: {
        class: { name: "Class 5" },
        section: { name: "A" },
        parents: [{ id: "par1", name: "Khalid Iqbal", relation: "FATHER", isPrimary: true, phone: "0300" }],
        attendance: { summary: { present: 18, absent: 2, late: 0, leave: 0, excused: 0, total: 20, percentage: 90 }, days: [{ date: "2026-12-01", status: "PRESENT" }] },
        results: [{ id: "r1", term: "FIRST", academicYear: "2026-2027", obtainedMarks: 451, totalMarks: 600, percentage: 75.2, grade: "B", rank: 3, status: "PASS", isPublished: false }],
        fees: { totals: { billed: 9000, paid: 4500, balance: 4500, overdue: 4500 }, nextDue: null, records: [{ id: "f1", name: "Monthly fee", period: "2026-12", dueDate: "2026-12-10", finalAmount: 4500, paidAmount: 0, balance: 4500, status: "UNPAID", isOverdue: true }] },
      },
    });
    expect(screen.getByTestId("record-attendance").textContent).toContain("18 of 20 days present");
    expect(screen.getByTestId("record-result").textContent).toMatch(/75\.2%.*Grade B/);
    expect(screen.getByTestId("record-fees").textContent).toMatch(/Still to pay.*4,500.*is late/);
    expect(screen.getByText(/Not shown to the family yet/)).toBeTruthy();
    expect(screen.getByText("Overdue")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Khalid Iqbal" }));
    expect(onOpen).toHaveBeenCalledWith("par1");
  });

  it("a new student with nothing yet says so plainly instead of showing zeros", () => {
    show({ user: { role: "STUDENT" }, student: { parents: [], attendance: { summary: { total: 0 }, days: [] }, results: [], fees: { totals: {}, records: [] } } });
    const text = screen.getByTestId("person-data").textContent ?? "";
    for (const line of ["Not marked yet this month", "No result yet", "No fee bills yet", "No parent is linked to this student."]) expect(text).toContain(line);
  });

  it("teacher, parent and office records; Urdu has its own words", () => {
    show({ user: { role: "TEACHER" }, teacher: { classTeacherOf: null, assignments: [], activity: { logins: 4, reportRequestsPending: 2 } } });
    expect(screen.getByText("No class or subject given yet.")).toBeTruthy();
    expect(screen.getByText("Reports waiting").previousElementSibling?.textContent).toBe("2");
    show({ user: { role: "PARENT" }, parent: { children: [], totals: { balance: 0, overdue: 0 } } });
    expect(screen.getByText("No child is linked to this parent.")).toBeTruthy();
    show({ user: { role: "ADMIN" }, staff: { school: { students: 30, teachers: 6, parents: 26, classes: 3 }, activity: { logins: 1, actions: 0, recent: [] } } }, "ur");
    expect(screen.getByText("ابھی تک کچھ شامل یا تبدیل نہیں کیا۔")).toBeTruthy();
    show({ user: { role: "SUPER_ADMIN" } });
    expect(screen.getByText(/Acadivo team account/)).toBeTruthy();
    show(null);
    expect(screen.getByRole("alert").textContent).toBe("The school record could not be loaded.");
  });
});
