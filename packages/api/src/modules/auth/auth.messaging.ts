/**
 * @file src/modules/auth/auth.messaging.ts
 * @description Thin adapter between the identity module and the shared SMS / email services.
 * Resolved at call time so it keeps working while the shared services evolve
 * (SmsProvider with a console/mock implementation in dev).
 */

import { logger } from "../../utils/logger";

type SendFn = (to: string, body: string) => Promise<unknown>;

function resolveSms(): SendFn | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require("../../services/sms.service");
    if (typeof mod.sendSmsMessage === "function") {
      return async (to, body) => {
        const r = await mod.sendSmsMessage(to, body);
        if (r && r.success === false) throw new Error(r.error ?? "SMS provider failed");
        return r;
      };
    }
    if (typeof mod.sendSms === "function") return mod.sendSms;
    if (typeof mod.sendSMS === "function") return mod.sendSMS;
    const provider = mod.smsProvider ?? (typeof mod.getSmsProvider === "function" ? mod.getSmsProvider() : null);
    if (provider && typeof provider.send === "function") return (to, body) => provider.send(to, body);
  } catch (err) {
    logger.warn(`[auth] SMS service unavailable: ${(err as Error).message}`);
  }
  return null;
}

/**
 * Codes and reset tokens are written to the log ONLY when NODE_ENV is explicitly "development".
 * A server started with NODE_ENV unset / "staging" / anything else never logs them.
 */
export function isDevLike(): boolean {
  return process.env.NODE_ENV === "development";
}

/** In-memory outbox (test mode only) so tests can read the OTP that would have been texted. */
export const testOutbox: Array<{ channel: "sms" | "email"; to: string; body: string; at: Date }> = [];
function record(channel: "sms" | "email", to: string, body: string) {
  testOutbox.push({ channel, to, body, at: new Date() });
  if (testOutbox.length > 500) testOutbox.splice(0, testOutbox.length - 500);
}
const isTest = () => process.env.NODE_ENV === "test";

export async function sendSms(to: string, body: string): Promise<boolean> {
  if (isTest()) {
    record("sms", to, body);
    return true;
  }
  const send = resolveSms();
  if (!send) {
    if (isDevLike()) {
      logger.info(`[SMS mock] to=${to} body=${body}`);
      return true;
    }
    logger.error("[auth] No SMS provider configured");
    return false;
  }
  try {
    await send(to, body);
    return true;
  } catch (err) {
    logger.error(`[auth] SMS send failed to ${to}: ${(err as Error).message}`);
    return false;
  }
}

export async function sendOtpSms(to: string, code: string, purpose: "setup" | "reset" | "verify"): Promise<boolean> {
  const what = purpose === "setup" ? "set your password" : purpose === "reset" ? "reset your password" : "verify your phone";
  const body = `Acadivo: ${code} is your code to ${what}. It expires in 5 minutes. Do not share it with anyone.`;
  if (isDevLike() && !isTest()) logger.info(`[OTP dev] ${to} → ${code} (${purpose})`);
  return sendSms(to, body);
}

export async function sendPasswordResetLink(to: string, token: string, name: string): Promise<boolean> {
  if (isTest()) {
    record("email", to, `reset-token:${token}`);
    return true;
  }
  // Development only, like the texted codes above: the mock mailer prints the subject, not the link.
  if (isDevLike()) logger.info(`[Reset link dev] ${to} → /reset-password?token=${token}`);
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const email = require("../../utils/email");
    if (typeof email.sendPasswordResetEmail === "function") {
      await email.sendPasswordResetEmail(to, token, name);
      return true;
    }
  } catch (err) {
    logger.error(`[auth] reset email failed: ${(err as Error).message}`);
    return false;
  }
  if (isDevLike()) logger.info(`[Email mock] reset token for ${to}: ${token}`);
  return isDevLike();
}
