/**
 * @file src/middleware/httpsEnforcement.ts
 * @description HTTPS enforcement + HSTS. Active only in production; health probes are exempt so
 * load balancers can check the container over plain HTTP.
 */

import { Request, Response, NextFunction } from "express";
import { env } from "../config/env";

export function enforceHTTPS(req: Request, res: Response, next: NextFunction) {
  if (env.NODE_ENV !== "production") return next();
  if (req.path === "/health" || req.path.startsWith("/api/v1/health")) return next();

  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  if (req.secure || proto === "https") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
    return next();
  }
  if (req.method === "GET" || req.method === "HEAD") {
    return res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
  }
  res.status(403).json({ success: false, message: "HTTPS is required", error: { code: "HTTPS_REQUIRED" } });
}
