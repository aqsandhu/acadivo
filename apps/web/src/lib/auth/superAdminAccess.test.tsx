import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const get = vi.fn();
vi.mock("@/lib/api/client", () => ({ api: { get: (...a: unknown[]) => get(...a) } }));
const auth = { user: null as Record<string, unknown> | null, updateUser: vi.fn((patch: Record<string, unknown>) => void (auth.user = { ...auth.user, ...patch })) };
vi.mock("./AuthProvider", () => ({ useAuth: () => auth }));

import { forgetSuperAdminAccess, loadSuperAdminAccess, rememberedAccess, useSuperAdminAccess } from "./superAdminAccess";
import { SUPER_ADMIN_PERMISSIONS } from "./roles";
import { visibleGroups } from "@/components/layout/nav";

beforeEach(() => {
  localStorage.clear();
  forgetSuperAdminAccess();
  get.mockReset();
  auth.updateUser.mockClear();
  auth.user = { id: "sa2", role: "SUPER_ADMIN", permissions: null };
});

describe("super admin access", () => {
  it("asks once for the shell and the super-admin area together, and remembers the answer on this device", async () => {
    get.mockResolvedValue({ data: { isOwner: false, permissions: ["SCHOOLS_MANAGE"] } });
    const [a, b] = await Promise.all([loadSuperAdminAccess("sa2"), loadSuperAdminAccess("sa2")]);
    expect(a).toEqual({ isOwner: false, permissions: ["SCHOOLS_MANAGE"] });
    expect(b).toBe(a);
    await loadSuperAdminAccess("sa2"); // the area's own lookup a moment later
    expect(get).toHaveBeenCalledTimes(1);
    expect(rememberedAccess("sa2")).toEqual(a);
    expect(rememberedAccess("someone-else")).toBeNull();
  });

  it("gives the owner every permission", async () => {
    get.mockResolvedValue({ data: { isOwner: true } });
    expect((await loadSuperAdminAccess("sa1")).permissions).toEqual([...SUPER_ADMIN_PERMISSIONS]);
  });

  it("is not ready on a first visit until the server has answered, then gives the full menu on any page", async () => {
    get.mockResolvedValue({ data: { isOwner: false, permissions: ["SCHOOLS_MANAGE", "ANALYTICS_VIEW"] } });
    const { result, rerender } = renderHook(() => useSuperAdminAccess());
    expect(result.current).toBe(false);
    await waitFor(() => expect(auth.updateUser).toHaveBeenCalledWith({ isOwner: false, permissions: ["SCHOOLS_MANAGE", "ANALYTICS_VIEW"] }));
    rerender();
    expect(result.current).toBe(true);
    const hrefs = visibleGroups("SUPER_ADMIN", auth.user!.permissions as string[]).flatMap((g) => g.items.map((i) => i.href));
    expect(hrefs).toEqual(["/super-admin", "/super-admin/schools", "/super-admin/analytics", "/notifications"]);
  });

  it("uses what this device saw last time before the first paint (no two-link menu after a reload)", () => {
    localStorage.setItem("acadivo.sa.access.sa2", JSON.stringify({ isOwner: false, permissions: ["AUDIT_VIEW"] }));
    get.mockReturnValue(new Promise(() => undefined)); // the server has not answered yet
    renderHook(() => useSuperAdminAccess());
    expect(auth.updateUser).toHaveBeenCalledWith({ isOwner: false, permissions: ["AUDIT_VIEW"] });
  });

  it("does not hold the page back when the lookup fails, and never asks for other roles", async () => {
    get.mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => useSuperAdminAccess());
    await waitFor(() => expect(result.current).toBe(true));
    get.mockClear();
    auth.user = { id: "p1", role: "PRINCIPAL", permissions: null };
    const other = renderHook(() => useSuperAdminAccess());
    expect(other.result.current).toBe(true);
    expect(get).not.toHaveBeenCalled();
  });
});
