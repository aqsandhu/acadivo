/** Office faults of 1 January: warnings before saving, the open card, wrong parent link, passwords on a site without SMS, sections. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider } from "@/components/ui/toaster";
import { clearApiCache } from "@/lib/api/hooks";
import { ok, routeFetch } from "@/test/fetchRouter";

const auth = { user: { id: "a1", role: "ADMIN", firstName: "Ayesha", lastName: "Office", uniqueId: "ADM-X-1", permissions: [], smsAvailable: true } as Record<string, unknown> };
vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => auth, useAuthOptional: () => auth }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/admin/teachers",
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

import { AdminPeople, PendingPasswords } from "@/components/feature/admin/People";
import { PeopleImport } from "@/components/feature/admin/PeopleImportExport";
import { fileHref } from "@/components/ui/file-picker";
import ClassesPage from "@/app/(app)/admin/classes/page";

const wrap = (ui: React.ReactElement, locale: "en" | "ur" = "en") =>
  render(
    <I18nProvider initialLocale={locale}>
      <ToastProvider>{ui}</ToastProvider>
    </I18nProvider>
  );
const meta = { page: 1, limit: 25, total: 1, totalPages: 1 };
const classes = ok([{ id: "c5", name: "Class 5", capacity: 30, studentCount: 30, sections: [{ id: "s5a", name: "A", capacity: 30, roomNumber: "12", studentCount: 30 }] }]);

beforeEach(() => {
  clearApiCache();
  auth.user.smsAvailable = true;
  window.history.replaceState(null, "", "/admin/teachers");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a teacher who may already be here (O6), on a site without SMS (L3 / M8)", () => {
  it("asks first; 'Save anyway' saves and shows the temporary password, with no word about an SMS code", async () => {
    auth.user.smsAvailable = false;
    window.history.replaceState(null, "", "/admin/teachers?add=1");
    const created = vi.fn(() => ok({ id: "t9", uniqueId: "TCH-X-0009", firstName: "Hina", lastName: "", temporaryPassword: "Kmpqrs2345" }));
    routeFetch({
      "GET /school-admin/teachers": ok([], { ...meta, total: 0 }),
      "GET /school-admin/classes": classes,
      "POST /school-admin/people-check": ok({ warnings: [{ code: "SAME_PHONE", person: { id: "t1", uniqueId: "TCH-X-0001", fullName: "Hina Shah", isActive: true } }] }),
      "POST /school-admin/teachers": created,
    });
    wrap(<AdminPeople kind="TEACHER" />);
    const form = await screen.findByRole("dialog");
    expect(form.textContent).toContain("you get a temporary password to hand over");
    expect(form.textContent).not.toMatch(/SMS code|welcome SMS/i);
    const inputs = form.querySelectorAll("input");
    fireEvent.change(inputs[0]!, { target: { value: "Hina" } });
    fireEvent.change(form.querySelector('input[type="tel"]')!, { target: { value: "03001234567" } });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    const list = await screen.findByTestId("people-check");
    expect(list.textContent).toBe("Hina Shah (TCH-X-0001) already has this mobile number. Is this the same teacher?");
    expect(created).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save anyway" }));
    // The sheet and the printed slip both carry it.
    await waitFor(() => expect(screen.getAllByText(/Kmpqrs2345/).length).toBeGreaterThanOrEqual(2));
    expect(document.body.textContent).toContain("Give this ID and password to the person");
    expect(document.body.textContent).not.toMatch(/family|code by SMS/);
  });
});

describe("the open card of a person", () => {
  const ali = { id: "u1", uniqueId: "STD-X-0001", firstName: "Ali", lastName: "Raza", fullName: "Ali Raza", isActive: true, student: { class: { name: "Class 5" }, section: { name: "A" } } };
  const father = { id: "p1", uniqueId: "PRT-X-0001", fullName: "Imran Raza", phone: "+923001112233", isPrimary: true };
  const wrong = { id: "p2", uniqueId: "PRT-X-0002", fullName: "Someone Else", phone: "+923004445566", isPrimary: false };
  const openCard = async () => {
    fireEvent.click((await screen.findAllByText("Ali Raza"))[0]!);
    return screen.findByTestId("person-sheet");
  };

  it("says Inactive right after Deactivate, though the person leaves the list, and Active again (O14)", async () => {
    let active = true;
    routeFetch({
      "GET /school-admin/students": () => ok(active ? [{ ...ali, parents: [father] }] : [], meta),
      "GET /school-admin/classes": classes,
      "POST /school-admin/users/u1/deactivate": () => ((active = false), ok({ id: "u1", isActive: false })),
      "POST /school-admin/users/u1/activate": () => ((active = true), ok({ id: "u1", isActive: true })),
    });
    wrap(<AdminPeople kind="STUDENT" />);
    const card = await openCard();
    expect(within(card).getByText("Active")).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: /deactivate/i }));
    fireEvent.click(await screen.findByTestId("confirm-accept"));
    expect(await within(card).findByText("Inactive")).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: /^activate$/i }));
    expect(await within(card).findByText("Active")).toBeInTheDocument();
  });

  it("takes a wrong parent off after asking; with one parent it says to link the right one first (O16)", async () => {
    let parents = [father, wrong];
    const del = vi.fn(() => ((parents = [father]), ok({ ...ali, parents: [father] })));
    routeFetch({
      "GET /school-admin/students": () => ok([{ ...ali, parents }], meta),
      "GET /school-admin/classes": classes,
      "DELETE /school-admin/students/u1/parents/p2": del,
    });
    wrap(<AdminPeople kind="STUDENT" />);
    const card = await openCard();
    fireEvent.click(within(card).getByRole("button", { name: "Remove link — Someone Else" }));
    const accept = await screen.findByTestId("confirm-accept");
    expect(document.body.textContent).toContain("Someone Else will no longer see Ali Raza");
    expect(del).not.toHaveBeenCalled();
    fireEvent.click(accept);
    await waitFor(() => expect(within(card).queryByText("Someone Else")).toBeNull());
    expect(card.textContent).toContain("Link the right one first");
    expect(within(card).queryByRole("button", { name: /remove link/i })).toBeNull();
  });
});

it("people without a password on a site without SMS: the button gives a temporary password (M8)", async () => {
  auth.user.smsAvailable = false;
  routeFetch({
    "GET /school-admin/students": ok([], meta),
    "GET /school-admin/parents": ok([], meta),
    "GET /school-admin/teachers": ok([{ id: "t5", uniqueId: "TCH-X-0005", firstName: "Omar", lastName: "Aziz", passwordSetupRequired: true }], meta),
    "POST /school-admin/users/t5/reset-password": ok({ uniqueId: "TCH-X-0005", temporaryPassword: "Bcdfgh6789" }),
  });
  wrap(<PendingPasswords onShowAll={() => undefined} />, "ur");
  fireEvent.click(await screen.findByRole("button", { name: "عارضی پاس ورڈ دیں" }));
  await waitFor(() => expect(screen.getAllByText(/Bcdfgh6789/).length).toBeGreaterThan(0));
});

it("import on a site without SMS shows each password and offers the list", async () => {
  routeFetch({
    "POST /import/students": ok({ totalRows: 1, imported: 1, failed: 0, errors: [], created: [{ row: 2, name: "Ali", uniqueId: "STD-X-0007", temporaryPassword: "Aaaaaa2222", parentId: "PRT-X-0007", parentPassword: "Bbbbbb3333" }] }),
  });
  wrap(<PeopleImport entity="students" />);
  fireEvent.click(screen.getByTestId("import-students"));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(dialog.querySelector('input[type="file"]')!, { target: { files: [new File(["x"], "a.csv", { type: "text/csv" })] } });
  fireEvent.click(within(dialog).getByRole("button", { name: /import file/i }));
  const result = await screen.findByTestId("import-result");
  expect(result.textContent).toContain("Aaaaaa2222");
  expect(result.textContent).toContain("Bbbbbb3333");
  expect(within(result).getByRole("button", { name: /download the login list/i })).toBeInTheDocument();
});

describe("classes page", () => {
  it("shows room and seats of a section and lets the office change them (O5); the grade may stay empty (O4)", async () => {
    const { calls } = routeFetch({ "GET /school-admin/classes": classes, "PATCH /school-admin/sections/s5a": ok({ id: "s5a" }), "POST /school-admin/classes": ok({ id: "c9" }) });
    wrap(<ClassesPage />);
    const card = await screen.findByTestId("class-card");
    expect(card.textContent).toContain("30 of 30 students · Room 12 · Full");
    fireEvent.keyDown(within(card).getByRole("button", { name: /Class 5 – A$/ }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit section" }));
    const dialog = await screen.findByRole("dialog");
    const [name, room, capacity] = Array.from(dialog.querySelectorAll("input"));
    expect([name!.value, room!.value, capacity!.value]).toEqual(["A", "12", "30"]);
    fireEvent.change(room!, { target: { value: "" } });
    fireEvent.change(capacity!, { target: { value: "35" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /^save$/i }));
    const sent = (method: string) => calls.find((c) => c.method === method)?.body;
    await waitFor(() => expect(sent("PATCH")).toEqual({ name: "A", roomNumber: "", capacity: 35 }));
    // A new class with the grade left empty: no made-up grade is sent, the server takes the class's name.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Add class" }));
    const add = await screen.findByRole("dialog");
    fireEvent.change(add.querySelectorAll("input")[0]!, { target: { value: "Nursery" } });
    fireEvent.click(within(add).getByRole("button", { name: /^save$/i }));
    await waitFor(() => expect(sent("POST")).toMatchObject({ name: "Nursery", sections: ["A"] }));
    expect(sent("POST")).not.toHaveProperty("grade");
  });
});

describe("an attachment keeps its own name (C6)", () => {
  it("our own files ask for it, other links are left alone", () => {
    const own = "https://school.pk/uploads/acadivo/t1/documents/17_ab.pdf?exp=1&sig=x";
    expect(fileHref({ url: own, name: "dummy-sheet.pdf" })).toBe(`${own}&name=dummy-sheet.pdf`);
    expect(fileHref({ url: own, name: "file" })).toBe(own);
    expect(fileHref({ url: "https://example.com/a.pdf", name: "b.pdf" })).toBe("https://example.com/a.pdf");
  });
});
