"use client";
/**
 * Socket.io connection to the API origin, opened only after login and
 * loaded lazily (socket.io-client is not in the first page bundle).
 * Event names follow packages/shared constants (socketEvents).
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Socket } from "socket.io-client";
import { apiOrigin, refreshTokens } from "@/lib/api/client";
import { tokenStore } from "@/lib/api/tokens";
import { useAuth } from "@/lib/auth/AuthProvider";

export const SOCKET_EVENTS = {
  MESSAGE_NEW: "message:new",
  MESSAGE_READ: "message:read",
  NOTIFICATION_NEW: "notification:new",
  MESSAGE_DELETED: "message:deleted",
  ANNOUNCEMENT_NEW: "announcement:new",
  TYPING: "typing",
  PRESENCE: "presence",
  PRESENCE_SUBSCRIBE: "presence:subscribe",
  AUTH_REFRESH: "auth:refresh",
  AUTH_EXPIRED: "auth:expired",
  SESSION_REVOKED: "session:revoked",
} as const;

type Handler = (payload: unknown) => void;

interface RealtimeValue {
  connected: boolean;
  on: (event: string, handler: Handler) => () => void;
  emit: (event: string, payload?: unknown, ack?: (res: unknown) => void) => void;
}

const RealtimeContext = createContext<RealtimeValue | null>(null);

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { status, user } = useAuth();
  const socketRef = useRef<Socket | null>(null);
  const handlers = useRef(new Map<string, Set<Handler>>());
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (status !== "authenticated" || !user) return;
    let cancelled = false;
    let socket: Socket | null = null;

    void import("socket.io-client").then(({ io }) => {
      if (cancelled) return;
      socket = io(apiOrigin(), {
        auth: (cb) => cb({ token: tokenStore.getAccess() }),
        transports: ["websocket", "polling"],
        reconnection: true,
        reconnectionDelay: 2000,
        reconnectionDelayMax: 30000,
      });
      socketRef.current = socket;
      socket.on("connect", () => setConnected(true));
      socket.on("disconnect", () => setConnected(false));
      socket.on("connect_error", () => setConnected(false));
      // Access token expired on a live socket: refresh it and hand the new one over.
      socket.on(SOCKET_EVENTS.AUTH_EXPIRED, () => {
        void refreshTokens().then((ok) => {
          const token = tokenStore.getAccess();
          if (ok && token) socket?.emit(SOCKET_EVENTS.AUTH_REFRESH, { token });
        });
      });
      socket.onAny((event: string, payload: unknown) => {
        handlers.current.get(event)?.forEach((h) => h(payload));
      });
    });

    return () => {
      cancelled = true;
      socket?.disconnect();
      socketRef.current = null;
      setConnected(false);
    };
  }, [status, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const on = useCallback((event: string, handler: Handler) => {
    let set = handlers.current.get(event);
    if (!set) {
      set = new Set();
      handlers.current.set(event, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }, []);

  const emit = useCallback((event: string, payload?: unknown, ack?: (res: unknown) => void) => {
    if (ack) socketRef.current?.emit(event, payload, ack);
    else socketRef.current?.emit(event, payload);
  }, []);

  return <RealtimeContext.Provider value={{ connected, on, emit }}>{children}</RealtimeContext.Provider>;
}

export function useRealtime(): RealtimeValue {
  return (
    useContext(RealtimeContext) ?? {
      connected: false,
      on: () => () => undefined,
      emit: () => undefined,
    }
  );
}

/** Subscribe to a socket event for the component's lifetime. */
export function useSocketEvent(event: string, handler: Handler) {
  const { on } = useRealtime();
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => on(event, (p) => ref.current(p)), [on, event]);
}
