/**
 * @file src/app.ts
 * @description Express application (no network listener — see index.ts). Importable by tests.
 */

import "./config/env"; // loads + validates environment first
import express, { Request, Response, NextFunction } from "express";
import cors, { CorsOptions } from "cors";
import helmet from "helmet";
import morgan from "morgan";
import compression from "compression";
import { env } from "./config/env";

// Route modules
import authRoutes from "./modules/auth/auth.routes";
import teacherRoutes from "./modules/teacher/teacher.routes";
import studentRoutes from "./modules/student/student.routes";
import parentRoutes from "./modules/parent/parent.routes";
import principalRoutes from "./modules/principal/principal.routes";
import schoolAdminRoutes from "./modules/school-admin/school-admin.routes";
import superAdminRoutes from "./modules/super-admin/super-admin.routes";
import feeRoutes from "./modules/fee/fee.routes";
import resultRoutes from "./modules/result/result.routes";
import reportRoutes from "./modules/report/report.routes";
import communicationRoutes from "./modules/communication/communication.routes";
import advertisementRoutes from "./modules/advertisement/advertisement.routes";
import uploadRoutes from "./modules/upload/upload.routes";
import qaRoutes from "./modules/qa/qa.routes";
import examRoutes from "./modules/exam/exam.routes";
import healthRoutes from "./modules/health/health.routes";
import exportRoutes from "./modules/export/export.routes";
import homeworkRoutes from "./modules/homework/homework.routes";
import timetableRoutes from "./modules/timetable/timetable.routes";
import attendanceRoutes from "./modules/attendance/attendance.routes";
import markRoutes from "./modules/mark/mark.routes";
import importRoutes from "./modules/import/import.routes";
import notificationRoutes from "./modules/notification/notification.routes";
import userRoutes from "./modules/user/user.routes";
import metricsRoutes from "./modules/metrics/metrics.routes";
import { metricsMiddleware } from "./modules/metrics/metrics.middleware";
import { getPreferences, updatePreferences } from "./modules/user/user.preferences.controller";

// Middleware
import { globalErrorHandler, notFoundHandler } from "./middleware/errorHandler";
import { generalLimiter, authLimiter, uploadLimiter, writeLimiter } from "./middleware/rateLimiter";
import { authMiddleware, authorize } from "./middleware/auth";
import { tenantGuard } from "./middleware/tenantGuard";
import { sanitizeBody } from "./middleware/sanitize";
import { enforceHTTPS } from "./middleware/httpsEnforcement";
import { auditTrail } from "./middleware/auditLog";
import { uploadRoot } from "./utils/upload";

export const API_V1 = "/api/v1";

/** Origins allowed by CORS: WEB_URL + CORS_ORIGINS (comma separated). "*" allows any. */
export function allowedOrigins(): string[] {
  return [env.WEB_URL, ...(env.CORS_ORIGINS ?? "").split(",")].map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
}

