// ═══════════════════════════════════════════════
// Transport Service (fleet set-up) — vehicles, drivers, routes with ordered stops and
// student ↔ route/stop assignment. Everything is scoped to the actor's school.
// Trips and live tracking live in transport.trips.ts.
// ═══════════════════════════════════════════════

import { AuditAction, AuditSeverity, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { generateUniqueId } from "../../utils/idGenerator";
import { audit } from "../auth/auth.audit";
import { sendSms } from "../auth/auth.messaging";
import { initialCredentials } from "../auth/initialCredentials";
import { revokeAllForUser } from "../auth/token.service";
import { maskCnic, normalizePkPhone, protectCnic } from "../auth/identity.utils";
import { disconnectUser, removeUsersFromRoom, rooms } from "../../realtime";
import { getParentUserIds } from "../academic-common/access";

export interface TActor {
  userId: string;
  role: string;
  tenantId: string;
}

export const TRANSPORT_STAFF = ["PRINCIPAL", "ADMIN", "SUPER_ADMIN"];
export const isTransportStaff = (a: TActor) => TRANSPORT_STAFF.includes(a.role);

const fullName = (u?: { firstName?: string | null; lastName?: string | null } | null) => (u ? `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() : "");

export interface PersonLite {
  id: string;
  uniqueId: string;
  name: string; firstName: string;
  phone: string | null;
  avatar: string | null;
  isActive: boolean;
}

export async function peopleById(tenantId: string, ids: Array<string | null | undefined>): Promise<Map<string, PersonLite>> {
  const list = [...new Set(ids.filter((v): v is string => !!v))];
  const map = new Map<string, PersonLite>();
  if (list.length === 0) return map;
  const users = await prisma.user.findMany({
    // Removed people too (the soft-delete filter would hide them): trip history keeps the name of a deleted driver.
    where: { tenantId, id: { in: list }, isDeleted: {} },
    select: { id: true, uniqueId: true, firstName: true, lastName: true, phone: true, avatar: true, isActive: true },
  });
  for (const u of users) map.set(u.id, { id: u.id, uniqueId: u.uniqueId, name: fullName(u), firstName: (u.firstName || "").trim() || fullName(u), phone: u.phone, avatar: u.avatar, isActive: u.isActive });
  return map;
}

const pageOf = (q: { page?: number; limit?: number }) => {
  const page = Math.max(1, Number(q.page) || 1);
  const limit = Math.min(200, Math.max(1, Number(q.limit) || 20));
  return { page, limit, skip: (page - 1) * limit };
};

// ── Drivers ──────────────────────────────────────

export interface DriverInput {
  firstName: string;
  lastName?: string;
  phone: string;
  email?: string;
  cnic?: string;
  licenseNumber?: string | null;
  licenseExpiry?: string | null;
  notes?: string | null;
  sendWelcomeSms?: boolean;
  isActive?: boolean;
}

async function presentDrivers(tenantId: string, userIds: string[]) {
  if (userIds.length === 0) return [];
  const [users, profiles, vehicles] = await Promise.all([
    prisma.user.findMany({
      where: { tenantId, id: { in: userIds }, role: "DRIVER", isDeleted: false },
      select: { id: true, uniqueId: true, firstName: true, lastName: true, phone: true, email: true, cnic: true, avatar: true, isActive: true, passwordSetupRequired: true, lastLoginAt: true, createdAt: true },
    }),
    prisma.driver.findMany({ where: { tenantId, userId: { in: userIds } } }),
    prisma.transportVehicle.findMany({ where: { tenantId, driverId: { in: userIds }, isDeleted: false }, select: { id: true, plateNumber: true, name: true, driverId: true } }),
  ]);
  const profileBy = new Map(profiles.map((p) => [p.userId, p]));
  const order = new Map(userIds.map((id, i) => [id, i]));
  return users
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    .map((u) => {
      const p = profileBy.get(u.id);
      return {
        id: u.id,
        uniqueId: u.uniqueId,
        firstName: u.firstName,
        lastName: u.lastName,
        name: fullName(u),
        phone: u.phone,
        email: u.email,
        cnicMasked: maskCnic(u.cnic),
        avatar: u.avatar,
        isActive: u.isActive,
        passwordSetupRequired: u.passwordSetupRequired,
        lastLoginAt: u.lastLoginAt,
        createdAt: u.createdAt,
        licenseNumber: p?.licenseNumber ?? null,
        licenseExpiry: p?.licenseExpiry ?? null,
        notes: p?.notes ?? null,
        vehicles: vehicles.filter((v) => v.driverId === u.id).map((v) => ({ id: v.id, plateNumber: v.plateNumber, name: v.name })),
      };
    });
}

export async function listDrivers(actor: TActor, q: { page?: number; limit?: number; search?: string }) {
  const { page, limit, skip } = pageOf(q);
  const where: Prisma.UserWhereInput = {
    tenantId: actor.tenantId,
    role: "DRIVER",
    // A removed driver leaves the list (the account row stays for trip history).
    isDeleted: false,
    ...(q.search
      ? { OR: [{ firstName: { contains: q.search, mode: "insensitive" } }, { lastName: { contains: q.search, mode: "insensitive" } }, { uniqueId: { contains: q.search.toUpperCase() } }, { phone: { contains: q.search } }] }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.user.findMany({ where, select: { id: true }, orderBy: [{ isActive: "desc" }, { firstName: "asc" }], skip, take: limit }),
    prisma.user.count({ where }),
  ]);
  return { items: await presentDrivers(actor.tenantId, rows.map((r) => r.id)), total, page, limit };
}

export async function getDriver(actor: TActor, id: string) {
  const [d] = await presentDrivers(actor.tenantId, [id]);
  if (!d) throw ApiError.notFound("Driver not found in your school", "DRIVER_NOT_FOUND");
  return d;
}

/** One phone = one driver: a second driver account on the same number is almost always the same person added twice. */
async function assertDriverPhoneFree(tenantId: string, phone: string, exceptId?: string) {
  const clash = await prisma.user.findFirst({
    where: { tenantId, role: "DRIVER", phone, isDeleted: false, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
    select: { uniqueId: true },
  });
  if (clash) throw ApiError.conflict(`A driver with this phone number already exists (${clash.uniqueId})`, "DRIVER_PHONE_EXISTS");
}

export async function createDriver(actor: TActor, input: DriverInput) {
  const school = await prisma.tenant.findFirst({ where: { id: actor.tenantId }, select: { id: true, code: true, name: true } });
  if (!school) throw ApiError.notFound("School not found", "SCHOOL_NOT_FOUND");
  const phone = normalizePkPhone(input.phone);
  if (!phone) throw ApiError.badRequest("A valid Pakistani mobile number is required", "INVALID_PHONE");
  if (input.email) {
    const clash = await prisma.user.findFirst({ where: { tenantId: school.id, email: input.email.toLowerCase() }, select: { id: true } });
    if (clash) throw ApiError.conflict("This email is already used by another account in your school", "EMAIL_EXISTS");
  }
  await assertDriverPhoneFree(school.id, phone);
  const { cnic, cnicHash } = protectCnic(input.cnic);
  // Normally no password yet: the driver makes one at first login with the code texted to this phone.
  const { fields, temporaryPassword } = await initialCredentials();
  const user = await prisma.$transaction(async (tx) => {
    const uniqueId = await generateUniqueId(tx, { role: "DRIVER", tenantId: school.id, schoolCode: school.code });
    const u = await tx.user.create({
      data: {
        uniqueId,
        tenantId: school.id,
        role: "DRIVER",
        firstName: input.firstName.trim(),
        lastName: (input.lastName ?? "").trim(),
        email: input.email ? input.email.toLowerCase() : null,
        phone,
        cnic,
        cnicHash,
        ...fields,
        createdBy: actor.userId,
      },
    });
    await tx.driver.create({
      data: {
        userId: u.id,
        tenantId: school.id,
        licenseNumber: input.licenseNumber ?? null,
        licenseExpiry: input.licenseExpiry ? new Date(input.licenseExpiry) : null,
        notes: input.notes ?? null,
        createdBy: actor.userId,
      },
    });
    return u;
  });
  await audit({ tenantId: school.id, userId: actor.userId, action: AuditAction.CREATE, entityType: "Driver", entityId: user.id, event: "DRIVER_CREATED", severity: AuditSeverity.MEDIUM, meta: { uniqueId: user.uniqueId } });
  if (input.sendWelcomeSms !== false) {
    await sendSms(phone, `Welcome to Acadivo, ${school.name}. Your driver ID is ${user.uniqueId}. ${temporaryPassword ? "Log in with this ID and the password given by your school." : `Open the Acadivo app, choose "First time here?", enter ${user.uniqueId} and set your password with the code we text you.`}`).catch(() => false);
  }
  return { ...(await getDriver(actor, user.id)), temporaryPassword };
}

export async function updateDriver(actor: TActor, id: string, input: Partial<DriverInput>) {
  await getDriver(actor, id);
  const data: Prisma.UserUncheckedUpdateInput = { updatedBy: actor.userId };
  if (input.firstName !== undefined) data.firstName = input.firstName.trim();
  if (input.lastName !== undefined) data.lastName = (input.lastName ?? "").trim();
  if (input.phone !== undefined) {
    const phone = normalizePkPhone(input.phone);
    if (!phone) throw ApiError.badRequest("A valid Pakistani mobile number is required", "INVALID_PHONE");
    await assertDriverPhoneFree(actor.tenantId, phone, id);
    data.phone = phone;
  }
  if (input.email !== undefined) {
    if (input.email) {
      const clash = await prisma.user.findFirst({ where: { tenantId: actor.tenantId, email: input.email.toLowerCase(), NOT: { id } }, select: { id: true } });
      if (clash) throw ApiError.conflict("This email is already used by another account in your school", "EMAIL_EXISTS");
    }
    data.email = input.email ? input.email.toLowerCase() : null;
  }
  if (input.cnic !== undefined) Object.assign(data, protectCnic(input.cnic));
  if (input.isActive !== undefined) data.isActive = input.isActive;
  const profile: Prisma.DriverUncheckedUpdateInput = {};
  if (input.licenseNumber !== undefined) profile.licenseNumber = input.licenseNumber;
  if (input.licenseExpiry !== undefined) profile.licenseExpiry = input.licenseExpiry ? new Date(input.licenseExpiry) : null;
  if (input.notes !== undefined) profile.notes = input.notes;
  await prisma.$transaction([
    prisma.user.update({ where: { id }, data }),
    prisma.driver.upsert({ where: { userId: id }, update: profile, create: { userId: id, tenantId: actor.tenantId, ...(profile as object) } }),
  ]);
  if (input.isActive === false) await lockOutDriver(actor, id, "deactivated");
  return getDriver(actor, id);
}

async function lockOutDriver(actor: TActor, id: string, reason: string) {
  await revokeAllForUser(id, reason);
  disconnectUser(id, reason);
  // A deactivated driver cannot leave a van "live": close their running trips.
  const { forceEndTripsOfDriver } = await import("./transport.trips");
  await forceEndTripsOfDriver(actor.tenantId, id, `Driver account ${reason}`);
}

/** Remove a driver: the account is deactivated and marked deleted (it leaves the list; the row stays so trip history keeps their name) and taken off every vehicle. */
export async function removeDriver(actor: TActor, id: string) {
  const d = await getDriver(actor, id);
  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: { isActive: false, isDeleted: true, deletedAt: new Date(), updatedBy: actor.userId } }),
    prisma.transportVehicle.updateMany({ where: { tenantId: actor.tenantId, driverId: id }, data: { driverId: null } }),
  ]);
  await lockOutDriver(actor, id, "removed");
  await audit({ tenantId: actor.tenantId, userId: actor.userId, action: AuditAction.DELETE, entityType: "Driver", entityId: id, event: "DRIVER_REMOVED", severity: AuditSeverity.MEDIUM, meta: { uniqueId: d.uniqueId } });
  return { id, removed: true };
}

async function assertDriver(tenantId: string, driverId: string) {
  const d = await prisma.user.findFirst({ where: { id: driverId, tenantId, role: "DRIVER", isActive: true }, select: { id: true } });
  if (!d) throw ApiError.badRequest("Driver not found (or inactive) in your school", "DRIVER_NOT_FOUND");
}

// ── Vehicles ─────────────────────────────────────

export interface VehicleInput {
  plateNumber: string;
  name?: string | null;
  capacity: number;
  driverId?: string | null;
  helperName?: string | null;
  helperPhone?: string | null;
  isActive?: boolean;
}

const vehicleInclude = {
  routes: { where: { isDeleted: false }, select: { id: true, name: true, isActive: true, _count: { select: { assignments: true, stops: true } } } },
} satisfies Prisma.TransportVehicleInclude;

type VehicleRow = Prisma.TransportVehicleGetPayload<{ include: typeof vehicleInclude }>;

async function presentVehicles(tenantId: string, rows: VehicleRow[]) {
  const people = await peopleById(tenantId, rows.map((r) => r.driverId));
  return rows.map((v) => {
    const d = v.driverId ? people.get(v.driverId) : null;
    return {
      id: v.id,
      plateNumber: v.plateNumber,
      name: v.name,
      capacity: v.capacity,
      driverId: v.driverId,
      driver: d ? { id: d.id, uniqueId: d.uniqueId, name: d.name, phone: d.phone, isActive: d.isActive } : null,
      helperName: v.helperName,
      helperPhone: v.helperPhone,
      isActive: v.isActive,
      routes: v.routes.map((r) => ({ id: r.id, name: r.name, isActive: r.isActive, students: r._count.assignments, stops: r._count.stops })),
      studentsAssigned: v.routes.reduce((n, r) => n + r._count.assignments, 0),
      createdAt: v.createdAt,
    };
  });
}

export async function loadVehicle(tenantId: string, id: string) {
  const v = await prisma.transportVehicle.findFirst({ where: { id, tenantId, isDeleted: false }, include: vehicleInclude });
  if (!v) throw ApiError.notFound("Vehicle not found", "VEHICLE_NOT_FOUND");
  return v;
}

export async function listVehicles(actor: TActor, q: { page?: number; limit?: number; search?: string }) {
  const { page, limit, skip } = pageOf(q);
  const where: Prisma.TransportVehicleWhereInput = {
    tenantId: actor.tenantId,
    isDeleted: false,
    ...(q.search ? { OR: [{ plateNumber: { contains: q.search, mode: "insensitive" } }, { name: { contains: q.search, mode: "insensitive" } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.transportVehicle.findMany({ where, include: vehicleInclude, orderBy: [{ isActive: "desc" }, { plateNumber: "asc" }], skip, take: limit }),
    prisma.transportVehicle.count({ where }),
  ]);
  return { items: await presentVehicles(actor.tenantId, rows), total, page, limit };
}

export async function getVehicle(actor: TActor, id: string) {
  return (await presentVehicles(actor.tenantId, [await loadVehicle(actor.tenantId, id)]))[0];
}

async function assertPlateFree(tenantId: string, plateNumber: string, exceptId?: string) {
  const clash = await prisma.transportVehicle.findFirst({ where: { tenantId, plateNumber, ...(exceptId ? { NOT: { id: exceptId } } : {}) }, select: { id: true, isDeleted: true } });
  if (clash) throw ApiError.conflict(clash.isDeleted ? "A removed vehicle already used this number plate" : "A vehicle with this number plate already exists", "PLATE_EXISTS");
}

export async function createVehicle(actor: TActor, input: VehicleInput) {
  await assertPlateFree(actor.tenantId, input.plateNumber);
  if (input.driverId) await assertDriver(actor.tenantId, input.driverId);
  const v = await prisma.transportVehicle.create({
    data: {
      tenantId: actor.tenantId,
      plateNumber: input.plateNumber,
      name: input.name ?? null,
      capacity: input.capacity,
      driverId: input.driverId ?? null,
      helperName: input.helperName ?? null,
      helperPhone: input.helperPhone ?? null,
      isActive: input.isActive ?? true,
      createdBy: actor.userId,
    },
  });
  return getVehicle(actor, v.id);
}

export async function updateVehicle(actor: TActor, id: string, input: Partial<VehicleInput>) {
  const current = await loadVehicle(actor.tenantId, id);
  if (input.plateNumber && input.plateNumber !== current.plateNumber) await assertPlateFree(actor.tenantId, input.plateNumber, id);
  if (input.driverId) await assertDriver(actor.tenantId, input.driverId);
  await prisma.transportVehicle.update({
    where: { id },
    data: {
      ...(input.plateNumber !== undefined ? { plateNumber: input.plateNumber } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.capacity !== undefined ? { capacity: input.capacity } : {}),
      ...(input.driverId !== undefined ? { driverId: input.driverId } : {}),
      ...(input.helperName !== undefined ? { helperName: input.helperName } : {}),
      ...(input.helperPhone !== undefined ? { helperPhone: input.helperPhone } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    },
  });
  // The previous driver must stop receiving this van's room.
  if (input.driverId !== undefined && current.driverId && current.driverId !== input.driverId) removeUsersFromRoom([current.driverId], rooms.transportVehicle(id));
  return getVehicle(actor, id);
}

export async function removeVehicle(actor: TActor, id: string) {
  const current = await loadVehicle(actor.tenantId, id);
  const active = await prisma.transportTrip.count({ where: { tenantId: actor.tenantId, vehicleId: id, status: "ACTIVE" } });
  if (active > 0) throw ApiError.conflict("This vehicle is on a trip right now. End the trip first.", "VEHICLE_ON_TRIP");
  await prisma.$transaction([
    prisma.transportRoute.updateMany({ where: { tenantId: actor.tenantId, vehicleId: id }, data: { vehicleId: null } }),
    // Keep trip history: mark removed and free the plate for re-use.
    prisma.transportVehicle.update({ where: { id }, data: { isDeleted: true, isActive: false, driverId: null, plateNumber: `${id.slice(0, 8)}#${current.plateNumber}`.slice(0, 40) } }),
  ]);
  return { id, removed: true };
}

