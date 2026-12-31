/**
 * Transport tracking (school van GPS): fleet set-up, the DRIVER role and its limits,
 * the trip flow with notifications, what parents may see, and cross-school isolation.
 */
import { app, request, prisma, loginAs, createTenant, createUser, tokenFor, bearer } from "../helpers";
import { notifyLog } from "../../src/modules/academic-common/notify";
import { closeStaleTrips, purgeOldTracks } from "../../src/modules/transport/transport.trips";
import { haversineMeters, simpleEtaProvider, setEtaProvider } from "../../src/modules/transport/transport.geo";
import { FAR, makeVanSchool, STOPS, VanSchool } from "./transport.fixtures";

const T = "/api/v1/transport";
const eventsFor = (userId: string, event: string) => notifyLog.filter((n) => n.userIds.includes(userId) && (n.data as { event?: string } | undefined)?.event === event);

describe("transport — fleet set-up (administration)", () => {
  let S: VanSchool;
  beforeAll(async () => {
    S = await makeVanSchool();
  });

  it("creates a driver account with a DRV- ID that must set its own password", async () => {
    const res = await request(app).post(`${T}/drivers`).set(S.admin.auth).send({ firstName: "Aslam", lastName: "Khan", phone: "03011234567", licenseNumber: "LHR-778899", cnic: "35202-1234567-1" });
    expect(res.status).toBe(201);
    expect(res.body.data.uniqueId).toMatch(new RegExp(`^DRV-${S.code}-\\d{4}$`));
    expect(res.body.data.cnicMasked).not.toContain("1234567");
    const row = await prisma.user.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(row).toMatchObject({ role: "DRIVER", tenantId: S.tenantId, passwordSetupRequired: true });
    const list = await request(app).get(`${T}/drivers`).set(S.principal.auth);
    expect(list.status).toBe(200);
    expect(list.body.data.map((d: { id: string }) => d.id)).toEqual(expect.arrayContaining([res.body.data.id, S.driver.user.id]));
    expect(list.body.meta.total).toBe(2);
  });

  it("rejects an invalid phone, a duplicate plate and a driver from nowhere", async () => {
    expect((await request(app).post(`${T}/drivers`).set(S.admin.auth).send({ firstName: "X", phone: "12" })).status).toBe(400);
    const v = await request(app).get(`${T}/vehicles/${S.vehicleId}`).set(S.admin.auth);
    expect(v.body.data).toMatchObject({ capacity: 12, helperName: "Bashir", driver: { id: S.driver.user.id }, studentsAssigned: 2 });
    const dup = await request(app).post(`${T}/vehicles`).set(S.admin.auth).send({ plateNumber: v.body.data.plateNumber.toLowerCase(), capacity: 10 });
    expect(dup.status).toBe(409);
    const ghost = await request(app).post(`${T}/vehicles`).set(S.admin.auth).send({ plateNumber: "LEB 1", capacity: 10, driverId: S.teacher.user.id });
    expect(ghost.status).toBe(400);
    expect(ghost.body.error.code).toBe("DRIVER_NOT_FOUND");
  });

  it("keeps stops in the given order, and will not drop a stop that still has students", async () => {
    const route = (await request(app).get(`${T}/routes/${S.routeId}`).set(S.admin.auth)).body.data;
    expect(route.stops.map((s: { name: string; sequence: number }) => [s.sequence, s.name])).toEqual(STOPS.map((s, i) => [i + 1, s.name]));
    expect(route.students).toBe(2);
    // reorder: last stop first
    const reordered = [route.stops[2], route.stops[0], route.stops[1]].map((s: { id: string; name: string; lat: number; lng: number }) => ({ id: s.id, name: s.name, lat: s.lat, lng: s.lng }));
    const up = await request(app).put(`${T}/routes/${S.routeId}`).set(S.admin.auth).send({ stops: reordered });
    expect(up.status).toBe(200);
    expect(up.body.data.stops.map((s: { id: string }) => s.id)).toEqual([S.stopIds[2], S.stopIds[0], S.stopIds[1]]);
    const drop = await request(app).put(`${T}/routes/${S.routeId}`).set(S.admin.auth).send({ stops: reordered.slice(0, 1) });
    expect(drop.status).toBe(409);
    expect(drop.body.error.code).toBe("STOP_HAS_STUDENTS");
    const bad = await request(app).post(`${T}/routes`).set(S.admin.auth).send({ name: "Bad", stops: [{ name: "Nowhere", lat: 131, lng: 74 }] });
    expect(bad.status).toBe(400);
  });

  it("links a route to a TRANSPORT fee structure only", async () => {
    const tuition = await prisma.feeStructure.create({ data: { tenantId: S.tenantId, name: "Tuition", feeType: "TUITION", amount: 5000, frequency: "MONTHLY", academicYear: "2026-2027" } });
    const van = await prisma.feeStructure.create({ data: { tenantId: S.tenantId, name: "Van fee", feeType: "TRANSPORT", amount: 3500, frequency: "MONTHLY", academicYear: "2026-2027" } });
    const no = await request(app).put(`${T}/routes/${S.routeId}`).set(S.admin.auth).send({ feeStructureId: tuition.id });
    expect(no.status).toBe(400);
    expect(no.body.error.code).toBe("FEE_NOT_TRANSPORT");
    const yes = await request(app).put(`${T}/routes/${S.routeId}`).set(S.admin.auth).send({ feeStructureId: van.id });
    expect(yes.status).toBe(200);
    expect(yes.body.data.fee).toMatchObject({ id: van.id, amount: 3500, feeType: "TRANSPORT" });
  });

  it("assigns a student to a stop of the route, respects the seat count", async () => {
    const other = await request(app).post(`${T}/routes`).set(S.admin.auth).send({ name: "Second route", stops: [{ name: "Elsewhere", lat: 31.5, lng: 74.3 }] });
    const wrongStop = await request(app).post(`${T}/assignments`).set(S.admin.auth).send({ studentId: S.students[2].user.id, routeId: S.routeId, stopId: other.body.data.stops[0].id });
    expect(wrongStop.status).toBe(400);
    expect(wrongStop.body.error.code).toBe("STOP_NOT_IN_ROUTE");
    await request(app).put(`${T}/vehicles/${S.vehicleId}`).set(S.admin.auth).send({ capacity: 2 });
    const full = await request(app).post(`${T}/assignments`).set(S.admin.auth).send({ studentId: S.students[2].user.id, routeId: S.routeId, stopId: S.stopIds[2] });
    expect(full.status).toBe(409);
    expect(full.body.error.code).toBe("VEHICLE_FULL");
    // moving an already-seated student to another stop is fine
    const move = await request(app).post(`${T}/assignments`).set(S.admin.auth).send({ studentId: S.students[0].user.id, routeId: S.routeId, stopId: S.stopIds[2] });
    expect(move.status).toBe(200);
    expect(move.body.data).toMatchObject({ created: false, stopId: S.stopIds[2] });
    const list = await request(app).get(`${T}/assignments?routeId=${S.routeId}`).set(S.admin.auth);
    expect(list.body.meta.total).toBe(2);
    expect(list.body.data[0].student.name).toBeTruthy();
  });

  it("refuses teachers, students, parents and drivers on set-up endpoints", async () => {
    for (const who of [S.teacher, S.students[0], S.parents[0], S.driver]) {
      for (const [method, url] of [["get", `${T}/vehicles`], ["post", `${T}/routes`], ["get", `${T}/fleet/live`], ["get", `${T}/reports/attendance`], ["get", `${T}/drivers`], ["post", `${T}/assignments`]] as const) {
        const res = await request(app)[method](url).set(who.auth).send({});
        expect([url, res.status, res.body.error?.code]).toEqual([url, 403, "RBAC_FORBIDDEN"]);
      }
    }
  });
});

