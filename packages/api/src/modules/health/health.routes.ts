/**
 * @file src/modules/health/health.routes.ts
 * @description Health endpoints (public, mounted at /api/v1/health).
 *   GET /        readiness: 200 with database + redis status (503 when the database is down)
 *   GET /live    liveness: process is up (no dependency checks)
 *   GET /db      database only
 *   GET /redis   redis only
 *   GET /deep    (or /?deep=true) everything: database + pending/failed migrations, redis, file
 *                storage (uploads + reports), configured providers, memory. 503 when a required
 *                part is down. In production it needs `Authorization: Bearer <HEALTH_TOKEN>`
 *                (or METRICS_TOKEN) because it describes the deployment.
 * Load balancers / container health checks should use the shallow /live (or /) endpoints.
 * Redis is optional: "disabled" (not configured) or "down" (unreachable → in-memory fallback)
 * never makes the API unhealthy.
 */

import { Router, Request, Response } from "express";
import { prisma } from "../../lib/prisma";
import { redisHealth } from "../../config/redis";
import { env } from "../../config/env";
import { getStorage, storageDriver } from "../../services/storage";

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

/** Migrations applied by `prisma migrate deploy`: failed or unfinished ones make the API unhealthy. */
async function migrationHealth(): Promise<{ status: "up" | "down" | "unknown"; applied?: number; failed?: string[] }> {
  try {
    const rows = await prisma.$queryRaw<Array<{ migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }>>`
      SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations"`;
    const failed = rows.filter((r) => !r.finished_at && !r.rolled_back_at).map((r) => r.migration_name);
    return { status: failed.length ? "down" : "up", applied: rows.filter((r) => r.finished_at).length, ...(failed.length ? { failed } : {}) };
  } catch {
    return { status: "unknown" }; // schema managed with `prisma db push` (development / tests)
  }
}

function deepAllowed(req: Request): boolean {
  if (env.NODE_ENV !== "production") return true;
  const token = process.env.HEALTH_TOKEN || process.env.METRICS_TOKEN;
  return !!token && req.headers.authorization === `Bearer ${token}`;
}

async function deepHealth(req: Request, res: Response) {
  if (!deepAllowed(req)) {
    res.status(401).json({ success: false, message: "Deep health check needs the health token", error: { code: "HEALTH_AUTH_REQUIRED" } });
    return;
  }
  const [database, migrations, redis, uploads, reports] = await Promise.all([
    databaseHealth(),
    migrationHealth(),
    redisHealth(),
    getStorage("uploads").check(),
    getStorage("reports").check(),
  ]);
  const storage = { driver: storageDriver(), uploads: uploads.ok ? "up" : "down", reports: reports.ok ? "up" : "down", ...(uploads.detail || reports.detail ? { detail: uploads.detail ?? reports.detail } : {}) };
  const healthy = database.status === "up" && migrations.status !== "down" && uploads.ok && reports.ok;
  const status = !healthy ? "error" : redis.status === "down" ? "degraded" : "ok";
  const mem = process.memoryUsage();
  res.status(healthy ? 200 : 503).json({
    success: healthy,
    message: healthy ? "Service is healthy" : "Service is unhealthy",
    status,
    data: {
      status,
      service: "acadivo-api",
      version: VERSION,
      environment: env.NODE_ENV,
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      checks: { database, migrations, redis, storage },
      providers: {
        sms: env.SMS_PROVIDER,
        email: env.EMAIL_PROVIDER,
        push: env.PUSH_PROVIDER === "auto" ? (env.FIREBASE_PROJECT_ID ? "fcm" : "mock") : env.PUSH_PROVIDER,
        storage: storageDriver(),
      },
      jobs: { cron: env.NODE_ENV !== "test" && env.CRON_ENABLED, timezone: env.SCHOOL_TIMEZONE },
      memory: { rssMb: Math.round(mem.rss / 1048576), heapUsedMb: Math.round(mem.heapUsed / 1048576) },
    },
  });
}

router.get("/deep", deepHealth);

router.get("/", async (req: Request, res: Response) => {
  if (req.query.deep === "true" || req.query.deep === "1") return deepHealth(req, res);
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
