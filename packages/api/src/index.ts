/**
 * @file src/index.ts
 * @description API entry point: HTTP server + realtime (Socket.io) + cron jobs.
 * The Express app itself lives in ./app.ts so tests can import it without opening a port;
 * the server only listens when this file is run directly (npm run dev / npm start).
 */

import { createServer } from "http";
import { env } from "./config/env";
import { app } from "./app";
import { prisma } from "./lib/prisma";
import { closeRedis, redisHealth } from "./config/redis";
import { logger } from "./utils/logger";
import * as realtime from "./realtime";
import { startCronJobs, stopCronJobs } from "./jobs/cron.jobs";

const httpServer = createServer(app);

// Realtime (Socket.io embedded in the API; see src/realtime) is attached in start(), so importing
// this module (tests, scripts) opens no sockets or Redis connections.
let io: ReturnType<typeof realtime.initRealtime> | null = null;

let shuttingDown = false;

async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received — shutting down gracefully`);
  const force = setTimeout(() => {
    logger.error("Shutdown timed out — forcing exit");
    process.exit(1);
  }, 10000);
  force.unref();

  stopCronJobs();
  try {
    const closeRealtime = (realtime as { closeRealtime?: () => Promise<void> }).closeRealtime;
    if (closeRealtime) await closeRealtime();
    else if (io) await new Promise<void>((resolve) => io!.close(() => resolve()));
  } catch (err: any) {
    logger.warn(`Realtime close failed: ${err.message}`);
  }
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  await Promise.allSettled([prisma.$disconnect(), closeRedis()]);
  logger.info("Shutdown complete");
  process.exit(exitCode);
}

export async function start(): Promise<void> {
  // Fail fast with a clear message when the database is unreachable.
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch (err: any) {
    logger.error(`Cannot reach the database (DATABASE_URL): ${err.message}`);
    process.exit(1);
  }

  io = realtime.initRealtime(httpServer);
  await new Promise<void>((resolve) => httpServer.listen(env.PORT, resolve));
  const redis = await redisHealth();
  logger.info(`Acadivo API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  logger.info(`Database: up | Redis: ${redis.status}${redis.status === "up" ? "" : " (in-memory fallback)"}`);
  startCronJobs();
}

if (require.main === module) {
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("unhandledRejection", (reason) => {
    logger.error(`Unhandled promise rejection: ${reason instanceof Error ? reason.stack : String(reason)}`);
  });
  process.on("uncaughtException", (err) => {
    logger.error(`Uncaught exception: ${err.stack}`);
    void shutdown("uncaughtException", 1);
  });
  void start();
}

export const getIO = () => io;
export { app, httpServer };
export default app;
