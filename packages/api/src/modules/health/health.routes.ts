/**
 * @file src/modules/health/health.routes.ts
 * @description Health endpoints (public, mounted at /api/v1/health).
 *   GET /        readiness: 200 with database + redis status (503 when the database is down)
 *   GET /live    liveness: process is up (no dependency checks)
 *   GET /db      database only
 *   GET /redis   redis only
 * Redis is optional: "disabled" (not configured) or "down" (unreachable → in-memory fallback)
 * never makes the API unhealthy.
 */

import { Router, Request, Response } from "express";
import { prisma } from "../../lib/prisma";
import { redisHealth } from "../../config/redis";

const router = Router();
const VERSION = process.env.npm_package_version || "0.1.0";

async function databaseHealth(): Promise<{ status: "up" | "down"; latencyMs?: number }> {
  const start = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { status: "up", latencyMs: Date.now() - start };
  } catch {
    return { status: "down" };
  }
}

router.get("/", async (_req: Request, res: Response) => {
  const [database, redis] = await Promise.all([databaseHealth(), redisHealth()]);
  const healthy = database.status === "up";
  const status = !healthy ? "error" : redis.status === "down" ? "degraded" : "ok";
  res.status(healthy ? 200 : 503).json({
    success: healthy,
    message: healthy ? "Service is healthy" : "Service is unhealthy",
    status,
    data: {
      status,
      service: "acadivo-api",
      version: VERSION,
      environment: process.env.NODE_ENV || "development",
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      checks: { database, redis },
    },
  });
});

router.get("/live", (_req: Request, res: Response) => {
  res.status(200).json({ success: true, message: "alive", status: "ok", data: { uptime: Math.round(process.uptime()), timestamp: new Date().toISOString() } });
});

router.get("/db", async (_req: Request, res: Response) => {
  const database = await databaseHealth();
  const ok = database.status === "up";
  res.status(ok ? 200 : 503).json({ success: ok, message: ok ? "Database is up" : "Database is down", status: ok ? "ok" : "error", data: { service: "database", connected: ok, ...database } });
});

router.get("/redis", async (_req: Request, res: Response) => {
  const redis = await redisHealth();
  res.status(200).json({
    success: true,
    message: redis.status === "up" ? "Redis is up" : redis.status === "disabled" ? "Redis is not configured (in-memory fallback)" : "Redis is unreachable (in-memory fallback active)",
    status: redis.status === "down" ? "degraded" : "ok",
    data: { service: "redis", connected: redis.status === "up", ...redis },
  });
});

export default router;
