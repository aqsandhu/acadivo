import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { DataTable, foldOrder, type Column } from "../data-table";

interface Row {
  id: string;
  name: string;
  phone: string;
  cnic: string;
  status: string;
}
const rows: Row[] = [{ id: "1", name: "Ayesha", phone: "0300", cnic: "35202", status: "Active" }];
const columns: Column<Row>[] = [
  { key: "name", header: "Name", cell: (r) => r.name },
  { key: "subject", header: "Subject", cell: () => "Maths" },
  { key: "phone", header: "Phone", cell: (r) => r.phone },
  { key: "cnic", header: "CNIC", cell: (r) => r.cnic },
  { key: "status", header: "Status", cell: (r) => r.status },
  { key: "actions", header: "", cell: () => <button>Edit</button> },
];

/** jsdom has no layout: every column is 200px wide and the box is as wide as the test says. */
function fakeLayout(boxWidth: number) {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(boxWidth);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.querySelectorAll("thead th").length * 200;
  });
}
const draw = () =>
  render(
    <I18nProvider>
      <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} />
    </I18nProvider>
  );

describe("DataTable on a narrow screen", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("folds from the last column backwards and never the name, the status or the buttons", () => {
    expect(foldOrder(columns)).toEqual(["cnic", "phone", "subject"]);
  });

  it("shows every column when there is room", () => {
    fakeLayout(1400);
    draw();
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader")).toHaveLength(6);
    expect(table.querySelector("[data-folded]")).toBeNull();
  });

  it("moves the columns that do not fit under the name, with their heading, and keeps the buttons", () => {
    fakeLayout(850); // room for four of the six columns
    draw();
    const table = screen.getByRole("table");
    const heads = within(table).getAllByRole("columnheader").map((h) => h.textContent);
    expect(heads.slice(0, 3)).toEqual(["Name", "Subject", "Status"]);
    expect(heads).toHaveLength(4);
    const folded = table.querySelector("[data-folded]")!;
    expect(folded.textContent).toContain("Phone");
    expect(folded.textContent).toContain("0300");
    expect(folded.textContent).toContain("CNIC");
    expect(folded.textContent).toContain("35202");
    expect(within(table).getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(table.parentElement!.className).not.toContain("overflow-x-auto");
  });

  it("leaves an empty value out of the folded line", () => {
    fakeLayout(850);
    render(
      <I18nProvider>
        <DataTable columns={columns.map((c) => (c.key === "cnic" ? { ...c, cell: () => <span>—</span> } : c))} rows={rows} rowKey={(r) => r.id} />
      </I18nProvider>
    );
    const folded = screen.getByRole("table").querySelector("[data-folded]")!;
    expect(folded.textContent).toContain("Phone");
    expect(folded.textContent).not.toContain("CNIC");
  });

  it("pins the buttons at the end when even folding is not enough", () => {
    fakeLayout(300);
    draw();
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader")).toHaveLength(3);
    expect(table.parentElement!.className).toContain("overflow-x-auto");
    expect(within(table).getByRole("button", { name: "Edit" }).closest("td")!.className).toContain("sticky");
  });
});
