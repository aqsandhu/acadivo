// ═══════════════════════════════════════════════
// Transport trips + live tracking.
//
//   Driver: start a trip (morning PICKUP / afternoon DROP) → post GPS every ~10–15 s →
//           mark each student boarded / dropped → end the trip.
//   Live:   the last position sits on the trip, the track in TransportPosition. Positions are
//           pushed to the vehicle room (transport:location) and are ONLY readable while the
//           trip is ACTIVE; parents see their own child's van, staff see the fleet.
//   Notify: trip started, van approaching (~1 km / 5 min), child boarded, child dropped, delays.
// ═══════════════════════════════════════════════

import { Prisma, TransportRiderStatus, TransportTripType } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { logger } from "../../utils/logger";
import { academicNotify } from "../academic-common/notify";
import { tpl, TemplateRef } from "../../i18n/notificationTemplates";
import { getParentChildIds, getParentsByStudent } from "../academic-common/access";
import { schoolDayBounds, schoolDayStart } from "../academic-common/dates";
import { emitToRole, emitToRoom, emitToUsers, getIO, rooms, SOCKET_EVENTS } from "../../realtime";
import { estimateEta, haversineMeters } from "./transport.geo";
import { isTransportStaff, peopleById, TActor } from "./transport.service";

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
/** "Van is approaching" fires at this distance (m) or this ETA (s), whichever comes first. */
export const approachMeters = () => num(process.env.TRANSPORT_APPROACH_METERS, 1000);
export const approachSeconds = () => num(process.env.TRANSPORT_APPROACH_SECONDS, 300);
/** Days the GPS track of finished trips is kept. */
export const trackRetentionDays = () => num(process.env.TRANSPORT_TRACK_RETENTION_DAYS, 30);
/** A trip with no GPS update for this long is closed automatically (driver forgot to end it). */
export const staleTripMinutes = () => num(process.env.TRANSPORT_TRIP_STALE_MINUTES, 90);

const tripInclude = {
  vehicle: { select: { id: true, plateNumber: true, name: true, capacity: true, driverId: true, helperName: true, helperPhone: true } },
  route: { select: { id: true, name: true, stops: { orderBy: { sequence: "asc" as const }, select: { id: true, name: true, lat: true, lng: true, sequence: true, pickupTime: true, dropTime: true } } } },
  riders: { include: { stop: { select: { id: true, name: true, lat: true, lng: true, sequence: true, pickupTime: true, dropTime: true } } } },
} satisfies Prisma.TransportTripInclude;

type TripRow = Prisma.TransportTripGetPayload<{ include: typeof tripInclude }>;
type TripCore = { id: string; vehicleId: string; routeId: string; type: TransportTripType; status: string; startedAt: Date; endedAt: Date | null; delayMinutes: number; delayNote: string | null; lastLat: number | null; lastLng: number | null; lastSpeed: number | null; lastHeading: number | null; lastPositionAt: Date | null };

/** Last known position — only while the trip is active (safety: no location outside trips). */
function lastOf(t: TripCore) {
  if (t.status !== "ACTIVE" || t.lastLat === null || t.lastLng === null || !t.lastPositionAt) return null;
  return { vehicleId: t.vehicleId, tripId: t.id, lat: t.lastLat, lng: t.lastLng, speed: t.lastSpeed, heading: t.lastHeading, recordedAt: t.lastPositionAt.toISOString() };
}

export function tripPayload(t: TripCore, event: "started" | "ended" | "delayed" | "snapshot") {
  return {
    event,
    tripId: t.id,
    vehicleId: t.vehicleId,
    routeId: t.routeId,
    type: t.type,
    status: t.status,
    startedAt: t.startedAt.toISOString(),
    endedAt: t.endedAt ? t.endedAt.toISOString() : null,
    delayMinutes: t.delayMinutes,
    delayNote: t.delayNote,
    last: lastOf(t),
  };
}

const labelOf = (v: { plateNumber: string; name: string | null }) => (v.name ? `${v.name} (${v.plateNumber})` : v.plateNumber);
/** "Van 1 (LHR-4521)" or "van LHR-4521" — never "Van Van 1" when the school already named it a van. */
export const vanRef = (v: { plateNumber: string; name: string | null }, capital = false) => {
  const label = labelOf(v);
  if (/^van\b/i.test(label)) return label;
  return `${capital ? "Van" : "van"} ${label}`;
};

async function notifyParents(tenantId: string, studentIds: string[], templateFor: (studentName: string | null) => TemplateRef, data: Record<string, unknown>, opts: { includeStudent?: boolean; senderId?: string; priority?: "NORMAL" | "HIGH" } = {}) {
  if (studentIds.length === 0) return;
  try {
    const [parents, people] = await Promise.all([getParentsByStudent(tenantId, studentIds), peopleById(tenantId, studentIds)]);
    await Promise.all(
      studentIds.map((sid) => {
        const userIds = [...(parents.get(sid) ?? []), ...(opts.includeStudent ? [sid] : [])];
        // The whole first name ("Muhammad Ali"), not its first word: "Muhammad" alone names half the class.
        const name = people.get(sid)?.firstName || null;
        return academicNotify({ tenantId, userIds, template: templateFor(name), type: "TRANSPORT", priority: opts.priority ?? "NORMAL", senderId: opts.senderId ?? null, data: { kind: "transport", studentId: sid, ...data } });
      })
    );
  } catch (err) {
    logger.error(`[transport] notify failed: ${(err as Error)?.message}`);
  }
}

