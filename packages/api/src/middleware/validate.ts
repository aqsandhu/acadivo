// ─────────────────────────────────────────────
// Validate Middleware — accepts Zod schemas (preferred),
// Joi schemas, or arrays of express-validator chains (legacy).
// Every invalid request becomes a 400 with field details.
// ─────────────────────────────────────────────

import { Request, Response, NextFunction, RequestHandler } from "express";
import { ZodError, ZodTypeAny } from "zod";
import { validationResult, ValidationChain } from "express-validator";
import { ApiError } from "../utils/ApiError";
import "../utils/zodErrors";

type Source = "body" | "query" | "params";

export function formatZodErrors(error: ZodError): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  error.issues.forEach((e) => {
    const path = e.path.join(".") || "root";
    if (!result[path]) result[path] = [];
    result[path].push(e.message);
  });
  return result;
}

function isZod(s: any): s is ZodTypeAny {
  return !!s && typeof s.safeParse === "function";
}
function isJoi(s: any): boolean {
  return !!s && typeof s.validate === "function" && (s.isJoi === true || s.$_root !== undefined || typeof s.describe === "function");
}

function zodHandler(schema: ZodTypeAny, source: Source, code: string): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const target: any = (req as any)[source];
    // Support schemas that wrap { body, query, params }
    const shape = (schema as any)?.shape;
    const wrapped = shape && ("body" in shape || "query" in shape || "params" in shape) && !(source in (target ?? {}));
    const input = wrapped ? { body: req.body, query: req.query, params: req.params } : target;
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      return next(new ApiError("Validation failed", 400, true, code, formatZodErrors(parsed.error)));
    }
    if (wrapped) {
      const d: any = parsed.data;
      if (d.body !== undefined) req.body = d.body;
      if (d.query !== undefined) Object.assign(req.query, d.query);
      if (d.params !== undefined) Object.assign(req.params, d.params);
    } else if (source === "body") {
      req.body = parsed.data;
    } else {
      // req.query / req.params may be getters in some Express versions — mutate in place
      const obj: any = (req as any)[source];
      for (const k of Object.keys(obj)) delete obj[k];
      Object.assign(obj, parsed.data);
    }
    next();
  };
}

function joiHandler(schema: any, source: Source): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const { error, value } = schema.validate((req as any)[source], { abortEarly: false, stripUnknown: true });
    if (error) {
      const details: Record<string, string[]> = {};
      for (const d of error.details ?? []) {
        const k = (d.path ?? []).join(".") || "root";
        (details[k] ||= []).push(d.message);
      }
      return next(new ApiError("Validation failed", 400, true, "VALIDATION_ERROR", details));
    }
    if (source === "body") req.body = value;
    next();
  };
}

function chainHandler(chains: ValidationChain[]): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      for (const c of chains) await c.run(req);
      const result = validationResult(req);
      if (!result.isEmpty()) {
        const details: Record<string, string[]> = {};
        for (const e of result.array() as any[]) {
          const k = e.path ?? e.param ?? "root";
          (details[k] ||= []).push(e.msg);
        }
        return next(new ApiError("Validation failed", 400, true, "VALIDATION_ERROR", details));
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Universal validator: Zod (preferred), Joi, or express-validator chains. */
export function validate(schema: any, source: Source = "body"): RequestHandler {
  if (Array.isArray(schema)) return chainHandler(schema as ValidationChain[]);
  if (isZod(schema)) return zodHandler(schema, source, "VALIDATION_ERROR");
  if (isJoi(schema)) return joiHandler(schema, source);
  throw new Error("validate(): unsupported schema type");
}

export const validateBody = (schema: ZodTypeAny): RequestHandler => zodHandler(schema, "body", "VALIDATION_ERROR");
export const validateQuery = (schema: ZodTypeAny): RequestHandler => zodHandler(schema, "query", "INVALID_QUERY");
export const validateParams = (schema: ZodTypeAny): RequestHandler => zodHandler(schema, "params", "INVALID_PARAMS");

/**
 * express-validator result checker (legacy pattern: `[...chains], validateRequest, controller`).
 * Returns 400 with per-field details when any chain failed.
 */
export const validateRequest: RequestHandler = (req: Request, _res: Response, next: NextFunction) => {
  const result = validationResult(req);
  if (result.isEmpty()) return next();
  const details: Record<string, string[]> = {};
  for (const e of result.array() as any[]) {
    const k = e.path ?? e.param ?? "root";
    (details[k] ||= []).push(e.msg);
  }
  next(new ApiError("Validation failed", 400, true, "VALIDATION_ERROR", details));
};

export default validate;