// ── Routes + stops ───────────────────────────────

export interface StopInput {
  id?: string;
  name: string;
  lat: number;
  lng: number;
  pickupTime?: string | null;
  dropTime?: string | null;
}

export interface RouteInput {
  name: string;
  description?: string | null;
  vehicleId?: string | null;
  feeStructureId?: string | null;
  isActive?: boolean;
  stops?: StopInput[];
}

const routeInclude = {
  vehicle: { select: { id: true, plateNumber: true, name: true, capacity: true, driverId: true, isDeleted: true } },
  stops: { orderBy: { sequence: "asc" as const }, include: { _count: { select: { assignments: true } } } },
  _count: { select: { assignments: true } },
} satisfies Prisma.TransportRouteInclude;

type RouteRow = Prisma.TransportRouteGetPayload<{ include: typeof routeInclude }>;

async function presentRoutes(tenantId: string, rows: RouteRow[]) {
  const feeIds = [...new Set(rows.map((r) => r.feeStructureId).filter((v): v is string => !!v))];
  const fees = feeIds.length
    ? await prisma.feeStructure.findMany({ where: { tenantId, id: { in: feeIds } }, select: { id: true, name: true, amount: true, frequency: true, feeType: true } })
    : [];
  const feeBy = new Map(fees.map((f) => [f.id, { id: f.id, name: f.name, amount: Number(f.amount), frequency: f.frequency, feeType: f.feeType }]));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    isActive: r.isActive,
    vehicleId: r.vehicleId,
    vehicle: r.vehicle && !r.vehicle.isDeleted ? { id: r.vehicle.id, plateNumber: r.vehicle.plateNumber, name: r.vehicle.name, capacity: r.vehicle.capacity } : null,
    feeStructureId: r.feeStructureId,
    fee: r.feeStructureId ? feeBy.get(r.feeStructureId) ?? null : null,
    students: r._count.assignments,
    stops: r.stops.map((s) => ({ id: s.id, name: s.name, lat: s.lat, lng: s.lng, sequence: s.sequence, pickupTime: s.pickupTime, dropTime: s.dropTime, students: s._count.assignments })),
    createdAt: r.createdAt,
  }));
}

