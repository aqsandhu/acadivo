/**
 * @file src/modules/auth/auth.cookies.ts
 * @description The web refresh cookie.
 *
 *   name      acadivo_rt
 *   value     the refresh token (same token the JSON body carries for mobile)
 *   flags     HttpOnly; Secure (production); SameSite=Lax; Path=/api/v1/auth; Max-Age = refresh lifetime
 *
 * Set on every response that issues tokens (login, 2FA verify, first-login set-password,
 * change-password, refresh); cleared by logout and logout-all.
 *
 * CSRF defence when the refresh token is taken from the cookie (`POST /auth/refresh` without a
 * body token):
 *   1. header `X-Requested-With: acadivo-web` — a custom header cannot be sent cross-site without
 *      a CORS preflight, and the preflight only passes for origins in CORS_ORIGINS / WEB_URL;
 *   2. the `Origin` header must be one of those origins (checked here as well, not only by CORS).
 * Both are required. Requests that carry the token in the body (mobile) are unaffected.
 */

import type { Request, Response, CookieOptions } from "express";
import { env } from "../../config/env";
import { ApiError } from "../../utils/ApiError";
import { REFRESH_TTL_SECONDS } from "./token.service";

export const REFRESH_COOKIE = "acadivo_rt";
export const REFRESH_COOKIE_PATH = "/api/v1/auth";
export const CSRF_HEADER = "x-requested-with";
export const CSRF_HEADER_VALUE = "acadivo-web";

function baseOptions(): CookieOptions {
  return { httpOnly: true, secure: env.NODE_ENV === "production", sameSite: "lax", path: REFRESH_COOKIE_PATH };
}

export function setRefreshCookie(res: Response, refreshToken: string): void {
  res.cookie(REFRESH_COOKIE, refreshToken, { ...baseOptions(), maxAge: REFRESH_TTL_SECONDS * 1000 });
}

/**
 * Login CSRF: a hostile page could post ITS OWN credentials to /auth/login from the victim's
 * browser and so plant a session cookie for the attacker's account. Browsers put an Origin header
 * on every cross-site POST, so the cookie is only issued when the request has no Origin (mobile
 * apps, server-to-server) or an allowed one. The JSON body still carries the tokens either way.
 */
export function mayIssueCookie(req: Request): boolean {
  const origin = req.get("origin");
  return !origin || isAllowedOrigin(origin);
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, baseOptions());
}

/** The refresh cookie's value, or null. (Tiny parser: the API uses no other cookie.) */
export function readRefreshCookie(req: Request): string | null {
  const header = req.headers.cookie;
  if (typeof header !== "string" || header.length > 8192) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1 || part.slice(0, eq).trim() !== REFRESH_COOKIE) continue;
    let value = part.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    try {
      value = decodeURIComponent(value);
    } catch {
      return null;
    }
    return value.length >= 10 && value.length <= 4000 ? value : null;
  }
  return null;
}

/** Origins that may use the cookie: WEB_URL + CORS_ORIGINS, never "*" (localhost outside production). */
export function explicitOrigins(): string[] {
  return [env.WEB_URL, ...(env.CORS_ORIGINS ?? "").split(",")]
    .map((s) => s.trim().replace(/\/$/, ""))
    .filter((s) => s && s !== "*");
}

export function isAllowedOrigin(origin: string | undefined | null): boolean {
  if (!origin) return false;
  const o = origin.replace(/\/$/, "");
  if (explicitOrigins().includes(o)) return true;
  return env.NODE_ENV !== "production" && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
}

/** Throws 403 CSRF_CHECK_FAILED unless the request passes both cookie-auth checks. */
export function assertCookieRequestTrusted(req: Request): void {
  const marker = req.get(CSRF_HEADER);
  if (typeof marker !== "string" || marker.trim().toLowerCase() !== CSRF_HEADER_VALUE) {
    throw ApiError.forbidden("Missing or invalid X-Requested-With header", "CSRF_CHECK_FAILED");
  }
  if (!isAllowedOrigin(req.get("origin"))) {
    throw ApiError.forbidden("This origin may not refresh a session", "CSRF_CHECK_FAILED");
  }
}
