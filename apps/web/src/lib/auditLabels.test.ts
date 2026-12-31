import { describe, expect, it } from "vitest";
import { auditDeed, auditItemLabel } from "./auditLabels";

describe("audit item labels", () => {
  it("turns model names and API paths into words", () => {
    expect(auditItemLabel("SchoolSubscription", "en")).toBe("School plan");
    expect(auditItemLabel("communication/conversations/read", "en")).toBe("Messages & notices: conversations · read");
    expect(auditItemLabel("fee/records/payments", "ur")).toBe("فیس: بل · ادائیگیاں");
    expect(auditItemLabel("SomethingNew", "en")).toBe("Something new");
    expect(auditItemLabel("", "en")).toBe("—");
  });
});

describe("auditDeed: route rows that end in what was done", () => {
  it("splits the deed from the item", () => {
    expect(auditDeed("ptm/events/cancel")).toEqual({ deed: "cancel", item: "ptm/events" });
    expect(auditDeed("alumni/posts/approve")).toEqual({ deed: "approve", item: "alumni/posts" });
  });
  it("leaves model names and plain routes alone", () => {
    expect(auditDeed("Tenant")).toBeNull();
    expect(auditDeed("ptm/events")).toBeNull();
    expect(auditDeed("cancel")).toBeNull();
  });
  it("names the item fully in Urdu, with no English word left", () => {
    expect(auditItemLabel("ptm/events", "ur")).toBe("والدین سے ملاقاتیں: ملاقات کے دن");
    expect(auditItemLabel("ptm/events", "ur")).not.toMatch(/[a-z]/i);
  });
});
