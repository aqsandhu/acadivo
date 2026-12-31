/**
 * @file src/modules/auth/auth.controller.ts
 * @description HTTP layer for identity endpoints. Business logic lives in auth.service.
 */

import { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import { ApiResponse } from "../../utils/ApiResponse";
import { ApiError } from "../../utils/ApiError";
import * as service from "./auth.service";
import { redis } from "../../config/redis";
import { tokenBlacklistKey } from "../../middleware/auth";
import { assertCookieRequestTrusted, clearRefreshCookie, mayIssueCookie, readRefreshCookie, setRefreshCookie } from "./auth.cookies";
import { sha256 } from "../../utils/crypto";

/**
 * Every response that hands out tokens also sets the httpOnly web cookie (see auth.cookies) and
 * tells the file-URL signer whose response this is (the caller is not `req.user` yet).
 */
function issued<T extends { tokens?: { refreshToken: string }; user?: { tenantId?: string | null; role?: string } }>(res: Response, result: T): T {
  if (result.tokens?.refreshToken && mayIssueCookie(res.req)) setRefreshCookie(res, result.tokens.refreshToken);
  if (result.user) res.locals.fileViewer = { tenantId: result.user.tenantId, role: result.user.role };
  return result;
}

function client(req: Request): service.ClientInfo {
  return { ipAddress: req.ip, userAgent: req.get("user-agent") ?? undefined };
}

function me(req: Request) {
  if (!req.user) throw ApiError.unauthorized("Authentication required", "AUTH_REQUIRED");
  return { id: req.user.userId ?? req.user.id, tenantId: req.user.tenantId as string, role: req.user.role };
}

export const login = asyncHandler(async (req: Request, res: Response) => {
  const result = await service.login({ identifier: req.body.identifier, password: req.body.password }, client(req));
  if (result.requires2FA) {
    return ApiResponse.success(res, result, "Enter the 6-digit code from your authenticator app");
  }
  issued(res, result);
  return ApiResponse.success(res, { user: result.user, tokens: result.tokens, requires2FA: false }, "Login successful");
});

export const verify2FALogin = asyncHandler(async (req: Request, res: Response) => {
  const result = await service.verifyTwoFactorLogin(req.body.twoFactorToken, req.body.code, client(req));
  if (result.requires2FA) throw ApiError.internal("Unexpected 2FA state");
  issued(res, result);
  return ApiResponse.success(
    res,
    { user: result.user, tokens: result.tokens, usedBackupCode: result.usedBackupCode },
    "Login successful"
  );
});

export const refresh = asyncHandler(async (req: Request, res: Response) => {
  // Body token (mobile) wins; otherwise the httpOnly cookie (web), which needs the CSRF checks.
  let token: string | null = typeof req.body?.refreshToken === "string" && req.body.refreshToken ? req.body.refreshToken : null;
  if (!token) {
    token = readRefreshCookie(req);
    if (!token) throw ApiError.unauthorized("Refresh token is required", "INVALID_REFRESH_TOKEN");
    assertCookieRequestTrusted(req);
  }
  let result: Awaited<ReturnType<typeof service.refresh>>;
  try {
    result = await service.refresh(token, client(req));
  } catch (err) {
    // A dead token must not linger in the browser.
    if (err instanceof ApiError && err.statusCode === 401) clearRefreshCookie(res);
    throw err;
  }
  issued(res, result);
  return ApiResponse.success(res, result, "Token refreshed");
});

/**
 * Logout also kills the access token that made the request (until it would have expired), so a
 * copied token stops working immediately instead of living on for its remaining minutes.
 */
async function revokeCurrentAccessToken(req: Request): Promise<void> {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.substring(7).trim() : "";
  if (!token) return;
  const exp = typeof req.user?.exp === "number" ? req.user.exp : 0;
  const ttl = Math.max(1, Math.min(24 * 3600, exp ? exp - Math.floor(Date.now() / 1000) : 3600));
  try {
    await redis.set(tokenBlacklistKey(token), "1", "EX", ttl);
  } catch {
    /* store unavailable: the refresh token is revoked anyway and the access token is short-lived */
  }
  // Realtime connections opened with this token go down with it.
  try {
    const { disconnectUserSession } = await import("../../realtime");
    if (req.user) await disconnectUserSession(req.user.userId ?? req.user.id, sha256(token), "logout");
  } catch {
    /* realtime not running */
  }
}

export const logout = asyncHandler(async (req: Request, res: Response) => {
  const u = me(req);
  // The web sends no body token: its session is the one in the cookie.
  const refreshToken = req.body?.refreshToken || readRefreshCookie(req) || undefined;
  const result = await service.logout(u.id, u.tenantId, refreshToken, !!req.body?.allDevices, client(req));
  await revokeCurrentAccessToken(req);
  clearRefreshCookie(res);
  return ApiResponse.success(res, result, "Logged out");
});

export const logoutAll = asyncHandler(async (req: Request, res: Response) => {
  const u = me(req);
  const result = await service.logout(u.id, u.tenantId, undefined, true, client(req));
  await revokeCurrentAccessToken(req);
  clearRefreshCookie(res);
  return ApiResponse.success(res, result, "Logged out from all devices");
});

export const requestPasswordSetup = asyncHandler(async (req: Request, res: Response) => {
  const result = await service.requestPasswordSetup(req.body.identifier, client(req));
  return ApiResponse.success(res, result, result.message);
});

export const completePasswordSetup = asyncHandler(async (req: Request, res: Response) => {
  const result = await service.completePasswordSetup(
    req.body.identifier,
    { code: req.body.code, setupToken: req.body.setupToken },
    req.body.newPassword,
    client(req)
  );
  if (result.requires2FA) return ApiResponse.success(res, result, "Password set. Enter your authentication code.");
  issued(res, result);
  return ApiResponse.success(res, { user: result.user, tokens: result.tokens, requires2FA: false }, "Password set successfully");
});

export const forgotPassword = asyncHandler(async (req: Request, res: Response) => {
  const result = await service.forgotPassword(req.body.identifier, req.body.channel, client(req));
  return ApiResponse.success(res, result, result.message);
});

export const resetPassword = asyncHandler(async (req: Request, res: Response) => {
  const { identifier, code, token, newPassword } = req.body;
  const result = token
    ? await service.resetPasswordWithToken(token, newPassword, client(req))
    : await service.resetPasswordWithOtp(identifier, code, newPassword, client(req));
  return ApiResponse.success(res, result, result.message);
});

export const checkResetToken = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await service.checkResetToken(req.body.token), "Reset link checked");
});

