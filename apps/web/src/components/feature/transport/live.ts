"use client";
/**
 * Live van positions over Socket.io. The server only lets a socket into a vehicle's room when
 * the user may see that van (staff of the school, its driver, families who ride it), and only
 * emits positions while a trip is running.
 */
import { useEffect, useRef, useState } from "react";
import { useRealtime } from "@/lib/realtime/RealtimeProvider";

export const TRANSPORT_EVENTS = {
  SUBSCRIBE: "transport:subscribe",
  UNSUBSCRIBE: "transport:unsubscribe",
  LOCATION: "transport:location",
  TRIP: "transport:trip",
  RIDER: "transport:rider",
} as const;

export interface VanPosition {
  vehicleId: string;
  tripId: string;
  lat: number;
  lng: number;
  speed: number | null;
  heading: number | null;
  recordedAt: string;
}

export interface TripState {
  event?: string;
  tripId: string;
  vehicleId: string;
  routeId: string;
  type: "PICKUP" | "DROP";
  status: "ACTIVE" | "COMPLETED" | "CANCELLED";
  startedAt: string;
  endedAt: string | null;
  delayMinutes: number;
  delayNote: string | null;
  last: VanPosition | null;
}

/** Minutes, rounded up, never below 1 — "about 3 min". */
export function etaMinutes(seconds: number | null | undefined): number | null {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return null;
  return Math.max(1, Math.ceil(seconds / 60));
}

export function kmLabel(meters: number | null | undefined): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) return "—";
  return (Math.round(meters / 100) / 10).toFixed(1);
}

/**
 * Follow the given vehicles live. `onTrip` fires for started / ended / delayed so the page can
 * reload its REST data. Returns the newest position per vehicle (dropped when its trip ends).
 */
export function useVanPositions(vehicleIds: string[], onTrip?: (trip: TripState) => void): Record<string, VanPosition> {
  const { connected, on, emit } = useRealtime();
  const [positions, setPositions] = useState<Record<string, VanPosition>>({});
  const onTripRef = useRef(onTrip);
  onTripRef.current = onTrip;
  const key = [...vehicleIds].sort().join(",");

  useEffect(() => {
    const ids = key ? key.split(",") : [];
    const wanted = new Set(ids);
    const offLocation = on(TRANSPORT_EVENTS.LOCATION, (p) => {
      const pos = p as VanPosition;
      if (pos && wanted.has(pos.vehicleId)) setPositions((prev) => ({ ...prev, [pos.vehicleId]: pos }));
    });
    const offTrip = on(TRANSPORT_EVENTS.TRIP, (p) => {
      const trip = p as TripState;
      if (!trip?.vehicleId) return;
      if (trip.status !== "ACTIVE") {
        setPositions((prev) => {
          if (!(trip.vehicleId in prev)) return prev;
          const next = { ...prev };
          delete next[trip.vehicleId];
          return next;
        });
      }
      onTripRef.current?.(trip);
    });
    if (connected) {
      for (const vehicleId of ids) {
        emit(TRANSPORT_EVENTS.SUBSCRIBE, { vehicleId }, (res) => {
          const ack = res as { ok?: boolean; data?: TripState | null };
          const last = ack?.ok ? ack.data?.last : null;
          if (last) setPositions((prev) => ({ ...prev, [vehicleId]: last }));
        });
      }
    }
    return () => {
      offLocation();
      offTrip();
      if (connected) for (const vehicleId of ids) emit(TRANSPORT_EVENTS.UNSUBSCRIBE, { vehicleId });
    };
  }, [key, connected, on, emit]);

  return positions;
}
