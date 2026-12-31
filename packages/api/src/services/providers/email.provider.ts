/**
 * @file src/services/providers/email.provider.ts
 * @description Email delivery behind an interface.
 * EMAIL_PROVIDER = mock (default) | smtp | sendgrid.
 * SendGrid is used through its SMTP relay (no extra SDK): user "apikey", password = SENDGRID_API_KEY.
 */

import nodemailer from "nodemailer";
import type { Transporter, SendMailOptions } from "nodemailer";
import { logger } from "../../utils/logger";

export interface EmailMessage {
  to: string | string[];
  subject: string;
  text?: string;
  html?: string;
  attachments?: SendMailOptions["attachments"];
}

export interface EmailResult {
  success: boolean;
  provider: string;
  messageId?: string;
  error?: string;
}

export interface EmailProvider {
  readonly name: string;
  send(message: EmailMessage): Promise<EmailResult>;
}

export class MockEmailProvider implements EmailProvider {
  readonly name = "mock";
  readonly sent: Array<EmailMessage & { at: Date }> = [];

  async send(message: EmailMessage): Promise<EmailResult> {
    this.sent.push({ ...message, at: new Date() });
    if (this.sent.length > 200) this.sent.shift();
    const to = Array.isArray(message.to) ? message.to.join(", ") : message.to;
    logger.info(`[Email:mock] to ${to}: ${message.subject}`);
    return { success: true, provider: this.name, messageId: `MOCK_${Date.now()}_${this.sent.length}` };
  }

  reset(): void {
    this.sent.length = 0;
  }
}

/** Sender as an address object (Nodemailer 11 refuses malformed address strings). */
export interface EmailSender {
  name: string;
  address: string;
}

/** Display names may not carry quotes, angle brackets or line breaks into the From header. */
export function senderFrom(name: string | undefined, address: string | undefined): EmailSender {
  const clean = (name || "Acadivo").replace(/[\r\n"<>\\]/g, " ").replace(/\s+/g, " ").trim() || "Acadivo";
  return { name: clean, address: (address || "noreply@acadivo.com").trim() };
}

export class SmtpEmailProvider implements EmailProvider {
  private transporter: Transporter;

  constructor(readonly name: string, options: { host: string; port: number; user?: string; pass?: string }, private from: EmailSender) {
    this.transporter = nodemailer.createTransport({
      host: options.host,
      port: options.port,
      secure: options.port === 465,
      auth: options.user && options.pass ? { user: options.user, pass: options.pass } : undefined,
    });
  }

  async send(message: EmailMessage): Promise<EmailResult> {
    try {
      const info = await this.transporter.sendMail({ from: this.from, ...message });
      return { success: true, provider: this.name, messageId: info.messageId };
    } catch (err: any) {
      logger.error(`[Email:${this.name}] send failed: ${err.message}`);
      return { success: false, provider: this.name, error: err.message };
    }
  }
}

let provider: EmailProvider | null = null;

export function getEmailProvider(): EmailProvider {
  if (provider) return provider;
  const e = process.env;
  const mode = e.NODE_ENV === "test" ? "mock" : (e.EMAIL_PROVIDER || "mock").toLowerCase();
  const from = senderFrom(e.FROM_NAME, e.FROM_EMAIL);

  if (mode === "smtp") {
    if (e.SMTP_HOST) {
      provider = new SmtpEmailProvider("smtp", { host: e.SMTP_HOST, port: Number(e.SMTP_PORT || 587), user: e.SMTP_USER, pass: e.SMTP_PASS }, from);
    } else logger.warn("[Email] EMAIL_PROVIDER=smtp but SMTP_HOST is missing — using mock");
  } else if (mode === "sendgrid") {
    if (e.SENDGRID_API_KEY) {
      provider = new SmtpEmailProvider("sendgrid", { host: "smtp.sendgrid.net", port: 587, user: "apikey", pass: e.SENDGRID_API_KEY }, from);
    } else logger.warn("[Email] EMAIL_PROVIDER=sendgrid but SENDGRID_API_KEY is missing — using mock");
  }

  provider = provider ?? new MockEmailProvider();
  return provider;
}

/** Can an email really leave this server? False on a production server with no email company set up. */
export function emailDeliveryAvailable(): boolean {
  return !(getEmailProvider().name === "mock" && process.env.NODE_ENV === "production");
}

export function setEmailProvider(p: EmailProvider | null): void {
  provider = p;
}
