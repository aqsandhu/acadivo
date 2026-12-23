/**
 * Socket event names and rooms used by the realtime server.
 *
 * Canonical source: packages/shared/src/constants/socketEvents.ts. The API cannot
 * import @acadivo/shared source (tsc rootDir), so the values are mirrored here;
 * tests/realtime.contract.test.ts fails if the two ever drift apart.
 */
export const SOCKET_EVENTS = {
  SESSION_READY: "session:ready",
  SESSION_REVOKED: "session:revoked",
  AUTH_REFRESH: "auth:refresh",
  AUTH_EXPIRED: "auth:expired",
  MESSAGE_NEW: "message:new",
  MESSAGE_READ: "message:read",
  MESSAGE_DELETED: "message:deleted",
  NOTIFICATION_NEW: "notification:new",
  NOTIFICATION_READ: "notification:read",
  ANNOUNCEMENT_NEW: "announcement:new",
  TYPING: "typing",
  PRESENCE: "presence",
  PRESENCE_SUBSCRIBE: "presence:subscribe",
  PRESENCE_UNSUBSCRIBE: "presence:unsubscribe",
  PRESENCE_QUERY: "presence:query",
  TRANSPORT_SUBSCRIBE: "transport:subscribe",
  TRANSPORT_UNSUBSCRIBE: "transport:unsubscribe",
  TRANSPORT_LOCATION: "transport:location",
  TRANSPORT_TRIP: "transport:trip",
  TRANSPORT_RIDER: "transport:rider",
} as const;

export type SocketEventName = (typeof SOCKET_EVENTS)[keyof typeof SOCKET_EVENTS];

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

export const SOCKET_PATH = "/socket.io";

export const rooms = {
  user: (userId: string) => `user:${userId}`,
  tenant: (tenantId: string) => `tenant:${tenantId}`,
  role: (tenantId: string, role: string) => `tenant:${tenantId}:role:${role}`,
  presence: (userId: string) => `presence:${userId}`,
  transportVehicle: (vehicleId: string) => `transport:vehicle:${vehicleId}`,
} as const;
