/**
 * @file src/modules/import/import.routes.ts
 * @description Mounted at /api/v1/import (auth + tenant guard + ADMIN/PRINCIPAL/SUPER_ADMIN).
 *   GET  /templates              → column lists
 *   GET  /template/:entity       → CSV template download (students | teachers | parents)
 *   POST /students|/teachers|/parents
 *        multipart field "file" (CSV/XLSX)  OR  JSON { csv: "<csv text>" }
 *        optional "defaultPassword" (otherwise users set a password via the OTP setup flow)
 */

import { Router } from "express";
import { authenticate, authorize } from "../../middleware/auth";
import { createUploader } from "../../utils/upload";
import * as Controller from "./import.controller";

const router = Router();

const sheetUpload = createUploader(
  ["text/csv", "text/plain", "application/csv", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/octet-stream"],
  5 * 1024 * 1024
);

router.use(authenticate, authorize("ADMIN", "PRINCIPAL", "SUPER_ADMIN"));

router.get("/templates", Controller.listTemplates);
router.get("/template/:entity", Controller.downloadTemplate);
router.post("/students", sheetUpload.single("file"), Controller.importStudentsCSV);
router.post("/teachers", sheetUpload.single("file"), Controller.importTeachersCSV);
router.post("/parents", sheetUpload.single("file"), Controller.importParentsCSV);

export default router;
