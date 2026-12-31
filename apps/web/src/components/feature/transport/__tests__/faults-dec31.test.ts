// Faults found by using the screens (31 Dec 2026): afternoon stop order, the parent's trip history
// wording, the expired-licence warning.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/driver", useSearchParams: () => new URLSearchParams() }));
vi.mock("../LiveMap", () => ({ LiveMap: () => null }));

import { ridersByStop } from "../DriverHome";
import { historyStatus } from "../TransportFamily";
import { childrenOnBoard, ENDED_BY_OFFICE_ON_BOARD, endedReasonKey, licenceExpired, tripStatusKey } from "../TransportStaff";

const stop = (id: string, sequence: number, dropTime: string | null) => ({ id, name: id, lat: 31.5, lng: 74.3, sequence, pickupTime: null, dropTime });

describe("driver: order of stops", () => {
  const stops = [stop("s1", 1, "14:20"), stop("s2", 2, "14:10"), stop("s3", 3, "14:00")];
  it("V13: the afternoon drop follows the drop times", () => {
    expect(ridersByStop(stops, [], "DROP").map((g) => g.stop?.id)).toEqual(["s3", "s2", "s1"]);
  });
  it("the morning pickup, and a drop without all drop times, keep the stop order", () => {
    expect(ridersByStop(stops, [], "PICKUP").map((g) => g.stop?.id)).toEqual(["s1", "s2", "s3"]);
    expect(ridersByStop([stop("s1", 1, "14:20"), stop("s2", 2, null)], [], "DROP").map((g) => g.stop?.id)).toEqual(["s1", "s2"]);
  });
});

describe("parent: recent trips", () => {
  const t = ((k: string) => k) as never;
  const tx = (k: string) => k;
  it("V12: a child dropped on a morning pickup reads as reached school", () => {
    expect(historyStatus({ type: "PICKUP", status: "DROPPED" }, t, tx)).toBe("transport.driverHome.reachedSchool");
    expect(historyStatus({ type: "DROP", status: "DROPPED" }, t, tx)).toBe("transport.rider.DROPPED");
    expect(historyStatus({ type: "PICKUP", status: "ABSENT" }, t, tx)).toBe("transport.rider.ABSENT");
  });
});

describe("office: driver licence", () => {
  it("V3: a 'valid until' date in the past is flagged", () => {
    const now = new Date(2026, 11, 31);
    expect(licenceExpired("2020-01-01", now)).toBe(true);
    expect(licenceExpired("2026-12-30T00:00:00.000Z", now)).toBe(true);
    expect(licenceExpired("2026-12-31", now)).toBe(false);
    expect(licenceExpired("2027-06-01", now)).toBe(false);
    expect(licenceExpired("", now)).toBe(false);
    expect(licenceExpired(null, now)).toBe(false);
  });
});

describe("V14: the office ends a trip with children on board", () => {
  const t = ((k: string) => k) as never;
  const tx = (k: string) => k;
  it("reads the children's names from the API's refusal", () => {
    expect(childrenOnBoard({ code: "CHILDREN_ON_BOARD", details: { students: [{ studentId: "1", name: "Ali Khan" }, { studentId: "2", name: "" }] } })).toEqual(["Ali Khan", "—"]);
    expect(childrenOnBoard({ code: "TRIP_NOT_ACTIVE" })).toBeNull();
    expect(childrenOnBoard(new Error("x"))).toBeNull();
  });
  it("such a trip is 'Trip ended by the office', not Completed; the reason is translated", () => {
    expect(tripStatusKey({ status: "CANCELLED", endedReason: ENDED_BY_OFFICE_ON_BOARD })).toBe("transport.trip.endedByOfficeShort");
    expect(tripStatusKey({ status: "COMPLETED", endedReason: "Ended by the school office" })).toBe("transport.trip.COMPLETED");
    expect(endedReasonKey(ENDED_BY_OFFICE_ON_BOARD)).toBe("transport.trip.endedByOfficeOnBoard");
    expect(endedReasonKey("Driver account removed")).toBeNull();
  });
  it("the parent's history never says 'On board' for a trip that is over", () => {
    expect(historyStatus({ type: "DROP", status: "BOARDED", tripStatus: "CANCELLED" }, t, tx)).toBe("transport.rider.endedOnBoard");
    expect(historyStatus({ type: "DROP", status: "BOARDED", tripStatus: "ACTIVE" }, t, tx)).toBe("transport.rider.BOARDED");
  });
});
