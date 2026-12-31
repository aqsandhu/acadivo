import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROLES } from "@/lib/api/types";
import { NAV } from "@/components/layout/nav";
import { NARROW_ROLES, hasPermission, homeFor, isForeignPath, roleForPath } from "./roles";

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

describe("the two cashier roles", () => {
  it("have their own homes and own their paths", () => {
    expect(homeFor("CASHIER")).toBe("/cashier");
    expect(homeFor("SUPER_CASHIER")).toBe("/super-cashier");
    expect(roleForPath("/cashier/collect")).toBe("CASHIER");
    expect(roleForPath("/super-cashier/drawer")).toBe("SUPER_CASHIER");
    // "/super-cashier" must not be read as the school cashier's area, nor "/super-admin/cash" as a cashier's.
    expect(roleForPath("/super-cashier")).toBe("SUPER_CASHIER");
    expect(roleForPath("/super-admin/cash")).toBe("SUPER_ADMIN");
    expect(roleForPath("/principal/cash")).toBe("PRINCIPAL");
  });
  it("are narrow: notifications and profile only, no messages, notices, offers or payments", () => {
    for (const role of ["CASHIER", "SUPER_CASHIER"] as const) {
      expect(NARROW_ROLES).toContain(role);
      for (const p of ["/messages", "/notices", "/offers", "/payments/mock/x"]) expect(isForeignPath(role, p)).toBe(true);
      for (const p of ["/notifications", "/profile"]) expect(isForeignPath(role, p)).toBe(false);
    }
    expect(isForeignPath("CASHIER", "/cashier/drawer")).toBe(false);
    expect(isForeignPath("CASHIER", "/super-cashier")).toBe(true);
    expect(isForeignPath("CASHIER", "/admin/fees")).toBe(true);
    expect(isForeignPath("SUPER_CASHIER", "/cashier")).toBe(true);
    expect(isForeignPath("SUPER_CASHIER", "/super-admin/cash")).toBe(true);
    expect(isForeignPath("ADMIN", "/cashier/collect")).toBe(true);
  });
  it("the school office and the super admin have a cash office page in the menu", () => {
    const hrefs = (role: "PRINCIPAL" | "ADMIN" | "SUPER_ADMIN") => NAV[role].flatMap((g) => g.items.map((i) => i.href));
    expect(hrefs("PRINCIPAL")).toContain("/principal/cash");
    expect(hrefs("ADMIN")).toContain("/admin/cash");
    expect(hrefs("SUPER_ADMIN")).toContain("/super-admin/cash");
  });
});
