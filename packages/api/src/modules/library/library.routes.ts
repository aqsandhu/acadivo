// ═══════════════════════════════════════════════
// Library Routes — mounted at /api/v1/library (auth + tenant guard).
// Role guards here; the "librarian" duty (teacher) and ownership checks live in the service.
// ═══════════════════════════════════════════════

import { Router } from "express";
import { authenticate, authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { writeLimiter } from "../../middleware/rateLimiter";
import { createUploader } from "../../utils/upload";
import * as C from "./library.controller";
import * as V from "./library.validator";

const router = Router();
const ALL = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT"];
const STAFF = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN"];
/** Staff + teachers (a teacher needs the LIBRARIAN duty, checked in the service). */
const DESK = [...STAFF, "TEACHER"];
const READERS = ["PRINCIPAL", "ADMIN", "TEACHER", "STUDENT"];

const sheetUpload = createUploader(
  ["text/csv", "text/plain", "application/csv", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/octet-stream"],
  5 * 1024 * 1024
);

router.use(authenticate);
// Per-user limit on changes (reads are covered by the general limiter) — security review W4-7.
router.use((req, res, next) => (req.method === "GET" ? next() : writeLimiter(req, res, next)));

router.get("/access", authorize(...ALL), C.access);
router.get("/settings", authorize(...ALL), C.getSettings);
router.put("/settings", authorize(...STAFF), validate(V.settingsSchema), C.updateSettings);

router.get("/librarians", authorize(...STAFF), C.librarians);
router.post("/librarians", authorize(...STAFF), validate(V.grantSchema), C.addLibrarian);
router.delete("/librarians/:userId", authorize(...STAFF), validate(V.userIdParam, "params"), C.removeLibrarian);

router.get("/books", authorize(...ALL), validate(V.bookListQuery, "query"), C.listBooks);
router.get("/categories", authorize(...ALL), C.categories);
router.post("/books", authorize(...DESK), validate(V.createBookSchema), C.createBook);
router.get("/books/:id", authorize(...ALL), validate(V.idParam, "params"), C.getBook);
router.put("/books/:id", authorize(...DESK), validate(V.idParam, "params"), validate(V.updateBookSchema), C.updateBook);
router.delete("/books/:id", authorize(...DESK), validate(V.idParam, "params"), C.deleteBook);
router.post("/books/:id/copies", authorize(...DESK), validate(V.idParam, "params"), validate(V.addCopiesSchema), C.addCopies);

router.get("/copies/lookup", authorize(...DESK), validate(V.lookupQuery, "query"), C.lookupCopy);
router.put("/copies/:id", authorize(...DESK), validate(V.idParam, "params"), validate(V.updateCopySchema), C.updateCopy);
router.delete("/copies/:id", authorize(...DESK), validate(V.idParam, "params"), C.withdrawCopy);

router.get("/import/template", authorize(...DESK), C.importTemplate);
router.post("/import", authorize(...DESK), sheetUpload.single("file"), C.importCatalogue);

router.get("/loans", authorize(...ALL), validate(V.loanListQuery, "query"), C.listLoans);
router.post("/loans", authorize(...DESK), validate(V.issueSchema), C.issue);
router.get("/loans/:id", authorize(...ALL), validate(V.idParam, "params"), C.getLoan);
router.post("/loans/:id/return", authorize(...DESK), validate(V.idParam, "params"), validate(V.returnSchema), C.returnLoan);
router.post("/loans/:id/renew", authorize(...DESK, "STUDENT"), validate(V.idParam, "params"), C.renewLoan);
router.post("/loans/:id/lost", authorize(...DESK), validate(V.idParam, "params"), validate(V.lostSchema), C.markLost);
router.post("/loans/:id/fine", authorize(...DESK), validate(V.idParam, "params"), validate(V.fineSchema), C.settleFine);

router.get("/holds", authorize(...ALL), validate(V.holdListQuery, "query"), C.listHolds);
router.post("/holds", authorize(...READERS, "PARENT"), validate(V.holdSchema), C.placeHold);
router.delete("/holds/:id", authorize(...ALL), validate(V.idParam, "params"), C.cancelHold);

router.get("/me", authorize(...READERS), C.me);
router.get("/children", authorize("PARENT"), C.children);
router.get("/students/:studentId", authorize(...ALL), validate(V.studentIdParam, "params"), C.student);

router.get("/reports/summary", authorize(...DESK), C.reportSummary);
router.get("/reports/most-borrowed", authorize(...DESK), validate(V.mostBorrowedQuery, "query"), C.reportMostBorrowed);
router.get("/reports/overdue", authorize(...DESK), validate(V.pageQuery, "query"), C.reportOverdue);
router.get("/reports/inventory", authorize(...DESK), C.reportInventory);
router.get("/reports/lost-damaged", authorize(...DESK), C.reportLostDamaged);
router.post("/reminders/run", authorize(...STAFF), C.runReminders);

export default router;
