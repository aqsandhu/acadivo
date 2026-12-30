/**
 * @file src/middleware/httpsEnforcement.ts
 * @description HTTPS enforcement + HSTS. Active only in production; health probes and the metrics
 * (bearer token required) are exempt: load balancers and Prometheus reach the container directly, over
 * plain HTTP inside the server's own network. From outside, nginx sends plain HTTP to HTTPS first.
 */

import { Request, Response, NextFunction } from "express";
import { env } from "../config/env";

export function enforceHTTPS(req: Request, res: Response, next: NextFunction) {
  if (env.NODE_ENV !== "production") return next();
  if (req.path === "/health" || req.path.startsWith("/api/v1/health") || req.path === "/api/v1/metrics") return next();

  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  if (req.secure || proto === "https") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
    return next();
  }
  if (req.method === "GET" || req.method === "HEAD") {
    // Only redirect to a well-formed host name (a forged Host header must not become a redirect target).
    const host = String(req.headers.host || "");
    if (!/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:\d{1,5})?$/i.test(host)) {
      return res.status(400).json({ success: false, message: "Invalid Host header", error: { code: "INVALID_HOST" } });
    }
    return res.redirect(301, `https://${host}${req.originalUrl}`);
  }
  res.status(403).json({ success: false, message: "HTTPS is required", error: { code: "HTTPS_REQUIRED" } });
}
