/**
 * @file src/services/push.service.ts
 * @description Device-token registry (DB) + push sending through the PushProvider interface.
 * Tokens the provider reports as invalid are deleted automatically.
 */

import { signFileUrls } from "../utils/fileUrl";
import { prisma } from "../lib/prisma";
import { logger } from "../utils/logger";
import { getPushProvider, PushMessage, PushResult } from "./providers/push.provider";

export type DevicePlatform = "android" | "ios" | "web";
const PLATFORMS: DevicePlatform[] = ["android", "ios", "web"];

export function normalizePlatform(p?: string | null): DevicePlatform {
  const v = String(p || "").toLowerCase();
  return (PLATFORMS as string[]).includes(v) ? (v as DevicePlatform) : "android";
}

/**
 * Register (or re-assign) a device token. A token belongs to exactly one user: when another
 * account signs in on the same device the token moves to the new user.
 */
export async function registerDeviceToken(input: {
  userId: string;
  tenantId: string;
  token: string;
  platform?: string;
  deviceName?: string | null;
  appVersion?: string | null;
}) {
  const data = {
    userId: input.userId,
    tenantId: input.tenantId,
    platform: normalizePlatform(input.platform),
    deviceName: input.deviceName ?? null,
    appVersion: input.appVersion ?? null,
    lastSeenAt: new Date(),
  };
  return prisma.deviceToken.upsert({
    where: { token: input.token },
    update: data,
    create: { token: input.token, ...data },
  });
}

/** Remove one token of a user, or all of the user's tokens when `token` is omitted (logout everywhere). */
export async function removeDeviceToken(userId: string, token?: string): Promise<number> {
  const res = await prisma.deviceToken.deleteMany({ where: { userId, ...(token ? { token } : {}) } });
  return res.count;
}

export async function getUserDeviceTokens(userId: string): Promise<string[]> {
  const rows = await prisma.deviceToken.findMany({ where: { userId }, select: { token: true } });
  return rows.map((r) => r.token);
}

export async function listUserDevices(userId: string) {
  return prisma.deviceToken.findMany({
    where: { userId },
    select: { id: true, platform: true, deviceName: true, appVersion: true, lastSeenAt: true, createdAt: true },
    orderBy: { lastSeenAt: "desc" },
  });
}

function toStringMap(data?: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(data ?? {})) {
    if (v === undefined || v === null) continue;
    out[k] = typeof v === "string" ? v : JSON.stringify(v);
  }
  return out;
}

export interface PushPayload {
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: boolean;
  priority?: "normal" | "high";
}

/** Send one push message to every device of the given users. Never throws. */
export async function sendPushToUsers(userIds: string[], payload: PushPayload): Promise<PushResult> {
  const provider = getPushProvider();
  const empty: PushResult = { provider: provider.name, successCount: 0, failureCount: 0, invalidTokens: [] };
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return empty;

  try {
    const rows = await prisma.deviceToken.findMany({ where: { userId: { in: ids } }, select: { token: true } });
    if (rows.length === 0) return empty;

    const message: PushMessage = {
      title: payload.title,
      body: payload.body,
      // Private file links (e.g. an ad banner) are signed for the moment of delivery.
      data: toStringMap(signFileUrls(payload.data, "internal")),
      sound: payload.sound,
      priority: payload.priority,
    };
    const result = await provider.send(rows.map((r) => r.token), message);

    if (result.invalidTokens.length > 0) {
      await prisma.deviceToken.deleteMany({ where: { token: { in: result.invalidTokens } } });
      logger.info(`[Push] removed ${result.invalidTokens.length} stale device token(s)`);
    }
    return result;
  } catch (err: any) {
    logger.error(`[Push] send failed: ${err.message}`);
    return { ...empty, failureCount: ids.length };
  }
}

// ── Legacy API (kept for existing callers) ───────
export async function sendPushNotification(userId: string, payload: { title: string; body: string; data?: Record<string, string> }) {
  const res = await sendPushToUsers([userId], payload);
  return res.successCount > 0
    ? { sent: true as const, provider: res.provider }
    : { sent: false as const, reason: res.failureCount > 0 ? "Delivery failed" : "No device token" };
}

/** @deprecated use registerDeviceToken */
export async function registerFCMToken(userId: string, token: string, deviceType?: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { tenantId: true } });
  if (!user) throw new Error("User not found");
  await registerDeviceToken({ userId, tenantId: user.tenantId, token, platform: deviceType });
  return { message: "Token registered successfully" };
}

export async function cleanupStaleTokens(userIds?: string[]): Promise<number> {
  if (userIds && userIds.length > 0) {
    return (await prisma.deviceToken.deleteMany({ where: { userId: { in: userIds } } })).count;
  }
  // Tokens not seen for 90 days are almost certainly dead installs.
  const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
  return (await prisma.deviceToken.deleteMany({ where: { lastSeenAt: { lt: cutoff } } })).count;
}
