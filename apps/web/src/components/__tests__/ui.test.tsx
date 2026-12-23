import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider, translate } from "@/lib/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api/client";

const wrap = (ui: React.ReactElement, locale: "en" | "ur" = "en") => render(<I18nProvider initialLocale={locale}>{ui}</I18nProvider>);

describe("translate", () => {
  it("fills placeholders in both languages", () => {
    expect(translate("en", "common.page", { page: 2, pages: 5 })).toBe("Page 2 of 5");
    expect(translate("ur", "common.page", { page: 2, pages: 5 })).toBe("صفحہ 2 از 5");
  });
});

describe("Button", () => {
  it("is disabled and busy while loading", () => {
    const onClick = vi.fn();
    wrap(
      <Button loading onClick={onClick}>
        Save
      </Button>
    );
    const btn = screen.getByRole("button", { name: /save/i });
    expect(btn).toBeDisabled();
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("Field", () => {
  it("links the label, hint and error to the input", () => {
    wrap(
      <Field label="Email" error="Bad email">
        <Input />
      </Field>
    );
    const input = screen.getByLabelText("Email");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByRole("alert")).toHaveTextContent("Bad email");
  });

  it("hides the error once the user edits the field and shows it again on the next submit", () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    wrap(
      <form onSubmit={onSubmit}>
        <Field label="Email" error="Bad email">
          <Input />
        </Field>
        <button type="submit">Send</button>
      </form>
    );
    const input = screen.getByLabelText("Email");
    fireEvent.change(input, { target: { value: "a@b.pk" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(input).not.toHaveAttribute("aria-invalid");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Bad email");
  });
});

describe("DataTable", () => {
  const columns = [
    { key: "name", header: "Name", primary: true, cell: (r: { name: string }) => r.name },
    { key: "cls", header: "Class", cell: () => "5-A" },
  ];

  it("renders rows", () => {
    wrap(<DataTable rows={[{ name: "Ayesha" }, { name: "Bilal" }]} rowKey={(r) => r.name} columns={columns} />);
    expect(screen.getAllByText("Ayesha").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Bilal").length).toBeGreaterThan(0);
  });

  it("shows the empty state in Urdu", () => {
    wrap(<DataTable rows={[]} rowKey={(r: { name: string }) => r.name} columns={columns} />, "ur");
    expect(screen.getByText("ابھی کوئی معلومات نہیں")).toBeInTheDocument();
  });

  it("shows the error with a retry button", () => {
    const retry = vi.fn();
    wrap(<DataTable rows={undefined} error={new ApiError("Server down", 500)} onRetry={retry} rowKey={(r: { name: string }) => r.name} columns={columns} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Server down");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalled();
  });
});
