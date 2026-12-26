// Walkthrough 2026-12-23 (WALK-5): driver trip console on the web, browser GPS fallbacks,
// nav active state for role homes, and the student's "request sent" state on mentors.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider } from "@/components/ui/toaster";
import { clearApiCache } from "@/lib/api/hooks";
import { isActive, mobileNav } from "@/components/layout/nav";
import { routeFor } from "@/proxy";
import { ok, routeFetch } from "@/test/fetchRouter";

const auth = { user: { id: "d1", role: "DRIVER", firstName: "Ghulam", lastName: "Rasool", uniqueId: "DRV-X-1" } as Record<string, unknown> };
vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/driver",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../LiveMap", () => ({ LiveMap: (p: { label: string }) => <div data-testid="map" aria-label={p.label} /> }));

import { DriverHome, GpsBox, ridersByStop } from "../DriverHome";
import { gpsSupport, toPoint } from "../useBrowserGps";
import { MentorList } from "../../alumni/AlumniParts";

const wrap = (ui: React.ReactElement) =>
  render(
    <I18nProvider initialLocale="en">
      <ToastProvider>{ui}</ToastProvider>
    </I18nProvider>
  );

const stops = [
  { id: "s2", name: "Garden Town", lat: 31.5, lng: 74.3, sequence: 2, pickupTime: "07:08", dropTime: null },
  { id: "s1", name: "Model Town", lat: 31.48, lng: 74.32, sequence: 1, pickupTime: "07:00", dropTime: null },
];
const vehicle = { id: "v1", plateNumber: "LHR-1", name: "Van 1", capacity: 14, routes: [{ id: "r1", name: "Model Town – Johar Town", stops, students: [{ studentId: "u1", name: "Anaya", stopId: "s1" }] }] };
const activeTrip = {
  id: "t1",
  tripId: "t1",
  vehicleId: "v1",
  routeId: "r1",
  type: "PICKUP",
  status: "ACTIVE",
  startedAt: "2026-12-23T02:00:00Z",
  endedAt: null,
  delayMinutes: 0,
  delayNote: null,
  last: null,
  vehicle: { id: "v1", plateNumber: "LHR-1", name: "Van 1" },
  route: { id: "r1", name: "Model Town – Johar Town" },
  stops,
  riders: [
    { studentId: "u1", name: "Anaya", stopId: "s1", status: "WAITING" },
    { studentId: "u2", name: "Bilal", stopId: "s2", status: "BOARDED" },
  ],
};

beforeEach(() => clearApiCache());
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("driver trip console (web)", () => {
  it("starts a pickup on the route after confirming", async () => {
    const { calls } = routeFetch({
      "GET /transport/driver/me": ok({ vehicles: [vehicle], activeTrip: null }),
      "POST /transport/driver/trips": ok({ id: "t1" }),
    });
    wrap(<DriverHome />);
    fireEvent.click(await screen.findByRole("button", { name: /start morning pickup/i }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /start morning pickup/i }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ type: "PICKUP", routeId: "r1", vehicleId: "v1" }));
  });

  it("marks riders, and explains when this browser cannot share GPS", async () => {
    vi.stubGlobal("navigator", { ...navigator, geolocation: undefined });
    const { calls } = routeFetch({
      "GET /transport/driver/me": ok({ vehicles: [vehicle], activeTrip }),
      "POST /transport/driver/trips/t1/riders/u1": ok({ status: "BOARDED" }),
    });
    wrap(<DriverHome />);
    expect(await screen.findByText(/this browser can't share your location/i)).toBeInTheDocument();
    expect(screen.getByText(/the trip keeps running/i)).toBeInTheDocument();
    // A boarded rider on a pickup can be marked as reached school.
    expect(screen.getByRole("button", { name: /reached school/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^boarded$/i }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ status: "BOARDED" }));
  });

  it("GPS box: says when the place was last sent, and leaves that line out when there is no time yet", () => {
    const { rerender } = wrap(<GpsBox state="sharing" lastSentAt={Date.now() - 5000} sendFailed={false} onRetry={() => {}} />);
    expect(screen.getByTestId("driver-gps-last").textContent).toBe("Last sent: Just now");
    expect(screen.getByTestId("driver-gps").textContent).not.toContain("—");
    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <GpsBox state="sharing" lastSentAt={null} sendFailed={false} onRetry={() => {}} />
        </ToastProvider>
      </I18nProvider>
    );
    expect(screen.queryByTestId("driver-gps-last")).toBeNull();
    expect(screen.getByText(/Keep this page open/)).toBeTruthy();
  });

  it("groups riders under stops in route order", () => {
    const groups = ridersByStop(stops, [
      { studentId: "a", name: "A", stopId: "s2" },
      { studentId: "b", name: "B", stopId: null },
      { studentId: "c", name: "C", stopId: "s1" },
    ]);
    expect(groups.map((g) => g.stop?.id ?? null)).toEqual(["s1", "s2", null]);
    expect(groups[2]!.riders.map((r) => r.name)).toEqual(["B"]);
  });

  it("keeps GPS readings inside what the API accepts", () => {
    const p = toPoint({ latitude: 31.4812345678, longitude: 74.3, speed: 99, heading: NaN, accuracy: 50_000 } as GeolocationCoordinates, Date.UTC(2026, 11, 23));
    expect(p).toMatchObject({ lat: 31.481235, lng: 74.3, speed: 70, heading: null, accuracy: 10000, recordedAt: "2026-12-23T00:00:00.000Z" });
  });

  it("reports a browser without the Geolocation API as unsupported", () => {
    vi.stubGlobal("navigator", { ...navigator, geolocation: undefined });
    expect(gpsSupport()).toBe("unsupported");
  });
});

describe("navigation", () => {
  it("a role home is active only on itself, not on its sub-pages", () => {
    expect(isActive("/alumni/jobs", "/alumni")).toBe(false);
    expect(isActive("/alumni", "/alumni")).toBe(true);
    expect(isActive("/alumni/jobs", "/alumni/jobs")).toBe(true);
    expect(isActive("/driver", "/driver")).toBe(true);
  });
  it("alumni get short bottom-bar labels", () => {
    expect(mobileNav("ALUMNI").map((i) => i.short ?? i.label)).toEqual(["alumni.navHomeShort", "alumni.navDirectory", "alumni.navJobsShort", "alumni.navProfileShort"]);
  });
  it("another role's page sends you home with a reason", () => {
    expect(routeFor("/principal/fees", "DRIVER")).toBe("/driver?denied=1");
    expect(routeFor("/driver", "DRIVER")).toBeNull();
  });
});

describe("mentors for a student", () => {
  it("shows 'request sent' instead of a second ask while a request is open", async () => {
    auth.user.role = "STUDENT";
    routeFetch({
      "GET /alumni/mentors": ok([
        { id: "m1", name: "Usman Tariq", batchYear: 2019 },
        { id: "m2", name: "Mahnoor Shah", batchYear: 2020 },
      ]),
      "GET /alumni/mentorship/requests": ok([{ id: "r1", status: "PENDING_ADMIN", mentor: { id: "m1", name: "Usman Tariq" } }]),
    });
    wrap(<MentorList />);
    expect(await screen.findByText(/request sent/i)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /ask for guidance/i })).toHaveLength(1);
    auth.user.role = "DRIVER";
  });
});
