import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { missingKeys, PlanPill, sameWord } from "../_parts";

describe("missingKeys: an empty team form names every box instead of only the permissions", () => {
  const form = { firstName: "Hira", lastName: " ", email: "", phone: "0300-5550002", password: "" };
  it("lists the empty boxes in form order", () => {
    expect(missingKeys(form, ["firstName", "lastName", "email", "phone", "password"])).toEqual(["lastName", "email", "password"]);
  });
  it("is empty when all is filled", () => {
    expect(missingKeys({ ...form, lastName: "S", email: "h@example.com", password: "x" }, ["firstName", "lastName", "email", "phone", "password"])).toEqual([]);
  });
});

describe("a plan card does not print the plan's name twice", () => {
  it("sameWord ignores case and spaces", () => {
    expect(sameWord(" free", "Free")).toBe(true);
    expect(sameWord("Starter", "Basic")).toBe(false);
  });
  it("leaves the pill out when the name beside it says the same", () => {
    const { container } = render(
      <I18nProvider initialLocale="en">
        <PlanPill tier="FREE" unlessNamed="Free" />
      </I18nProvider>
    );
    expect(container.textContent).toBe("");
  });
  it("keeps the pill for a renamed plan", () => {
    const { container } = render(
      <I18nProvider initialLocale="en">
        <PlanPill tier="BASIC" unlessNamed="Starter" />
      </I18nProvider>
    );
    expect(container.textContent).toBe("Basic");
  });
});
