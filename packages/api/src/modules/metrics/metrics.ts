import client from "prom-client";
import { isRedisReady } from "../../config/redis";

// Create a Registry to register the metrics
const register = new client.Registry();

// Add default metrics (CPU, memory, event loop lag, etc.)
client.collectDefaultMetrics({
  register,
  prefix: "acadivo_",
  gcDurationBuckets: [0.001, 0.01, 0.1, 1, 2, 5],
});

// ── Custom Application Metrics ─────────────────────────────────────────────

// HTTP request counter
export const httpRequestCounter = new client.Counter({
  name: "acadivo_http_requests_total",
  help: "Total number of HTTP requests",
  labelNames: ["method", "route", "status"],
  registers: [register],
});

// HTTP request duration histogram
export const httpRequestDuration = new client.Histogram({
  name: "acadivo_http_request_duration_seconds",
  help: "Duration of HTTP requests in seconds",
  labelNames: ["method", "route", "status"],
  buckets: [0.001, 0.005, 0.015, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2, 5],
  registers: [register],
});

// HTTP requests being handled right now (the middleware counts them in and out).
export const activeConnectionsGauge = new client.Gauge({
  name: "acadivo_active_connections",
  help: "Number of HTTP requests being handled right now",
  registers: [register],
});

// Database query duration
export const dbQueryDuration = new client.Histogram({
  name: "acadivo_db_query_duration_seconds",
  help: "Duration of database queries in seconds",
  labelNames: ["operation", "table"],
  buckets: [0.001, 0.005, 0.015, 0.05, 0.1, 0.5, 1],
  registers: [register],
});

/**
 * Where the two "live state" gauges read their value at scrape time. They used to be plain
 * gauges that nobody ever set, so they always said 0. Tests may replace a source.
 */
export const metricSources = {
  /** True while the API's Redis connection is serving commands. */
  redisReady: (): boolean => isRedisReady(),
  /** Socket.io clients connected to THIS process (0 before realtime starts). */
  socketConnections: (): number => {
    // Required lazily: realtime pulls in the database layer, metrics must load without it.
    const { getIO } = require("../../realtime") as typeof import("../../realtime");
    return getIO()?.engine?.clientsCount ?? 0;
  },
};

function read<T>(source: () => T, fallback: T): T {
  try {
    return source();
  } catch {
    return fallback;
  }
}

// Redis connection status, read on every scrape.
export const redisConnectedGauge = new client.Gauge({
  name: "acadivo_redis_connected",
  help: "Redis connection status (1 = connected, 0 = disconnected or not configured)",
  registers: [register],
  collect() {
    this.set(read(metricSources.redisReady, false) ? 1 : 0);
  },
});

// Socket.io connections of this process, read on every scrape.
export const socketConnectionsGauge = new client.Gauge({
  name: "acadivo_socket_connections_active",
  help: "Number of active Socket.io connections on this API process",
  registers: [register],
  collect() {
    this.set(read(metricSources.socketConnections, 0));
  },
});

// User registration counter
export const userRegistrationCounter = new client.Counter({
  name: "acadivo_user_registrations_total",
  help: "Total number of user registrations",
  labelNames: ["role"],
  registers: [register],
});

// API errors counter
export const apiErrorCounter = new client.Counter({
  name: "acadivo_api_errors_total",
  help: "Total number of API errors",
  labelNames: ["type"],
  registers: [register],
});

export { register };
