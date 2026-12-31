/**
 * @file src/modules/transport/transport.validator.ts
 * @description Zod validators for the transport (school van) endpoints.
 */
import { z } from "zod";

import { normalizeCnic, normalizePkPhone } from "../auth/identity.utils";

const uuid = z.string().uuid();
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time must be HH:mm (24-hour)");
const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);
const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(200).default(20);
const dateStr = z.string().refine((v) => !isNaN(Date.parse(v)), "Invalid date");
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

export const idParam = z.object({ id: uuid });
export const riderParams = z.object({ id: uuid, studentId: uuid });

export const listQuery = z.object({ page, limit, search: z.string().trim().max(100).optional(), tenantId: uuid.optional() });

export const vehicleCreate = z.object({
  plateNumber: z.string().trim().min(2).max(20).transform((v) => v.toUpperCase().replace(/\s+/g, " ")),
  name: optionalText(80),
  capacity: z.number().int().min(1).max(200),
  driverId: uuid.nullable().optional(),
  helperName: optionalText(80),
  // A typed helper phone must be a real mobile number: parents get a Call button for it.
  helperPhone: optionalText(20).refine((v) => !v || normalizePkPhone(v) !== null, "A valid Pakistani mobile number is required"),
  isActive: z.boolean().optional(),
});
export const vehicleUpdate = vehicleCreate.partial().refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const driverCreate = z.object({
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().max(60).optional(),
  phone: z.string().trim().min(7).max(20),
  email: z.string().trim().email().max(160).optional(),
  // Empty = keep / none. A typed CNIC that is not 13 digits used to be dropped silently.
  cnic: z.string().trim().max(20).refine((v) => v === "" || normalizeCnic(v) !== null, "Invalid CNIC: enter 13 digits, like 35202-1234567-1").optional(),
  licenseNumber: optionalText(40),
  licenseExpiry: dateStr.nullable().optional(),
  notes: optionalText(500),
  sendWelcomeSms: z.boolean().optional(),
});
export const driverUpdate = driverCreate
  .omit({ sendWelcomeSms: true })
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

const stopInput = z.object({
  id: uuid.optional(),
  name: z.string().trim().min(1).max(120),
  lat,
  lng,
  pickupTime: hhmm.nullable().optional(),
  dropTime: hhmm.nullable().optional(),
});

export const routeCreate = z.object({
  name: z.string().trim().min(2).max(120),
  description: optionalText(500),
  vehicleId: uuid.nullable().optional(),
  feeStructureId: uuid.nullable().optional(),
  isActive: z.boolean().optional(),
  /** Ordered: the first stop is visited first on the morning pickup. */
  stops: z.array(stopInput).max(60).optional(),
});
export const routeUpdate = routeCreate.partial().refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const assignmentQuery = z.object({ page, limit, routeId: uuid.optional(), search: z.string().trim().max(100).optional(), tenantId: uuid.optional() });
export const assignmentUpsert = z.object({ studentId: uuid, routeId: uuid, stopId: uuid });

export const tripStart = z.object({ type: z.enum(["PICKUP", "DROP"]), routeId: uuid.optional(), vehicleId: uuid.optional() });

const point = z.object({
  lat,
  lng,
  speed: z.number().min(0).max(70).nullable().optional(),
  heading: z.number().min(0).max(360).nullable().optional(),
  accuracy: z.number().min(0).max(10000).nullable().optional(),
  recordedAt: dateStr.optional(),
});
/** One point, or a small batch (points buffered while the phone was offline). */
export const locationBody = z.union([point, z.object({ points: z.array(point).min(1).max(60) })]);

export const riderMark = z.object({ status: z.enum(["WAITING", "BOARDED", "DROPPED", "ABSENT"]) });
export const delayBody = z.object({ minutes: z.number().int().min(1).max(240), note: optionalText(200) });
export const endBody = z.object({ reason: optionalText(200) }).optional();

export const tripQuery = z.object({
  page,
  limit,
  status: z.enum(["ACTIVE", "COMPLETED", "CANCELLED"]).optional(),
  vehicleId: uuid.optional(),
  routeId: uuid.optional(),
  from: dateStr.optional(),
  to: dateStr.optional(),
  tenantId: uuid.optional(),
});

export const reportQuery = z.object({
  from: dateStr.optional(),
  to: dateStr.optional(),
  routeId: uuid.optional(),
  studentId: uuid.optional(),
  tenantId: uuid.optional(),
});

export const myHistoryQuery = z.object({ studentId: uuid.optional(), days: z.coerce.number().int().min(1).max(90).default(30) });
