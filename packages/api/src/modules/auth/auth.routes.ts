/**
 * @file src/modules/auth/auth.routes.ts
 * @description /api/v1/auth — identity endpoints.
 *
 * Public:
 *   POST /login                         { identifier | uniqueId | email | phone, password }
 *   POST /2fa/verify                    { twoFactorToken, code }  (TOTP or recovery code)
 *   POST /refresh                       { refreshToken } or the httpOnly `acadivo_rt` cookie
 *                                       (+ X-Requested-With: acadivo-web and an allowed Origin) — rotation + reuse detection
 *   POST /first-login/request-otp       { identifier }            (SMS OTP to stored phone; one answer for every ID)
 *   POST /first-login/set-password      { identifier, code | setupToken, newPassword } → logs in
 *                                       (setupToken = from a login with a temporary password)
 * Every response that issues tokens also sets the web refresh cookie (see auth.cookies.ts).
 *   POST /forgot-password               { identifier, channel? }  (generic response)
 *   POST /reset-password                { identifier, code, newPassword } | { token, newPassword }
 *   POST /reset-password/check          { token } → { valid }   (is an emailed reset link still usable)
 * Authenticated (any role):
 *   POST /logout { refreshToken?, allDevices? }, POST /logout-all
 *   GET/PUT/PATCH /me, POST /change-password
 *   GET /2fa/status, POST /2fa/setup, POST /2fa/enable { code }, POST /2fa/disable { password, code },
 *   POST /2fa/backup-codes { code }
 *   GET /sessions, DELETE /sessions/:id
 * Legacy aliases kept for older clients are listed at the bottom.
 */

import { Router } from "express";
import * as c from "./auth.controller";
import * as v from "./auth.validator";
import { validate } from "../../middleware/validate";
import { authMiddleware, authorize } from "../../middleware/auth";
import { credentialLimiters, otpLimiters } from "../../middleware/rateLimiter";

// Rate limits: only credential routes get the strict limiters, keyed by IP + account identifier
// (failures only) with a generous per-IP ceiling, because Pakistani carriers share IPs heavily.
// Code sends (SMS/email) have their own per account + IP and per-IP limits (per-account OTP limits
// also live in otp.service: 60 s cooldown, 5 per hour). /me, /refresh, /sessions and the rest use
// the app-wide general limiter only.

const ALL_ROLES = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT", "DRIVER", "ALUMNI", "CASHIER", "SUPER_CASHIER"] as const;
const authed = [authMiddleware, authorize(...ALL_ROLES)];

const router = Router();

// ── Public ──
router.post("/login", ...credentialLimiters, validate(v.loginSchema), c.login);
router.post("/2fa/verify", ...credentialLimiters, validate(v.twoFactorVerifySchema), c.verify2FALogin);
router.post("/refresh", validate(v.refreshSchema), c.refresh);
router.post("/first-login/request-otp", ...otpLimiters, validate(v.requestSetupSchema), c.requestPasswordSetup);
router.post("/first-login/set-password", ...credentialLimiters, validate(v.completeSetupSchema), c.completePasswordSetup);
router.post("/forgot-password", ...otpLimiters, validate(v.forgotPasswordSchema), c.forgotPassword);
router.post("/reset-password", ...credentialLimiters, validate(v.resetPasswordSchema), c.resetPassword);
router.post("/reset-password/check", ...credentialLimiters, validate(v.resetTokenCheckSchema), c.checkResetToken);

// ── Authenticated ──
router.post("/logout", ...authed, validate(v.logoutSchema), c.logout);
router.post("/logout-all", ...authed, c.logoutAll);
router.get("/me", ...authed, c.getMe);
router.put("/me", ...authed, validate(v.updateProfileSchema), c.updateMe);
router.patch("/me", ...authed, validate(v.updateProfileSchema), c.updateMe);
router.post("/change-password", ...authed, validate(v.changePasswordSchema), c.changePassword);
router.get("/2fa/status", ...authed, c.twoFactorStatus);
router.post("/2fa/setup", ...authed, c.setup2FA);
router.post("/2fa/enable", ...authed, validate(v.twoFactorCodeSchema), c.enable2FA);
router.post("/2fa/disable", ...authed, validate(v.twoFactorDisableSchema), c.disable2FA);
router.post("/2fa/backup-codes", ...authed, validate(v.twoFactorCodeSchema), c.regenerateBackupCodes);
router.get("/sessions", ...authed, c.listSessions);
router.delete("/sessions/:id", ...authed, validate(v.sessionIdParam, "params"), c.revokeSession);

// ── Legacy aliases (older web/mobile builds) ──
router.post("/verify-2fa", ...credentialLimiters, validate(v.twoFactorVerifySchema), c.verify2FALogin);
router.post("/2fa/login", ...credentialLimiters, validate(v.twoFactorVerifySchema), c.verify2FALogin);
router.post("/setup-2fa", ...authed, c.setup2FA);
router.post("/parent/initiate-password-setup", ...otpLimiters, validate(v.requestSetupSchema), c.requestPasswordSetup);
router.post("/parent/verify-otp-set-password", ...credentialLimiters, validate(v.completeSetupSchema), c.completePasswordSetup);
router.post("/setup-parent-password", ...credentialLimiters, validate(v.completeSetupSchema), c.completePasswordSetup);

export default router;
