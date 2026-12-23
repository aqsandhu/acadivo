/**
 * Wave 4 security review — narrow roles (DRIVER, ALUMNI), live location and the alumni network.
 *   - a driver reaches only their own van / trip and sees riders as first name + stop, nothing else;
 *   - live position only during an active trip, only to that van's families + staff, and a
 *     stale socket subscription is dropped before the next trip goes live (W4-9);
 *   - the alumni directory honours the opt-in in every list, search, filter and count;
 *   - alumni job posts are moderated (also after an edit); students see approved jobs only.
 */
import "../setup/env";
import http from "http";
import type { Socket as ClientSocket } from "socket.io-client";
import { app, request, prisma, getApp, loginAs, Session } from "../helpers";
import { closeServer, connect, emitAck, expectNoEvent, listen, waitFor } from "../realtime.helpers";
import { closeRealtime, initRealtime, SOCKET_EVENTS } from "../../src/realtime";
import { makeVanSchool, VanSchool, STOPS } from "../phase2/transport.fixtures";

const T = "/api/v1/transport";
const A = "/api/v1/alumni";
const API = "/api/v1";

let V: VanSchool;
let W: VanSchool; // another school

beforeAll(async () => {
  V = await makeVanSchool();
  W = await makeVanSchool();
}, 90000);
afterAll(async () => {
  await prisma.$disconnect();
});

const SENSITIVE = /cnic|bForm|fee|balance|grade|marks|percentage|result|address|dateOfBirth|passwordHash|email/i;
function keysDeep(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => keysDeep(x, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) (out.add(k), keysDeep(x, out));
  return out;
}

describe("DRIVER", () => {
  it("can reach transport only — every other module refuses", async () => {
    for (const url of ["/student/profile", "/parent/children", "/teacher/dashboard", "/fee/records", "/result", "/qa/questions", "/communication/conversations", "/library/books", "/canteen/menu", "/alumni/directory", "/billing/plans", "/live-classes", "/ptm/bookings", "/school-admin/students", "/export/students"]) {
      const res = await request(app).get(`${API}${url}`).set(V.driver.auth);
      expect([url, res.status]).toEqual([url, 403]);
    }
    const ai = await request(app).post(`${API}/ai/student/questions/00000000-0000-4000-8000-000000000000/verify`).set(V.driver.auth).send({});
    expect(ai.status).toBe(403);
  });

  it("sees each rider as a first name + stop only: no IDs, phones, CNIC, fees, grades or addresses", async () => {
    await prisma.user.updateMany({ where: { id: { in: V.students.map((s) => s.user.id) } }, data: { address: "House 7, Street 9", phone: "+923001112233" } });
    const res = await request(app).get(`${T}/driver/me`).set(V.driver.auth);
    expect(res.status).toBe(200);
    const riders = res.body.data.vehicles[0].routes[0].students;
    expect(riders).toHaveLength(2);
    for (const r of riders) expect(Object.keys(r).sort()).toEqual(["avatar", "name", "stopId", "studentId"]);
    const text = JSON.stringify(res.body);
    for (const leak of ["House 7", "+923001112233", "3001112233", V.students[0].user.uniqueId, V.parents[0].user.uniqueId]) expect([leak, text.includes(leak)]).toEqual([leak, false]);
    expect([...keysDeep(res.body.data)].filter((k) => SENSITIVE.test(k))).toEqual([]);
  });

  it("another driver (same school or not) cannot start, feed, mark, delay, end or read a van's trip", async () => {
    const other = await loginAs("DRIVER", { tenantId: V.tenantId });
    expect((await request(app).post(`${T}/driver/trips`).set(other.auth).send({ type: "PICKUP", vehicleId: V.vehicleId })).status).toBe(403);
    const trip = await request(app).post(`${T}/driver/trips`).set(V.driver.auth).send({ type: "PICKUP" });
    expect(trip.status).toBe(201);
    const id = trip.body.data.id;
    for (const who of [other, W.driver]) {
      const want = who === other ? 403 : 404;
      expect((await request(app).post(`${T}/driver/trips/${id}/location`).set(who.auth).send({ lat: 31.5, lng: 74.3 })).status).toBe(want);
      expect((await request(app).post(`${T}/driver/trips/${id}/riders/${V.students[0].user.id}`).set(who.auth).send({ status: "BOARDED" })).status).toBe(want);
      expect((await request(app).post(`${T}/driver/trips/${id}/delay`).set(who.auth).send({ minutes: 10 })).status).toBe(want);
      expect((await request(app).post(`${T}/driver/trips/${id}/end`).set(who.auth).send({})).status).toBe(want);
      expect((await request(app).get(`${T}/trips/${id}`).set(who.auth)).status).toBe(want);
    }
    // the van's own driver cannot mark a child who is not on the trip
    expect((await request(app).post(`${T}/driver/trips/${id}/riders/${V.students[2].user.id}`).set(V.driver.auth).send({ status: "BOARDED" })).status).toBe(404);
    expect((await request(app).post(`${T}/driver/trips/${id}/end`).set(V.driver.auth).send({})).status).toBe(200);
  });

  it("GPS input is bounded (coordinates, batch size, clock)", async () => {
    const trip = await request(app).post(`${T}/driver/trips`).set(V.driver.auth).send({ type: "DROP" });
    const id = trip.body.data.id;
    for (const body of [{ lat: 91, lng: 0 }, { lat: 0, lng: 181 }, { lat: "31", lng: 74 }, { points: Array.from({ length: 61 }, () => ({ lat: 31, lng: 74 })) }, { points: [] }]) {
      expect((await request(app).post(`${T}/driver/trips/${id}/location`).set(V.driver.auth).send(body)).status).toBe(400);
    }
    const future = await request(app).post(`${T}/driver/trips/${id}/location`).set(V.driver.auth).send({ lat: 31.5, lng: 74.3, recordedAt: new Date(Date.now() + 3600000).toISOString() });
    expect(future.status).toBe(400);
    await request(app).post(`${T}/driver/trips/${id}/end`).set(V.driver.auth).send({}).expect(200);
  });
});