export function corsOptions(): CorsOptions {
  const origins = allowedOrigins();
  const any = origins.includes("*");
  return {
    origin(origin, callback) {
      // Mobile apps, curl and same-origin requests send no Origin header.
      if (!origin || any || origins.includes(origin.replace(/\/$/, ""))) return callback(null, true);
      if (env.NODE_ENV !== "production" && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return callback(null, true);
      callback(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-tenant-id", "x-requested-with", "accept-language"],
    exposedHeaders: ["Content-Disposition", "RateLimit-Limit", "RateLimit-Remaining", "RateLimit-Reset"],
    maxAge: 600,
  };
}

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  if (env.TRUST_PROXY || env.NODE_ENV === "production") app.set("trust proxy", 1);

  // ── Security headers, CORS, HTTPS ──
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'none'"],
          imgSrc: ["'self'", "data:", "https:"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: "cross-origin" },
      referrerPolicy: { policy: "no-referrer" },
      frameguard: { action: "deny" },
    })
  );
  app.use(cors(corsOptions()));
  app.use(enforceHTTPS);

  if (env.NODE_ENV !== "test") app.use(morgan(env.NODE_ENV === "production" ? "combined" : "dev"));
  app.use(compression());
  app.use(metricsMiddleware);

  // ── Body parsing (bounded) + sanitisation ──
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: true, limit: "1mb" }));
  app.use(sanitizeBody);

  // ── Rate limit everything ──
  app.use(generalLimiter);

  // ── Public: liveness, root, locally stored uploads ──
  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok", service: "acadivo-api", timestamp: new Date().toISOString() });
  });
  app.get("/", (_req, res) => {
    res.json({ success: true, message: "Acadivo API", data: { version: process.env.npm_package_version || "0.1.0", docs: `${API_V1}/health` } });
  });
  app.use(
    "/uploads",
    express.static(uploadRoot(), {
      index: false,
      dotfiles: "deny",
      maxAge: "7d",
      setHeaders: (res, filePath) => {
        res.setHeader("X-Content-Type-Options", "nosniff");
        // Only images render inline; documents always download.
        if (!/\.(jpe?g|png|gif|webp)$/i.test(filePath)) res.setHeader("Content-Disposition", "attachment");
      },
    })
  );

  // ── Audit trail for successful state-changing requests ──
  app.use(API_V1, auditTrail());

  // ── API routes. Role guards here are defense in depth; module routers check again. ──
  const secured = [authMiddleware, tenantGuard()];

  app.use(`${API_V1}/health`, healthRoutes);
  app.use(`${API_V1}/auth`, authLimiter, authRoutes);

  app.use(`${API_V1}/super-admin`, ...secured, authorize("SUPER_ADMIN"), writeLimiter, superAdminRoutes);
  app.use(`${API_V1}/principal`, ...secured, authorize("PRINCIPAL"), principalRoutes);
  app.use(`${API_V1}/school-admin`, ...secured, authorize("ADMIN", "PRINCIPAL"), writeLimiter, schoolAdminRoutes);
  app.use(`${API_V1}/teacher`, ...secured, authorize("TEACHER"), teacherRoutes);
  app.use(`${API_V1}/student`, ...secured, authorize("STUDENT"), studentRoutes);
  app.use(`${API_V1}/parent`, ...secured, authorize("PARENT"), parentRoutes);

  app.use(`${API_V1}/fee`, ...secured, feeRoutes);
  app.use(`${API_V1}/result`, ...secured, resultRoutes);
  app.use(`${API_V1}/report`, ...secured, reportRoutes);
  app.use(`${API_V1}/communication`, ...secured, communicationRoutes);
  app.use(`${API_V1}/advertisement`, ...secured, advertisementRoutes);
  app.use(`${API_V1}/upload`, ...secured, uploadLimiter, uploadRoutes);
  app.use(`${API_V1}/qa`, ...secured, qaRoutes);
  app.use(`${API_V1}/exams`, ...secured, examRoutes);
  app.use(`${API_V1}/homework`, ...secured, homeworkRoutes);
  app.use(`${API_V1}/timetable`, ...secured, timetableRoutes);
  app.use(`${API_V1}/attendance`, ...secured, attendanceRoutes);
  app.use(`${API_V1}/marks`, ...secured, markRoutes);
  app.use(`${API_V1}/export`, ...secured, authorize("ADMIN", "PRINCIPAL", "SUPER_ADMIN"), exportRoutes);
  app.use(`${API_V1}/import`, ...secured, authorize("ADMIN", "PRINCIPAL", "SUPER_ADMIN"), writeLimiter, importRoutes);

  app.use(`${API_V1}/notifications`, authMiddleware, notificationRoutes);
  app.use(`${API_V1}/users`, authMiddleware, userRoutes);

  // Legacy preference endpoints (older clients)
  app.get(`${API_V1}/user/preferences`, authMiddleware, getPreferences);
  app.put(`${API_V1}/user/preferences`, authMiddleware, updatePreferences);

  // Prometheus metrics: open outside production, bearer METRICS_TOKEN in production.
  app.use(
    `${API_V1}`,
    (req: Request, res: Response, next: NextFunction) => {
      if (!req.path.startsWith("/metrics")) return next("route");
      if (env.NODE_ENV !== "production") return next();
      const token = process.env.METRICS_TOKEN;
      if (token && req.headers.authorization === `Bearer ${token}`) return next();
      return notFoundHandler(req, res);
    },
    metricsRoutes
  );

  // ── 404 + errors ──
  app.use(notFoundHandler);
  app.use(globalErrorHandler);

  return app;
}

export const app = createApp();
export default app;