describe("transport — the DRIVER role is confined to transport + own account", () => {
  let S: VanSchool;
  beforeAll(async () => {
    S = await makeVanSchool();
  });

  it("can read own account and own van, with nothing but a name and a stop per student", async () => {
    expect((await request(app).get("/api/v1/auth/me").set(S.driver.auth)).status).toBe(200);
    expect((await request(app).get("/api/v1/notifications").set(S.driver.auth)).status).toBe(200);
    const me = await request(app).get(`${T}/driver/me`).set(S.driver.auth);
    expect(me.status).toBe(200);
    expect(me.body.data.vehicles).toHaveLength(1);
    const students = me.body.data.vehicles[0].routes[0].students;
    expect(students).toHaveLength(2);
    expect(Object.keys(students[0]).sort()).toEqual(["avatar", "name", "stopId", "studentId"]);
    const text = JSON.stringify(me.body);
    for (const s of S.students) expect(text).not.toContain(s.user.uniqueId);
    for (const p of S.parents) expect(text).not.toContain(p.user.phone);
    expect(me.body.data.activeTrip).toBeNull();
  });

  it("is refused by every other module", async () => {
    const urls = [
      "/api/v1/school-admin/students", "/api/v1/school-admin/teachers", "/api/v1/principal/dashboard", "/api/v1/teacher/classes", "/api/v1/student/dashboard", "/api/v1/parent/children",
      "/api/v1/fee/records", "/api/v1/attendance", "/api/v1/homework", "/api/v1/marks", "/api/v1/exams", "/api/v1/timetable", "/api/v1/qa/questions", "/api/v1/communication/conversations",
      "/api/v1/communication/announcements", "/api/v1/result/grading-schemes", "/api/v1/report/requests", "/api/v1/export/students", "/api/v1/super-admin/schools", "/api/v1/alumni/directory",
      "/api/v1/alumni/posts", `${T}/my`, `${T}/vehicles`, `${T}/trips`,
    ];
    for (const url of urls) {
      const res = await request(app).get(url).set(S.driver.auth);
      expect([url, res.status]).toEqual([url, 403]);
    }
    const upload = await request(app).post("/api/v1/upload").set(S.driver.auth);
    expect(upload.status).toBe(403);
  });

  it("a driver with no vehicle cannot start a trip; another driver cannot touch this van's trip", async () => {
    const idle = await loginAs("DRIVER", { tenantId: S.tenantId });
    const none = await request(app).post(`${T}/driver/trips`).set(idle.auth).send({ type: "PICKUP" });
    expect(none.status).toBe(403);
    expect(none.body.error.code).toBe("NO_VEHICLE");
    const trip = await request(app).post(`${T}/driver/trips`).set(S.driver.auth).send({ type: "PICKUP" });
    expect(trip.status).toBe(201);
    const id = trip.body.data.id;
    for (const [url, body] of [[`${T}/driver/trips/${id}/location`, FAR], [`${T}/driver/trips/${id}/end`, {}], [`${T}/driver/trips/${id}/delay`, { minutes: 10 }], [`${T}/driver/trips/${id}/riders/${S.students[0].user.id}`, { status: "BOARDED" }]] as const) {
      const res = await request(app).post(url).set(idle.auth).send(body);
      expect([url, res.status, res.body.error?.code]).toEqual([url, 403, "NOT_OWNER"]);
    }
    expect((await request(app).get(`${T}/trips/${id}`).set(idle.auth)).status).toBe(403);
    expect((await request(app).post(`${T}/driver/trips/${id}/end`).set(S.driver.auth)).status).toBe(200);
  });

  it("deactivating a driver ends their session and their running trip", async () => {
    const trip = await request(app).post(`${T}/driver/trips`).set(S.driver.auth).send({ type: "DROP" });
    expect(trip.status).toBe(201);
    const off = await request(app).put(`${T}/drivers/${S.driver.user.id}`).set(S.admin.auth).send({ isActive: false });
    expect(off.status).toBe(200);
    expect((await request(app).get(`${T}/driver/me`).set(S.driver.auth)).status).toBe(401);
    const row = await prisma.transportTrip.findUniqueOrThrow({ where: { id: trip.body.data.id } });
    expect(row.status).toBe("CANCELLED");
  });
});

