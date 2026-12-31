/**
 * @file src/services/providers/sms.provider.ts
 * @description SMS delivery behind an interface.
 * SMS_PROVIDER = mock (default) | twilio | jazz | zong | telenor.
 * A provider whose credentials are missing falls back to the mock provider (logged once).
 */

import { logger } from "../../utils/logger";
import { getPakistaniGateway } from "../sms/pakistani.gateway";

export interface SmsResult {
  success: boolean;
  provider: string;
  messageId?: string;
  error?: string;
}

export interface SmsProvider {
  readonly name: string;
  send(to: string, body: string): Promise<SmsResult>;
}

export interface RecordedSms {
  to: string;
  body: string;
  at: Date;
}

export class MockSmsProvider implements SmsProvider {
  readonly name = "mock";
  readonly sent: RecordedSms[] = [];

  async send(to: string, body: string): Promise<SmsResult> {
    this.sent.push({ to, body, at: new Date() });
    if (this.sent.length > 200) this.sent.shift();
    // OTP digits are masked so codes never sit in shared logs outside development.
    const shown = process.env.NODE_ENV === "development" ? body : body.replace(/\b\d{4,8}\b/g, "******");
    logger.info(`[SMS:mock] to ${to}: ${shown}`);
    return { success: true, provider: this.name, messageId: `MOCK_${Date.now()}_${this.sent.length}` };
  }

  reset(): void {
    this.sent.length = 0;
  }
}

export class TwilioSmsProvider implements SmsProvider {
  readonly name = "twilio";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private client: any;

  constructor(sid: string, token: string, private from: string) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const twilio = require("twilio");
    this.client = twilio(sid, token);
  }

  async send(to: string, body: string): Promise<SmsResult> {
    try {
      const msg = await this.client.messages.create({ to, from: this.from, body });
      return { success: true, provider: this.name, messageId: msg.sid };
    } catch (err: any) {
      logger.error(`[SMS:twilio] failed for ${to}: ${err.message}`);
      return { success: false, provider: this.name, error: err.message };
    }
  }
}

/** Jazz / Zong / Telenor corporate SMS gateways (HTTP APIs configured by env). */
export class PakistaniSmsProvider implements SmsProvider {
  constructor(readonly name: "jazz" | "zong" | "telenor") {}

  async send(to: string, body: string): Promise<SmsResult> {
    try {
      const res = await getPakistaniGateway(this.name).sendSMS(to, body);
      return { success: res.success, provider: this.name, messageId: res.messageId, error: res.error };
    } catch (err: any) {
      logger.error(`[SMS:${this.name}] failed for ${to}: ${err.message}`);
      return { success: false, provider: this.name, error: err.message };
    }
  }
}

let provider: SmsProvider | null = null;

export function getSmsProvider(): SmsProvider {
  if (provider) return provider;
  const mode = process.env.NODE_ENV === "test" ? "mock" : (process.env.SMS_PROVIDER || "mock").toLowerCase();
  const e = process.env;

  if (mode === "twilio") {
    const sid = e.TWILIO_SID || e.TWILIO_ACCOUNT_SID;
    const token = e.TWILIO_AUTH_TOKEN || e.TWILIO_TOKEN;
    if (sid && token && e.TWILIO_PHONE_NUMBER) provider = new TwilioSmsProvider(sid, token, e.TWILIO_PHONE_NUMBER);
    else logger.warn("[SMS] SMS_PROVIDER=twilio but TWILIO_SID / TWILIO_AUTH_TOKEN / TWILIO_PHONE_NUMBER are missing — using mock");
  } else if (mode === "jazz" || mode === "zong" || mode === "telenor") {
    const key = e[`${mode.toUpperCase()}_API_KEY`];
    if (key) provider = new PakistaniSmsProvider(mode);
    else logger.warn(`[SMS] SMS_PROVIDER=${mode} but ${mode.toUpperCase()}_API_KEY is missing — using mock`);
  }

  provider = provider ?? new MockSmsProvider();
  return provider;
}

/**
 * Can a text message really leave this server? False on a production server that has no SMS company
 * set up (the mock provider only writes to the log). Screens use it to tell people the truth instead
 * of "a code has been sent". Development and tests keep the mock as a working stand-in.
 */
export function smsDeliveryAvailable(): boolean {
  return !(getSmsProvider().name === "mock" && process.env.NODE_ENV === "production");
}

export function setSmsProvider(p: SmsProvider | null): void {
  provider = p;
}

/** Normalise Pakistani mobile numbers to E.164 (+923XXXXXXXXX). Other numbers are returned trimmed. */
export function normalizePhone(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, "");
  if (/^03\d{9}$/.test(digits)) return `+92${digits.slice(1)}`;
  if (/^923\d{9}$/.test(digits)) return `+${digits}`;
  if (/^00923\d{9}$/.test(digits)) return `+${digits.slice(2)}`;
  if (/^3\d{9}$/.test(digits)) return `+92${digits}`;
  return digits;
}
