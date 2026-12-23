// ═══════════════════════════════════════════════
// Transport Routes — mounted at /api/v1/transport (free feature)
//
//   Staff (PRINCIPAL, ADMIN, SUPER_ADMIN with ?tenantId=): fleet set-up, live fleet, history, report
//   DRIVER: own vehicle/route, trips, GPS, boarding — nothing else in the API
//   PARENT / STUDENT: own child's (own) van, live only while a trip is active
// ═══════════════════════════════════════════════

import { Router } from "express";
import { authenticate, authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { writeLimiter } from "../../middleware/rateLimiter";
import * as C from "./transport.controller";
import * as V from "./transport.validator";
import "./transport.realtime";

const router = Router();
const STAFF = ["PRINCIPAL", "ADMIN", "SUPER_ADMIN"];
const FAMILY = ["PARENT", "STUDENT"];

router.use(authenticate);
// Per-user limit on changes (reads are covered by the general limiter) — security review W4-7.
router.use((req, res, next) => (req.method === "GET" ? next() : writeLimiter(req, res, next)));

// ── Parent / student ──
router.get("/my", authorize(...FAMILY), C.myTransport);
router.get("/my/history", authorize(...FAMILY), validate(V.myHistoryQuery, "query"), C.myHistory);

// ── Driver ──
router.get("/driver/me", authorize("DRIVER"), C.driverHome);
router.post("/driver/trips", authorize("DRIVER"), validate(V.tripStart), C.startTrip);
router.post("/driver/trips/:id/location", authorize("DRIVER"), validate(V.idParam, "params"), validate(V.locationBody), C.recordLocation);
router.post("/driver/trips/:id/riders/:studentId", authorize("DRIVER"), validate(V.riderParams, "params"), validate(V.riderMark), C.markRider);
router.post("/driver/trips/:id/delay", authorize("DRIVER"), validate(V.idParam, "params"), validate(V.delayBody), C.reportDelay);
router.post("/driver/trips/:id/end", authorize("DRIVER"), validate(V.idParam, "params"), C.endTrip);

// ── Staff: drivers ──
router.get("/drivers", authorize(...STAFF), validate(V.listQuery, "query"), C.listDrivers);
router.post("/drivers", authorize(...STAFF), validate(V.driverCreate), C.createDriver);
router.get("/drivers/:id", authorize(...STAFF), validate(V.idParam, "params"), C.getDriver);
router.put("/drivers/:id", authorize(...STAFF), validate(V.idParam, "params"), validate(V.driverUpdate), C.updateDriver);
router.delete("/drivers/:id", authorize(...STAFF), validate(V.idParam, "params"), C.removeDriver);

// ── Staff: vehicles ──
router.get("/vehicles", authorize(...STAFF), validate(V.listQuery, "query"), C.listVehicles);
router.post("/vehicles", authorize(...STAFF), validate(V.vehicleCreate), C.createVehicle);
router.get("/vehicles/:id", authorize(...STAFF), validate(V.idParam, "params"), C.getVehicle);
router.put("/vehicles/:id", authorize(...STAFF), validate(V.idParam, "params"), validate(V.vehicleUpdate), C.updateVehicle);
router.delete("/vehicles/:id", authorize(...STAFF), validate(V.idParam, "params"), C.removeVehicle);

// ── Staff: routes + stops ──
router.get("/routes", authorize(...STAFF), validate(V.listQuery, "query"), C.listRoutes);
router.post("/routes", authorize(...STAFF), validate(V.routeCreate), C.createRoute);
router.get("/routes/:id", authorize(...STAFF), validate(V.idParam, "params"), C.getRoute);
router.put("/routes/:id", authorize(...STAFF), validate(V.idParam, "params"), validate(V.routeUpdate), C.updateRoute);
router.delete("/routes/:id", authorize(...STAFF), validate(V.idParam, "params"), C.removeRoute);

// ── Staff: student ↔ route/stop ──
router.get("/assignments", authorize(...STAFF), validate(V.assignmentQuery, "query"), C.listAssignments);
router.post("/assignments", authorize(...STAFF), validate(V.assignmentUpsert), C.upsertAssignment);
router.delete("/assignments/:id", authorize(...STAFF), validate(V.idParam, "params"), C.removeAssignment);

// ── Staff: live fleet, trip history, van attendance ──
router.get("/fleet/live", authorize(...STAFF), C.fleetLive);
router.get("/reports/attendance", authorize(...STAFF), validate(V.reportQuery, "query"), C.attendanceReport);
router.get("/trips", authorize(...STAFF), validate(V.tripQuery, "query"), C.listTrips);
router.post("/trips/:id/end", authorize(...STAFF), validate(V.idParam, "params"), C.endTrip);
// One trip: staff (riders + track), its driver, or a parent / student whose child rides it.
router.get("/trips/:id", authorize(...STAFF, "DRIVER", ...FAMILY), validate(V.idParam, "params"), C.getTrip);

export default router;
