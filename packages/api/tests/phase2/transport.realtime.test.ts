/**
 * Transport realtime authorization: live positions of a van reach ONLY that vehicle's
 * parents / riders, its driver and the staff of the same school — over real sockets,
 * the real database and the REST endpoints the driver app uses.
 */
import { app, request, getApp, loginAs, Session } from "../helpers";
import http from "http";
import type { Socket as ClientSocket } from "socket.io-client";
import { closeServer, connect, emitAck, expectNoEvent, listen, waitFor } from "../realtime.helpers";
import { closeRealtime, initRealtime, SOCKET_EVENTS } from "../../src/realtime";
import { FAR, makeVanSchool, STOPS, VanSchool } from "./transport.fixtures";

const T = "/api/v1/transport";

describe("transport realtime — who receives a van's position", () => {
  let server: http.Server;
  let url: string;
  let A: VanSchool;
  let B: VanSchool;
  const sockets: ClientSocket[] = [];
  const open = async (s: Session) => {
    const sock = await connect(url, { token: s.token });
    sockets.push(sock);
    return sock;
  };
  const subscribe = (sock: ClientSocket, vehicleId: string) => emitAck(sock, SOCKET_EVENTS.TRANSPORT_SUBSCRIBE, { vehicleId });

  beforeAll(async () => {
    A = await makeVanSchool(); // students[0] + students[1] ride, students[2] does not
    B = await makeVanSchool();
    server = http.createServer(getApp());
    initRealtime(server, { redisUrl: null });
    url = await listen(server);
  }, 60000);

  afterAll(async () => {
    sockets.forEach((s) => s.close());
    await closeRealtime();
    await closeServer(server);
  });

  it("only staff, the van's driver and its riders' families may subscribe", async () => {
    const allowed = [A.principal, A.admin, A.driver, A.parents[0], A.parents[1], A.students[0]];
    for (const who of allowed) {
      const ack = await subscribe(await open(who), A.vehicleId);
      expect([who.user.role, ack.ok, ack.data]).toEqual([who.user.role, true, null]); // no trip → no position
    }
    const otherDriver = await loginAs("DRIVER", { tenantId: A.tenantId });
    const refused = [A.parents[2], A.students[2], A.teacher, otherDriver, B.admin, B.principal, B.parents[0], B.driver];
    for (const who of refused) {
      const ack = await subscribe(await open(who), A.vehicleId);
      expect([who.user.role, who.user.tenantId === A.tenantId, ack]).toEqual([who.user.role, who.user.tenantId === A.tenantId, { ok: false, error: "FORBIDDEN" }]);
    }
    const bad = await emitAck(sockets[0], SOCKET_EVENTS.TRANSPORT_SUBSCRIBE, { vehicleId: "../../etc" });
    expect(bad).toEqual({ ok: false, error: "INVALID_PAYLOAD" });
  });

  it("positions go to the subscribed, authorised sockets and to nobody else", async () => {
    const parent = await open(A.parents[0]);
    const staff = await open(A.admin);
    const stranger = await open(A.parents[2]); // same school, child not on this van
    const teacher = await open(A.teacher);
    const foreignAdmin = await open(B.admin);
    const foreignParent = await open(B.parents[0]);
    const lazyParent = await open(A.parents[1]); // authorised but never subscribed
    await subscribe(parent, A.vehicleId);
    await subscribe(staff, A.vehicleId);
    for (const s of [stranger, teacher, foreignAdmin, foreignParent]) await subscribe(s, A.vehicleId); // all refused
    await subscribe(foreignAdmin, B.vehicleId); // their own van is fine

    const started = Promise.all([waitFor(parent, SOCKET_EVENTS.TRANSPORT_TRIP), waitFor(staff, SOCKET_EVENTS.TRANSPORT_TRIP)]);
    const quietOnStart = Promise.all([stranger, teacher, foreignAdmin, foreignParent].map((s) => expectNoEvent(s, SOCKET_EVENTS.TRANSPORT_TRIP, 400)));
    const trip = await request(app).post(`${T}/driver/trips`).set(A.driver.auth).send({ type: "PICKUP" });
    expect(trip.status).toBe(201);
    const tripId = trip.body.data.id;
    const [toParent] = await started;
    expect(toParent).toMatchObject({ event: "started", tripId, vehicleId: A.vehicleId, status: "ACTIVE", last: null });
    expect(await quietOnStart).toEqual([true, true, true, true]);

    const got = Promise.all([waitFor(parent, SOCKET_EVENTS.TRANSPORT_LOCATION), waitFor(staff, SOCKET_EVENTS.TRANSPORT_LOCATION)]);
    const quiet = Promise.all([stranger, teacher, foreignAdmin, foreignParent, lazyParent].map((s) => expectNoEvent(s, SOCKET_EVENTS.TRANSPORT_LOCATION, 500)));
    const post = await request(app).post(`${T}/driver/trips/${tripId}/location`).set(A.driver.auth).send({ ...FAR, speed: 9, heading: 90 });
    expect(post.status).toBe(200);
    const [p, s] = await got;
    expect(p).toMatchObject({ vehicleId: A.vehicleId, tripId, lat: FAR.lat, lng: FAR.lng, speed: 9, heading: 90 });
    expect(s).toEqual(p);
    expect(await quiet).toEqual([true, true, true, true, true]);

    // a late subscriber gets the current position in the ack
    const late = await subscribe(lazyParent, A.vehicleId);
    expect(late.data).toMatchObject({ event: "snapshot", tripId, last: { lat: FAR.lat, lng: FAR.lng } });
  });

  it("boarding events reach that child's parents and staff, not other families", async () => {
    const trip = (await request(app).get(`${T}/driver/me`).set(A.driver.auth)).body.data.activeTrip;
    const p0 = await open(A.parents[0]);
    const p1 = await open(A.parents[1]);
    const staff = await open(A.principal);
    await subscribe(p1, A.vehicleId);
    const got = Promise.all([waitFor(p0, SOCKET_EVENTS.TRANSPORT_RIDER), waitFor(staff, SOCKET_EVENTS.TRANSPORT_RIDER)]);
    const quiet = expectNoEvent(p1, SOCKET_EVENTS.TRANSPORT_RIDER, 500);
    await request(app).post(`${T}/driver/trips/${trip.id}/riders/${A.students[0].user.id}`).set(A.driver.auth).send({ status: "BOARDED" });
    const [mine] = await got;
    expect(mine).toMatchObject({ tripId: trip.id, studentId: A.students[0].user.id, status: "BOARDED" });
    expect(await quiet).toBe(true);
  });

  it("a family taken off the van stops receiving it at once; unsubscribe works", async () => {
    const trip = (await request(app).get(`${T}/driver/me`).set(A.driver.auth)).body.data.activeTrip;
    const leaving = await open(A.parents[1]);
    const staying = await open(A.parents[0]);
    const gone = await open(A.admin);
    for (const s of [leaving, staying, gone]) expect((await subscribe(s, A.vehicleId)).ok).toBe(true);
    const list = await request(app).get(`${T}/assignments?routeId=${A.routeId}`).set(A.admin.auth);
    const assignment = list.body.data.find((a: { studentId: string }) => a.studentId === A.students[1].user.id);
    expect((await request(app).delete(`${T}/assignments/${assignment.id}`).set(A.admin.auth)).status).toBe(200);
    expect(await emitAck(gone, SOCKET_EVENTS.TRANSPORT_UNSUBSCRIBE, { vehicleId: A.vehicleId })).toEqual({ ok: true });

    const got = waitFor(staying, SOCKET_EVENTS.TRANSPORT_LOCATION);
    const quiet = Promise.all([leaving, gone].map((s) => expectNoEvent(s, SOCKET_EVENTS.TRANSPORT_LOCATION, 500)));
    await request(app).post(`${T}/driver/trips/${trip.id}/location`).set(A.driver.auth).send({ lat: STOPS[1].lat, lng: STOPS[1].lng });
    await got;
    expect(await quiet).toEqual([true, true]);
    expect(await subscribe(leaving, A.vehicleId)).toEqual({ ok: false, error: "FORBIDDEN" });
  });

  it("after the trip ends nothing more is broadcast and a new subscriber gets no position", async () => {
    const trip = (await request(app).get(`${T}/driver/me`).set(A.driver.auth)).body.data.activeTrip;
    const parent = await open(A.parents[0]);
    await subscribe(parent, A.vehicleId);
    const ended = waitFor(parent, SOCKET_EVENTS.TRANSPORT_TRIP);
    expect((await request(app).post(`${T}/driver/trips/${trip.id}/end`).set(A.driver.auth)).status).toBe(200);
    expect(await ended).toMatchObject({ event: "ended", status: "COMPLETED", last: null });
    const quiet = expectNoEvent(parent, SOCKET_EVENTS.TRANSPORT_LOCATION, 400);
    expect((await request(app).post(`${T}/driver/trips/${trip.id}/location`).set(A.driver.auth).send(FAR)).status).toBe(409);
    expect(await quiet).toBe(true);
    const fresh = await subscribe(await open(A.admin), A.vehicleId);
    expect(fresh).toEqual({ ok: true, data: null });
  });
});