describe("transport — a morning pickup, start to end", () => {
  let S: VanSchool;
  let tripId: string;
  const [ali, sara, hamza] = [0, 1, 2];
  beforeAll(async () => {
    S = await makeVanSchool();
    notifyLog.length = 0;
  });
  afterAll(() => setEtaProvider());

  it("start: riders are the assigned students; their parents are told; only one trip at a time", async () => {
    const res = await request(app).post(`${T}/driver/trips`).set(S.driver.auth).send({ type: "PICKUP" });
    expect(res.status).toBe(201);
    tripId = res.body.data.id;
    expect(res.body.data).toMatchObject({ status: "ACTIVE", type: "PICKUP", last: null });
    expect(res.body.data.riders.map((r: { studentId: string; status: string }) => [r.studentId, r.status]).sort()).toEqual([[S.students[ali].user.id, "WAITING"], [S.students[sara].user.id, "WAITING"]].sort());
    expect(eventsFor(S.parents[ali].user.id, "trip_started")).toHaveLength(1);
    expect(eventsFor(S.parents[sara].user.id, "trip_started")).toHaveLength(1);
    expect(eventsFor(S.parents[hamza].user.id, "trip_started")).toHaveLength(0);
    expect(notifyLog.every((n) => n.type === "TRANSPORT")).toBe(true);
    const again = await request(app).post(`${T}/driver/trips`).set(S.driver.auth).send({ type: "DROP" });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("TRIP_ALREADY_ACTIVE");
  });

  it("no position is shown before the first GPS point", async () => {
    const my = await request(app).get(`${T}/my`).set(S.parents[ali].auth);
    expect(my.status).toBe(200);
    expect(my.body.data).toHaveLength(1);
    expect(my.body.data[0].activeTrip).toMatchObject({ tripId, last: null, riderStatus: "WAITING", eta: null });
  });

  it("GPS: validates points, stores the track, updates the live position and the ETA", async () => {
    expect((await request(app).post(`${T}/driver/trips/${tripId}/location`).set(S.driver.auth).send({ lat: 95, lng: 74 })).status).toBe(400);
    expect((await request(app).post(`${T}/driver/trips/${tripId}/location`).set(S.driver.auth).send({ lat: 31.5, lng: 74.3, recordedAt: new Date(Date.now() + 3600000).toISOString() })).status).toBe(400);
    const res = await request(app).post(`${T}/driver/trips/${tripId}/location`).set(S.driver.auth).send({ ...FAR, speed: 8, heading: 180, accuracy: 6 });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ accepted: 1, tripStatus: "ACTIVE" });
    expect(await prisma.transportPosition.count({ where: { tripId } })).toBe(1);
    const my = await request(app).get(`${T}/my`).set(S.parents[ali].auth);
    const trip = my.body.data[0].activeTrip;
    expect(trip.last).toMatchObject({ lat: FAR.lat, lng: FAR.lng, speed: 8 });
    const straight = haversineMeters(FAR, STOPS[0]);
    expect(trip.eta.distanceMeters).toBeGreaterThan(straight);
    expect(trip.eta.etaSeconds).toBe(simpleEtaProvider.estimate(FAR, STOPS[0], { speedMps: 8 } as never)["etaSeconds" as never]);
    expect(eventsFor(S.parents[ali].user.id, "van_approaching")).toHaveLength(0);
  });

  it("the ETA engine is pluggable (a routing API can replace the estimate)", async () => {
    setEtaProvider({ estimate: () => ({ distanceMeters: 4242, etaSeconds: 999 }) });
    const my = await request(app).get(`${T}/my`).set(S.parents[ali].auth);
    expect(my.body.data[0].activeTrip.eta).toMatchObject({ distanceMeters: 4242, etaSeconds: 999 });
    setEtaProvider();
  });

  it("approaching: the parent of the next stop is told once, nobody else", async () => {
    const near = { lat: STOPS[0].lat + 0.004, lng: STOPS[0].lng }; // ≈ 450 m from Ali's stop, ≈ 2 km from Sara's
    const batch = await request(app).post(`${T}/driver/trips/${tripId}/location`).set(S.driver.auth).send({ points: [{ ...near, speed: 5, recordedAt: new Date(Date.now() - 5000).toISOString() }, { ...near, speed: 5 }] });
    expect(batch.status).toBe(200);
    expect(batch.body.data.accepted).toBe(2);
    await request(app).post(`${T}/driver/trips/${tripId}/location`).set(S.driver.auth).send({ ...near, speed: 5 });
    const hits = eventsFor(S.parents[ali].user.id, "van_approaching");
    expect(hits).toHaveLength(1);
    expect(hits[0].body).toContain(STOPS[0].name);
    expect(hits[0].userIds).toEqual([S.parents[ali].user.id]);
    expect(eventsFor(S.parents[sara].user.id, "van_approaching")).toHaveLength(0);
  });

  it("parents see their own child's van only", async () => {
    const mine = await request(app).get(`${T}/trips/${tripId}`).set(S.parents[ali].auth);
    expect(mine.status).toBe(200);
    expect(mine.body.data.riders.map((r: { studentId: string }) => r.studentId)).toEqual([S.students[ali].user.id]);
    expect(JSON.stringify(mine.body)).not.toContain(S.students[sara].user.id);
    expect(mine.body.data.track).toBeUndefined();
    const stranger = await request(app).get(`${T}/trips/${tripId}`).set(S.parents[hamza].auth);
    expect(stranger.status).toBe(403);
    expect(stranger.body.error.code).toBe("NOT_OWNER");
    expect((await request(app).get(`${T}/my`).set(S.parents[hamza].auth)).body.data).toEqual([]);
    const student = await request(app).get(`${T}/my`).set(S.students[ali].auth);
    expect(student.body.data[0].driver).toMatchObject({ name: "Rashid Driver", phone: null });
    expect((await request(app).get(`${T}/my`).set(S.parents[ali].auth)).body.data[0].driver.phone).toBe(S.driver.user.phone);
    expect((await request(app).get(`${T}/my/history?studentId=${S.students[sara].user.id}`).set(S.parents[ali].auth)).status).toBe(403);
  });

  it("boarding: the child's parents are told; a stranger to the trip cannot be marked", async () => {
    const res = await request(app).post(`${T}/driver/trips/${tripId}/riders/${S.students[ali].user.id}`).set(S.driver.auth).send({ status: "BOARDED" });
    expect(res.status).toBe(200);
    const hits = eventsFor(S.parents[ali].user.id, "child_boarded");
    expect(hits).toHaveLength(1);
    expect(hits[0].body).toMatch(/Ali boarded Van 1 \(LEA \d+\) at /); // never "van Van 1"
    // repeating the same mark does not notify twice
    await request(app).post(`${T}/driver/trips/${tripId}/riders/${S.students[ali].user.id}`).set(S.driver.auth).send({ status: "BOARDED" });
    expect(eventsFor(S.parents[ali].user.id, "child_boarded")).toHaveLength(1);
    const notOnTrip = await request(app).post(`${T}/driver/trips/${tripId}/riders/${S.students[hamza].user.id}`).set(S.driver.auth).send({ status: "BOARDED" });
    expect(notOnTrip.status).toBe(404);
    expect((await request(app).post(`${T}/driver/trips/${tripId}/riders/${S.students[ali].user.id}`).set(S.driver.auth).send({ status: "FLYING" })).status).toBe(400);
  });

  it("delay: only families still waiting are told", async () => {
    const res = await request(app).post(`${T}/driver/trips/${tripId}/delay`).set(S.driver.auth).send({ minutes: 15, note: "Traffic at Kalma Chowk" });
    expect(res.status).toBe(200);
    expect(res.body.data.notified).toBe(1);
    expect(eventsFor(S.parents[sara].user.id, "delay")[0].body).toContain("15 min late: Traffic at Kalma Chowk");
    expect(eventsFor(S.parents[ali].user.id, "delay")).toHaveLength(0);
  });

  it("staff see the live fleet; the office can read the trip with riders and track", async () => {
    const live = await request(app).get(`${T}/fleet/live`).set(S.principal.auth);
    expect(live.status).toBe(200);
    expect(live.body.data).toMatchObject({ vehiclesTotal: 1, onTrip: 1 });
    expect(live.body.data.trips[0]).toMatchObject({ tripId, delayMinutes: 15, counts: { total: 2, boarded: 1, waiting: 1 }, driver: { name: "Rashid Driver" } });
    expect(live.body.data.trips[0].last.lat).toBeCloseTo(STOPS[0].lat + 0.004, 5);
    const detail = await request(app).get(`${T}/trips/${tripId}`).set(S.admin.auth);
    expect(detail.body.data.riders).toHaveLength(2);
    expect(detail.body.data.track).toHaveLength(4);
  });

  it("end: children on board have reached school; the position disappears for everyone", async () => {
    await request(app).post(`${T}/driver/trips/${tripId}/riders/${S.students[sara].user.id}`).set(S.driver.auth).send({ status: "ABSENT" });
    expect(eventsFor(S.parents[sara].user.id, "child_absent")).toHaveLength(1);
    const end = await request(app).post(`${T}/driver/trips/${tripId}/end`).set(S.driver.auth);
    expect(end.status).toBe(200);
    expect(eventsFor(S.parents[ali].user.id, "child_dropped")).toHaveLength(1);
    const late = await request(app).post(`${T}/driver/trips/${tripId}/location`).set(S.driver.auth).send(FAR);
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe("TRIP_NOT_ACTIVE");
    expect((await request(app).get(`${T}/my`).set(S.parents[ali].auth)).body.data[0].activeTrip).toBeNull();
    expect((await request(app).get(`${T}/fleet/live`).set(S.admin.auth)).body.data.onTrip).toBe(0);
    const after = await request(app).get(`${T}/trips/${tripId}`).set(S.parents[ali].auth);
    expect(after.body.data).toMatchObject({ status: "COMPLETED", last: null });
    expect(after.body.data.riders[0]).toMatchObject({ status: "DROPPED", eta: null });
    expect((await request(app).post(`${T}/driver/trips/${tripId}/end`).set(S.driver.auth)).status).toBe(409);
  });

  it("history and the van attendance report", async () => {
    const trips = await request(app).get(`${T}/trips?status=COMPLETED`).set(S.admin.auth);
    expect(trips.body.meta.total).toBe(1);
    expect(trips.body.data[0].counts).toMatchObject({ dropped: 1, absent: 1 });
    const report = await request(app).get(`${T}/reports/attendance?routeId=${S.routeId}`).set(S.principal.auth);
    expect(report.status).toBe(200);
    expect(report.body.data.totals).toMatchObject({ trips: 1, records: 2, rode: 1, absent: 1 });
    expect(report.body.data.students.find((s: { studentId: string }) => s.studentId === S.students[ali].user.id)).toMatchObject({ trips: 1, rode: 1, absent: 0 });
    const history = await request(app).get(`${T}/my/history`).set(S.parents[sara].auth);
    expect(history.body.data).toHaveLength(1);
    expect(history.body.data[0]).toMatchObject({ status: "ABSENT", type: "PICKUP" });
  });

  it("afternoon drop: boarded at school, approaching and dropped at the home stop", async () => {
    notifyLog.length = 0;
    const res = await request(app).post(`${T}/driver/trips`).set(S.driver.auth).send({ type: "DROP" });
    const id = res.body.data.id;
    await request(app).post(`${T}/driver/trips/${id}/riders/${S.students[ali].user.id}`).set(S.driver.auth).send({ status: "BOARDED" });
    await request(app).post(`${T}/driver/trips/${id}/location`).set(S.driver.auth).send({ lat: STOPS[0].lat, lng: STOPS[0].lng + 0.001 });
    expect(eventsFor(S.parents[ali].user.id, "van_approaching")).toHaveLength(1);
    expect(eventsFor(S.parents[sara].user.id, "van_approaching")).toHaveLength(0); // not on board
    await request(app).post(`${T}/driver/trips/${id}/riders/${S.students[ali].user.id}`).set(S.driver.auth).send({ status: "DROPPED" });
    expect(eventsFor(S.parents[ali].user.id, "child_dropped")[0].body).toContain(`dropped at ${STOPS[0].name}`);
    // the office can end a trip too
    expect((await request(app).post(`${T}/trips/${id}/end`).set(S.admin.auth)).status).toBe(200);
  });

  it("V14: the office ends a trip with a child on board only after seeing the names; not 'completed', parents are told", async () => {
    notifyLog.length = 0;
    const res = await request(app).post(`${T}/driver/trips`).set(S.driver.auth).send({ type: "DROP" });
    const id = res.body.data.id;
    await request(app).post(`${T}/driver/trips/${id}/riders/${S.students[ali].user.id}`).set(S.driver.auth).send({ status: "BOARDED" });
    const first = await request(app).post(`${T}/trips/${id}/end`).set(S.admin.auth).send({});
    expect(first.status).toBe(409);
    expect(first.body.error.code).toBe("CHILDREN_ON_BOARD");
    expect(first.body.error.details.students).toHaveLength(1);
    expect(first.body.error.details.students[0].studentId).toBe(S.students[ali].user.id);
    expect(first.body.error.details.students[0].name.length).toBeGreaterThan(0);
    expect(eventsFor(S.parents[ali].user.id, "trip_ended_by_office")).toHaveLength(0);

    const end = await request(app).post(`${T}/trips/${id}/end`).set(S.admin.auth).send({ confirmOnBoard: true });
    expect(end.status).toBe(200);
    expect(end.body.data).toMatchObject({ status: "CANCELLED", endedReason: "Trip ended by the office with children still on board" });
    const told = eventsFor(S.parents[ali].user.id, "trip_ended_by_office");
    expect(told).toHaveLength(1);
    expect(told[0].body).toContain("contact the school");
    expect(eventsFor(S.parents[sara].user.id, "trip_ended_by_office")).toHaveLength(0); // was not on board
    expect(eventsFor(S.parents[ali].user.id, "child_dropped")).toHaveLength(0);
    const detail = await request(app).get(`${T}/trips/${id}`).set(S.admin.auth);
    expect(detail.body.data).toMatchObject({ status: "CANCELLED", endedReason: "Trip ended by the office with children still on board" });
    expect((await request(app).get(`${T}/fleet/live`).set(S.admin.auth)).body.data.onTrip).toBe(0);
  });
});

