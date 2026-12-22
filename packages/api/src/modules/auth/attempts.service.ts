/**
 * @file src/modules/auth/attempts.service.ts
 * @description Brute-force protection that cannot be turned into a denial of service.
 *
 * The old rule ("5 wrong passwords → the ACCOUNT is locked for 15 minutes") let anybody who knows
 * a teacher's or parent's ID keep that person out forever. Now nothing an unauthenticated
 * stranger does can lock the account itself:
 *
 *  1. Per account + network (IP): after 5 failures the pair is paused with a growing delay
 *     (1, 2, 4, 8, then 15 minutes per further failure). Only the attacker's own network is paused.
 *  2. Per account across all networks (distributed guessing): after 20 failures in an hour the
 *     account enters "protected mode" for the rest of that hour — sign-in attempts are only
 *     accepted from networks that have signed in to this account successfully in the last 30
 *     days. The real user on their usual connection is not affected; on a new connection they can
 *     always use "Forgot password" (SMS code), which also ends protected mode.
 *  3. Per network across accounts: the rate limiter (middleware/rateLimiter) — unchanged.
 *
 * Every counter is keyed by a hash of the identifier AS TYPED, so an ID that does not exist is
 * throttled exactly like one that does (no account enumeration through throttling).
 *
 * Authenticated re-authentication prompts (change password, 2FA enable / disable / recovery
 * codes) and the 2FA step of sign-in have their own per-user counter: 5 wrong answers → that
 * action is paused for 15 minutes. These can only be reached with a valid session or a correct
 * password, so pausing them does not hand strangers a lockout tool.
 *
 * Counters live in Redis (or the in-process fallback store on a single node).
 */

import { createHash } from "crypto";
import { redis } from "../../config/redis";
import { prisma } from "../../config/database";
import { ApiError } from "../../utils/ApiError";

export const PAIR_FREE_FAILURES = 5;
export const PAIR_WINDOW_SECONDS = 60 * 60;
export const PAIR_DELAYS_SECONDS = [60, 120, 240, 480, 900];
export const ACCOUNT_PROTECT_THRESHOLD = 20;
export const ACCOUNT_WINDOW_SECONDS = 60 * 60;
export const TRUSTED_NETWORK_DAYS = 30;
/** Tell the account owner (in-app) once this many failures have piled up since their last sign-in. */
export const NOTIFY_AFTER_FAILURES = 5;
export const REAUTH_MAX_FAILURES = 5;
export const REAUTH_WINDOW_SECONDS = 15 * 60;

const h = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32);

/** Stable key for "the account the caller typed": IDs/emails lower-cased, phone formats unified. */
export function identifierKey(identifier: string): string {
  let v = String(identifier ?? "").trim().toLowerCase();
  const digits = v.replace(/[\s()+-]/g, "");
  if (/^\d{10,13}$/.test(digits)) v = digits.replace(/^(0092|92|0)/, "");
  return h(v);
}

const ipKey = (ip?: string) => h(ip || "unknown");
const pairCount = (id: string, ip?: string) => `la:p:${id}:${ipKey(ip)}`;
const pairBlock = (id: string, ip?: string) => `la:b:${id}:${ipKey(ip)}`;
const accountCount = (id: string) => `la:a:${id}`;
const notifyOnce = (userId: string) => `la:n:${userId}`;

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback; // counter store unavailable: the per-IP rate limiter still applies
  }
}

async function secondsLeft(key: string): Promise<number> {
  return safe(async () => {
    if (!(await redis.get(key))) return 0;
    const ttl = await redis.ttl(key);
    return ttl > 0 ? ttl : 1;
  }, 0);
}

export function throttledError(seconds: number): ApiError {
  const s = Math.max(1, Math.ceil(seconds));
  return new ApiError(
    `Too many failed attempts. Please try again in ${Math.ceil(s / 60)} minute(s), or use "Forgot password".`,
    429,
    true,
    "TOO_MANY_ATTEMPTS",
    { retryAfterSeconds: s }
  );
}

export interface LoginGate {
  /** Seconds this network must wait for this identifier (0 = may try). */
  blockedSeconds: number;
  /** The account is under distributed attack; only trusted networks may try. */
  protectedMode: boolean;
}

export async function loginGate(identifier: string, ip?: string): Promise<LoginGate> {
  const id = identifierKey(identifier);
  const blockedSeconds = await secondsLeft(pairBlock(id, ip));
  const total = await safe(async () => Number(await redis.get(accountCount(id))) || 0, 0);
  return { blockedSeconds, protectedMode: total >= ACCOUNT_PROTECT_THRESHOLD };
}

