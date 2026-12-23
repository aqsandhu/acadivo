import { describe, expect, it } from "vitest";
import { auditItemLabel } from "./auditLabels";

describe("audit item labels", () => {
  it("turns model names and API paths into words", () => {
    expect(auditItemLabel("SchoolSubscription", "en")).toBe("School plan");
    expect(auditItemLabel("communication/conversations/read", "en")).toBe("Messages & notices: conversations · read");
    expect(auditItemLabel("fee/records/payments", "ur")).toBe("فیس: بل · ادائیگیاں");
    expect(auditItemLabel("SomethingNew", "en")).toBe("Something new");
    expect(auditItemLabel("", "en")).toBe("—");
  });
});
