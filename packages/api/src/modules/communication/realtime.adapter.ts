// ─────────────────────────────────────────────
// Thin realtime adapter for the people/communication modules.
// Delegates to the REALTIME module (src/realtime). Emits are best-effort and
// never throw: the database row is always the source of truth.
// ─────────────────────────────────────────────

import * as realtime from "../../realtime";
import { logger } from "../../utils/logger";

export const SOCKET_EVENTS = realtime.SOCKET_EVENTS;

export function emitToUser(userId: string, event: string, payload: unknown): void {
  try {
    realtime.emitToUser(userId, event, payload);
  } catch (err: any) {
    logger.warn(`[realtime] emit ${event} failed: ${err?.message}`);
  }
}

export function emitToUsers(userIds: string[], event: string, payload: unknown): void {
  try {
    realtime.emitToUsers(Array.from(new Set(userIds)), event, payload);
  } catch (err: any) {
    logger.warn(`[realtime] emit ${event} failed: ${err?.message}`);
  }
}

/** Seen receipts (same payload as the socket `message:read` handler). */
export function emitMessagesRead(readerId: string, messages: { id: string; senderId: string; conversationId: string | null }[], readAt: Date) {
  try {
    realtime.emitMessagesRead(readerId, messages, readAt);
  } catch (err: any) {
    logger.warn(`[realtime] message:read emit failed: ${err?.message}`);
  }
}
