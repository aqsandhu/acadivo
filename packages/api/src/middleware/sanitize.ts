/**
 * @file src/middleware/sanitize.ts
 * @description XSS-hardening for request bodies: removes HTML/script markup and script-URL schemes
 * from string values. Secrets (passwords, tokens, OTPs) are left byte-for-byte intact, and keys that
 * could pollute object prototypes are dropped.
 */

import { Request, Response, NextFunction } from "express";

const RAW_KEYS = /^(password|newPassword|oldPassword|currentPassword|confirmPassword|token|refreshToken|accessToken|otp|code|secret|signature)$/i;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function sanitizeString(input: string): string {
  return input
    .replace(/\u0000/g, "")
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "")
    .replace(/<\/?[a-zA-Z][^>]*>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\b(?:javascript|vbscript)\s*:/gi, "")
    .replace(/\bdata\s*:\s*text\/html/gi, "");
}

export function sanitizeValue(value: unknown, key?: string, depth = 0): unknown {
  if (depth > 20) return undefined;
  if (typeof value === "string") return key && RAW_KEYS.test(key) ? value : sanitizeString(value);
  if (Array.isArray(value)) return value.map((v) => sanitizeValue(v, key, depth + 1));
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      out[k] = sanitizeValue(v, k, depth + 1);
    }
    return out;
  }
  return value;
}

export function sanitizeBody(req: Request, _res: Response, next: NextFunction) {
  if (req.body && typeof req.body === "object") {
    req.body = sanitizeValue(req.body);
  }
  if (req.query && typeof req.query === "object") {
    for (const [k, v] of Object.entries(req.query)) {
      if (typeof v === "string") (req.query as Record<string, unknown>)[k] = sanitizeString(v);
    }
  }
  next();
}

export default sanitizeBody;
