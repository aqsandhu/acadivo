/**
 * @file src/middleware/errorHandler.ts
 * @description Global error handler + 404 handler.
 *
 * Every error leaves the API as:
 *   { success: false, message, error: { code, details? } }
 * Validation errors carry per-field `details`. Stack traces and internal messages are never
 * sent in production (only logged).
 */

import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";
import { ApiError } from "../utils/ApiError";
import { logger } from "../utils/logger";
import "../utils/zodErrors";

interface NormalizedError {
  status: number;
  message: string;
  code: string;
  details?: unknown;
}

function fromPrisma(err: Prisma.PrismaClientKnownRequestError): NormalizedError {
  switch (err.code) {
    case "P2002": {
      const target = (err.meta?.target as string[] | string | undefined) ?? undefined;
      const fields = Array.isArray(target) ? target : target ? [target] : [];
      return {
        status: 409,
        message: fields.length ? `A record with this ${fields.join(", ")} already exists` : "Record already exists",
        code: "DUPLICATE",
        details: fields.length ? { fields } : undefined,
      };
    }
    case "P2025":
      return { status: 404, message: "Record not found", code: "NOT_FOUND" };
    case "P2003":
    case "P2014":
      return { status: 409, message: "Operation conflicts with related records", code: "RELATION_CONFLICT" };
    case "P2000":
      return { status: 400, message: "A value is too long for its field", code: "VALUE_TOO_LONG" };
    case "P2023":
      return { status: 400, message: "Invalid identifier format", code: "INVALID_ID" };
    default:
      return { status: 500, message: "Database error", code: "DATABASE_ERROR" };
  }
}

export function normalizeError(err: any): NormalizedError {
  if (err instanceof ApiError) {
    return { status: err.statusCode, message: err.message, code: err.code, details: err.details };
  }
  if (err instanceof ZodError) {
    const details: Record<string, string[]> = {};
    for (const issue of err.issues) (details[issue.path.join(".") || "root"] ||= []).push(issue.message);
    return { status: 400, message: "Validation failed", code: "VALIDATION_ERROR", details };
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) return fromPrisma(err);
  if (err instanceof Prisma.PrismaClientValidationError) {
    return { status: 400, message: "Invalid data supplied", code: "INVALID_DATA" };
  }
  if (err instanceof Prisma.PrismaClientInitializationError) {
    return { status: 503, message: "Database is unavailable", code: "DATABASE_UNAVAILABLE" };
  }
  // body-parser
  if (err?.type === "entity.parse.failed" || (err instanceof SyntaxError && "body" in (err as any))) {
    return { status: 400, message: "Malformed JSON body", code: "INVALID_JSON" };
  }
  if (err?.type === "entity.too.large") {
    return { status: 413, message: "Request body is too large", code: "PAYLOAD_TOO_LARGE" };
  }
  // multer
  if (err?.name === "MulterError") {
    const message = err.code === "LIMIT_FILE_SIZE" ? "File is too large" : `Upload error: ${err.message}`;
    return { status: err.code === "LIMIT_FILE_SIZE" ? 413 : 400, message, code: "UPLOAD_ERROR", details: { field: err.field } };
  }
  // busboy (multipart parser under multer): a malformed upload is the client's mistake, not a crash
  if (err instanceof Error && /^(Malformed part header|Unexpected end of form|Unexpected end of multipart data|Multipart: Boundary not found|Missing Content-Type|Unsupported content type|Malformed urlencoded form)/i.test(err.message)) {
    return { status: 400, message: "Malformed upload (multipart form data could not be read)", code: "UPLOAD_MALFORMED" };
  }
  // jsonwebtoken
  if (err?.name === "TokenExpiredError") return { status: 401, message: "Token has expired", code: "TOKEN_EXPIRED" };
  if (err?.name === "JsonWebTokenError") return { status: 401, message: "Invalid token", code: "INVALID_TOKEN" };
  // Joi / legacy errors carrying a status
  if (err?.isJoi) return { status: 400, message: "Validation failed", code: "VALIDATION_ERROR", details: err.details };
  const status = Number(err?.statusCode ?? err?.status);
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    return { status, message: err.message || "Request failed", code: err.code && typeof err.code === "string" ? err.code : "ERROR" };
  }
  return { status: 500, message: "Internal Server Error", code: "INTERNAL_ERROR" };
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function globalErrorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  const n = normalizeError(err);

  if (n.status >= 500) {
    logger.error(`[${req.method} ${req.originalUrl}] ${err?.message ?? err}`, { stack: err?.stack, userId: req.user?.id });
  }

  if (res.headersSent) return;

  const error: { code: string; details?: unknown; stack?: string } = { code: n.code };
  if (n.details !== undefined && n.details !== null) error.details = n.details;
  // Developer aid only — never in production or test output.
  if (n.status >= 500 && process.env.NODE_ENV === "development") {
    error.details = error.details ?? { reason: err?.message };
    error.stack = err?.stack;
  }

  res.status(n.status).json({ success: false, message: n.message, error });
}

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({
    success: false,
    message: `Endpoint not found: ${req.method} ${req.originalUrl.split("?")[0]}`,
    error: { code: "ENDPOINT_NOT_FOUND" },
  });
}

export const errorHandler = globalErrorHandler;
export default globalErrorHandler;
