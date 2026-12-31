import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider } from "@/components/ui/toaster";
import { clearApiCache } from "@/lib/api/hooks";
import { E } from "@/lib/api/endpoints";
import { NAV } from "@/components/layout/nav";
import { homeFor, isForeignPath } from "@/lib/auth/roles";
import { buildCsp, mapTileOrigin } from "@/lib/security/csp";
import { notificationHref } from "@/lib/realtime/NotificationsProvider";
import { ok, routeFetch } from "@/test/fetchRouter";

const auth = { user: { id: "p1", role: "PARENT", firstName: "Asad", lastName: "Raza", uniqueId: "PRT-X-1" } as Record<string, unknown> };
vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/here",
  useSearchParams: () => new URLSearchParams(),
}));
// Leaflet needs a real layout engine; the map itself is covered by the e2e / manual checks.
vi.mock("../LiveMap", () => ({
  LiveMap: (p: { label: string; vehicles?: unknown[]; stops?: unknown[] }) => <div data-testid="map" aria-label={p.label} data-vehicles={p.vehicles?.length ?? 0} data-stops={p.stops?.length ?? 0} />,
}));

import { etaMinutes, kmLabel } from "../live";
import { TransportFamily } from "../TransportFamily";
import { stopsPayload } from "../TransportStaff";
import { AlumniDirectory, AlumnusCard, MentorList, PostCard, safeHttps } from "../../alumni/AlumniParts";

const wrap = (ui: React.ReactElement, locale: "en" | "ur" = "en") =>
  render(
    <I18nProvider initialLocale={locale}>
      <ToastProvider>{ui}</ToastProvider>
    </I18nProvider>
  );