// ── Driver view ──────────────────────────────────

async function driverVehicles(actor: TActor) {
  return prisma.transportVehicle.findMany({
    where: { tenantId: actor.tenantId, driverId: actor.userId, isDeleted: false, isActive: true },
    select: {
      id: true,
      plateNumber: true,
      name: true,
      capacity: true,
      helperName: true,
      helperPhone: true,
      routes: {
        where: { isDeleted: false, isActive: true },
        select: {
          id: true,
          name: true,
          stops: { orderBy: { sequence: "asc" }, select: { id: true, name: true, lat: true, lng: true, sequence: true, pickupTime: true, dropTime: true } },
          assignments: { select: { studentId: true, stopId: true } },
        },
      },
    },
  });
}

/** What a rider looks like to the driver: a first name, a photo and a stop — nothing else. */
async function riderCards(tenantId: string, riders: Array<{ studentId: string; stopId: string | null; status?: string; boardedAt?: Date | null; droppedAt?: Date | null }>) {
  const people = await peopleById(tenantId, riders.map((r) => r.studentId));
  return riders.map((r) => ({
    studentId: r.studentId,
    name: people.get(r.studentId)?.firstName ?? "",
    avatar: people.get(r.studentId)?.avatar ?? null,
    stopId: r.stopId,
    ...(r.status !== undefined ? { status: r.status, boardedAt: r.boardedAt ?? null, droppedAt: r.droppedAt ?? null } : {}),
  }));
}

async function presentTripForDriver(tenantId: string, t: TripRow) {
  return {
    ...tripPayload(t, "snapshot"),
    id: t.id,
    vehicle: { id: t.vehicle.id, plateNumber: t.vehicle.plateNumber, name: t.vehicle.name },
    route: { id: t.route.id, name: t.route.name },
    stops: t.route.stops,
    riders: await riderCards(tenantId, t.riders),
  };
}

export async function driverHome(actor: TActor) {
  const vehicles = await driverVehicles(actor);
  const active = await prisma.transportTrip.findFirst({ where: { tenantId: actor.tenantId, driverId: actor.userId, status: "ACTIVE" }, include: tripInclude, orderBy: { startedAt: "desc" } });
  const out = [];
  for (const v of vehicles) {
    out.push({
      id: v.id,
      plateNumber: v.plateNumber,
      name: v.name,
      capacity: v.capacity,
      helperName: v.helperName,
      helperPhone: v.helperPhone,
      routes: await Promise.all(
        v.routes.map(async (r) => ({ id: r.id, name: r.name, stops: r.stops, students: await riderCards(actor.tenantId, r.assignments) }))
      ),
    });
  }
  return { vehicles: out, activeTrip: active ? await presentTripForDriver(actor.tenantId, active) : null, locationIntervalSeconds: 12 };
}

export async function startTrip(actor: TActor, input: { type: TransportTripType; routeId?: string; vehicleId?: string }) {
  const vehicles = (await driverVehicles(actor)).filter((v) => !input.vehicleId || v.id === input.vehicleId);
  if (vehicles.length === 0) throw ApiError.forbidden("No vehicle is assigned to you. Ask the school office.", "NO_VEHICLE");
  const candidates = vehicles.flatMap((v) => v.routes.map((r) => ({ vehicle: v, route: r }))).filter((c) => !input.routeId || c.route.id === input.routeId);
  if (candidates.length === 0) throw ApiError.badRequest(input.routeId ? "This route is not on your vehicle" : "Your vehicle has no route yet. Ask the school office.", "NO_ROUTE");
  if (candidates.length > 1) throw ApiError.badRequest("You have more than one route: choose the route for this trip", "ROUTE_REQUIRED");
  const { vehicle, route } = candidates[0];

  const running = await prisma.transportTrip.findFirst({ where: { tenantId: actor.tenantId, status: "ACTIVE", OR: [{ driverId: actor.userId }, { vehicleId: vehicle.id }] }, select: { id: true } });
  if (running) throw ApiError.conflict("A trip is already running. End it before starting another.", "TRIP_ALREADY_ACTIVE");

  // Only students who are still active ride today.
  const activeStudents = route.assignments.length
    ? await prisma.student.findMany({ where: { tenantId: actor.tenantId, userId: { in: route.assignments.map((a) => a.studentId) }, isDeleted: false, status: "ACTIVE" }, select: { userId: true } })
    : [];
  const activeIds = new Set(activeStudents.map((s) => s.userId));
  const riders = route.assignments.filter((a) => activeIds.has(a.studentId));

  const trip = await prisma.transportTrip.create({
    data: {
      tenantId: actor.tenantId,
      vehicleId: vehicle.id,
      routeId: route.id,
      driverId: actor.userId,
      type: input.type,
      riders: { create: riders.map((a) => ({ tenantId: actor.tenantId, studentId: a.studentId, stopId: a.stopId })) },
    },
    include: tripInclude,
  });

  await revalidateWatchers(vehicle.id);
  emitToRoom(rooms.transportVehicle(vehicle.id), SOCKET_EVENTS.TRANSPORT_TRIP, tripPayload(trip, "started"));
  for (const role of ["PRINCIPAL", "ADMIN"]) emitToRole(actor.tenantId, role, SOCKET_EVENTS.TRANSPORT_TRIP, tripPayload(trip, "started"));
  await notifyParents(
    actor.tenantId,
    riders.map((r) => r.studentId),
    (name) => tpl("transport.tripStarted", { tripType: input.type, van: labelOf(vehicle), name }),
    { event: "trip_started", tripId: trip.id, vehicleId: vehicle.id, tripType: input.type },
    { includeStudent: true, senderId: actor.userId }
  );
  return presentTripForDriver(actor.tenantId, trip);
}

