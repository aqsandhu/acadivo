/**
 * Canonical Socket.io event names for Acadivo realtime.
 *
 * The realtime server is embedded in the API process (packages/api/src/realtime)
 * and listens on the API's own origin at the default path `/socket.io`.
 * Web (apps/web) and mobile (apps/mobile/lib/constants/shared_contract.dart)
 * MUST use exactly these strings.
 *
 * Direction legend: S→C = server emits to client, C→S = client emits to server.
 */
export const SOCKET_EVENTS = {
  // ── Session lifecycle ─────────────────────────────────────────
  /** S→C right after a successful handshake: `SessionReadyPayload`. */
  SESSION_READY: "session:ready",
  /** S→C the server ended this session (account deactivated, logout everywhere). Do not auto-reconnect. */
  SESSION_REVOKED: "session:revoked",
  /** C→S `{ token }` with a fresh access token, ack `{ ok, expiresAt? , error? }`. Keeps a long-lived socket valid. */
  AUTH_REFRESH: "auth:refresh",
  /** S→C `{ expiredAt, graceSeconds }`: the access token expired. Send AUTH_REFRESH within graceSeconds (default 30) or the server disconnects; then refresh and reconnect. */
  AUTH_EXPIRED: "auth:expired",

  // ── Messaging (messages are created through REST: POST /api/v1/communication/messages) ──
  /** S→C a new message for this user (payload = the message object returned by the REST API). */
  MESSAGE_NEW: "message:new",
  /**
   * C→S `{ messageIds: string[] }` (ack `{ ok, count }`) marks received messages as read.
   * S→C `MessageReadPayload` to the original sender (seen receipt) and to the reader's other devices.
   */
  MESSAGE_READ: "message:read",
  /** S→C a message was deleted: `{ messageId, conversationId? }`. */
  MESSAGE_DELETED: "message:deleted",

  // ── Notifications ────────────────────────────────────────────
  /** S→C a new notification (same shape as an item of GET /api/v1/notifications). */
  NOTIFICATION_NEW: "notification:new",
  /** S→C notifications were read (any device): `{ ids: string[], unreadCount }` or `{ all: true, unreadCount: 0 }`. */
  NOTIFICATION_READ: "notification:read",
  /** S→C a new announcement was published for this user's audience. */
  ANNOUNCEMENT_NEW: "announcement:new",

  // ── Typing ────────────────────────────────────────────────────
  /** C→S `TypingClientPayload`; S→C `TypingServerPayload` (only between users allowed to chat). */
  TYPING: "typing",

  // ── Presence ──────────────────────────────────────────────────
  /** S→C `PresencePayload` for every user this socket subscribed to. */
  PRESENCE: "presence",
  /** C→S `{ userIds: string[] }`, ack `{ ok, presence: PresencePayload[] }`. Subscribes to live updates. */
  PRESENCE_SUBSCRIBE: "presence:subscribe",
  /** C→S `{ userIds: string[] }`, ack `{ ok }`. */
  PRESENCE_UNSUBSCRIBE: "presence:unsubscribe",
  /** C→S `{ userIds: string[] }`, ack `{ ok, presence: PresencePayload[] }` (one-off snapshot, no subscription). */
  PRESENCE_QUERY: "presence:query",

  // ── Transport tracking (school van GPS) ──────────────────────
  /** C→S `{ vehicleId }`, ack `{ ok, data?: TransportTripPayload | null }`. Only staff of the school, the vehicle's driver and parents/students assigned to that vehicle's route may subscribe. */
  TRANSPORT_SUBSCRIBE: "transport:subscribe",
  /** C→S `{ vehicleId }`, ack `{ ok }`. */
  TRANSPORT_UNSUBSCRIBE: "transport:unsubscribe",
  /** S→C `TransportLocationPayload` to the vehicle room, only while a trip is active. */
  TRANSPORT_LOCATION: "transport:location",
  /** S→C `TransportTripPayload` to the vehicle room: trip started / ended / delayed. */
  TRANSPORT_TRIP: "transport:trip",
  /** S→C `TransportRiderPayload` to that student's parents, the student and school staff: boarded / dropped / absent. */
  TRANSPORT_RIDER: "transport:rider",
} as const;

export type SocketEventName = (typeof SOCKET_EVENTS)[keyof typeof SOCKET_EVENTS];

