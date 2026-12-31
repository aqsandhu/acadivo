import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const get = vi.fn();
vi.mock("@/lib/api/client", () => ({ api: { get: (...a: unknown[]) => get(...a) } }));
const auth = { user: null as Record<string, unknown> | null, updateUser: vi.fn((patch: Record<string, unknown>) => void (auth.user = { ...auth.user, ...patch })) };
vi.mock("./AuthProvider", () => ({ useAuth: () => auth }));

import { forgetStaffDuties, rememberedDuties, useStaffDuties } from "./staffDuties";
import { visibleGroups } from "@/components/layout/nav";

const menu = () => visibleGroups("TEACHER", auth.user!.permissions as string[] | null).flatMap((g) => g.items.map((i) => i.href));

beforeEach(() => {
  localStorage.clear();
  forgetStaffDuties();
  get.mockReset();
  auth.updateUser.mockClear();
  auth.user = { id: "t1", role: "TEACHER" };
});

describe("a teacher's extra duties", () => {
  it("gives the canteen link to the teacher who runs the canteen, and remembers it on this device", async () => {
    get.mockResolvedValue({ data: { canManage: true } });
    expect(menu()).not.toContain("/teacher/canteen");
    renderHook(() => useStaffDuties());
    await waitFor(() => expect(auth.updateUser).toHaveBeenCalledWith({ permissions: ["CANTEEN_MANAGER"] }));
    expect(menu()).toContain("/teacher/canteen");
    expect(rememberedDuties("t1")).toEqual(["CANTEEN_MANAGER"]);
  });

  it("keeps the link away from every other teacher", async () => {
    get.mockResolvedValue({ data: { canManage: false } });
    renderHook(() => useStaffDuties());
    await waitFor(() => expect(auth.updateUser).toHaveBeenCalledWith({ permissions: [] }));
    expect(menu()).not.toContain("/teacher/canteen");
  });

  it("shows what this device saw last time at once, and survives a server that does not answer", async () => {
    localStorage.setItem("acadivo.duties.t1", JSON.stringify(["CANTEEN_MANAGER"]));
    get.mockRejectedValue(new Error("offline"));
    renderHook(() => useStaffDuties());
    expect(auth.updateUser).toHaveBeenCalledWith({ permissions: ["CANTEEN_MANAGER"] });
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(menu()).toContain("/teacher/canteen");
  });

  it("asks nothing for other roles", () => {
    auth.user = { id: "p1", role: "PARENT" };
    renderHook(() => useStaffDuties());
    expect(get).not.toHaveBeenCalled();
  });
});