async function loadDriverTrip(actor: TActor, tripId: string) {
  const trip = await prisma.transportTrip.findFirst({ where: { id: tripId, tenantId: actor.tenantId }, include: tripInclude });
  if (!trip) throw ApiError.notFound("Trip not found", "TRIP_NOT_FOUND");
  if (actor.role === "DRIVER" && trip.driverId !== actor.userId) throw ApiError.forbidden("This is not your trip", "NOT_OWNER");
  return trip;
}

function assertActive(trip: { status: string }) {
  if (trip.status !== "ACTIVE") throw ApiError.conflict("This trip has ended", "TRIP_NOT_ACTIVE");
}

/** Stored as the trip's reason when the office ends a trip while children are still on board (V14). Clients show it in their language. */
export const ENDED_BY_OFFICE_ON_BOARD = "Trip ended by the office with children still on board";

async function finishTrip(trip: TripRow, status: "COMPLETED" | "CANCELLED", reason: string | null, opts: { assumeArrived?: boolean } = {}) {
  const now = new Date();
  const closed = await prisma.transportTrip.updateMany({ where: { id: trip.id, tenantId: trip.tenantId, status: "ACTIVE" }, data: { status, endedAt: now, endedReason: reason } });
  if (closed.count === 0) return null;
  // Morning pickup that reached school: everyone still on board has arrived.
  let arrived: string[] = [];
  if (status === "COMPLETED" && trip.type === "PICKUP" && opts.assumeArrived !== false) {
    arrived = trip.riders.filter((r) => r.status === "BOARDED").map((r) => r.studentId);
    if (arrived.length > 0) await prisma.transportTripRider.updateMany({ where: { tenantId: trip.tenantId, tripId: trip.id, status: "BOARDED" }, data: { status: "DROPPED", droppedAt: now } });
  }
  const ended = { ...trip, status, endedAt: now };
  emitToRoom(rooms.transportVehicle(trip.vehicleId), SOCKET_EVENTS.TRANSPORT_TRIP, tripPayload(ended, "ended"));
  for (const role of ["PRINCIPAL", "ADMIN"]) emitToRole(trip.tenantId, role, SOCKET_EVENTS.TRANSPORT_TRIP, tripPayload(ended, "ended"));
  if (arrived.length > 0) {
    await notifyParents(trip.tenantId, arrived, (name) => tpl("transport.reachedSchool", { name }), { event: "child_dropped", tripId: trip.id, vehicleId: trip.vehicleId, tripType: trip.type });
  }
  return ended;
}

export async function endTrip(actor: TActor, tripId: string, reason?: string | null, confirmOnBoard = false) {
  const trip = await loadDriverTrip(actor, tripId);
  assertActive(trip);
  if (actor.role !== "DRIVER") {
    // The office is not in the van: it cannot know where the children on board are. It must see their
    // names and confirm; the trip then reads "ended by the office" (not "completed"), the children
    // are not marked as arrived, and their parents are told to contact the school.
    const onBoard = trip.riders.filter((r) => r.status === "BOARDED").map((r) => r.studentId);
    if (onBoard.length > 0) {
      const people = await peopleById(actor.tenantId, onBoard);
      const students = onBoard.map((id) => ({ studentId: id, name: people.get(id)?.name ?? "" }));
      if (!confirmOnBoard) {
        throw new ApiError("Children are still on board this van. Confirm to end the trip anyway.", 409, true, "CHILDREN_ON_BOARD", { students });
      }
      const ended = await finishTrip(trip, "CANCELLED", ENDED_BY_OFFICE_ON_BOARD, { assumeArrived: false });
      if (!ended) throw ApiError.conflict("This trip has ended", "TRIP_NOT_ACTIVE");
      await notifyParents(
        actor.tenantId,
        onBoard,
        (name) => tpl("transport.endedByOffice", { name, tripType: trip.type, van: labelOf(trip.vehicle) }),
        { event: "trip_ended_by_office", tripId: trip.id, vehicleId: trip.vehicleId, tripType: trip.type },
        { senderId: actor.userId, priority: "HIGH" }
      );
      return { id: trip.id, status: "CANCELLED", endedAt: ended.endedAt, endedReason: ENDED_BY_OFFICE_ON_BOARD, onBoard: students };
    }
  }
  const ended = await finishTrip(trip, "COMPLETED", reason ?? (actor.role === "DRIVER" ? null : "Ended by the school office"));
  if (!ended) throw ApiError.conflict("This trip has ended", "TRIP_NOT_ACTIVE");
  return { id: trip.id, status: "COMPLETED", endedAt: ended.endedAt };
}

/** Close every running trip of a driver (account deactivated / removed). */
export async function forceEndTripsOfDriver(tenantId: string, driverId: string, reason: string) {
  const trips = await prisma.transportTrip.findMany({ where: { tenantId, driverId, status: "ACTIVE" }, include: tripInclude });
  for (const t of trips) await finishTrip(t, "CANCELLED", reason);
  return trips.length;
}

