import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { DateField } from "./date-field";
import { Field } from "./field";

describe("DateField", () => {
  it("shows a readable date over a real native date input", () => {
    render(
      <Field label="Due date">
        <DateField value="2026-12-27" onChange={() => undefined} min="2026-01-01" />
      </Field>
    );
    const input = screen.getByLabelText("Due date") as HTMLInputElement;
    expect(input.type).toBe("date");
    expect(input.value).toBe("2026-12-27");
    expect(input.min).toBe("2026-01-01");
    expect(screen.getByTestId("date-field-text")).toHaveTextContent("27 Dec 2026");
    expect(screen.getByTestId("date-field-text")).toHaveAttribute("aria-hidden", "true");
  });

  it("writes the date in Urdu on an Urdu page", () => {
    render(
      <I18nProvider initialLocale="ur">
        <DateField aria-label="تاریخ" value="2026-12-27" onChange={() => undefined} />
      </I18nProvider>
    );
    const text = screen.getByTestId("date-field-text").textContent ?? "";
    expect(text).toContain("دسمبر");
    expect(text).toContain("27");
    expect(text).toContain("2026");
  });

  it("asks for a date when empty and passes ISO values to onChange", () => {
    let seen = "";
    const onChange = vi.fn((e: { target: { value: string } }) => {
      seen = e.target.value;
    });
    render(<DateField aria-label="Date" value="" onChange={onChange} />);
    expect(screen.getByTestId("date-field-text")).toHaveTextContent("Choose a date");
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2027-01-05" } });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(seen).toBe("2027-01-05");
  });

  it("steps aside while the date is typed by hand and comes back on blur", () => {
    render(<DateField aria-label="Date" value="2026-12-27" onChange={() => undefined} />);
    const input = screen.getByLabelText("Date");
    fireEvent.keyDown(input, { key: "1" });
    expect(screen.queryByTestId("date-field-text")).toBeNull();
    fireEvent.blur(input);
    expect(screen.getByTestId("date-field-text")).toBeInTheDocument();
  });

  it("works uncontrolled", () => {
    render(<DateField aria-label="Date" defaultValue="2026-03-01" />);
    expect(screen.getByTestId("date-field-text")).toHaveTextContent("1 Mar 2026");
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-03-02" } });
    expect(screen.getByTestId("date-field-text")).toHaveTextContent("2 Mar 2026");
  });
});