beforeEach(() => {
  clearApiCache();
  auth.user.role = "PARENT";
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("roles, navigation, endpoints, CSP", () => {
  it("drivers and alumni have their own area and nothing else", () => {
    expect(homeFor("DRIVER")).toBe("/driver");
    expect(homeFor("ALUMNI")).toBe("/alumni");
    for (const path of ["/admin", "/teacher/homework", "/parent/transport", "/messages", "/notices", "/offers", "/payments/mock/x", "/alumni"]) expect([path, isForeignPath("DRIVER", path)]).toEqual([path, true]);
    for (const path of ["/driver", "/notifications", "/profile"]) expect([path, isForeignPath("DRIVER", path)]).toEqual([path, false]);
    expect(isForeignPath("ALUMNI", "/alumni/jobs")).toBe(false);
    expect(isForeignPath("ALUMNI", "/student/homework")).toBe(true);
    expect(isForeignPath("ALUMNI", "/messages")).toBe(true);
    // ordinary roles keep the shared pages
    expect(isForeignPath("PARENT", "/messages")).toBe(false);
    expect(isForeignPath("PARENT", "/driver")).toBe(true);
    expect(NAV.DRIVER.flatMap((g) => g.items.map((i) => i.href))).toEqual(["/driver", "/notifications"]);
    expect(NAV.ALUMNI.flatMap((g) => g.items.map((i) => i.href)).every((h) => h.startsWith("/alumni") || h === "/notifications")).toBe(true);
  });

  it("staff, students and parents get the new menu entries", () => {
    const hrefs = (role: keyof typeof NAV) => NAV[role].flatMap((g) => g.items.map((i) => i.href));
    for (const [role, base] of [["PRINCIPAL", "/principal"], ["ADMIN", "/admin"]] as const) expect(hrefs(role)).toEqual(expect.arrayContaining([`${base}/transport`, `${base}/alumni`]));
    expect(hrefs("STUDENT")).toEqual(expect.arrayContaining(["/student/transport", "/student/alumni"]));
    expect(hrefs("PARENT")).toContain("/parent/transport");
    expect(hrefs("PARENT")).not.toContain("/parent/alumni");
    expect(hrefs("TEACHER").some((h) => /transport|alumni/.test(h))).toBe(false);
  });

  it("builds API paths that match the server routes", () => {
    expect(E.transport.tripEnd("a/b")).toBe("/transport/trips/a%2Fb/end");
    expect(E.transport.assignment("x")).toBe("/transport/assignments/x");
    expect(E.alumni.requestRespond("r1")).toBe("/alumni/mentorship/requests/r1/respond");
    expect(E.alumni.revert("u1")).toBe("/alumni/members/u1/revert");
  });

  it("the CSP lets map tiles load from the tile host only", () => {
    expect(mapTileOrigin()).toBe("https://tile.openstreetmap.org");
    expect(mapTileOrigin("https://{s}.tiles.school.pk/{z}/{x}/{y}.png")).toBe("https://*.tiles.school.pk");
    expect(mapTileOrigin("javascript:alert(1)")).toBe("https://tile.openstreetmap.org");
    const csp = buildCsp({ nonce: "n", apiUrl: "https://api.acadivo.pk/api/v1" });
    expect(csp).toMatch(/img-src [^;]*https:\/\/tile\.openstreetmap\.org/);
    expect(csp).not.toMatch(/connect-src [^;]*openstreetmap/); // tiles are images, never fetched by script
    expect(csp).not.toMatch(/script-src [^;]*openstreetmap/);
    expect(csp).not.toMatch(/img-src [^;]*\*/);
  });

  it("notifications open the right page", () => {
    expect(notificationHref({ type: "TRANSPORT", data: { kind: "transport", studentId: "s 1" } }, "PARENT")).toBe("/parent/transport?child=s%201");
    expect(notificationHref({ type: "TRANSPORT", data: { kind: "transport" } }, "ADMIN")).toBe("/admin/transport");
    expect(notificationHref({ type: "ANNOUNCEMENT", data: { kind: "alumni", event: "mentorship_request" } }, "ALUMNI")).toBe("/alumni/mentorship");
    expect(notificationHref({ type: "ANNOUNCEMENT", data: { kind: "alumni", event: "post" } }, "ALUMNI")).toBe("/alumni");
    expect(notificationHref({ type: "ANNOUNCEMENT", data: { kind: "alumni", event: "mentorship_pending" } }, "PRINCIPAL")).toBe("/principal/alumni");
    expect(notificationHref({ type: "ANNOUNCEMENT", data: { kind: "alumni", event: "mentorship_accepted" } }, "STUDENT")).toBe("/student/alumni");
  });
});

describe("transport helpers", () => {
  it("ETA and distance labels", () => {
    expect(etaMinutes(20)).toBe(1);
    expect(etaMinutes(301)).toBe(6);
    expect(etaMinutes(null)).toBeNull();
    expect(kmLabel(1540)).toBe("1.5");
    expect(kmLabel(undefined)).toBe("—");
  });

  it("the route editor refuses stops without a name or a place", () => {
    const stop = { key: "a", name: "Chowk", lat: "31.47", lng: "74.30", pickupTime: "07:10", dropTime: "" };
    expect(stopsPayload([stop, { ...stop, key: "b", id: "id-b", name: " Stop B " }])).toEqual([
      { name: "Chowk", lat: 31.47, lng: 74.3, pickupTime: "07:10", dropTime: null },
      { id: "id-b", name: "Stop B", lat: 31.47, lng: 74.3, pickupTime: "07:10", dropTime: null },
    ]);
    expect(stopsPayload([{ ...stop, name: " " }])).toBeNull();
    expect(stopsPayload([{ ...stop, lat: "" }])).toBeNull();
    expect(stopsPayload([{ ...stop, lat: "131" }])).toBeNull();
    expect(stopsPayload([{ ...stop, lng: "abc" }])).toBeNull();
    expect(stopsPayload([])).toEqual([]);
  });
});

const myVan = (activeTrip: unknown) => [
  {
    studentId: "s1",
    studentName: "Ali Raza",
    route: { id: "r1", name: "Model Town route", stops: [{ id: "st1", name: "C Block", lat: 31.48, lng: 74.32, sequence: 1 }, { id: "st2", name: "Faisal Town", lat: 31.47, lng: 74.3, sequence: 2 }] },
    stop: { id: "st1", name: "C Block", lat: 31.48, lng: 74.32, pickupTime: "07:00", dropTime: "14:30" },
    vehicle: { id: "v1", plateNumber: "LEA 1234", name: "Van 1", helperName: "Bashir", helperPhone: null },
    driver: { name: "Rashid Driver", phone: "+923001234567" },
    activeTrip,
  },
];

describe("the school van for a parent", () => {
  it("outside a trip there is no map and no location — only the plan", async () => {
    routeFetch({ "GET /transport/my": ok(myVan(null)), "GET /transport/my/history": ok([]) });
    wrap(<TransportFamily />);
    expect(await screen.findByText("Ali Raza")).toBeInTheDocument();
    expect(screen.getByText("C Block")).toBeInTheDocument();
    expect(screen.getByText(/not on a trip right now/i)).toBeInTheDocument();
    expect(screen.queryByTestId("map")).toBeNull();
    expect(screen.getByRole("link", { name: /call the driver/i })).toHaveAttribute("href", "tel:+923001234567");
    expect(await screen.findByText(/no trips in the last 30 days/i)).toBeInTheDocument();
  });

  it("during a trip: live badge, rider status, ETA, delay and the map with the van", async () => {
    const trip = { tripId: "t1", vehicleId: "v1", routeId: "r1", type: "PICKUP", status: "ACTIVE", startedAt: new Date().toISOString(), endedAt: null, delayMinutes: 10, delayNote: "Traffic", last: { vehicleId: "v1", tripId: "t1", lat: 31.5, lng: 74.33, speed: 8, heading: 0, recordedAt: new Date().toISOString() }, riderStatus: "WAITING", eta: { distanceMeters: 2600, etaSeconds: 400, etaAt: new Date(Date.now() + 400000).toISOString() } };
    routeFetch({ "GET /transport/my": ok(myVan(trip)), "GET /transport/my/history": ok([{ tripId: "t0", studentId: "s1", type: "DROP", date: "2026-12-21T09:00:00Z", stop: "C Block", status: "DROPPED", boardedAt: null, droppedAt: "2026-12-21T09:40:00Z" }]) });
    wrap(<TransportFamily />);
    expect(await screen.findByText(/about 7 min to your stop/i)).toBeInTheDocument();
    expect(screen.getByText(/morning pickup/i)).toBeInTheDocument();
    expect(screen.getByText("Waiting")).toBeInTheDocument();
    expect(screen.getByText(/2\.6 km away/)).toBeInTheDocument();
    expect(screen.getByText(/10 min late — Traffic/)).toBeInTheDocument();
    const map = screen.getByTestId("map");
    expect(map).toHaveAttribute("data-vehicles", "1");
    expect(map).toHaveAttribute("data-stops", "2");
  });

  it("a family without a van gets a clear message (Urdu)", async () => {
    routeFetch({ "GET /transport/my": ok([]) });
    wrap(<TransportFamily />, "ur");
    expect(await screen.findByText("آپ کے بچے کے لیے کوئی اسکول وین مقرر نہیں")).toBeInTheDocument();
  });
});

describe("alumni", () => {
  it("only https links are rendered as links", () => {
    expect(safeHttps("https://www.linkedin.com/in/a")).toBe("https://www.linkedin.com/in/a");
    for (const bad of ["http://www.linkedin.com/in/a", "javascript:alert(1)", "data:text/html,x", "https://u:p@evil.example/", "", null, 7]) expect(safeHttps(bad)).toBeNull();
  });

  it("a directory card shows exactly what the alumnus shared", () => {
    wrap(<AlumnusCard person={{ id: "a1", name: "Ayesha Malik", batchYear: 2024, currentCity: "Karachi", occupation: null, organization: null, university: null, linkedinUrl: "javascript:alert(1)", mentorshipOptIn: false }} />);
    expect(screen.getByText("Ayesha Malik")).toBeInTheDocument();
    expect(screen.getByText(/batch of 2024/i)).toBeInTheDocument();
    expect(screen.getByText("Karachi")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/offers mentorship/i)).toBeNull();
  });

  it("the directory sends its filters to the API", async () => {
    auth.user.role = "ALUMNI";
    const { calls } = routeFetch({
      "GET /alumni/batches": ok([{ batchYear: 2024, count: 3 }]),
      "GET /alumni/directory": ok([{ id: "a1", name: "Bilal Malik", batchYear: 2024, currentCity: "Lahore", linkedinUrl: "https://www.linkedin.com/in/bilal", mentorshipOptIn: true, mentorshipTopics: "CSS exam" }], { page: 1, limit: 24, total: 1, totalPages: 1 }),
    });
    wrap(<AlumniDirectory />);
    expect(await screen.findByText("Bilal Malik")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /linkedin profile/i })).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(screen.getByText("CSS exam")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: /batch/i }), { target: { value: "2024" } });
    await waitFor(() => expect(calls.some((c) => c.path === "/alumni/directory" && c.query.get("batch") === "2024")).toBe(true));
  });

  it("a student asks a mentor for guidance", async () => {
    auth.user.role = "STUDENT";
    const { calls } = routeFetch({
      "GET /alumni/mentors": ok([{ id: "m1", name: "Ayesha Malik", batchYear: 2023, mentorshipOptIn: true, mentorshipTopics: "Computer science" }], { page: 1, limit: 48, total: 1, totalPages: 1 }),
      "POST /alumni/mentorship/requests": ok({ id: "r1", status: "PENDING_ADMIN" }),
    });
    wrap(<MentorList />);
    fireEvent.click(await screen.findByRole("button", { name: /ask for guidance/i }));
    fireEvent.change(await screen.findByLabelText(/topic/i), { target: { value: "Admissions" } });
    fireEvent.change(screen.getByLabelText(/your message/i), { target: { value: "How should I prepare for the test?" } });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ mentorId: "m1", topic: "Admissions", message: "How should I prepare for the test?" }));
  });

  it("an event card offers RSVP to alumni only; a pending post shows its status", () => {
    auth.user.role = "ALUMNI";
    const event = { id: "p1", kind: "EVENT", status: "APPROVED", title: "Reunion 2027", content: "Dinner", eventAt: "2027-03-14T14:00:00Z", goingCount: 4, commentCount: 2, myRsvp: "GOING", author: { name: "Principal" }, createdAt: new Date().toISOString(), applyUrl: "http://insecure.example" };
    const { unmount } = wrap(<PostCard post={event} canDiscuss />);
    expect(screen.getByRole("button", { name: "Going" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/4 going/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /comments \(2\)/i })).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull(); // http link is not rendered
    unmount();
    auth.user.role = "STUDENT";
    wrap(<PostCard post={{ ...event, kind: "JOB", status: "PENDING", eventAt: null }} canDiscuss={false} />);
    expect(screen.queryByRole("button", { name: "Going" })).toBeNull();
    expect(screen.getByText(/waiting for review/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /comments/i })).toBeNull();
  });
});