/** Seconds protected mode still lasts for this identifier. */
export async function protectedSecondsLeft(identifier: string): Promise<number> {
  return secondsLeft(accountCount(identifierKey(identifier)));
}

/** Has this network signed in to one of these accounts successfully in the last 30 days? */
export async function isTrustedNetwork(userIds: string[], ip?: string): Promise<boolean> {
  if (!ip || userIds.length === 0) return false;
  const hit = await prisma.loginHistory.findFirst({
    where: {
      userId: { in: userIds },
      ipAddress: ip.slice(0, 100),
      status: "SUCCESS",
      createdAt: { gte: new Date(Date.now() - TRUSTED_NETWORK_DAYS * 86400000) },
    },
    select: { id: true },
  });
  return !!hit;
}

export interface FailureResult {
  pairFailures: number;
  accountFailures: number;
  /** Delay now imposed on this account + network pair (0 = none yet). */
  blockedSeconds: number;
  enteredProtectedMode: boolean;
}

export async function recordLoginFailure(identifier: string, ip?: string): Promise<FailureResult> {
  const id = identifierKey(identifier);
  return safe(
    async () => {
      const pk = pairCount(id, ip);
      const pairFailures = await redis.incr(pk);
      if (pairFailures === 1) await redis.expire(pk, PAIR_WINDOW_SECONDS);
      const ak = accountCount(id);
      const accountFailures = await redis.incr(ak);
      if (accountFailures === 1) await redis.expire(ak, ACCOUNT_WINDOW_SECONDS);
      let blockedSeconds = 0;
      if (pairFailures >= PAIR_FREE_FAILURES) {
        blockedSeconds = PAIR_DELAYS_SECONDS[Math.min(pairFailures - PAIR_FREE_FAILURES, PAIR_DELAYS_SECONDS.length - 1)];
        await redis.set(pairBlock(id, ip), "1", "EX", blockedSeconds);
      }
      return { pairFailures, accountFailures, blockedSeconds, enteredProtectedMode: accountFailures === ACCOUNT_PROTECT_THRESHOLD };
    },
    { pairFailures: 0, accountFailures: 0, blockedSeconds: 0, enteredProtectedMode: false }
  );
}

/** Successful sign-in from this network: forget this pair's failures (other networks keep theirs). */
export async function clearLoginFailures(identifiers: string[], ip?: string): Promise<void> {
  await safe(async () => {
    for (const raw of identifiers) {
      const id = identifierKey(raw);
      await redis.del(pairCount(id, ip), pairBlock(id, ip));
    }
  }, undefined);
}

/** Password reset / first-login setup / admin unlock: end protected mode and every pause for these identifiers. */
export async function clearAllFailures(identifiers: Array<string | null | undefined>): Promise<void> {
  await safe(async () => {
    for (const raw of identifiers) {
      if (!raw) continue;
      const id = identifierKey(raw);
      const keys = [...(await redis.keys(`la:p:${id}:*`)), ...(await redis.keys(`la:b:${id}:*`)), accountCount(id)];
      if (keys.length) await redis.del(...keys);
    }
  }, undefined);
}

/** True at most once per hour per user (dedupes the "failed sign-ins" notification). */
export async function claimFailureNotification(userId: string): Promise<boolean> {
  return safe(async () => (await redis.set(notifyOnce(userId), "1", "EX", 3600, "NX")) === "OK", false);
}

// ── Re-authentication prompts (authenticated) and the 2FA sign-in step ──

export type ReauthScope = "password" | "2fa-login";
const reauthKey = (scope: ReauthScope, userId: string) => `la:r:${scope}:${userId}`;

/** Throws 429 TOO_MANY_ATTEMPTS while the user is paused for this kind of prompt. */
export async function assertReauthAllowed(userId: string, scope: ReauthScope = "password"): Promise<void> {
  const key = reauthKey(scope, userId);
  const n = await safe(async () => Number(await redis.get(key)) || 0, 0);
  if (n >= REAUTH_MAX_FAILURES) throw throttledError(await secondsLeft(key));
}

/** Count a wrong answer. Returns true when this failure started a pause. */
export async function recordReauthFailure(userId: string, scope: ReauthScope = "password"): Promise<boolean> {
  return safe(async () => {
    const key = reauthKey(scope, userId);
    const n = await redis.incr(key);
    if (n === 1 || n === REAUTH_MAX_FAILURES) await redis.expire(key, REAUTH_WINDOW_SECONDS);
    return n === REAUTH_MAX_FAILURES;
  }, false);
}

export async function clearReauth(userId: string, scope: ReauthScope = "password"): Promise<void> {
  await safe(async () => {
    await redis.del(reauthKey(scope, userId));
  }, undefined);
}
