import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { auditDeedOnly, auditDetail, auditLine } from "./auditLabels";

const route = (entityType: string, action: string) => ({ entityType, action, newValues: { method: "POST" } });

describe("audit log: one plain sentence", () => {
  it("named events, things with a verb, and requests", () => {
    expect(auditLine({ entityType: "Teacher", action: "CREATE", newValues: { event: "TEACHER_CREATED" } }, "en")).toBe("{who} added a teacher");
    expect(auditLine({ entityType: "User", action: "SUSPEND", newValues: { event: "USER_DEACTIVATED" } }, "en")).toBe("{who} switched an account off");
    expect(auditLine({ entityType: "Tenant", action: "SUSPEND" }, "ur")).toBe("{who} نے ادارے کو بند کیا");
    expect(auditLine(route("ptm/events/cancel", "CREATE"), "en")).toBe("{who} called off a parent meeting day");
    expect(auditLine(route("super-admin/admins/status", "UPDATE"), "en")).toBe("{who} changed a super admin's account");
    expect(auditLine(route("attendance", "UPDATE"), "en")).toBe("{who} corrected attendance");
    expect(auditLine(route("qa/questions", "DELETE"), "en")).toBe("{who} removed a question");
    expect(auditLine({ entityType: "attendance", action: "EXPORT", newValues: { rows: 3 } }, "en")).toBe("{who} downloaded the attendance list");
  });

  it("something it has no words for names the part of the app, never the address", () => {
    expect(auditLine(route("canteen/brand-new/thing", "CREATE"), "en")).toBe("{who} made a change in the canteen");
    expect(auditLine({ entityType: "SomethingNew", action: "UPDATE" }, "ur")).toBe("{who} نے سسٹم میں تبدیلی کی");
  });

  it("says which one by login ID or name, never by a database number", () => {
    expect(auditDetail({ newValues: { uniqueId: "TCH-LHR001-0013" } })).toBe("TCH-LHR001-0013");
    expect(auditDetail({ newValues: { method: "POST", body: { title: "Harry Potter", classId: "a2ec6ae3" } } })).toBe("Harry Potter");
    expect(auditDetail({ newValues: { classId: "a2ec6ae3-0000" } })).toBe("");
  });

  it("without the person, for that person's own list", () => {
    const r = { entityType: "Class", action: "CREATE", newValues: { event: "CLASS_CREATED" } };
    expect(auditDeedOnly(r, "en")).toBe("Added a class");
    expect(auditDeedOnly(r, "ur")).toBe("کلاس کو شامل کیا");
  });

  it("every request of the API that changes something has its own words, in both languages", () => {
    const matrix = readFileSync(join(__dirname, "../../../../packages/api/tests/security/route-matrix.data.ts"), "utf8");
    const skipped = /\/notifications(\/|$)|\/communication\/messages|\/auth\/|\/health|\/typing|\/(view|click|impression)$|(\/|-)preview$|\/(check-clashes|people-check)$|\/conversations\/[^/]+\/read$|\/users\/me\/preferences$/;
    const verb: Record<string, string> = { POST: "CREATE", PUT: "UPDATE", PATCH: "UPDATE", DELETE: "DELETE" };
    const vague: string[] = [];
    for (const [, method, path] of matrix.matchAll(/"(POST|PUT|PATCH|DELETE) \/api\/v1\/([^"]+)"/g)) {
      if (skipped.test(`/${path}`)) continue;
      const type = path!.split("/").filter((s) => !s.startsWith(":")).slice(0, 3).join("/");
      const en = auditLine(route(type, verb[method!]!), "en");
      const ur = auditLine(route(type, verb[method!]!), "ur");
      if (en.includes("made a change in")) vague.push(`${method} ${path}`);
      expect(en).not.toMatch(/[a-z]\/[a-z]|[a-z]-[a-z]+s\b.*·|#/);
      expect(ur.replace("{who}", "")).not.toMatch(/[a-z]/i);
    }
    expect(vague).toEqual([]);
  });
});