export async function loadRoute(tenantId: string, id: string) {
  const r = await prisma.transportRoute.findFirst({ where: { id, tenantId, isDeleted: false }, include: routeInclude });
  if (!r) throw ApiError.notFound("Route not found", "ROUTE_NOT_FOUND");
  return r;
}

export async function listRoutes(actor: TActor, q: { page?: number; limit?: number; search?: string }) {
  const { page, limit, skip } = pageOf(q);
  const where: Prisma.TransportRouteWhereInput = { tenantId: actor.tenantId, isDeleted: false, ...(q.search ? { name: { contains: q.search, mode: "insensitive" } } : {}) };
  const [rows, total] = await Promise.all([
    prisma.transportRoute.findMany({ where, include: routeInclude, orderBy: { name: "asc" }, skip, take: limit }),
    prisma.transportRoute.count({ where }),
  ]);
  return { items: await presentRoutes(actor.tenantId, rows), total, page, limit };
}

export async function getRoute(actor: TActor, id: string) {
  return (await presentRoutes(actor.tenantId, [await loadRoute(actor.tenantId, id)]))[0];
}

async function assertRouteLinks(tenantId: string, input: Partial<RouteInput>) {
  if (input.vehicleId) await loadVehicle(tenantId, input.vehicleId);
  if (input.feeStructureId) {
    const fee = await prisma.feeStructure.findFirst({ where: { id: input.feeStructureId, tenantId, isDeleted: false }, select: { feeType: true } });
    if (!fee) throw ApiError.badRequest("Fee structure not found in your school", "FEE_STRUCTURE_NOT_FOUND");
    if (fee.feeType !== "TRANSPORT") throw ApiError.badRequest("Choose a fee structure of type TRANSPORT", "FEE_NOT_TRANSPORT");
  }
}