// Flat aliases (convenient for imports like `import { MESSAGE_NEW } from "@acadivo/shared"`).
export const SESSION_READY = SOCKET_EVENTS.SESSION_READY;
export const SESSION_REVOKED = SOCKET_EVENTS.SESSION_REVOKED;
export const AUTH_REFRESH = SOCKET_EVENTS.AUTH_REFRESH;
export const AUTH_EXPIRED = SOCKET_EVENTS.AUTH_EXPIRED;
export const MESSAGE_NEW = SOCKET_EVENTS.MESSAGE_NEW;
export const MESSAGE_READ = SOCKET_EVENTS.MESSAGE_READ;
export const MESSAGE_DELETED = SOCKET_EVENTS.MESSAGE_DELETED;
export const NOTIFICATION_NEW = SOCKET_EVENTS.NOTIFICATION_NEW;
export const NOTIFICATION_READ = SOCKET_EVENTS.NOTIFICATION_READ;
export const ANNOUNCEMENT_NEW = SOCKET_EVENTS.ANNOUNCEMENT_NEW;
export const TYPING = SOCKET_EVENTS.TYPING;
export const PRESENCE = SOCKET_EVENTS.PRESENCE;
export const PRESENCE_SUBSCRIBE = SOCKET_EVENTS.PRESENCE_SUBSCRIBE;
export const PRESENCE_UNSUBSCRIBE = SOCKET_EVENTS.PRESENCE_UNSUBSCRIBE;
export const PRESENCE_QUERY = SOCKET_EVENTS.PRESENCE_QUERY;
export const TRANSPORT_SUBSCRIBE = SOCKET_EVENTS.TRANSPORT_SUBSCRIBE;
export const TRANSPORT_UNSUBSCRIBE = SOCKET_EVENTS.TRANSPORT_UNSUBSCRIBE;
export const TRANSPORT_LOCATION = SOCKET_EVENTS.TRANSPORT_LOCATION;
export const TRANSPORT_TRIP = SOCKET_EVENTS.TRANSPORT_TRIP;
export const TRANSPORT_RIDER = SOCKET_EVENTS.TRANSPORT_RIDER;

/** Error codes carried in `connect_error` (`err.data.code`) and in event acks (`{ ok: false, error }`). */
export const SOCKET_ERROR_CODES = {
  AUTH_NO_TOKEN: "AUTH_NO_TOKEN",
  AUTH_INVALID_TOKEN: "AUTH_INVALID_TOKEN",
  AUTH_TOKEN_EXPIRED: "AUTH_TOKEN_EXPIRED",
  AUTH_USER_INVALID: "AUTH_USER_INVALID",
  AUTH_TENANT_INACTIVE: "AUTH_TENANT_INACTIVE",
  AUTH_INTERNAL: "AUTH_INTERNAL",
  INVALID_PAYLOAD: "INVALID_PAYLOAD",
  FORBIDDEN: "FORBIDDEN",
  RATE_LIMITED: "RATE_LIMITED",
  INTERNAL: "INTERNAL",
} as const;

export type SocketErrorCode = (typeof SOCKET_ERROR_CODES)[keyof typeof SOCKET_ERROR_CODES];

/** Socket.io path (default). The socket URL is the API origin, e.g. https://api.acadivo.pk (no /api/v1). */
export const SOCKET_PATH = "/socket.io";

/** Room name helpers (server side; clients never join rooms directly). */
export const SOCKET_ROOMS = {
  user: (userId: string) => `user:${userId}`,
  tenant: (tenantId: string) => `tenant:${tenantId}`,
  role: (tenantId: string, role: string) => `tenant:${tenantId}:role:${role}`,
  presence: (userId: string) => `presence:${userId}`,
  transportVehicle: (vehicleId: string) => `transport:vehicle:${vehicleId}`,
} as const;

// ── Payload contracts ───────────────────────────────────────────

export interface SessionReadyPayload {
  userId: string;
  tenantId: string;
  role: string;
  uniqueId: string;
  /** ISO time the access token used by this socket expires. */
  expiresAt: string | null;
  /** True when Socket.io connection-state recovery restored rooms and missed events. */
  recovered: boolean;
  serverTime: string;
}

export interface TypingClientPayload {
  /** Recipient user id. */
  to: string;
  isTyping: boolean;
  conversationId?: string;
}

export interface TypingServerPayload {
  /** Sender user id. */
  from: string;
  isTyping: boolean;
  conversationId?: string;
}

export interface MessageReadPayload {
  messageIds: string[];
  /** User who read the messages. */
  readerId: string;
  readAt: string;
  conversationId?: string | null;
}

export interface PresencePayload {
  userId: string;
  online: boolean;
  /** ISO time the user was last connected; null while online or if never seen. */
  lastSeen: string | null;
}

export interface SocketAck<T = unknown> {
  ok: boolean;
  error?: SocketErrorCode | string;
  data?: T;
}

export interface TransportLocationPayload {
  vehicleId: string;
  tripId: string;
  lat: number;
  lng: number;
  /** metres per second, when the device reports it. */
  speed: number | null;
  heading: number | null;
  recordedAt: string;
}

export interface TransportTripPayload {
  event: "started" | "ended" | "delayed" | "snapshot";
  tripId: string;
  vehicleId: string;
  routeId: string;
  type: "PICKUP" | "DROP";
  status: "ACTIVE" | "COMPLETED" | "CANCELLED";
  startedAt: string;
  endedAt: string | null;
  delayMinutes: number;
  delayNote: string | null;
  last: TransportLocationPayload | null;
}

export interface TransportRiderPayload {
  tripId: string;
  vehicleId: string;
  studentId: string;
  status: "WAITING" | "BOARDED" | "DROPPED" | "ABSENT";
  at: string;
}
