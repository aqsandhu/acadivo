/**
 * Types for the embedded realtime (Socket.io) server.
 */

export type RealtimeRole = "SUPER_ADMIN" | "PRINCIPAL" | "ADMIN" | "TEACHER" | "STUDENT" | "PARENT" | "DRIVER" | "ALUMNI" | "CASHIER" | "SUPER_CASHIER";

/** Identity attached to every authenticated socket (`socket.data.user`). */
export interface RealtimeUser {
  userId: string;
  role: RealtimeRole;
  tenantId: string;
  uniqueId: string;
  name: string;
}

/** What the auth step needs to know about a user (loaded from the database). */
export interface AuthUserRecord {
  id: string;
  role: string;
  tenantId: string;
  uniqueId: string;
  firstName: string;
  lastName: string;
  isActive: boolean;
  isDeleted: boolean;
  passwordChangedAt: Date | null;
  tenantStatus: string | null;
}

/** Minimal directory info about another user (for typing / presence permission checks). */
export interface DirectoryUser {
  id: string;
  role: string;
  tenantId: string;
  isActive: boolean;
}

export interface ReadMessageRow {
  id: string;
  senderId: string;
  conversationId: string | null;
}

/**
 * Data access used by the realtime server. The default implementation uses Prisma;
 * tests (or a standalone launcher) may override any function.
 */
export interface RealtimeDirectory {
  loadAuthUser(userId: string): Promise<AuthUserRecord | null>;
  lookupUsers(userIds: string[]): Promise<Map<string, DirectoryUser>>;
  /** Mark messages received by `readerId` as read; returns the rows that belong to the reader. */
  markMessagesRead(readerId: string, tenantId: string, messageIds: string[], readAt: Date): Promise<ReadMessageRow[]>;
  persistLastSeen(userId: string, at: Date): Promise<void>;
  loadLastSeen(userIds: string[]): Promise<Map<string, Date | null>>;
  /** True when this access token was revoked by logout (the API's token blacklist). */
  isTokenRevoked?(token: string): Promise<boolean>;
}

/** Decides whether two users may see each other's typing/presence (i.e. may chat). */
export type InteractionPolicy = (a: RealtimeUser, b: DirectoryUser) => boolean | Promise<boolean>;

export interface RealtimeOptions {
  /** Redis URL for the multi-node adapter + shared presence. `null` forces single-node in-memory mode. Default: env REDIS_URL. */
  redisUrl?: string | null;
  /** Allowed browser origins. Default: WEB_URL + CORS_ORIGINS from env ("*" allows any). */
  corsOrigins?: string[] | "*";
  directory?: Partial<RealtimeDirectory>;
  canInteract?: InteractionPolicy;
  /** Max client events per socket per window (default 60 per 10s). */
  rateLimit?: { points: number; windowMs: number };
  /** Presence heartbeat interval for Redis mode (default 30s); entries expire after 3 missed beats. */
  presenceHeartbeatMs?: number;
  /** After `auth:expired`, how long the client has to send `auth:refresh` before disconnect (default 30s). */
  authGraceMs?: number;
}

export interface PresenceInfo {
  userId: string;
  online: boolean;
  lastSeen: string | null;
}

export interface SocketAck {
  ok: boolean;
  error?: string;
  [key: string]: unknown;
}