export interface PointInput {
  lat: number;
  lng: number;
  speed?: number | null;
  heading?: number | null;
  accuracy?: number | null;
  recordedAt?: string;
}

export async function recordLocation(actor: TActor, tripId: string, body: PointInput | { points: PointInput[] }) {
  const trip = await prisma.transportTrip.findFirst({ where: { id: tripId, tenantId: actor.tenantId }, select: { id: true, tenantId: true, vehicleId: true, routeId: true, driverId: true, type: true, status: true, startedAt: true, lastPositionAt: true } });
  if (!trip) throw ApiError.notFound("Trip not found", "TRIP_NOT_FOUND");
  if (trip.driverId !== actor.userId) throw ApiError.forbidden("This is not your trip", "NOT_OWNER");
  assertActive(trip);

  const now = Date.now();
  const raw = "points" in body ? body.points : [body];
  const points = raw
    .map((p) => ({ ...p, at: p.recordedAt ? new Date(p.recordedAt) : new Date(now) }))
    // Clock sanity: nothing from the future, nothing from before the trip.
    // A phone often hands over its last known fix first (taken a few minutes before the driver pressed
    // Start): that is still where the van stands, so it counts from the start of the trip.
    .filter((p) => p.at.getTime() <= now + 2 * 60_000 && p.at.getTime() >= trip.startedAt.getTime() - 10 * 60_000)
    .map((p) => ({ ...p, at: p.at.getTime() > now ? new Date(now) : p.at.getTime() < trip.startedAt.getTime() ? new Date(trip.startedAt) : p.at }))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  if (points.length === 0) throw ApiError.badRequest("No usable GPS point (check the phone's clock)", "INVALID_POINTS");

  await prisma.transportPosition.createMany({
    data: points.map((p) => ({ tenantId: trip.tenantId, tripId: trip.id, lat: p.lat, lng: p.lng, speed: p.speed ?? null, heading: p.heading ?? null, accuracy: p.accuracy ?? null, recordedAt: p.at })),
  });
  const latest = points[points.length - 1];
  const isNewer = !trip.lastPositionAt || latest.at.getTime() >= trip.lastPositionAt.getTime();
  if (isNewer) {
    // Guarded on status so a point racing with "end trip" can never revive a finished trip's position.
    const updated = await prisma.transportTrip.updateMany({
      where: { id: trip.id, tenantId: trip.tenantId, status: "ACTIVE" },
      data: { lastLat: latest.lat, lastLng: latest.lng, lastSpeed: latest.speed ?? null, lastHeading: latest.heading ?? null, lastPositionAt: latest.at },
    });
    if (updated.count === 0) throw ApiError.conflict("This trip has ended", "TRIP_NOT_ACTIVE");
    emitToRoom(rooms.transportVehicle(trip.vehicleId), SOCKET_EVENTS.TRANSPORT_LOCATION, {
      vehicleId: trip.vehicleId,
      tripId: trip.id,
      lat: latest.lat,
      lng: latest.lng,
      speed: latest.speed ?? null,
      heading: latest.heading ?? null,
      recordedAt: latest.at.toISOString(),
    });
    await checkApproach(trip, latest);
  }
  return { accepted: points.length, tripStatus: "ACTIVE" };
}

/** Tell parents once when the van is ~1 km / 5 minutes from their child's stop. */
async function checkApproach(trip: { id: string; tenantId: string; vehicleId: string; type: TransportTripType }, at: PointInput) {
  try {
    const pending = await prisma.transportTripRider.findMany({
      where: { tenantId: trip.tenantId, tripId: trip.id, approachNotifiedAt: null, status: trip.type === "PICKUP" ? "WAITING" : "BOARDED", stopId: { not: null } },
      include: { stop: { select: { name: true, lat: true, lng: true } } },
    });
    const near: typeof pending = [];
    const etaByStop = new Map<string, { distanceMeters: number; etaSeconds: number }>();
    for (const r of pending) {
      if (!r.stop || !r.stopId) continue;
      let est = etaByStop.get(r.stopId);
      if (!est) {
        est = await estimateEta({ lat: at.lat, lng: at.lng }, r.stop, at.speed);
        etaByStop.set(r.stopId, est);
      }
      if (haversineMeters({ lat: at.lat, lng: at.lng }, r.stop) <= approachMeters() || est.etaSeconds <= approachSeconds()) near.push(r);
    }
    if (near.length === 0) return;
    const claimed = await prisma.transportTripRider.updateMany({ where: { tenantId: trip.tenantId, id: { in: near.map((r) => r.id) }, approachNotifiedAt: null }, data: { approachNotifiedAt: new Date() } });
    if (claimed.count === 0) return;
    for (const r of near) {
      const est = etaByStop.get(r.stopId as string);
      const minutes = Math.max(1, Math.round((est?.etaSeconds ?? 60) / 60));
      await notifyParents(
        trip.tenantId,
        [r.studentId],
        (name) => tpl("transport.approaching", { tripType: trip.type, minutes, stop: r.stop?.name ?? "", name }),
        { event: "van_approaching", tripId: trip.id, vehicleId: trip.vehicleId, stopId: r.stopId, etaMinutes: minutes, tripType: trip.type },
        { priority: "HIGH" }
      );
    }
  } catch (err) {
    logger.error(`[transport] approach check failed: ${(err as Error)?.message}`);
  }
}

