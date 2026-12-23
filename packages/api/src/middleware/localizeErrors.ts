/**
 * @file src/middleware/localizeErrors.ts
 * @description Sends every error response in the caller's language.
 *
 * Installed once, before everything that can answer a request (rate limiters, HTTPS guard,
 * routes, the global error handler), so it sees every `{ success:false, message, error:{code} }`
 * body. For an Urdu request it replaces `message` (and validation `details` messages) with Urdu
 * text; `error.code` is never touched. The response also says which language it is in
 * (`Content-Language`). See src/i18n/localizeError.ts.
 */

import type { NextFunction, Request, Response } from "express";
import { requestLang } from "../i18n/lang";
import { localizeDetails, localizeErrorMessage } from "../i18n/localizeError";
import { logger } from "../utils/logger";

export function localizeErrorResponses(req: Request, res: Response, next: NextFunction): void {
  const json = res.json.bind(res);
  res.json = function localizedJson(body?: unknown): Response {
    try {
      const b = body as { success?: unknown; message?: unknown; error?: { code?: unknown; details?: unknown } } | null;
      if (b && typeof b === "object" && b.success === false && b.error && typeof b.error === "object" && typeof b.error.code === "string") {
        const lang = requestLang(req);
        if (!res.headersSent) res.setHeader("Content-Language", lang);
        if (lang !== "en") {
          const code = b.error.code;
          const message = typeof b.message === "string" ? b.message : "";
          const details = b.error.details;
          body = {
            ...b,
            message: localizeErrorMessage({ message, code, status: res.statusCode, details }, lang),
            error: { ...b.error, ...(details !== undefined ? { details: localizeDetails(code, details, lang) } : {}) },
          };
        }
      }
    } catch (err) {
      logger.warn(`[i18n] could not localize an error response: ${(err as Error).message}`);
    }
    return json(body);
  };
  next();
}
