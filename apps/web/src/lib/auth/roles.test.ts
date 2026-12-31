import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROLES } from "@/lib/api/types";
import { NAV } from "@/components/layout/nav";
import { hasPermission, homeFor, isForeignPath, roleForPath } from "./roles";

describe("role routing", () => {
  it("sends each role to its own home", () => {
    expect(homeFor("SUPER_ADMIN")).toBe("/super-admin");
    expect(homeFor("ADMIN")).toBe("/admin");
    expect(homeFor("PARENT")).toBe("/parent");
    expect(homeFor(undefined)).toBe("/login");
  });
  it("knows who owns a path, and which pages are shared", () => {
    expect(roleForPath("/teacher/homework/abc")).toBe("TEACHER");
    expect(roleForPath("/admin")).toBe("ADMIN");
    expect(roleForPath("/messages")).toBeNull();
    expect(roleForPath("/payments/mock/x")).toBeNull();
  });
  it("treats a missing permission list as full access", () => {
    expect(hasPermission(null, "ADS_MANAGE")).toBe(true);
    expect(hasPermission(["SCHOOLS_MANAGE"], "ADS_MANAGE")).toBe(false);
  });
});

describe("navigation", () => {
  const appDir = path.resolve(__dirname, "../../app/(app)");
  it("has a page for every menu link of every role", () => {
    const missing: string[] = [];
    for (const role of ROLES) {
      for (const group of NAV[role]) {
        for (const item of group.items) {
          const file = path.join(appDir, item.href, "page.tsx");
          if (!existsSync(file)) missing.push(`${role} ${item.href}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("keeps platform staff out of the school-only shared pages (the API refuses them there)", () => {
    for (const p of ["/messages", "/notices", "/offers", "/payments/mock/x"]) expect([p, isForeignPath("SUPER_ADMIN", p)]).toEqual([p, true]);
    for (const p of ["/super-admin", "/super-admin/schools/1", "/notifications", "/profile"]) expect([p, isForeignPath("SUPER_ADMIN", p)]).toEqual([p, false]);
    for (const p of ["/messages", "/notices", "/offers", "/notifications", "/profile", "/payments/mock/x"]) expect([p, isForeignPath("PRINCIPAL", p)]).toEqual([p, false]);
    // No shared page a role may open is missing from what its menu offers (or the account menu: profile).
    for (const role of ROLES) for (const g of NAV[role]) for (const item of g.items) expect([role, item.href, isForeignPath(role, item.href)]).toEqual([role, item.href, false]);
  });
});