export async function markRider(actor: TActor, tripId: string, studentId: string, status: TransportRiderStatus) {
  const trip = await loadDriverTrip(actor, tripId);
  assertActive(trip);
  const rider = trip.riders.find((r) => r.studentId === studentId);
  if (!rider) throw ApiError.notFound("This student is not on this trip", "RIDER_NOT_FOUND");
  const now = new Date();
  if (rider.status !== status) {
    await prisma.transportTripRider.update({
      where: { id: rider.id },
      data: {
        status,
        boardedAt: status === "BOARDED" ? now : status === "DROPPED" ? rider.boardedAt ?? now : null,
        droppedAt: status === "DROPPED" ? now : null,
      },
    });
    const payload = { tripId: trip.id, vehicleId: trip.vehicleId, studentId, status, at: now.toISOString() };
    const parents = (await getParentsByStudent(trip.tenantId, [studentId])).get(studentId) ?? [];
    emitToUsers([...parents, studentId], SOCKET_EVENTS.TRANSPORT_RIDER, payload);
    for (const role of ["PRINCIPAL", "ADMIN"]) emitToRole(trip.tenantId, role, SOCKET_EVENTS.TRANSPORT_RIDER, payload);
    const stop = rider.stop?.name ?? null;
    const text: Record<string, ((n: string | null) => TemplateRef) | undefined> = {
      BOARDED: (name) => tpl("transport.boarded", { tripType: trip.type, van: labelOf(trip.vehicle), stop, name }),
      DROPPED: (name) => (trip.type === "PICKUP" ? tpl("transport.reachedSchool", { name }) : tpl("transport.dropped", { stop, name })),
      ABSENT: (name) => tpl("transport.absent", { tripType: trip.type, name }),
    };
    const t = text[status];
    if (t) await notifyParents(trip.tenantId, [studentId], t, { event: status === "BOARDED" ? "child_boarded" : status === "DROPPED" ? "child_dropped" : "child_absent", tripId: trip.id, vehicleId: trip.vehicleId, tripType: trip.type }, { senderId: actor.userId, priority: "HIGH" });
  }
  return { tripId: trip.id, studentId, status, at: now };
}

export async function reportDelay(actor: TActor, tripId: string, input: { minutes: number; note?: string | null }) {
  const trip = await loadDriverTrip(actor, tripId);
  assertActive(trip);
  const updated = await prisma.transportTrip.update({ where: { id: trip.id }, data: { delayMinutes: input.minutes, delayNote: input.note ?? null } });
  emitToRoom(rooms.transportVehicle(trip.vehicleId), SOCKET_EVENTS.TRANSPORT_TRIP, tripPayload(updated, "delayed"));
  for (const role of ["PRINCIPAL", "ADMIN"]) emitToRole(trip.tenantId, role, SOCKET_EVENTS.TRANSPORT_TRIP, tripPayload(updated, "delayed"));
  const waiting = trip.riders.filter((r) => r.status === "WAITING" || (trip.type === "DROP" && r.status === "BOARDED")).map((r) => r.studentId);
  await notifyParents(
    trip.tenantId,
    waiting,
    () => tpl("transport.delay", { van: labelOf(trip.vehicle), minutes: input.minutes, note: input.note ?? null }),
    { event: "delay", tripId: trip.id, vehicleId: trip.vehicleId, delayMinutes: input.minutes, tripType: trip.type },
    { senderId: actor.userId, priority: "HIGH" }
  );
  return { tripId: trip.id, delayMinutes: input.minutes, delayNote: input.note ?? null, notified: waiting.length };
}

// ── Who may watch a vehicle ──────────────────────

/** Students of this user (self for a student, linked children for a parent) who ride the vehicle. */
async function ridersOfUserOnVehicle(user: { userId: string; role: string; tenantId: string }, vehicleId: string): Promise<string[]> {
  const ids = user.role === "STUDENT" ? [user.userId] : user.role === "PARENT" ? await getParentChildIds(user.tenantId, user.userId) : [];
  if (ids.length === 0) return [];
  const rows = await prisma.transportAssignment.findMany({ where: { tenantId: user.tenantId, studentId: { in: ids }, route: { vehicleId, isDeleted: false } }, select: { studentId: true } });
  return rows.map((r) => r.studentId);
}

/**
 * Live-location permission for one vehicle: school staff (principal / administration) of the
 * same school, the vehicle's own driver, and parents / students assigned to a route of that
 * vehicle. Everybody else — other schools, teachers, other parents, other drivers — is refused.
 */
export async function canWatchVehicle(user: { userId: string; role: string; tenantId: string }, vehicleId: string): Promise<boolean> {
  const vehicle = await prisma.transportVehicle.findFirst({ where: { id: vehicleId, tenantId: user.tenantId, isDeleted: false }, select: { driverId: true } });
  if (!vehicle) return false;
  if (user.role === "PRINCIPAL" || user.role === "ADMIN") return true;
  if (user.role === "DRIVER") return vehicle.driverId === user.userId;
  if (user.role === "PARENT" || user.role === "STUDENT") return (await ridersOfUserOnVehicle(user, vehicleId)).length > 0;
  return false;
}