describe("live location", () => {
  it("is visible only while the trip is active — never after it ends", async () => {
    const trip = await request(app).post(`${T}/driver/trips`).set(V.driver.auth).send({ type: "PICKUP" });
    const id = trip.body.data.id;
    await request(app).post(`${T}/driver/trips/${id}/location`).set(V.driver.auth).send({ lat: STOPS[0].lat + 0.05, lng: STOPS[0].lng }).expect(200);
    const live = await request(app).get(`${T}/my`).set(V.parents[0].auth);
    expect(live.body.data[0].activeTrip.last).toMatchObject({ lat: expect.any(Number), lng: expect.any(Number) });
    // a family whose child does not ride sees nothing of this van
    const stranger = await request(app).get(`${T}/trips/${id}`).set(V.parents[2].auth);
    expect(stranger.status).toBe(403);
    expect((await request(app).get(`${T}/trips/${id}`).set(W.parents[0].auth)).status).toBe(404);

    await request(app).post(`${T}/driver/trips/${id}/end`).set(V.driver.auth).send({}).expect(200);
    const after = await request(app).get(`${T}/my`).set(V.parents[0].auth);
    expect(after.body.data[0].activeTrip).toBeNull();
    const old = await request(app).get(`${T}/trips/${id}`).set(V.parents[0].auth);
    expect(old.status).toBe(200);
    expect(old.body.data.last).toBeNull();
    expect(JSON.stringify(old.body.data.riders)).not.toMatch(/"eta":\{/);
    expect((await request(app).get(`${T}/fleet/live`).set(V.admin.auth)).body.data.trips).toHaveLength(0);
    // only school staff read the stored track
    expect((await request(app).get(`${T}/trips/${id}`).set(V.admin.auth)).body.data.track.length).toBeGreaterThan(0);
    expect(old.body.data.track).toBeUndefined();
  });

  describe("sockets", () => {
    let server: http.Server;
    let url: string;
    const sockets: ClientSocket[] = [];
    const open = async (s: Session) => {
      const sock = await connect(url, { token: s.token });
      sockets.push(sock);
      return sock;
    };
    beforeAll(async () => {
      server = http.createServer(getApp());
      initRealtime(server, { redisUrl: null });
      url = await listen(server);
    });
    afterAll(async () => {
      sockets.forEach((s) => s.close());
      await closeRealtime();
      await closeServer(server);
    });

    it("a parent cannot subscribe to another van by guessing its id", async () => {
      const sock = await open(V.parents[0]);
      expect(await emitAck(sock, SOCKET_EVENTS.TRANSPORT_SUBSCRIBE, { vehicleId: W.vehicleId })).toEqual({ ok: false, error: "FORBIDDEN" });
      expect(await emitAck(sock, SOCKET_EVENTS.TRANSPORT_SUBSCRIBE, { vehicleId: "00000000-0000-4000-8000-000000000000" })).toEqual({ ok: false, error: "FORBIDDEN" });
      expect(await emitAck(sock, SOCKET_EVENTS.TRANSPORT_SUBSCRIBE, { vehicleId: { $ne: null } })).toEqual({ ok: false, error: "INVALID_PAYLOAD" });
    });

    it("a subscription that is no longer allowed is dropped before the next trip goes live — W4-9", async () => {
      const keeps = await open(V.parents[0]);
      const unlinked = await open(V.parents[1]);
      expect((await emitAck(keeps, SOCKET_EVENTS.TRANSPORT_SUBSCRIBE, { vehicleId: V.vehicleId })).ok).toBe(true);
      expect((await emitAck(unlinked, SOCKET_EVENTS.TRANSPORT_SUBSCRIBE, { vehicleId: V.vehicleId })).ok).toBe(true);
      // the school unlinks parent 2 from the child (no transport change, so nothing evicted them)
      await prisma.studentParent.updateMany({ where: { parentId: V.parents[1].user.id }, data: { isDeleted: true } });
      try {
        const started = waitFor(keeps, SOCKET_EVENTS.TRANSPORT_TRIP);
        const quiet = expectNoEvent(unlinked, SOCKET_EVENTS.TRANSPORT_TRIP, 600);
        const trip = await request(app).post(`${T}/driver/trips`).set(V.driver.auth).send({ type: "PICKUP" });
        expect(trip.status).toBe(201);
        expect((await started).tripId).toBe(trip.body.data.id);
        expect(await quiet).toBe(true);
        const quietLoc = expectNoEvent(unlinked, SOCKET_EVENTS.TRANSPORT_LOCATION, 600);
        const loc = waitFor(keeps, SOCKET_EVENTS.TRANSPORT_LOCATION);
        await request(app).post(`${T}/driver/trips/${trip.body.data.id}/location`).set(V.driver.auth).send({ lat: 31.6, lng: 74.3 }).expect(200);
        await loc;
        expect(await quietLoc).toBe(true);
        await request(app).post(`${T}/driver/trips/${trip.body.data.id}/end`).set(V.driver.auth).send({}).expect(200);
      } finally {
        await prisma.studentParent.updateMany({ where: { parentId: V.parents[1].user.id }, data: { isDeleted: false } });
      }
    });
  });
});

describe("ALUMNI", () => {
  let visible: Session;
  let hidden: Session;
  let partial: Session;

  beforeAll(async () => {
    const mk = async (firstName: string, profile: Record<string, unknown>) => {
      const s = await loginAs("ALUMNI", { tenantId: V.tenantId, firstName, lastName: "Qureshi" });
      await prisma.alumniProfile.upsert({
        where: { userId: s.user.id },
        create: { userId: s.user.id, tenantId: V.tenantId, batchYear: 2019, formerStudentId: `STD-${V.code}-9${Math.floor(Math.random() * 900 + 100)}`, ...profile },
        update: { batchYear: 2019, ...profile },
      });
      return s;
    };
    visible = await mk("Visible", { showInDirectory: true, showCity: true, currentCity: "Lahore", occupation: "Engineer", showOccupation: true });
    hidden = await mk("Hiddenperson", { showInDirectory: false, showCity: true, currentCity: "Lahore", occupation: "Engineer", showOccupation: true, batchYear: 2011 });
    partial = await mk("Partial", { showInDirectory: true, showCity: false, currentCity: "Karachi", occupation: "Pilot", showOccupation: false, organization: "PIA", linkedinUrl: "https://www.linkedin.com/in/partial" });
  });

  it("reaches only the alumni network and own account", async () => {
    for (const url of ["/student/profile", "/qa/questions", "/canteen/menu", "/library/books", "/transport/my", "/communication/conversations", "/billing/plans", "/live-classes", "/ptm/events", "/parent/children"]) {
      const res = await request(app).get(`${API}${url}`).set(visible.auth);
      expect([url, res.status]).toEqual([url, 403]);
    }
  });

  it("the directory never lists, finds, filters or counts an alumnus who did not opt in", async () => {
    for (const viewer of [visible, V.admin]) {
      for (const qs of ["", "?q=Hiddenperson", "?q=Qureshi", "?city=Lahore", "?profession=Engineer", "?batch=2011", `?q=${hidden.user.uniqueId}`, "?limit=100"]) {
        const res = await request(app).get(`${A}/directory${qs}`).set(viewer.auth);
        expect([qs, res.status]).toEqual([qs, 200]);
        expect([qs, JSON.stringify(res.body).includes("Hiddenperson")]).toEqual([qs, false]);
      }
    }
    const batches = await request(app).get(`${A}/batches`).set(visible.auth);
    expect(batches.body.data.find((b: any) => b.batchYear === 2011)).toBeUndefined();
    // the office still sees every member (including contact details) — that list is staff-only
    expect((await request(app).get(`${A}/members`).set(visible.auth)).status).toBe(403);
    expect(JSON.stringify((await request(app).get(`${A}/members?limit=100`).set(V.admin.auth)).body)).toContain("Hiddenperson");
  });

  it("hidden fields are neither shown nor searchable", async () => {
    const res = await request(app).get(`${A}/directory?q=Partial`).set(visible.auth);
    const card = res.body.data.find((c: any) => c.name.startsWith("Partial"));
    expect(card).toMatchObject({ currentCity: null, occupation: null, organization: null, linkedinUrl: null });
    expect(Object.keys(card)).not.toEqual(expect.arrayContaining(["phone", "email", "uniqueId"]));
    for (const qs of ["?city=Karachi", "?profession=Pilot"]) {
      expect(JSON.stringify((await request(app).get(`${A}/directory${qs}`).set(visible.auth)).body)).not.toContain("Partial");
    }
  });

  it("job posts are moderated before anyone sees them — and again after every edit", async () => {
    const post = await request(app).post(`${A}/posts`).set(visible.auth).send({ kind: "JOB", title: "Junior developer", content: "Apply by mail", applyUrl: "https://jobs.example.pk/1" });
    expect(post.status).toBe(201);
    expect(post.body.data.status).toBe("PENDING");
    const id = post.body.data.id;
    const student = V.students[0];
    expect((await request(app).get(`${A}/posts/${id}`).set(student.auth)).status).toBe(404);
    expect((await request(app).get(`${A}/posts/${id}`).set(partial.auth)).status).toBe(404);
    expect(JSON.stringify((await request(app).get(`${A}/posts?kind=JOB&status=PENDING`).set(student.auth)).body)).not.toContain("Junior developer");
    // alumni cannot post events/news or approve themselves
    expect((await request(app).post(`${A}/posts`).set(visible.auth).send({ kind: "NEWS", title: "Fake news", content: "x" })).status).toBe(403);
    expect((await request(app).post(`${A}/posts/${id}/moderate`).set(visible.auth).send({ decision: "APPROVED" })).status).toBe(403);
    // unsafe links are refused
    for (const applyUrl of ["javascript:alert(1)", "http://jobs.example.pk", "data:text/html,x"]) {
      expect((await request(app).post(`${A}/posts`).set(visible.auth).send({ kind: "JOB", title: "X job", content: "x", applyUrl })).status).toBe(400);
    }
    await request(app).post(`${A}/posts/${id}/moderate`).set(V.admin.auth).send({ decision: "APPROVED" }).expect(200);
    expect((await request(app).get(`${A}/posts/${id}`).set(student.auth)).status).toBe(200);
    // the author edits the approved post → it disappears until approved again
    await request(app).put(`${A}/posts/${id}`).set(visible.auth).send({ applyUrl: "https://phishing.example.pk/login" }).expect(200);
    expect((await request(app).get(`${A}/posts/${id}`).set(student.auth)).status).toBe(404);
    // another alumnus cannot edit or delete it
    expect((await request(app).put(`${A}/posts/${id}`).set(partial.auth).send({ title: "Hijacked" })).status).toBe(403);
    expect((await request(app).delete(`${A}/posts/${id}`).set(partial.auth)).status).toBe(403);
  });

  it("a mentor sees only requests the school approved; the reply reaches the student only once answered", async () => {
    await prisma.alumniProfile.update({ where: { userId: visible.user.id }, data: { mentorshipOptIn: true, mentorshipTopics: "Engineering" } });
    const student = V.students[0];
    const req = await request(app).post(`${A}/mentorship/requests`).set(student.auth).send({ mentorId: visible.user.id, topic: "Careers", message: "Please guide me" });
    expect(req.status).toBe(201);
    expect(JSON.stringify((await request(app).get(`${A}/mentorship/requests`).set(visible.auth)).body)).not.toContain("Please guide me");
    // a student cannot approve, a mentor cannot answer before approval
    expect((await request(app).post(`${A}/mentorship/requests/${req.body.data.id}/decide`).set(student.auth).send({ decision: "APPROVE" })).status).toBe(403);
    expect((await request(app).post(`${A}/mentorship/requests/${req.body.data.id}/respond`).set(visible.auth).send({ accept: true, reply: "call me" })).status).toBe(409);
    // another school's student cannot address this mentor
    expect((await request(app).post(`${A}/mentorship/requests`).set(W.students[0].auth).send({ mentorId: visible.user.id, topic: "Careers", message: "Please guide me" })).status).toBe(404);
  });
});
