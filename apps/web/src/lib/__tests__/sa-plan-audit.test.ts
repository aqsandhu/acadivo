import { describe, expect, it } from "vitest";
import { tidyAuditRows } from "@/lib/auditLabels";
import { provinceOfCity } from "@/lib/pakistan";
import { isNoLimit, planFeatureLines, planText } from "@/lib/planText";

const CORE = ["dashboards", "attendance", "homework", "noticeboard", "messaging", "fees", "results", "report_pdf", "qa", "timetable", "exams"];

describe("plan feature lines", () => {
  it("never shows a raw key such as report_pdf or qa", () => {
    for (const locale of ["en", "ur"] as const) {
      const lines = planFeatureLines([...CORE, "ai_teacher_basic", "sms_alerts", "online_classes", "custom_branding"], locale);
      expect(lines.join(" ")).not.toMatch(/[a-z]_[a-z]|\bqa\b/);
      expect(lines).toHaveLength(5);
    }
    expect(planText("report_pdf", "en")).toBe("Report cards (PDF)");
    expect(planText("qa", "ur")).toBe("اساتذہ سے سوالات");
  });
  it("names features one by one when the daily-work set is not complete, and keeps the owner's own lines", () => {
    expect(planFeatureLines(["attendance", "Free uniforms"], "en")).toEqual(["Attendance", "Free uniforms"]);
    expect(planFeatureLines(["Everything in Free", "SMS alerts"], "ur")).toEqual(["مفت پلان کی ہر چیز", "SMS الرٹس"]);
  });
});

describe("province of a city", () => {
  it("knows the big cities in any letter case and nothing it should not guess", () => {
    expect(provinceOfCity(" karachi ")).toBe("Sindh");
    expect(provinceOfCity("Multan")).toBe("Punjab");
    expect(provinceOfCity("PESHAWAR")).toBe("Khyber Pakhtunkhwa");
    expect(provinceOfCity("Islamabad")).toBe("Islamabad Capital Territory");
    expect(provinceOfCity("Chak 12")).toBeUndefined();
  });
});

describe("audit rows for people", () => {
  const at = (s: number) => new Date(Date.UTC(2026, 11, 31, 12, 0, s)).toISOString();
  it("drops the request echo, previews and ad views, and keeps everything else", () => {
    const rows = [
      { id: 1, userId: "a", action: "CREATE", entityType: "super-admin/schools", createdAt: at(1) },
      { id: 2, userId: "a", action: "CREATE", entityType: "Tenant", createdAt: at(1) },
      { id: 3, userId: "a", action: "CREATE", entityType: "super-admin/announcements/preview", createdAt: at(5) },
      { id: 4, userId: "b", action: "CREATE", entityType: "advertisement/impression", createdAt: at(6) },
      { id: 5, userId: "b", action: "UPDATE", entityType: "users/me/preferences", createdAt: at(7) },
      { id: 6, userId: "a", action: "LOGIN", entityType: "User", createdAt: at(8) },
      { id: 7, userId: "c", action: "CREATE", entityType: "super-admin/admins", createdAt: at(40) },
    ];
    expect(tidyAuditRows(rows).map((r) => r.id)).toEqual([2, 5, 6, 7]);
  });
});

describe("plan cards: the safety ceiling is not a plan limit", () => {
  it("100,000 students / 10,000 teachers read as 'No limit'; a real custom limit stays a number", () => {
    expect([isNoLimit("students", 100000), isNoLimit("teachers", 10000), isNoLimit("students", "250000")]).toEqual([true, true, true]);
    expect([isNoLimit("students", 2000), isNoLimit("teachers", 100), isNoLimit("students", undefined)]).toEqual([false, false, false]);
  });
});
