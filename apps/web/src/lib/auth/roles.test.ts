import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROLES } from "@/lib/api/types";
import { NAV } from "@/components/layout/nav";
import { hasPermission, homeFor, roleForPath } from "./roles";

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
});