describe("transport — safety nets and school isolation", () => {
  let A: VanSchool;
  let B: VanSchool;
  beforeAll(async () => {
    A = await makeVanSchool();
    B = await makeVanSchool();
  });

  it("another school's staff, driver and parents cannot read or drive this van", async () => {
    const trip = await request(app).post(`${T}/driver/trips`).set(A.driver.auth).send({ type: "PICKUP" });
    const id = trip.body.data.id;
    await request(app).post(`${T}/driver/trips/${id}/location`).set(A.driver.auth).send(FAR);
    for (const who of [B.admin, B.principal]) {
      expect((await request(app).get(`${T}/vehicles/${A.vehicleId}`).set(who.auth)).status).toBe(404);
      expect((await request(app).get(`${T}/routes/${A.routeId}`).set(who.auth)).status).toBe(404);
      expect((await request(app).get(`${T}/trips/${id}`).set(who.auth)).status).toBe(404);
      expect((await request(app).post(`${T}/trips/${id}/end`).set(who.auth)).status).toBe(404);
      expect((await request(app).put(`${T}/vehicles/${A.vehicleId}`).set(who.auth).send({ capacity: 1 })).status).toBe(404);
      expect((await request(app).delete(`${T}/drivers/${A.driver.user.id}`).set(who.auth)).status).toBe(404);
      const cross = await request(app).post(`${T}/assignments`).set(who.auth).send({ studentId: B.students[2].user.id, routeId: A.routeId, stopId: A.stopIds[0] });
      expect(cross.status).toBe(404);
      const foreignStudent = await request(app).post(`${T}/assignments`).set(who.auth).send({ studentId: A.students[2].user.id, routeId: B.routeId, stopId: B.stopIds[0] });
      expect(foreignStudent.status).toBe(404);
      const fleet = await request(app).get(`${T}/fleet/live`).set(who.auth);
      expect(fleet.body.data.onTrip).toBe(0);
      expect((await request(app).get(`${T}/vehicles?tenantId=${A.tenantId}`).set(who.auth)).status).toBe(403);
    }
    expect((await request(app).post(`${T}/driver/trips/${id}/location`).set(B.driver.auth).send(FAR)).status).toBe(404);
    expect((await request(app).get(`${T}/trips/${id}`).set(B.parents[0].auth)).status).toBe(404);
    const vehicleB = await request(app).put(`${T}/vehicles/${B.vehicleId}`).set(B.admin.auth).send({ driverId: A.driver.user.id });
    expect(vehicleB.status).toBe(400);
    expect((await prisma.transportVehicle.findUniqueOrThrow({ where: { id: A.vehicleId } })).capacity).toBe(12);
    await request(app).post(`${T}/driver/trips/${id}/end`).set(A.driver.auth);
  });

  it("a trip nobody ended is closed automatically (no van stays live)", async () => {
    const trip = await request(app).post(`${T}/driver/trips`).set(A.driver.auth).send({ type: "DROP" });
    const id = trip.body.data.id;
    await request(app).post(`${T}/driver/trips/${id}/location`).set(A.driver.auth).send(FAR);
    expect(await closeStaleTrips()).toBe(0);
    expect(await closeStaleTrips(new Date(Date.now() + 2 * 3600000))).toBeGreaterThanOrEqual(1);
    const row = await prisma.transportTrip.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ status: "CANCELLED", endedReason: "Closed automatically: no GPS update" });
    expect((await request(app).get(`${T}/my`).set(A.parents[0].auth)).body.data[0].activeTrip).toBeNull();
  });

  it("the GPS track is deleted after the retention period (default 30 days)", async () => {
    const trip = await prisma.transportTrip.findFirstOrThrow({ where: { tenantId: A.tenantId, status: "CANCELLED" } });
    const before = await prisma.transportPosition.count({ where: { tripId: trip.id } });
    expect(before).toBeGreaterThan(0);
    expect(await purgeOldTracks(new Date(Date.now() + 29 * 86400000))).toBe(0);
    await purgeOldTracks(new Date(Date.now() + 31 * 86400000));
    expect(await prisma.transportPosition.count({ where: { tripId: trip.id } })).toBe(0);
    const row = await prisma.transportTrip.findUniqueOrThrow({ where: { id: trip.id } });
    expect([row.lastLat, row.lastLng]).toEqual([null, null]);
  });

  it("removing a vehicle or a route keeps history and frees the plate", async () => {
    const v = (await request(app).get(`${T}/vehicles/${B.vehicleId}`).set(B.admin.auth)).body.data;
    expect((await request(app).delete(`${T}/routes/${B.routeId}`).set(B.admin.auth)).status).toBe(200);
    expect((await request(app).get(`${T}/my`).set(B.parents[0].auth)).body.data).toEqual([]);
    expect((await request(app).delete(`${T}/vehicles/${B.vehicleId}`).set(B.admin.auth)).status).toBe(200);
    expect((await request(app).get(`${T}/vehicles`).set(B.admin.auth)).body.meta.total).toBe(0);
    const again = await request(app).post(`${T}/vehicles`).set(B.admin.auth).send({ plateNumber: v.plateNumber, capacity: 8 });
    expect(again.status).toBe(201);
    expect((await request(app).delete(`${T}/drivers/${B.driver.user.id}`).set(B.admin.auth)).status).toBe(200);
    expect((await request(app).get(`${T}/driver/me`).set(B.driver.auth)).status).toBe(401);
  });

  it("a super admin acts inside one named school", async () => {
    const sa = await loginAs("SUPER_ADMIN");
    expect((await request(app).get(`${T}/vehicles`).set(sa.auth)).body.data).toEqual([]);
    const named = await request(app).get(`${T}/vehicles?tenantId=${A.tenantId}`).set(sa.auth);
    expect(named.status).toBe(200);
    expect(named.body.data.map((v: { id: string }) => v.id)).toEqual([A.vehicleId]);
  });
});

