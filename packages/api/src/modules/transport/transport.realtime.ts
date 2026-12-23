// ═══════════════════════════════════════════════
// Transport realtime: `transport:subscribe` / `transport:unsubscribe`.
// A socket joins the room of ONE vehicle only after canWatchVehicle() says yes
// (staff of the school, that vehicle's driver, parents / students who ride it).
// The server then pushes `transport:location` and `transport:trip` to that room.
// ═══════════════════════════════════════════════

import { registerRealtimeExtension, rooms, SOCKET_ERROR_CODES, SOCKET_EVENTS } from "../../realtime";
import { canWatchVehicle, vehicleSnapshot } from "./transport.trips";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const vehicleIdOf = (payload: unknown): string | null => {
  const id = (payload as { vehicleId?: unknown } | undefined)?.vehicleId;
  return typeof id === "string" && UUID.test(id) ? id : null;
};

registerRealtimeExtension(({ socket, user, on }) => {
  on(SOCKET_EVENTS.TRANSPORT_SUBSCRIBE, async (payload) => {
    const vehicleId = vehicleIdOf(payload);
    if (!vehicleId) return { ok: false, error: SOCKET_ERROR_CODES.INVALID_PAYLOAD };
    if (!(await canWatchVehicle(user, vehicleId))) return { ok: false, error: SOCKET_ERROR_CODES.FORBIDDEN };
    await socket.join(rooms.transportVehicle(vehicleId));
    return { ok: true, data: await vehicleSnapshot(user.tenantId, vehicleId) };
  });

  on(SOCKET_EVENTS.TRANSPORT_UNSUBSCRIBE, async (payload) => {
    const vehicleId = vehicleIdOf(payload);
    if (!vehicleId) return { ok: false, error: SOCKET_ERROR_CODES.INVALID_PAYLOAD };
    await socket.leave(rooms.transportVehicle(vehicleId));
    return { ok: true };
  });
});
