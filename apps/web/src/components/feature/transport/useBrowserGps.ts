"use client";
/**
 * Share the van's position from the driver's browser while a trip runs.
 *
 * Browsers differ a lot: desktop PCs usually have no GPS, old phones may lack the API, the user may
 * refuse the permission, and the Geolocation API only works on https. Every one of those ends in a
 * clear state (never an exception), so the page can explain it and the trip itself keeps working.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api/client";

export type GpsState = "idle" | "starting" | "sharing" | "unsupported" | "insecure" | "denied" | "unavailable";

export interface GpsPoint {
  lat: number;
  lng: number;
  speed: number | null;
  heading: number | null;
  accuracy: number | null;
  recordedAt: string;
}

/** Keep values inside what the API accepts (speed in m/s ≤ 70, heading 0–360, accuracy ≤ 10 km). */
export function toPoint(c: Pick<GeolocationCoordinates, "latitude" | "longitude" | "speed" | "heading" | "accuracy">, at: number): GpsPoint {
  const finite = (n: number | null | undefined) => (typeof n === "number" && Number.isFinite(n) ? n : null);
  const speed = finite(c.speed);
  const heading = finite(c.heading);
  const accuracy = finite(c.accuracy);
  return {
    lat: Number(c.latitude.toFixed(6)),
    lng: Number(c.longitude.toFixed(6)),
    speed: speed === null ? null : Math.min(70, Math.max(0, speed)),
    heading: heading === null ? null : Math.min(360, Math.max(0, heading)),
    accuracy: accuracy === null ? null : Math.min(10000, Math.max(0, accuracy)),
    recordedAt: new Date(at).toISOString(),
  };
}

/** What the browser can do before we ask it anything. */
export function gpsSupport(): GpsState {
  if (typeof navigator === "undefined" || !("geolocation" in navigator) || !navigator.geolocation) return "unsupported";
  if (typeof window !== "undefined" && window.isSecureContext === false) return "insecure";
  return "starting";
}

export function useBrowserGps(locationPath: string | null, intervalSeconds = 12) {
  const [state, setState] = useState<GpsState>("idle");
  const [lastSentAt, setLastSentAt] = useState<number | null>(null);
  const [last, setLast] = useState<GpsPoint | null>(null);
  const [sendFailed, setSendFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const lastSendRef = useRef(0);
  const sendingRef = useRef(false);

  useEffect(() => {
    if (!locationPath) {
      setState("idle");
      return;
    }
    const support = gpsSupport();
    setState(support);
    if (support !== "starting") return;
    let stopped = false;
    const onPos = (pos: GeolocationPosition) => {
      if (stopped) return;
      const point = toPoint(pos.coords, pos.timestamp || Date.now());
      setLast(point);
      setState("sharing");
      const now = Date.now();
      if (sendingRef.current || now - lastSendRef.current < intervalSeconds * 1000) return;
      sendingRef.current = true;
      lastSendRef.current = now;
      api
        .post(locationPath, point)
        .then(() => {
          if (stopped) return;
          setLastSentAt(Date.now());
          setSendFailed(false);
        })
        .catch(() => {
          if (!stopped) setSendFailed(true);
          lastSendRef.current = 0;
        })
        .finally(() => {
          sendingRef.current = false;
        });
    };
    const onErr = (err: GeolocationPositionError) => {
      if (stopped) return;
      setState(err.code === 1 ? "denied" : "unavailable");
    };
    // A permission prompt nobody answers (or a browser that never calls back) must not leave the
    // driver looking at "Finding your location…" for ever.
    const giveUp = window.setTimeout(() => {
      if (!stopped) setState((s) => (s === "starting" ? "unavailable" : s));
    }, 25_000);
    let watchId: number | null = null;
    try {
      watchId = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 });
    } catch {
      setState("unsupported");
    }
    return () => {
      stopped = true;
      window.clearTimeout(giveUp);
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    };
  }, [locationPath, intervalSeconds, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { state, last, lastSentAt, sendFailed, retry };
}
