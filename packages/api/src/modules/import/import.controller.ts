/**
 * @file src/modules/import/import.controller.ts
 * @description Bulk import endpoints (students, teachers, parents) + CSV templates.
 */

import { Request, Response } from "express";
import { ApiError } from "../../utils/ApiError";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { recordAudit } from "../../services/audit.service";
import { markExplicitAudit } from "../../lib/requestContext";
import * as ImportService from "./import.service";

function tenantOf(req: Request): string {
  const tenantId = req.user!.role === "SUPER_ADMIN" ? req.resolvedTenantId || req.user!.tenantId : req.user!.tenantId;
  if (!tenantId) throw ApiError.badRequest("tenantId is required", "TENANT_REQUIRED");
  return tenantId;
}

type Importer = (tenantId: string, rows: ImportService.RawRow[], defaultPassword?: string, createdBy?: string) => Promise<ImportService.ImportResult>;

function handler(entity: ImportService.ImportEntity, importer: Importer) {
  return asyncHandler(async (req: Request, res: Response) => {
    const tenantId = tenantOf(req);
    const rows = await ImportService.parseImportInput({ file: req.file, csv: typeof req.body?.csv === "string" ? req.body.csv : undefined });
    const defaultPassword = typeof req.body?.defaultPassword === "string" && req.body.defaultPassword ? req.body.defaultPassword : undefined;
    const result = await importer(tenantId, rows, defaultPassword, req.user!.id);

    markExplicitAudit(req); // one line per import, not also "POST /import/students"
    void recordAudit({
      tenantId,
      userId: req.user!.id,
      action: "IMPORT",
      entityType: entity,
      newValues: { totalRows: result.totalRows, imported: result.imported, failed: result.failed },
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"] as string | undefined,
    });

    const message = result.failed === 0 ? `${result.imported} ${entity} imported` : `${result.imported} imported, ${result.failed} failed`;
    return ApiResponse.success(res, result, message, result.imported > 0 ? 201 : 200);
  });
}

export const importStudentsCSV = handler("students", ImportService.importStudents);
export const importTeachersCSV = handler("teachers", ImportService.importTeachers);
export const importParentsCSV = handler("parents", ImportService.importParents);

export const downloadTemplate = asyncHandler(async (req: Request, res: Response) => {
  const entity = req.params.entity as ImportService.ImportEntity;
  if (!ImportService.IMPORT_TEMPLATES[entity]) throw ApiError.notFound("Unknown template. Use students, teachers or parents.", "TEMPLATE_NOT_FOUND");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${entity}_import_template.csv"`);
  res.status(200).send(ImportService.templateCSV(entity));
});

export const listTemplates = asyncHandler(async (_req: Request, res: Response) => {
  return ApiResponse.success(
    res,
    Object.entries(ImportService.IMPORT_TEMPLATES).map(([entity, t]) => ({ entity, columns: t.headers, maxRows: ImportService.MAX_IMPORT_ROWS })),
    "Import templates"
  );
});