/**
 * Before a van goes live, every socket still in its room is checked again (security review
 * W4-9). Membership is granted once at subscribe time; a parent unlinked from the child, a
 * student who left, or a staff member who changed role since then is dropped here, so a stale
 * subscription never outlives the next trip.
 */
export async function revalidateWatchers(vehicleId: string): Promise<number> {
  const io = getIO();
  if (!io) return 0;
  let dropped = 0;
  try {
    const room = rooms.transportVehicle(vehicleId);
    const sockets = await io.in(room).fetchSockets();
    const verdict = new Map<string, boolean>();
    for (const sock of sockets) {
      const u = (sock.data as { user?: { userId: string; role: string; tenantId: string } } | undefined)?.user;
      let ok = false;
      if (u?.userId) {
        const key = `${u.userId}:${u.role}:${u.tenantId}`;
        if (!verdict.has(key)) verdict.set(key, await canWatchVehicle(u, vehicleId));
        ok = verdict.get(key) === true;
      }
      if (!ok) {
        sock.leave(room);
        dropped += 1;
      }
    }
  } catch (err) {
    logger.warn(`[transport] watcher re-check failed: ${(err as Error)?.message}`);
  }
  return dropped;
}

/** Current trip of a vehicle (null when it is not on a trip → no position is disclosed). */
export async function vehicleSnapshot(tenantId: string, vehicleId: string) {
  const trip = await prisma.transportTrip.findFirst({ where: { tenantId, vehicleId, status: "ACTIVE" }, orderBy: { startedAt: "desc" } });
  return trip ? tripPayload(trip, "snapshot") : null;
}

// ── Parent / student view ────────────────────────

export async function myTransport(actor: TActor) {
  const studentIds = actor.role === "STUDENT" ? [actor.userId] : await getParentChildIds(actor.tenantId, actor.userId);
  if (studentIds.length === 0) return [];
  const assignments = await prisma.transportAssignment.findMany({
    where: { tenantId: actor.tenantId, studentId: { in: studentIds } },
    include: {
      stop: { select: { id: true, name: true, lat: true, lng: true, sequence: true, pickupTime: true, dropTime: true } },
      route: {
        select: {
          id: true,
          name: true,
          isDeleted: true,
          stops: { orderBy: { sequence: "asc" }, select: { id: true, name: true, lat: true, lng: true, sequence: true } },
          vehicle: { select: { id: true, plateNumber: true, name: true, driverId: true, helperName: true, helperPhone: true, isDeleted: true } },
        },
      },
    },
  });
  const live = assignments.filter((a) => !a.route.isDeleted);
  const vehicleIds = [...new Set(live.map((a) => a.route.vehicle?.id).filter((v): v is string => !!v))];
  const [people, trips] = await Promise.all([
    peopleById(actor.tenantId, [...live.map((a) => a.studentId), ...live.map((a) => a.route.vehicle?.driverId)]),
    vehicleIds.length
      ? prisma.transportTrip.findMany({ where: { tenantId: actor.tenantId, vehicleId: { in: vehicleIds }, status: "ACTIVE" }, include: { riders: { where: { studentId: { in: studentIds } } } } })
      : Promise.resolve([]),
  ]);
  const out = [];
  for (const a of live) {
    const v = a.route.vehicle && !a.route.vehicle.isDeleted ? a.route.vehicle : null;
    const driver = v?.driverId ? people.get(v.driverId) : null;
    const trip = v ? trips.find((t) => t.vehicleId === v.id && t.routeId === a.routeId) ?? null : null;
    const rider = trip?.riders.find((r) => r.studentId === a.studentId) ?? null;
    let eta: { distanceMeters: number; etaSeconds: number; etaAt: string } | null = null;
    if (trip && trip.lastLat !== null && trip.lastLng !== null && rider && ((trip.type === "PICKUP" && rider.status === "WAITING") || (trip.type === "DROP" && (rider.status === "BOARDED" || rider.status === "WAITING")))) {
      const est = await estimateEta({ lat: trip.lastLat, lng: trip.lastLng }, a.stop, trip.lastSpeed);
      const base = trip.lastPositionAt ?? new Date();
      eta = { ...est, etaAt: new Date(base.getTime() + est.etaSeconds * 1000).toISOString() };
    }
    out.push({
      studentId: a.studentId,
      studentName: people.get(a.studentId)?.name ?? "",
      route: { id: a.route.id, name: a.route.name, stops: a.route.stops },
      stop: a.stop,
      // The helper's number, like the driver's, is for parents only.
      vehicle: v ? { id: v.id, plateNumber: v.plateNumber, name: v.name, helperName: v.helperName, helperPhone: actor.role === "PARENT" ? v.helperPhone : null } : null,
      // Parents may call the driver; students only see the name.
      driver: driver ? { name: driver.name, phone: actor.role === "PARENT" ? driver.phone : null } : null,
      activeTrip: trip ? { ...tripPayload(trip, "snapshot"), riderStatus: rider?.status ?? null, boardedAt: rider?.boardedAt ?? null, droppedAt: rider?.droppedAt ?? null, eta } : null,
    });
  }
  return out;
}

