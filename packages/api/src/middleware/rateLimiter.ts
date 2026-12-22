/**
 * @file src/middleware/rateLimiter.ts
 * @description Rate limiters (express-rate-limit). Limits come from env; responses are 429 in the
 * standard error envelope. Disabled under NODE_ENV=test so suites are deterministic
 * (tests that exercise limiting build their own limiter with `createLimiter`).
 */

import rateLimit, { RateLimitRequestHandler } from "express-rate-limit";
import { Request } from "express";
import { createHash } from "crypto";
import { env } from "../config/env";

/**
 * How requests are counted:
 *   ip             per client IP (default)
 *   user           per authenticated user, falling back to IP
 *   ip+identifier  per client IP AND the account identifier in the body (ID / email / phone /
 *                  2FA token). Pakistani mobile carriers put thousands of users behind one IP
 *                  (CGNAT), so credential limits are per account-and-IP, with a separate, generous
 *                  per-IP ceiling against password spraying.
 */
export type LimiterKey = "ip" | "user" | "ip+identifier";

interface LimiterConfig {
  windowMs?: number;
  max: number;
  code: string;
  message: string;
  /** Count per authenticated user when available instead of per IP (same as keyBy: "user"). */
  perUser?: boolean;
  keyBy?: LimiterKey;
  skipSuccessfulRequests?: boolean;
  /** Force-enable even in test. */
  enabledInTest?: boolean;
}

/** The account a credential request is about, normalised and hashed ("" when the body names none). */
export function credentialIdentifier(req: Request): string {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const raw = [b.identifier, b.uniqueId, b.email, b.phone, b.twoFactorToken, b.token].find((v) => typeof v === "string" && v.trim());
  if (typeof raw !== "string") return "";
  let v = raw.trim().toLowerCase();
  // Phone numbers: +92 300 1234567, 0300-1234567 and 923001234567 are the same account.
  const digits = v.replace(/[\s()+-]/g, "");
  if (/^\d{10,13}$/.test(digits)) v = digits.replace(/^(0092|92|0)/, "");
  return createHash("sha256").update(v).digest("hex").slice(0, 32);
}

export function limiterKey(req: Request, keyBy: LimiterKey): string {
  const ip = req.ip || "unknown";
  if (keyBy === "user" && req.user?.id) return `u:${req.user.id}`;
  if (keyBy === "ip+identifier") return `c:${ip}:${credentialIdentifier(req)}`;
  return ip;
}

export function createLimiter(cfg: LimiterConfig): RateLimitRequestHandler {
  const windowMs = cfg.windowMs ?? env.RATE_LIMIT_WINDOW_MS;
  const keyBy: LimiterKey = cfg.keyBy ?? (cfg.perUser ? "user" : "ip");
  return rateLimit({
    windowMs,
    max: cfg.max,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: cfg.skipSuccessfulRequests,
    skip: () => env.NODE_ENV === "test" && !cfg.enabledInTest,
    keyGenerator: (req: Request) => limiterKey(req, keyBy),
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        message: cfg.message,
        error: { code: cfg.code, details: { limit: cfg.max, windowSeconds: Math.round(windowMs / 1000) } },
      });
    },
  });
}

/** Every request, per IP (includes /auth/me, /auth/refresh, /auth/sessions). */
export const generalLimiter = createLimiter({
  max: env.RATE_LIMIT_MAX,
  code: "RATE_LIMITED",
  message: "Too many requests. Please slow down and try again shortly.",
});

// ── Credential routes only (login, 2FA verify, first-login, reset) ──

/** Failed credential attempts per account + IP (the account itself also locks after 5 failures). */
export const loginLimiter = createLimiter({
  max: env.RATE_LIMIT_AUTH_MAX,
  keyBy: "ip+identifier",
  code: "LOGIN_RATE_LIMITED",
  message: "Too many failed attempts for this account. Please try again in 15 minutes.",
  skipSuccessfulRequests: true,
});

/** Failed credential attempts per IP, across accounts (password spraying). Generous for shared carrier IPs. */
export const credentialIpLimiter = createLimiter({
  max: env.RATE_LIMIT_AUTH_IP_MAX,
  code: "AUTH_RATE_LIMITED",
  message: "Too many failed sign-in attempts from this network. Please try again later.",
  skipSuccessfulRequests: true,
});

/** Chain for credential checks: per-IP ceiling, then per account + IP. */
export const credentialLimiters = [credentialIpLimiter, loginLimiter];

/** @deprecated kept for older imports — the credential limiter chain replaces the blanket /auth limiter. */
export const authLimiter = credentialIpLimiter;

// ── OTP / reset-link sends (SMS costs money) ──

/** Code requests per account + IP (otp.service adds a 60 s cooldown and 5/hour per account). */
export const otpLimiter = createLimiter({
  windowMs: 10 * 60 * 1000,
  max: 5,
  keyBy: "ip+identifier",
  code: "OTP_RATE_LIMITED",
  message: "Too many code requests. Please wait a few minutes.",
});

/** Code requests per IP across accounts. */
export const otpIpLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: env.RATE_LIMIT_OTP_IP_MAX,
  code: "OTP_RATE_LIMITED",
  message: "Too many code requests from this network. Please try again later.",
});

export const otpLimiters = [otpIpLimiter, otpLimiter];

/** @deprecated use otpLimiters. */
export const passwordResetLimiter = otpLimiter;

export const uploadLimiter = createLimiter({
  max: env.RATE_LIMIT_UPLOAD_MAX,
  code: "UPLOAD_RATE_LIMITED",
  message: "Upload limit reached. Please try again later.",
  perUser: true,
});

/** Admin write-heavy areas, per user. */
export const writeLimiter = createLimiter({
  max: env.RATE_LIMIT_WRITE_MAX,
  code: "WRITE_RATE_LIMITED",
  message: "Too many changes in a short time. Please try again later.",
  perUser: true,
});
