import { describe, expect, it } from "vitest";
import { canOpenSuperAdminPath, tierPlan } from "../_access";

describe("super admin page access", () => {
  it("lets a plans-and-payments person open one school's page (to record its payment), not the schools list", () => {
    expect(canOpenSuperAdminPath("/super-admin/schools/abc-123", ["SUBSCRIPTIONS_MANAGE"])).toBe(true);
    expect(canOpenSuperAdminPath("/super-admin/schools", ["SUBSCRIPTIONS_MANAGE"])).toBe(false);
    expect(canOpenSuperAdminPath("/super-admin/payments", ["SUBSCRIPTIONS_MANAGE"])).toBe(true);
  });
  it("lets a users-data person follow Open school", () => {
    expect(canOpenSuperAdminPath("/super-admin/schools/abc-123", ["USERS_DATA_VIEW"])).toBe(true);
  });
  it("keeps other people out of a school's page and of sections they lack", () => {
    expect(canOpenSuperAdminPath("/super-admin/schools/abc-123", ["ADS_MANAGE"])).toBe(false);
    expect(canOpenSuperAdminPath("/super-admin/audit", ["ADS_MANAGE"])).toBe(false);
    expect(canOpenSuperAdminPath("/super-admin/ads", ["ADS_MANAGE"])).toBe(true);
    expect(canOpenSuperAdminPath("/super-admin", [])).toBe(true);
  });
  it("owner opens everything", () => {
    expect(canOpenSuperAdminPath("/super-admin/schools/abc-123", null)).toBe(true);
    expect(canOpenSuperAdminPath("/super-admin/team", ["OWNER"])).toBe(true);
  });
});

describe("tierPlan", () => {
  const plans = [
    { id: "x", tier: "STANDARD", name: "Extra offer", createdAt: "2026-12-31T10:00:00Z" },
    { id: "s", tier: "STANDARD", name: "Standard", createdAt: "2026-12-01T10:00:00Z" },
    { id: "b", tier: "BASIC", name: "Starter", createdAt: "2026-12-01T10:00:00Z" },
    { id: "b2", tier: "BASIC", name: "Another", createdAt: "2026-12-20T10:00:00Z" },
  ];
  it("picks the tier's own plan, not an extra plan listed first", () => {
    expect(tierPlan(plans, "STANDARD")?.id).toBe("s");
  });
  it("falls back to the oldest plan of the tier when the built-in one was renamed", () => {
    expect(tierPlan(plans, "BASIC")?.id).toBe("b");
    expect(tierPlan(plans, "PREMIUM")).toBeUndefined();
  });
});
