// ═══════════════════════════════════════════════
// Transport Controller — thin HTTP layer
// ═══════════════════════════════════════════════

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { getActor } from "../academic-common/access";
import * as S from "./transport.service";
import * as T from "./transport.trips";

const actorOf = (req: Request) => getActor(req) as unknown as S.TActor;
const meta = (r: { page: number; limit: number; total: number }) => ({ page: r.page, limit: r.limit, total: r.total, totalPages: Math.max(1, Math.ceil(r.total / r.limit)) });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const q = (req: Request) => req.query as any;

// Drivers
export const listDrivers = asyncHandler(async (req: Request, res: Response) => {
  const r = await S.listDrivers(actorOf(req), q(req));
  return ApiResponse.success(res, r.items, "Drivers", 200, meta(r));
});
export const getDriver = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.getDriver(actorOf(req), req.params.id), "Driver"));
export const createDriver = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.createDriver(actorOf(req), req.body), "Driver account created", 201));
export const updateDriver = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.updateDriver(actorOf(req), req.params.id, req.body), "Driver updated"));
export const removeDriver = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.removeDriver(actorOf(req), req.params.id), "Driver removed"));

// Vehicles
export const listVehicles = asyncHandler(async (req: Request, res: Response) => {
  const r = await S.listVehicles(actorOf(req), q(req));
  return ApiResponse.success(res, r.items, "Vehicles", 200, meta(r));
});
export const getVehicle = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.getVehicle(actorOf(req), req.params.id), "Vehicle"));
export const createVehicle = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.createVehicle(actorOf(req), req.body), "Vehicle added", 201));
export const updateVehicle = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.updateVehicle(actorOf(req), req.params.id, req.body), "Vehicle updated"));
export const removeVehicle = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.removeVehicle(actorOf(req), req.params.id), "Vehicle removed"));

// Routes
export const listRoutes = asyncHandler(async (req: Request, res: Response) => {
  const r = await S.listRoutes(actorOf(req), q(req));
  return ApiResponse.success(res, r.items, "Routes", 200, meta(r));
});
export const getRoute = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.getRoute(actorOf(req), req.params.id), "Route"));
export const createRoute = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.createRoute(actorOf(req), req.body), "Route created", 201));
export const updateRoute = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.updateRoute(actorOf(req), req.params.id, req.body), "Route updated"));
export const removeRoute = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.removeRoute(actorOf(req), req.params.id), "Route removed"));

// Assignments
export const listAssignments = asyncHandler(async (req: Request, res: Response) => {
  const r = await S.listAssignments(actorOf(req), q(req));
  return ApiResponse.success(res, r.items, "Transport assignments", 200, meta(r));
});
export const upsertAssignment = asyncHandler(async (req: Request, res: Response) => {
  const data = await S.upsertAssignment(actorOf(req), req.body);
  return ApiResponse.success(res, data, data.created ? "Student assigned to the route" : "Assignment updated", data.created ? 201 : 200);
});
export const removeAssignment = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.removeAssignment(actorOf(req), req.params.id), "Student removed from transport"));

// Staff: live + history + report
export const fleetLive = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await T.fleetLive(actorOf(req)), "Live fleet"));
export const listTrips = asyncHandler(async (req: Request, res: Response) => {
  const r = await T.listTrips(actorOf(req), q(req));
  return ApiResponse.success(res, r.items, "Trips", 200, meta(r));
});
export const getTrip = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await T.getTrip(actorOf(req), req.params.id), "Trip"));
export const attendanceReport = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await T.vanAttendanceReport(actorOf(req), q(req)), "Van attendance"));

// Driver
export const driverHome = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await T.driverHome(actorOf(req)), "Driver home"));
export const startTrip = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await T.startTrip(actorOf(req), req.body), "Trip started", 201));
export const endTrip = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await T.endTrip(actorOf(req), req.params.id, req.body?.reason, req.body?.confirmOnBoard === true), "Trip ended"));
export const recordLocation = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await T.recordLocation(actorOf(req), req.params.id, req.body), "Location received"));
export const markRider = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await T.markRider(actorOf(req), req.params.id, req.params.studentId, req.body.status), "Student marked"));
export const reportDelay = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await T.reportDelay(actorOf(req), req.params.id, req.body), "Delay sent to parents"));

// Parent / student
export const myTransport = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await T.myTransport(actorOf(req)), "My transport"));
export const myHistory = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await T.myHistory(actorOf(req), q(req)), "Van history"));