export async function myHistory(actor: TActor, q: { studentId?: string; days: number }) {
  const mine = actor.role === "STUDENT" ? [actor.userId] : await getParentChildIds(actor.tenantId, actor.userId);
  if (q.studentId && !mine.includes(q.studentId)) throw ApiError.forbidden("You can only view your own children's records", "NOT_OWNER");
  const ids = q.studentId ? [q.studentId] : mine;
  if (ids.length === 0) return [];
  const since = new Date(Date.now() - q.days * 86400000);
  const rows = await prisma.transportTripRider.findMany({
    where: { tenantId: actor.tenantId, studentId: { in: ids }, trip: { startedAt: { gte: since } } },
    include: { trip: { select: { id: true, type: true, status: true, startedAt: true, endedAt: true, delayMinutes: true } }, stop: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 400,
  });
  return rows.map((r) => ({ studentId: r.studentId, tripId: r.tripId, type: r.trip.type, tripStatus: r.trip.status, date: r.trip.startedAt, stop: r.stop?.name ?? null, status: r.status, boardedAt: r.boardedAt, droppedAt: r.droppedAt, delayMinutes: r.trip.delayMinutes }));
}

// ── Staff: fleet, history, van attendance ────────

async function presentTripsForStaff(tenantId: string, trips: TripRow[], withRiders: boolean) {
  const people = await peopleById(tenantId, [...trips.map((t) => t.driverId), ...(withRiders ? trips.flatMap((t) => t.riders.map((r) => r.studentId)) : [])]);
  return trips.map((t) => {
    const count = (s: string) => t.riders.filter((r) => r.status === s).length;
    return {
      ...tripPayload(t, "snapshot"),
      id: t.id,
      endedReason: t.endedReason,
      vehicle: { id: t.vehicle.id, plateNumber: t.vehicle.plateNumber, name: t.vehicle.name, capacity: t.vehicle.capacity },
      route: { id: t.route.id, name: t.route.name },
      driver: people.get(t.driverId) ? { id: t.driverId, name: people.get(t.driverId)!.name, phone: people.get(t.driverId)!.phone } : null,
      counts: { total: t.riders.length, waiting: count("WAITING"), boarded: count("BOARDED"), dropped: count("DROPPED"), absent: count("ABSENT") },
      ...(withRiders
        ? {
            stops: t.route.stops,
            riders: t.riders.map((r) => ({ studentId: r.studentId, name: people.get(r.studentId)?.name ?? "", uniqueId: people.get(r.studentId)?.uniqueId ?? null, stop: r.stop ? { id: r.stop.id, name: r.stop.name } : null, status: r.status, boardedAt: r.boardedAt, droppedAt: r.droppedAt })),
          }
        : {}),
    };
  });
}

/** Live fleet map: every vehicle that is on a trip right now, with its last position. */
export async function fleetLive(actor: TActor) {
  const trips = await prisma.transportTrip.findMany({ where: { tenantId: actor.tenantId, status: "ACTIVE" }, include: tripInclude, orderBy: { startedAt: "asc" } });
  const vehiclesTotal = await prisma.transportVehicle.count({ where: { tenantId: actor.tenantId, isDeleted: false, isActive: true } });
  return { vehiclesTotal, onTrip: trips.length, trips: await presentTripsForStaff(actor.tenantId, trips, false) };
}

export async function listTrips(actor: TActor, q: { page?: number; limit?: number; status?: "ACTIVE" | "COMPLETED" | "CANCELLED"; vehicleId?: string; routeId?: string; from?: string; to?: string }) {
  const page = Math.max(1, Number(q.page) || 1);
  const limit = Math.min(200, Math.max(1, Number(q.limit) || 20));
  const where: Prisma.TransportTripWhereInput = {
    tenantId: actor.tenantId,
    ...(q.status ? { status: q.status } : {}),
    ...(q.vehicleId ? { vehicleId: q.vehicleId } : {}),
    ...(q.routeId ? { routeId: q.routeId } : {}),
    ...(q.from || q.to ? { startedAt: { ...(q.from ? { gte: startOfDay(q.from) } : {}), ...(q.to ? { lte: endOfDay(q.to) } : {}) } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.transportTrip.findMany({ where, include: tripInclude, orderBy: { startedAt: "desc" }, skip: (page - 1) * limit, take: limit }),
    prisma.transportTrip.count({ where }),
  ]);
  return { items: await presentTripsForStaff(actor.tenantId, rows, false), total, page, limit };
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/** A bare date means the school's own day (midnight to midnight in Pakistan), not the UTC day. */
function startOfDay(v: string): Date {
  return DATE_ONLY.test(v) ? schoolDayStart(v) : new Date(v);
}
function endOfDay(v: string): Date {
  return DATE_ONLY.test(v) ? new Date(schoolDayBounds(v).end.getTime() - 1) : new Date(v);
}

/**
 * One trip. Staff get riders + the stored track; the trip's driver gets their own working view;
 * a parent / student gets it only when their child rides it, without other children's names
 * and with the position only while the trip is active.
 */
export async function getTrip(actor: TActor, tripId: string) {
  const trip = await prisma.transportTrip.findFirst({ where: { id: tripId, tenantId: actor.tenantId }, include: tripInclude });
  if (!trip) throw ApiError.notFound("Trip not found", "TRIP_NOT_FOUND");
  if (isTransportStaff(actor)) {
    const track = await prisma.transportPosition.findMany({ where: { tenantId: actor.tenantId, tripId }, orderBy: { recordedAt: "asc" }, select: { lat: true, lng: true, speed: true, recordedAt: true }, take: 5000 });
    return { ...(await presentTripsForStaff(actor.tenantId, [trip], true))[0], track };
  }
  if (actor.role === "DRIVER") {
    if (trip.driverId !== actor.userId) throw ApiError.forbidden("This is not your trip", "NOT_OWNER");
    return presentTripForDriver(actor.tenantId, trip);
  }
  const mine = actor.role === "STUDENT" ? [actor.userId] : await getParentChildIds(actor.tenantId, actor.userId);
  const riders = trip.riders.filter((r) => mine.includes(r.studentId));
  if (riders.length === 0) throw ApiError.forbidden("Your child is not on this trip", "NOT_OWNER");
  const last = lastOf(trip);
  return {
    ...tripPayload(trip, "snapshot"),
    id: trip.id,
    vehicle: { id: trip.vehicle.id, plateNumber: trip.vehicle.plateNumber, name: trip.vehicle.name },
    route: { id: trip.route.id, name: trip.route.name },
    stops: trip.route.stops.map((s) => ({ id: s.id, name: s.name, lat: s.lat, lng: s.lng, sequence: s.sequence })),
    riders: await Promise.all(
      riders.map(async (r) => ({
        studentId: r.studentId,
        status: r.status,
        boardedAt: r.boardedAt,
        droppedAt: r.droppedAt,
        stop: r.stop,
        eta: last && r.stop && r.status !== "DROPPED" && r.status !== "ABSENT" ? await estimateEta(last, r.stop, last.speed) : null,
      }))
    ),
  };
}

/** "Attendance on van": who boarded / was dropped / was absent, per trip, with a per-student summary. */
export async function vanAttendanceReport(actor: TActor, q: { from?: string; to?: string; routeId?: string; studentId?: string }) {
  const to = q.to ? endOfDay(q.to) : new Date();
  const from = q.from ? startOfDay(q.from) : new Date(to.getTime() - 30 * 86400000);
  if (to.getTime() - from.getTime() > 186 * 86400000) throw ApiError.badRequest("Choose a period of at most 6 months", "RANGE_TOO_LONG");
  const rows = await prisma.transportTripRider.findMany({
    where: { tenantId: actor.tenantId, ...(q.studentId ? { studentId: q.studentId } : {}), trip: { startedAt: { gte: from, lte: to }, ...(q.routeId ? { routeId: q.routeId } : {}) } },
    include: { trip: { select: { id: true, type: true, status: true, startedAt: true, routeId: true, route: { select: { name: true } }, vehicle: { select: { plateNumber: true } } } }, stop: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 5000,
  });
  const people = await peopleById(actor.tenantId, rows.map((r) => r.studentId));
  const summary = new Map<string, { studentId: string; name: string; uniqueId: string | null; trips: number; rode: number; absent: number; notMarked: number }>();
  for (const r of rows) {
    const s = summary.get(r.studentId) ?? { studentId: r.studentId, name: people.get(r.studentId)?.name ?? "", uniqueId: people.get(r.studentId)?.uniqueId ?? null, trips: 0, rode: 0, absent: 0, notMarked: 0 };
    s.trips += 1;
    if (r.status === "BOARDED" || r.status === "DROPPED") s.rode += 1;
    else if (r.status === "ABSENT") s.absent += 1;
    else s.notMarked += 1;
    summary.set(r.studentId, s);
  }
  return {
    from,
    to,
    totals: { trips: new Set(rows.map((r) => r.tripId)).size, records: rows.length, rode: rows.filter((r) => r.status === "BOARDED" || r.status === "DROPPED").length, absent: rows.filter((r) => r.status === "ABSENT").length },
    students: [...summary.values()].sort((a, b) => a.name.localeCompare(b.name)),
    records: rows.map((r) => ({
      tripId: r.tripId,
      date: r.trip.startedAt,
      type: r.trip.type,
      route: r.trip.route.name,
      vehicle: r.trip.vehicle.plateNumber,
      studentId: r.studentId,
      name: people.get(r.studentId)?.name ?? "",
      stop: r.stop?.name ?? null,
      status: r.status,
      boardedAt: r.boardedAt,
      droppedAt: r.droppedAt,
    })),
  };
}

// ── Housekeeping (cron) ──────────────────────────

/** Delete GPS points older than the retention period. Runs across schools (background job). */
export async function purgeOldTracks(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - trackRetentionDays() * 86400000);
  const res = await prisma.transportPosition.deleteMany({ where: { recordedAt: { lt: cutoff } } });
  // Finished trips keep no "last position" either.
  await prisma.transportTrip.updateMany({ where: { status: { not: "ACTIVE" }, lastPositionAt: { not: null, lt: cutoff } }, data: { lastLat: null, lastLng: null, lastSpeed: null, lastHeading: null } });
  return res.count;
}

/** Close trips nobody ended (no GPS for TRANSPORT_TRIP_STALE_MINUTES), so a van never stays "live". */
export async function closeStaleTrips(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - staleTripMinutes() * 60_000);
  const trips = await prisma.transportTrip.findMany({
    where: { status: "ACTIVE", OR: [{ lastPositionAt: { lt: cutoff } }, { lastPositionAt: null, startedAt: { lt: cutoff } }] },
    include: tripInclude,
  });
  let closed = 0;
  for (const t of trips) if (await finishTrip(t, "CANCELLED", "Closed automatically: no GPS update")) closed += 1;
  return closed;
}
