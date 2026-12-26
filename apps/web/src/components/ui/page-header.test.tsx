import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PageHeader } from "./page-header";
import { DataTable } from "./data-table";
import { I18nProvider } from "@/lib/i18n/I18nProvider";

vi.mock("next/navigation", () => ({ usePathname: () => "/admin/fees" }));

describe("PageHeader facts", () => {
  it("shows the facts that have a value and leaves empty ones out", () => {
    render(<PageHeader title="Students" description="All students" facts={["31 students", false, "", "3 classes"]} />);
    const line = screen.getByTestId("page-facts");
    expect(line.textContent).toBe("31 students3 classes");
    expect(line.querySelectorAll("span[aria-hidden]")).toHaveLength(1); // one dot between two facts
    expect(screen.getByText("All students")).toBeTruthy(); // the description stays (hidden on phones only)
  });

  it("has no facts line without facts, and takes the colour of the page's area", () => {
    const { container } = render(<PageHeader title="Fees" icon={<i />} />);
    expect(screen.queryByTestId("page-facts")).toBeNull();
    expect(container.querySelector(".bg-area-marigold")).toBeTruthy();
  });
});

describe("DataTable phone row", () => {
  it("one-tap buttons do not open the row, and a desktop-only column stays out of the phone row", () => {
    const open = vi.fn();
    const call = vi.fn();
    const { container } = render(
      <I18nProvider>
        <DataTable
          rows={[{ name: "Ayesha" }]}
          rowKey={(r) => r.name}
          onRowClick={open}
          lead={() => <i data-testid="lead" />}
          quick={() => <button onClick={call}>Call</button>}
          columns={[
            { key: "name", header: "Name", cell: (r) => r.name },
            { key: "extra", header: "Extra", desktopOnly: true, cell: () => "only-wide" },
          ]}
        />
      </I18nProvider>
    );
    const row = container.querySelector("ul li")!;
    expect(row.textContent).not.toContain("only-wide");
    expect(row.querySelector("[data-testid=lead]")).toBeTruthy();
    fireEvent.click(row.querySelector("button")!);
    expect(call).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(row);
    expect(open).toHaveBeenCalledTimes(1);
  });
});
