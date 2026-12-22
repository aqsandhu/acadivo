/**
 * @file src/middleware/rateLimiter.ts
 * @description Rate limiters (express-rate-limit). Limits come from env; responses are 429 in the
 * standard error envelope. Disabled under NODE_ENV=test so suites are deterministic
 * (tests that exercise limiting build their own limiter with `createLimiter`).
 */

import rateLimit, { RateLimitRequestHandler } from "express-rate-limit";
import { Request } from "express";
import { env } from "../config/env";

interface LimiterConfig {
  windowMs?: number;
  max: number;
  code: string;
  message: string;
  /** Count per authenticated user when available instead of per IP. */
  perUser?: boolean;
  skipSuccessfulRequests?: boolean;
  /** Force-enable even in test. */
  enabledInTest?: boolean;
}

export function createLimiter(cfg: LimiterConfig): RateLimitRequestHandler {
  const windowMs = cfg.windowMs ?? env.RATE_LIMIT_WINDOW_MS;
  return rateLimit({
    windowMs,
    max: cfg.max,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: cfg.skipSuccessfulRequests,
    skip: () => env.NODE_ENV === "test" && !cfg.enabledInTest,
    keyGenerator: (req: Request) => (cfg.perUser && req.user?.id ? `u:${req.user.id}` : req.ip || "unknown"),
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        message: cfg.message,
        error: { code: cfg.code, details: { limit: cfg.max, windowSeconds: Math.round(windowMs / 1000) } },
      });
    },
  });
}

/** Every request, per IP. */
export const generalLimiter = createLimiter({
  max: env.RATE_LIMIT_MAX,
  code: "RATE_LIMITED",
  message: "Too many requests. Please slow down and try again shortly.",
});

/** All /auth routes, per IP. */
export const authLimiter = createLimiter({
  max: env.RATE_LIMIT_AUTH_MAX,
  code: "AUTH_RATE_LIMITED",
  message: "Too many authentication attempts. Please try again later.",
});

/** Login attempts: only failures count. */
export const loginLimiter = createLimiter({
  max: 10,
  code: "LOGIN_RATE_LIMITED",
  message: "Too many failed login attempts. Please try again in 15 minutes.",
  skipSuccessfulRequests: true,
});

/** Password reset / OTP requests. */
export const passwordResetLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: 5,
  code: "PASSWORD_RESET_RATE_LIMITED",
  message: "Too many password reset attempts. Please try again in an hour.",
});

/** OTP send endpoints (SMS costs money). */
export const otpLimiter = createLimiter({
  windowMs: 10 * 60 * 1000,
  max: 5,
  code: "OTP_RATE_LIMITED",
  message: "Too many code requests. Please wait a few minutes.",
});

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
