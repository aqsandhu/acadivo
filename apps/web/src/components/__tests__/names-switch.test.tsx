/**
 * Class and subject names follow the language at once: switching the language must never leave
 * a label that was built earlier (inside a memo) in the old language.
 */
import { useMemo, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider, useI18n } from "@/lib/i18n/I18nProvider";
import { ClassSectionPicker, shortClassLabel, type ClassSel } from "@/components/feature/ClassSectionPicker";
import { DataTable } from "@/components/ui/data-table";
import { classLabel } from "@/lib/api/normalize";
import { useClasses } from "@/lib/hooks/school";

vi.mock("next/navigation", () => ({ usePathname: () => "/teacher/attendance", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => ({ user: { id: "t1", role: "TEACHER" } }) }));

const ASSIGNMENTS = [
  { classId: "c1", class: { id: "c1", name: "Nursery" }, section: { id: "s1", name: "Blue" }, sectionId: "s1", subject: { id: "m", name: "Mathematics" } },
  { classId: "c1", class: { id: "c1", name: "Nursery" }, section: { id: "s1", name: "Blue" }, sectionId: "s1", subject: { id: "u", name: "Urdu" } },
  { classId: "c2", class: { id: "c2", name: "Grade 10" }, section: { id: "s2", name: "B" }, sectionId: "s2", subject: { id: "p", name: "Physics" } },
];
vi.mock("@/lib/api/hooks", () => ({
  useApi: () => ({ data: { assignments: ASSIGNMENTS }, loading: false, initialLoading: false, error: undefined, mutate: vi.fn() }),
}));

function Switch() {
  const { toggleLocale } = useI18n();
  return <button onClick={toggleLocale}>switch</button>;
}

function Picker() {
  const [sel, setSel] = useState<ClassSel>({ classId: "c1", sectionId: "s1", subjectId: "" });
  return <ClassSectionPicker value={sel} onChange={setSel} withSubject />;
}

/** A table whose rows are prepared in a memo, the way most list pages do it. */
function Table() {
  const { locale } = useI18n();
  const { classes, classOptions } = useClasses();
  const rows = useMemo(
    () => classes.flatMap((c) => c.sections.map((s) => ({ id: s.id, full: classLabel({ class: { name: c.name }, section: { name: s.name } }), short: shortClassLabel(c.name, s.name, locale) }))),
    [classes, locale]
  );
  return (
    <>
      <p data-testid="options">{classOptions.map((o) => o.label).join("|")}</p>
      <DataTable rows={rows} rowKey={(r) => r.id} columns={[{ key: "full", header: "Class", cell: (r) => r.full }]} />
    </>
  );
}

describe("switching the language", () => {
  it("the class picker shows class, section and subject names in the new language, and back", () => {
    const { container } = render(
      <I18nProvider>
        <Switch />
        <Picker />
      </I18nProvider>
    );
    expect(container.textContent).toContain("Nursery-Blue");
    expect(container.textContent).toContain("Mathematics");

    act(() => void fireEvent.click(screen.getByText("switch")));
    expect(container.textContent).toContain("نرسری – نیلا");
    expect(container.textContent).toContain("ریاضی");
    expect(container.textContent).not.toContain("Nursery");
    expect(container.textContent).not.toContain("Mathematics");

    act(() => void fireEvent.click(screen.getByText("switch")));
    expect(container.textContent).toContain("Nursery-Blue");
    expect(container.textContent).not.toContain("نرسری");
  });

  it("a table built in a memo and the shared class options change too; Grade 10 reads کلاس 10", () => {
    const { container } = render(
      <I18nProvider>
        <Switch />
        <Table />
      </I18nProvider>
    );
    expect(screen.getByTestId("options").textContent).toBe("Grade 10|Nursery");
    expect(container.textContent).toContain("Grade 10 – B");

    act(() => void fireEvent.click(screen.getByText("switch")));
    expect(screen.getByTestId("options").textContent).toBe("کلاس 10|نرسری");
    expect(container.textContent).toContain("کلاس 10 – B");
    expect(container.textContent).toContain("نرسری – نیلا");
    expect(container.textContent).not.toContain("Grade");
  });
});
