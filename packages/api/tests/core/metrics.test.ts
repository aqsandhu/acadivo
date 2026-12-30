/**
 * Prometheus metrics: the live-state gauges must follow reality (they were never set before,
 * so `acadivo_redis_connected` said 0 with Redis up), and route labels must stay bounded.
 */
import express from "express";
import request from "supertest";
import { metricSources, register } from "../../src/modules/metrics/metrics";
import { metricsMiddleware, routeLabel } from "../../src/modules/metrics/metrics.middleware";

async function value(name: string, match: (labels: Record<string, string>) => boolean = () => true): Promise<number | undefined> {
  const metric = (await register.getMetricsAsJSON()).find((m) => m.name === name);
  return (metric?.values as Array<{ value: number; labels: Record<string, string> }> | undefined)?.find((v) => match(v.labels))?.value;
}

describe("metrics", () => {
  const original = { ...metricSources };
  afterEach(() => Object.assign(metricSources, original));

  it("acadivo_redis_connected follows the Redis connection at scrape time", async () => {
    metricSources.redisReady = () => true;
    expect(await value("acadivo_redis_connected")).toBe(1);
    metricSources.redisReady = () => false;
    expect(await value("acadivo_redis_connected")).toBe(0);
  });

  it("acadivo_socket_connections_active reads the live socket count and survives a failing source", async () => {
    metricSources.socketConnections = () => 7;
    expect(await value("acadivo_socket_connections_active")).toBe(7);
    metricSources.socketConnections = () => {
      throw new Error("realtime not started");
    };
    expect(await value("acadivo_socket_connections_active")).toBe(0);
  });

  it("labels requests with the full route pattern and groups unknown URLs", async () => {
    const app = express();
    app.use(metricsMiddleware);
    const router = express.Router();
    router.get("/:id", (_req, res) => res.json({ ok: true }));
    router.get("/:id/boom", (_req, res) => res.status(500).json({ ok: false }));
    app.use("/api/v1/things", router);

    const errorsBefore = (await value("acadivo_api_errors_total", (l) => l.type === "http_5xx")) ?? 0;
    await request(app).get("/api/v1/things/42").expect(200);
    await request(app).get("/api/v1/things/42/boom").expect(500);
    await request(app).get("/wp-login.php").expect(404);
    await request(app).get("/another-random-url").expect(404);
    await new Promise((r) => setTimeout(r, 50));

    const total = "acadivo_http_requests_total";
    expect(await value(total, (l) => l.route === "/api/v1/things/:id" && l.status === "200")).toBe(1);
    expect(await value(total, (l) => l.route === "unmatched" && l.status === "404")).toBe(2);
    expect(await value(total, (l) => l.route.includes("wp-login"))).toBeUndefined();
    expect(await register.metrics()).toMatch(
      /acadivo_http_request_duration_seconds_count\{method="GET",route="\/api\/v1\/things\/:id",status="200"\} 1\n/
    );
    expect(await value("acadivo_api_errors_total", (l) => l.type === "http_5xx")).toBe(errorsBefore + 1);
    expect(await value("acadivo_active_connections")).toBe(0);
  });

  it("routeLabel never returns a raw URL", () => {
    expect(routeLabel({ baseUrl: "/api/v1/x", route: { path: "/" } } as any)).toBe("/api/v1/x/");
    expect(routeLabel({ baseUrl: "", path: "/secret/123" } as any)).toBe("unmatched");
  });
});