/** Replace the ordered stop list: stops with an id are kept/updated, new ones created, missing ones removed. */
async function syncStops(tx: Prisma.TransactionClient, tenantId: string, routeId: string, stops: StopInput[]) {
  const existing = await tx.transportStop.findMany({ where: { tenantId, routeId }, select: { id: true, _count: { select: { assignments: true } } } });
  const existingIds = new Set(existing.map((s) => s.id));
  for (const s of stops) if (s.id && !existingIds.has(s.id)) throw ApiError.badRequest("A stop in the list does not belong to this route", "STOP_NOT_IN_ROUTE");
  const keep = new Set(stops.map((s) => s.id).filter(Boolean));
  const removed = existing.filter((s) => !keep.has(s.id));
  const blocked = removed.filter((s) => s._count.assignments > 0);
  if (blocked.length > 0) throw ApiError.conflict("Students are assigned to a stop you are removing. Move them to another stop first.", "STOP_HAS_STUDENTS");
  if (removed.length > 0) await tx.transportStop.deleteMany({ where: { tenantId, id: { in: removed.map((s) => s.id) } } });
  let sequence = 1;
  for (const s of stops) {
    const data = { name: s.name, lat: s.lat, lng: s.lng, sequence: sequence++, pickupTime: s.pickupTime ?? null, dropTime: s.dropTime ?? null };
    if (s.id) await tx.transportStop.update({ where: { id: s.id }, data });
    else await tx.transportStop.create({ data: { ...data, tenantId, routeId } });
  }
}