export const changePassword = asyncHandler(async (req: Request, res: Response) => {
  const u = me(req);
  const result = await service.changePassword(u.id, req.body.currentPassword, req.body.newPassword, client(req));
  issued(res, result);
  return ApiResponse.success(res, result, "Password changed. Other devices have been signed out.");
});

export const getMe = asyncHandler(async (req: Request, res: Response) => {
  const u = me(req);
  return ApiResponse.success(res, await service.buildUserPayload(u.id), "Profile retrieved");
});

export const updateMe = asyncHandler(async (req: Request, res: Response) => {
  const u = me(req);
  return ApiResponse.success(res, await service.updateProfile(u.id, u.tenantId, req.body), "Profile updated");
});

export const setup2FA = asyncHandler(async (req: Request, res: Response) => {
  const u = me(req);
  return ApiResponse.success(res, await service.setup2FA(u.id), "Scan the QR code with your authenticator app, then confirm with a code");
});

export const enable2FA = asyncHandler(async (req: Request, res: Response) => {
  const u = me(req);
  const result = await service.enable2FA(u.id, u.tenantId, req.body.code, client(req));
  return ApiResponse.success(res, result, "Two-factor authentication enabled. Save your recovery codes in a safe place.");
});

export const disable2FA = asyncHandler(async (req: Request, res: Response) => {
  const u = me(req);
  const result = await service.disable2FA(u.id, u.tenantId, req.body.password, req.body.code, client(req));
  return ApiResponse.success(res, result, "Two-factor authentication disabled");
});

export const twoFactorStatus = asyncHandler(async (req: Request, res: Response) => {
  const u = me(req);
  return ApiResponse.success(res, await service.twoFactorStatus(u.id), "Two-factor status");
});

export const regenerateBackupCodes = asyncHandler(async (req: Request, res: Response) => {
  const u = me(req);
  return ApiResponse.success(res, await service.regenerateBackupCodes(u.id, req.body.code, client(req)), "New recovery codes generated");
});

export const listSessions = asyncHandler(async (req: Request, res: Response) => {
  const u = me(req);
  return ApiResponse.success(res, await service.listSessions(u.id, readRefreshCookie(req) ?? undefined), "Active sessions");
});

export const revokeSession = asyncHandler(async (req: Request, res: Response) => {
  const u = me(req);
  const ok = await service.revokeSession(u.id, req.params.id);
  if (!ok) throw ApiError.notFound("Session not found", "SESSION_NOT_FOUND");
  await service.auditSessionRevoked(u.id, u.tenantId, req.params.id, client(req));
  return ApiResponse.success(res, { revoked: true }, "Session signed out");
});
