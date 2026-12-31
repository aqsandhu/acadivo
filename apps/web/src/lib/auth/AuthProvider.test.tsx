/** Reloading a page outside /super-admin (profile, notifications …) must keep the super admin's whole menu. */
import { afterEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { tokenStore } from "@/lib/api/tokens";
import { visibleGroups } from "@/components/layout/nav";
import { ok, routeFetch } from "@/test/fetchRouter";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/profile" }));

import { AuthProvider, useAuth } from "./AuthProvider";
import { SUPER_ADMIN_PERMISSIONS } from "./roles";

function Menu() {
  const { user } = useAuth();
  if (!user) return null;
  return <p data-testid="menu">{visibleGroups(user.role, user.permissions as string[] | null).flatMap((g) => g.items.map((i) => i.href)).join(" ")}</p>;
}

async function menuAfterReload(me: Record<string, unknown>) {
  tokenStore.setRoleHint("SUPER_ADMIN");
  routeFetch({
    "POST /auth/refresh": ok({ tokens: { accessToken: "a" } }),
    "GET /auth/me": ok({ id: "u1", role: "SUPER_ADMIN", uniqueId: "AQSandhu", firstName: "A", lastName: "Q", ...me }),
  });
  const { unmount } = render(<AuthProvider><Menu /></AuthProvider>);
  const text = (await screen.findByTestId("menu")).textContent ?? "";
  unmount();
  return text.split(" ");
}

afterEach(() => tokenStore.clear());

it("the owner sees every section", async () => {
  const menu = await menuAfterReload({ isOwner: true, permissions: [...SUPER_ADMIN_PERMISSIONS] });
  expect(menu).toEqual(expect.arrayContaining(["/super-admin/schools", "/super-admin/subscriptions", "/super-admin/team", "/super-admin/audit"]));
});

it("a limited super admin sees only their sections", async () => {
  const menu = await menuAfterReload({ isOwner: false, permissions: ["ADS_MANAGE"] });
  expect(menu).toContain("/super-admin/ads");
  expect(menu).not.toContain("/super-admin/team");
});
