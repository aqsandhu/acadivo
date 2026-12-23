// ═══════════════════════════════════════════════
// Parent-teacher meetings — mounted at /api/v1/ptm (free for every school)
// ═══════════════════════════════════════════════
import { Router } from "express";
import { authenticate, authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { writeLimiter } from "../../middleware/rateLimiter";
import * as C from "./ptm.controller";
import * as V from "./ptm.validator";

const router = Router();
const STAFF = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN"];
const PEOPLE = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "PARENT"];

router.use(authenticate);
// Per-user limit on changes (reads are covered by the general limiter).
router.use((req, res, next) => (req.method === "GET" ? next() : writeLimiter(req, res, next)));

// PTM days (school-wide)
router.get("/events", authorize(...PEOPLE), validate(V.eventsQuery, "query"), C.listEvents);
router.post("/events", authorize(...STAFF), validate(V.createEventSchema), C.createEvent);
router.get("/events/:id", authorize(...PEOPLE), validate(V.idParam, "params"), C.getEvent);
router.patch("/events/:id", authorize(...STAFF), validate(V.idParam, "params"), validate(V.updateEventSchema), C.updateEvent);
router.post("/events/:id/cancel", authorize(...STAFF), validate(V.idParam, "params"), validate(V.reasonSchema), C.cancelEvent);
router.get("/events/:id/report", authorize(...STAFF), validate(V.idParam, "params"), C.eventReport);

// Availability slots
router.get("/slots", authorize(...PEOPLE), validate(V.slotsQuery, "query"), C.listSlots);
router.post("/slots", authorize("TEACHER", ...STAFF), validate(V.createSlotsSchema), C.createSlots);
router.post("/slots/:id/cancel", authorize("TEACHER", ...STAFF), validate(V.idParam, "params"), validate(V.reasonSchema), C.cancelSlot);

// A child's teachers (who the parent can meet)
router.get("/teachers", authorize("PARENT", ...STAFF), validate(V.teachersQuery, "query"), C.childTeachers);

// Bookings
router.get("/bookings", authorize(...PEOPLE), validate(V.bookingsQuery, "query"), C.listBookings);
router.post("/bookings", authorize("PARENT"), validate(V.createBookingSchema), C.createBooking);
router.get("/bookings/:id", authorize(...PEOPLE), validate(V.idParam, "params"), C.getBooking);
router.patch("/bookings/:id", authorize("TEACHER", ...STAFF), validate(V.idParam, "params"), validate(V.updateBookingSchema), C.updateBooking);
router.post("/bookings/:id/cancel", authorize(...PEOPLE), validate(V.idParam, "params"), validate(V.reasonSchema), C.cancelBooking);
router.post("/bookings/:id/reschedule", authorize("PARENT"), validate(V.idParam, "params"), validate(V.rescheduleSchema), C.rescheduleBooking);
router.post("/bookings/:id/join", authorize("TEACHER", "PARENT"), validate(V.idParam, "params"), C.joinBooking);

export default router;
