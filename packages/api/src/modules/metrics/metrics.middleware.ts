import { Request, Response, NextFunction } from "express";
import { activeConnectionsGauge, apiErrorCounter, httpRequestCounter, httpRequestDuration } from "./metrics";

/**
 * Label for the `route` of a request: the full route PATTERN ("/api/v1/students/:id"), never
 * the raw URL. Requests that match no route share one label, so scanners and typos cannot
 * create an endless number of time series in Prometheus.
 */
export function routeLabel(req: Request): string {
  const pattern = req.route?.path;
  if (typeof pattern !== "string") return "unmatched";
  return `${req.baseUrl || ""}${pattern}` || "/";
}

/**
 * Express middleware that records every HTTP request: count and duration (method, route,
 * status), requests in flight, and server errors (5xx).
 */
export function metricsMiddleware(req: Request, res: Response, next: NextFunction) {
  const start = process.hrtime.bigint();
  activeConnectionsGauge.inc();

  // "close" fires exactly once, after a normal response and after an aborted one.
  res.once("close", () => {
    activeConnectionsGauge.dec();
    const labels = { method: req.method, route: routeLabel(req), status: String(res.statusCode) };
    httpRequestCounter.inc(labels);
    httpRequestDuration.observe(labels, Number(process.hrtime.bigint() - start) / 1e9);
    if (res.statusCode >= 500) apiErrorCounter.inc({ type: "http_5xx" });
  });

  next();
}