/** Two routes with the same name cannot be told apart in the lists and in parents' screens. */
async function assertRouteNameFree(tenantId: string, name: string, exceptId?: string) {
  const clash = await prisma.transportRoute.findFirst({
    where: { tenantId, isDeleted: false, name: { equals: name.trim(), mode: "insensitive" }, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash) throw ApiError.conflict("A route with this name already exists", "ROUTE_NAME_EXISTS");
}

export async function createRoute(actor: TActor, input: RouteInput) {
  await assertRouteLinks(actor.tenantId, input);
  await assertRouteNameFree(actor.tenantId, input.name);
  const id = await prisma.$transaction(async (tx) => {
    const r = await tx.transportRoute.create({
      data: {
        tenantId: actor.tenantId,
        name: input.name,
        description: input.description ?? null,
        vehicleId: input.vehicleId ?? null,
        feeStructureId: input.feeStructureId ?? null,
        isActive: input.isActive ?? true,
        createdBy: actor.userId,
      },
    });
    if (input.stops?.length) await syncStops(tx, actor.tenantId, r.id, input.stops.map((s) => ({ ...s, id: undefined })));
    return r.id;
  });
  return getRoute(actor, id);
}

export async function updateRoute(actor: TActor, id: string, input: Partial<RouteInput>) {
  const current = await loadRoute(actor.tenantId, id);
  await assertRouteLinks(actor.tenantId, input);
  if (input.name !== undefined && input.name.trim().toLowerCase() !== current.name.trim().toLowerCase()) await assertRouteNameFree(actor.tenantId, input.name, id);
  await prisma.$transaction(async (tx) => {
    await tx.transportRoute.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.vehicleId !== undefined ? { vehicleId: input.vehicleId } : {}),
        ...(input.feeStructureId !== undefined ? { feeStructureId: input.feeStructureId } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
    if (input.stops) await syncStops(tx, actor.tenantId, id, input.stops);
  });
  // Route moved to another van: families of this route lose the old van's live room.
  if (input.vehicleId !== undefined && current.vehicleId && current.vehicleId !== input.vehicleId) await dropWatchers(actor.tenantId, current.vehicleId, { routeId: id });
  return getRoute(actor, id);
}

export async function removeRoute(actor: TActor, id: string) {
  const r = await loadRoute(actor.tenantId, id);
  const active = await prisma.transportTrip.count({ where: { tenantId: actor.tenantId, routeId: id, status: "ACTIVE" } });
  if (active > 0) throw ApiError.conflict("A trip is running on this route. End the trip first.", "ROUTE_ON_TRIP");
  if (r.vehicleId) await dropWatchers(actor.tenantId, r.vehicleId, { routeId: id });
  await prisma.$transaction([
    prisma.transportAssignment.deleteMany({ where: { tenantId: actor.tenantId, routeId: id } }),
    prisma.transportRoute.update({ where: { id }, data: { isDeleted: true, isActive: false, vehicleId: null } }),
  ]);
  return { id, removed: true };
}

/** Students (and their parents) who no longer ride a van stop receiving its live room. */
async function dropWatchers(tenantId: string, vehicleId: string, by: { routeId?: string; studentIds?: string[] }) {
  let studentIds = by.studentIds ?? [];
  if (by.routeId) {
    const rows = await prisma.transportAssignment.findMany({ where: { tenantId, routeId: by.routeId }, select: { studentId: true } });
    studentIds = rows.map((r) => r.studentId);
  }
  if (studentIds.length === 0) return;
  const parents = await getParentUserIds(tenantId, studentIds);
  removeUsersFromRoom([...studentIds, ...parents], rooms.transportVehicle(vehicleId));
}

// ── Student ↔ route/stop assignment ──────────────

const assignmentInclude = {
  route: { select: { id: true, name: true, vehicleId: true, vehicle: { select: { id: true, plateNumber: true, name: true } } } },
  stop: { select: { id: true, name: true, sequence: true, pickupTime: true, dropTime: true, lat: true, lng: true } },
} satisfies Prisma.TransportAssignmentInclude;

async function presentAssignments(tenantId: string, rows: Prisma.TransportAssignmentGetPayload<{ include: typeof assignmentInclude }>[]) {
  const ids = rows.map((r) => r.studentId);
  const [people, students] = await Promise.all([
    peopleById(tenantId, ids),
    ids.length
      ? prisma.student.findMany({ where: { tenantId, userId: { in: ids } }, select: { userId: true, rollNumber: true, class: { select: { name: true } }, section: { select: { name: true } } } })
      : Promise.resolve([]),
  ]);
  const stBy = new Map(students.map((s) => [s.userId, s]));
  return rows.map((a) => {
    const p = people.get(a.studentId);
    const st = stBy.get(a.studentId);
    return {
      id: a.id,
      studentId: a.studentId,
      student: { id: a.studentId, uniqueId: p?.uniqueId ?? null, name: p?.name ?? "", rollNumber: st?.rollNumber ?? null, className: st?.class?.name ?? null, sectionName: st?.section?.name ?? null },
      routeId: a.routeId,
      route: { id: a.route.id, name: a.route.name },
      vehicle: a.route.vehicle,
      stopId: a.stopId,
      stop: a.stop,
      createdAt: a.createdAt,
    };
  });
}

export async function listAssignments(actor: TActor, q: { page?: number; limit?: number; routeId?: string; search?: string }) {
  const { page, limit, skip } = pageOf(q);
  let studentFilter: string[] | undefined;
  if (q.search) {
    const users = await prisma.user.findMany({
      where: { tenantId: actor.tenantId, role: "STUDENT", OR: [{ firstName: { contains: q.search, mode: "insensitive" } }, { lastName: { contains: q.search, mode: "insensitive" } }, { uniqueId: { contains: q.search.toUpperCase() } }] },
      select: { id: true },
      take: 500,
    });
    studentFilter = users.map((u) => u.id);
  }
  const where: Prisma.TransportAssignmentWhereInput = { tenantId: actor.tenantId, ...(q.routeId ? { routeId: q.routeId } : {}), ...(studentFilter ? { studentId: { in: studentFilter } } : {}) };
  const [rows, total] = await Promise.all([
    prisma.transportAssignment.findMany({ where, include: assignmentInclude, orderBy: [{ routeId: "asc" }, { createdAt: "asc" }], skip, take: limit }),
    prisma.transportAssignment.count({ where }),
  ]);
  return { items: await presentAssignments(actor.tenantId, rows), total, page, limit };
}

export async function upsertAssignment(actor: TActor, input: { studentId: string; routeId: string; stopId: string }) {
  const student = await prisma.student.findFirst({ where: { userId: input.studentId, tenantId: actor.tenantId, isDeleted: false, status: "ACTIVE" }, select: { userId: true } });
  if (!student) throw ApiError.notFound("Student not found (or not active) in your school", "STUDENT_NOT_FOUND");
  const route = await loadRoute(actor.tenantId, input.routeId);
  if (!route.stops.some((s) => s.id === input.stopId)) throw ApiError.badRequest("This stop is not on the chosen route", "STOP_NOT_IN_ROUTE");
  const previous = await prisma.transportAssignment.findFirst({ where: { tenantId: actor.tenantId, studentId: input.studentId }, include: { route: { select: { vehicleId: true } } } });
  if (route.vehicle && !route.vehicle.isDeleted && route.vehicle.capacity > 0 && (!previous || previous.routeId !== route.id)) {
    const onVehicle = await prisma.transportAssignment.count({ where: { tenantId: actor.tenantId, route: { vehicleId: route.vehicle.id, isDeleted: false } } });
    if (onVehicle >= route.vehicle.capacity) throw ApiError.conflict(`This vehicle is full (${route.vehicle.capacity} seats)`, "VEHICLE_FULL");
  }
  const row = previous
    ? await prisma.transportAssignment.update({ where: { id: previous.id }, data: { routeId: route.id, stopId: input.stopId }, include: assignmentInclude })
    : await prisma.transportAssignment.create({ data: { tenantId: actor.tenantId, studentId: input.studentId, routeId: route.id, stopId: input.stopId, createdBy: actor.userId }, include: assignmentInclude });
  if (previous?.route.vehicleId && previous.route.vehicleId !== route.vehicleId) await dropWatchers(actor.tenantId, previous.route.vehicleId, { studentIds: [input.studentId] });
  return { ...(await presentAssignments(actor.tenantId, [row]))[0], created: !previous };
}

export async function removeAssignment(actor: TActor, id: string) {
  const a = await prisma.transportAssignment.findFirst({ where: { id, tenantId: actor.tenantId }, include: { route: { select: { vehicleId: true } } } });
  if (!a) throw ApiError.notFound("Assignment not found", "ASSIGNMENT_NOT_FOUND");
  await prisma.transportAssignment.delete({ where: { id } });
  if (a.route.vehicleId) await dropWatchers(actor.tenantId, a.route.vehicleId, { studentIds: [a.studentId] });
  return { id, removed: true };
}

/** Called when a student leaves the school (alumni switch): they no longer ride the van. */
export async function removeStudentFromTransport(tenantId: string, studentIds: string[]) {
  if (studentIds.length === 0) return;
  const rows = await prisma.transportAssignment.findMany({ where: { tenantId, studentId: { in: studentIds } }, include: { route: { select: { vehicleId: true } } } });
  if (rows.length === 0) return;
  await prisma.transportAssignment.deleteMany({ where: { tenantId, studentId: { in: studentIds } } });
  for (const a of rows) if (a.route.vehicleId) await dropWatchers(tenantId, a.route.vehicleId, { studentIds: [a.studentId] });
}
