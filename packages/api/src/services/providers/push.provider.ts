/**
 * @file src/services/providers/push.provider.ts
 * @description Push delivery behind an interface.
 *   - FcmPushProvider: Firebase Cloud Messaging via firebase-admin. Used only when
 *     FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY are set.
 *   - MockPushProvider: logs and records messages in memory (development, tests, no credentials).
 * Selection: PUSH_PROVIDER=auto|fcm|mock (auto = FCM when credentials exist).
 */

import { logger } from "../../utils/logger";

export interface PushMessage {
  title: string;
  body: string;
  /** String key/values delivered to the app (type, notificationId, deep-link info …). */
  data?: Record<string, string>;
  /** false = deliver silently (user turned sound off). Default true. */
  sound?: boolean;
  /** Android channel / collapse hints. */
  priority?: "normal" | "high";
}

export interface PushResult {
  provider: string;
  successCount: number;
  failureCount: number;
  /** Tokens the provider reported as permanently invalid — callers delete them. */
  invalidTokens: string[];
}

export interface PushProvider {
  readonly name: string;
  send(tokens: string[], message: PushMessage): Promise<PushResult>;
}

// ── Mock / console ───────────────────────────────
export interface RecordedPush {
  tokens: string[];
  message: PushMessage;
  at: Date;
}

export class MockPushProvider implements PushProvider {
  readonly name = "mock";
  /** Last messages "sent" (capped), handy for tests and local debugging. */
  readonly sent: RecordedPush[] = [];

  async send(tokens: string[], message: PushMessage): Promise<PushResult> {
    if (tokens.length === 0) return { provider: this.name, successCount: 0, failureCount: 0, invalidTokens: [] };
    this.sent.push({ tokens: [...tokens], message, at: new Date() });
    if (this.sent.length > 200) this.sent.shift();
    logger.info(`[Push:mock] "${message.title}" → ${tokens.length} device(s)${message.sound === false ? " (silent)" : ""}`);
    // Tokens starting with "invalid" simulate FCM's unregistered-token response.
    const invalidTokens = tokens.filter((t) => t.startsWith("invalid"));
    return { provider: this.name, successCount: tokens.length - invalidTokens.length, failureCount: invalidTokens.length, invalidTokens };
  }

  reset(): void {
    this.sent.length = 0;
  }
}

// ── Firebase Cloud Messaging ─────────────────────
const INVALID_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/invalid-argument",
]);

export class FcmPushProvider implements PushProvider {
  readonly name = "fcm";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private messaging: any;

  constructor(cfg: { projectId: string; clientEmail: string; privateKey: string }) {
    // Loaded lazily so the dependency is only touched when FCM is really configured.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const admin = require("firebase-admin");
    const app =
      admin.apps.find((a: { name: string } | null) => a?.name === "acadivo") ??
      admin.initializeApp({ credential: admin.credential.cert(cfg) }, "acadivo");
    this.messaging = admin.messaging(app);
  }

  async send(tokens: string[], message: PushMessage): Promise<PushResult> {
    const result: PushResult = { provider: this.name, successCount: 0, failureCount: 0, invalidTokens: [] };
    const withSound = message.sound !== false;

    // FCM multicast accepts up to 500 tokens per call.
    for (let i = 0; i < tokens.length; i += 500) {
      const batch = tokens.slice(i, i + 500);
      try {
        const res = await this.messaging.sendEachForMulticast({
          tokens: batch,
          notification: { title: message.title, body: message.body },
          data: message.data ?? {},
          android: {
            priority: message.priority === "normal" ? "normal" : "high",
            notification: {
              channelId: withSound ? "acadivo_default" : "acadivo_silent",
              ...(withSound ? { sound: "default" } : {}),
            },
          },
          apns: { payload: { aps: withSound ? { sound: "default" } : {} } },
          webpush: { notification: { title: message.title, body: message.body, silent: !withSound } },
        });
        result.successCount += res.successCount;
        result.failureCount += res.failureCount;
        res.responses.forEach((r: { success: boolean; error?: { code?: string } }, idx: number) => {
          if (!r.success && r.error?.code && INVALID_TOKEN_CODES.has(r.error.code)) result.invalidTokens.push(batch[idx]);
        });
      } catch (err: any) {
        result.failureCount += batch.length;
        logger.error(`[Push:fcm] batch failed: ${err.message}`);
      }
    }
    return result;
  }
}

// ── Selection ────────────────────────────────────
let provider: PushProvider | null = null;

export function fcmConfigFromEnv(): { projectId: string; clientEmail: string; privateKey: string } | null {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  return projectId && clientEmail && privateKey ? { projectId, clientEmail, privateKey } : null;
}

export function getPushProvider(): PushProvider {
  if (provider) return provider;
  const mode = (process.env.PUSH_PROVIDER || "auto").toLowerCase();
  const cfg = fcmConfigFromEnv();
  if (mode !== "mock" && process.env.NODE_ENV !== "test" && cfg) {
    try {
      provider = new FcmPushProvider(cfg);
      logger.info("[Push] Firebase Cloud Messaging enabled");
      return provider;
    } catch (err: any) {
      logger.error(`[Push] FCM init failed (${err.message}) — using mock provider`);
    }
  } else if (mode === "fcm" && !cfg) {
    logger.warn("[Push] PUSH_PROVIDER=fcm but FIREBASE_* variables are missing — using mock provider");
  }
  provider = new MockPushProvider();
  return provider;
}

/** Tests / custom integrations may inject a provider. Pass null to reset. */
export function setPushProvider(p: PushProvider | null): void {
  provider = p;
}
