/**
 * @file src/services/sms/pakistani.gateway.ts
 * @description HTTP gateways for Pakistani operators' corporate SMS APIs (Jazz, Zong, Telenor).
 *
 * Each gateway POSTs JSON `{ to, message, sender, apiKey, apiSecret? }` to the endpoint configured
 * in env (`<OP>_API_ENDPOINT`, `<OP>_API_KEY`, optional `<OP>_API_SECRET`, `SMS_SENDER_ID`).
 * Operator contracts differ per account; adjust `buildRequest` when onboarding a real account.
 * Without an API key AND endpoint a gateway reports failure — it never pretends to have sent
 * (the console/mock provider in services/providers/sms.provider.ts is the explicit dev path).
 */

import { logger } from "../../utils/logger";

export interface SMSResult {
  success: boolean;
  messageId?: string;
  provider: string;
  error?: string;
}

export interface SMSGateway {
  name: string;
  sendSMS(to: string, body: string): Promise<SMSResult>;
}

export class PakistaniNetworkError extends Error {
  constructor(public provider: string, message: string, public statusCode?: number, public retryable = false) {
    super(message);
    this.name = "PakistaniNetworkError";
  }
}

export function handlePakistaniNetworkError(provider: string, err: any): PakistaniNetworkError {
  if (err instanceof PakistaniNetworkError) return err;
  const status: number | undefined = err?.status ?? err?.statusCode;
  const retryable = status === undefined || status >= 500 || status === 429;
  return new PakistaniNetworkError(provider, err?.message || "SMS gateway error", status, retryable);
}

export function logPakistaniSMSMetrics(provider: string, result: SMSResult, durationMs: number) {
  logger.info(`[SMS:${provider}] ${result.success ? "sent" : "failed"} in ${durationMs}ms${result.error ? ` (${result.error})` : ""}`);
}

async function withRetry<T>(fn: () => Promise<T>, provider: string, retries = 3, delayMs = 400): Promise<T> {
  let last: PakistaniNetworkError | undefined;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      last = handlePakistaniNetworkError(provider, err);
      if (!last.retryable || attempt === retries) break;
      await new Promise((r) => setTimeout(r, delayMs * attempt));
    }
  }
  throw last;
}

class HttpSmsGateway implements SMSGateway {
  constructor(public name: "jazz" | "zong" | "telenor") {}

  private cfg() {
    const p = this.name.toUpperCase();
    return {
      endpoint: process.env[`${p}_API_ENDPOINT`],
      apiKey: process.env[`${p}_API_KEY`],
      apiSecret: process.env[`${p}_API_SECRET`],
      sender: process.env.SMS_SENDER_ID || "Acadivo",
    };
  }

  async sendSMS(to: string, body: string): Promise<SMSResult> {
    const { endpoint, apiKey, apiSecret, sender } = this.cfg();
    if (!endpoint || !apiKey) {
      return { success: false, provider: this.name, error: `${this.name} gateway is not configured (endpoint and API key required)` };
    }
    const started = Date.now();
    let result: SMSResult;
    try {
      result = await withRetry(async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
          const res = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({ to, message: body, sender, apiKey, ...(apiSecret ? { apiSecret } : {}) }),
            signal: controller.signal,
          });
          if (!res.ok) throw new PakistaniNetworkError(this.name, `HTTP ${res.status}`, res.status, res.status >= 500 || res.status === 429);
          let messageId: string | undefined;
          try {
            const json: any = await res.json();
            messageId = String(json?.messageId ?? json?.id ?? json?.data?.id ?? "");
          } catch {
            /* non-JSON success body */
          }
          return { success: true, provider: this.name, messageId: messageId || `${this.name.toUpperCase()}_${Date.now()}` };
        } finally {
          clearTimeout(timer);
        }
      }, this.name);
    } catch (err: any) {
      result = { success: false, provider: this.name, error: err.message };
    }
    logPakistaniSMSMetrics(this.name, result, Date.now() - started);
    return result;
  }
}

const gateways: Record<string, SMSGateway> = {
  jazz: new HttpSmsGateway("jazz"),
  zong: new HttpSmsGateway("zong"),
  telenor: new HttpSmsGateway("telenor"),
};

export function getPakistaniGateway(provider: string): SMSGateway {
  const gateway = gateways[provider.toLowerCase()];
  if (!gateway) throw new Error(`Unknown Pakistani SMS provider: ${provider}`);
  return gateway;
}

/** +92 3XX XXXXXXX / 03XXXXXXXXX / 923XXXXXXXXX */
export function isPakistaniNumber(phone: string): boolean {
  const digits = phone.replace(/[^\d+]/g, "");
  return /^(\+92|0092|92|0)?3\d{9}$/.test(digits);
}

export { gateways };