// keep imports used
void createTenant;
void createUser;
void tokenFor;
void bearer;

describe("transport — faults found by using the screens (31 Dec 2026)", () => {
  let S: VanSchool;
  beforeAll(async () => {
    S = await makeVanSchool();
  });

  it("V1/V6: a wrong CNIC or helper phone is refused, not dropped silently", async () => {
    const bad = await request(app).post(`${T}/drivers`).set(S.admin.auth).send({ firstName: "Cnic", phone: "03019990001", cnic: "999" });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body.error.details)).toMatch(/Invalid CNIC/);
    const ok = await request(app).post(`${T}/drivers`).set(S.admin.auth).send({ firstName: "Cnic", phone: "03019990001", cnic: "3520212345671" });
    expect(ok.status).toBe(201);
    expect(ok.body.data.cnicMasked).toBeTruthy();
    const helper = await request(app).post(`${T}/vehicles`).set(S.admin.auth).send({ plateNumber: "LEX 77", capacity: 5, helperPhone: "xyz" });
    expect(helper.status).toBe(400);
    expect((await request(app).post(`${T}/vehicles`).set(S.admin.auth).send({ plateNumber: "LEX 77", capacity: 5, helperPhone: "0300-1234567" })).status).toBe(201);
  });

  it("V2/V5: one phone = one driver; a deleted driver leaves the list and frees the phone", async () => {
    const a = await request(app).post(`${T}/drivers`).set(S.admin.auth).send({ firstName: "Twin", phone: "03019990002" });
    expect(a.status).toBe(201);
    const twin = await request(app).post(`${T}/drivers`).set(S.admin.auth).send({ firstName: "Twin Two", phone: "0301-9990002" });
    expect(twin.status).toBe(409);
    expect(twin.body.error.code).toBe("DRIVER_PHONE_EXISTS");
    expect((await request(app).delete(`${T}/drivers/${a.body.data.id}`).set(S.admin.auth)).status).toBe(200);
    const list = await request(app).get(`${T}/drivers`).set(S.admin.auth);
    expect(list.body.data.map((d: { id: string }) => d.id)).not.toContain(a.body.data.id);
    expect(await prisma.user.findFirst({ where: { id: a.body.data.id, isDeleted: true } })).toMatchObject({ isActive: false, isDeleted: true });
    expect((await request(app).post(`${T}/drivers`).set(S.admin.auth).send({ firstName: "Twin Two", phone: "03019990002" })).status).toBe(201);
  });

  it("V7: two routes cannot have the same name", async () => {
    expect((await request(app).post(`${T}/routes`).set(S.admin.auth).send({ name: "Same name route" })).status).toBe(201);
    const dup = await request(app).post(`${T}/routes`).set(S.admin.auth).send({ name: "same NAME route" });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("ROUTE_NAME_EXISTS");
  });

  it("V11/V15: students do not get the helper's phone; the phone's last-known fix counts at trip start", async () => {
    await prisma.transportVehicle.update({ where: { id: S.vehicleId }, data: { helperPhone: "+923001112233" } });
    const kid = await request(app).get(`${T}/my`).set(S.students[0].auth);
    expect(kid.body.data[0].vehicle.helperPhone).toBeNull();
    const parent = await request(app).get(`${T}/my`).set(S.parents[0].auth);
    expect(parent.body.data[0].vehicle.helperPhone).toBe("+923001112233");
    const start = await request(app).post(`${T}/driver/trips`).set(S.driver.auth).send({ type: "PICKUP" });
    expect(start.status).toBe(201);
    const tripId = start.body.data.id;
    const cached = await request(app).post(`${T}/driver/trips/${tripId}/location`).set(S.driver.auth).send({ ...FAR, recordedAt: new Date(Date.now() - 4 * 60_000).toISOString() });
    expect(cached.status).toBe(200);
    const ancient = await request(app).post(`${T}/driver/trips/${tripId}/location`).set(S.driver.auth).send({ ...FAR, recordedAt: new Date(Date.now() - 3 * 3600_000).toISOString() });
    expect(ancient.status).toBe(400);
    await request(app).post(`${T}/driver/trips/${tripId}/end`).set(S.driver.auth).send({});
  });
});
