/**
 * @file src/services/sms.service.ts
 * @description SMS sending for the whole API. Goes through the SmsProvider selected by
 * SMS_PROVIDER (mock | twilio | jazz | zong | telenor) — see services/providers/sms.provider.ts.
 * Functions never throw: a failed SMS must not break the business action around it.
 */

import { logger } from "../utils/logger";
import { getSmsProvider, normalizePhone, SmsResult } from "./providers/sms.provider";
import { isPakistaniNumber } from "./sms/pakistani.gateway";

/** Send one SMS. Returns the full provider result. */
export async function sendSmsMessage(to: string, body: string): Promise<SmsResult> {
  const provider = getSmsProvider();
  const phone = normalizePhone(to || "");
  if (!phone || phone.replace(/\D/g, "").length < 7) {
    return { success: false, provider: provider.name, error: "Invalid phone number" };
  }
  try {
    return await provider.send(phone, body);
  } catch (err: any) {
    logger.error(`[SMS] ${provider.name} threw for ${phone}: ${err.message}`);
    return { success: false, provider: provider.name, error: err.message };
  }
}

/**
 * Legacy signature kept for existing callers: resolves to the provider message id,
 * or "FAILED" when the message could not be sent.
 */
export async function sendSMS(to: string, body: string): Promise<string> {
  const res = await sendSmsMessage(to, body);
  return res.success ? res.messageId || "OK" : "FAILED";
}

export async function sendBulkSMS(recipients: string[], body: string): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  for (const to of new Set(recipients.filter(Boolean))) {
    (await sendSmsMessage(to, body)).success ? sent++ : failed++;
  }
  return { sent, failed };
}

// ── Templates ────────────────────────────────────
export async function sendOTPSMS(to: string, otp: string): Promise<string> {
  return sendSMS(to, `Your Acadivo verification code is ${otp}. It expires in 10 minutes. Do not share it with anyone.`);
}

export async function sendFeeReminderSMS(to: string, studentName: string, amount: number, dueDate: string): Promise<string> {
  return sendSMS(to, `Fee reminder: Rs. ${amount.toLocaleString("en-PK")} for ${studentName} is due on ${dueDate}. Please pay on time. - Acadivo`);
}

export async function sendAttendanceAlertSMS(to: string, studentName: string, days: number): Promise<string> {
  return sendSMS(to, `Attendance alert: ${studentName} has been absent for ${days} consecutive school days. Please contact the school. - Acadivo`);
}

export async function sendWelcomeSMS(to: string, name: string, role: string): Promise<string> {
  return sendSMS(to, `Welcome to Acadivo, ${name}! Your ${role.toLowerCase()} account is ready. Sign in at ${process.env.WEB_URL || "the Acadivo app"}.`);
}

export async function sendReportReadySMS(to: string, studentName: string, reportType: string): Promise<string> {
  return sendSMS(to, `The ${reportType.toLowerCase()} report for ${studentName} is ready. Open Acadivo to view it.`);
}

export { isPakistaniNumber, normalizePhone };
export type { SmsResult };
