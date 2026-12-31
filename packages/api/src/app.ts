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
import { trustProxySetting } from "./config/productionChecks";

// Route modules
import authRoutes from "./modules/auth/auth.routes";
import teacherRoutes from "./modules/teacher/teacher.routes";
import studentRoutes from "./modules/student/student.routes";
import parentRoutes from "./modules/parent/parent.routes";
import principalRoutes from "./modules/principal/principal.routes";
import schoolAdminRoutes from "./modules/school-admin/school-admin.routes";
import superAdminRoutes from "./modules/super-admin/super-admin.routes";
import feeRoutes from "./modules/fee/fee.routes";
import cashRoutes from "./modules/cash/cash.routes";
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
import billingRoutes from "./modules/billing/billing.routes";
import aiRoutes from "./modules/ai/ai.routes";
import liveClassRoutes from "./modules/live-class/live-class.routes";
import ptmRoutes from "./modules/ptm/ptm.routes";
import libraryRoutes from "./modules/library/library.routes";
import canteenRoutes from "./modules/canteen/canteen.routes";
import transportRoutes from "./modules/transport/transport.routes";
import alumniRoutes from "./modules/alumni/alumni.routes";
import { metricsMiddleware } from "./modules/metrics/metrics.middleware";
import { getPreferences, updatePreferences } from "./modules/user/user.preferences.controller";

// Middleware
import { globalErrorHandler, notFoundHandler } from "./middleware/errorHandler";
import { generalLimiter, uploadLimiter, writeLimiter } from "./middleware/rateLimiter";
import { authMiddleware, authorize } from "./middleware/auth";
import { tenantGuard } from "./middleware/tenantGuard";
import { sanitizeBody } from "./middleware/sanitize";
import { enforceHTTPS } from "./middleware/httpsEnforcement";
import { auditTrail } from "./middleware/auditLog";
import { superAdminTenantDataGuard } from "./middleware/superAdminPermissions";
import { serveUpload, signFileUrlsInResponses, stripFileSignatures } from "./modules/upload/file.routes";
import { localizeErrorResponses } from "./middleware/localizeErrors";
import { explicitOrigins, isAllowedOrigin } from "./modules/auth/auth.cookies";
import { mountApiDocs } from "./docs/apiDocs";
import { requestContextMiddleware } from "./lib/requestContext";

export const API_V1 = "/api/v1";

/**
 * Origins allowed by CORS: WEB_URL + CORS_ORIGINS (comma separated), plus localhost outside
 * production. Always an explicit list: the API answers with credentials (the httpOnly refresh
 * cookie), and "any origin + credentials" would let every website act with a visitor's session —
 * so a "*" entry is ignored (production refuses to boot with one).
 */
export function allowedOrigins(): string[] {
  return explicitOrigins();
}

export function corsOptions(): CorsOptions {
  return {
    origin(origin, callback) {
      // Mobile apps, curl and same-origin requests send no Origin header.
      if (!origin || isAllowedOrigin(origin)) return callback(null, true);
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
  // Real client IPs behind nginx / a load balancer (rate limits, audit logs). See TRUST_PROXY.
  const trustProxy = trustProxySetting(env.TRUST_PROXY, env.NODE_ENV);
  if (trustProxy !== false) app.set("trust proxy", trustProxy);

  // Per-request context (tenant guard in lib/prisma, audit helpers).
  app.use(requestContextMiddleware);
  // Error messages in the caller's language (Accept-Language / saved language); codes unchanged.
  app.use(localizeErrorResponses);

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
  // Private files: sign file links on the way out, store them unsigned on the way in.
  app.use(signFileUrlsInResponses);
  app.use(stripFileSignatures);

  // ── Rate limit everything ──
  app.use(generalLimiter);

  // ── Public: liveness, root; uploaded files ──
  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok", service: "acadivo-api", timestamp: new Date().toISOString() });
  });
  app.get("/", (_req, res) => {
    res.json({ success: true, message: "Acadivo API", data: { version: process.env.npm_package_version || "0.1.0", docs: `${API_V1}/health` } });
  });
  // Uploaded files: private by default (signed link or bearer token), `public/` assets open.
  app.use("/uploads", serveUpload);

  // ── Audit trail for successful state-changing requests ──
  app.use(API_V1, auditTrail());

  // ── API routes. Role guards here are defense in depth; module routers check again. ──
  const secured = [authMiddleware, tenantGuard()];
  // School data: a sub super admin needs USERS_DATA_VIEW (read) / SCHOOLS_MANAGE (write) to touch it.
  const schoolData = [...secured, superAdminTenantDataGuard];
  // DRIVER (van driver) and ALUMNI are narrow roles: transport / alumni + their own account only.
  const CORE_ROLES = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT"];

  app.use(`${API_V1}/health`, healthRoutes);
  app.use(`${API_V1}/auth`, authRoutes); // strict limits on credential routes only (see auth.routes)

  app.use(`${API_V1}/super-admin`, ...secured, authorize("SUPER_ADMIN"), writeLimiter, superAdminRoutes);
  app.use(`${API_V1}/principal`, ...secured, authorize("PRINCIPAL"), principalRoutes);
  app.use(`${API_V1}/school-admin`, ...secured, authorize("ADMIN", "PRINCIPAL"), writeLimiter, schoolAdminRoutes);
  app.use(`${API_V1}/teacher`, ...secured, authorize("TEACHER"), teacherRoutes);
  app.use(`${API_V1}/student`, ...secured, authorize("STUDENT"), studentRoutes);
  app.use(`${API_V1}/parent`, ...secured, authorize("PARENT"), parentRoutes);

  app.use(`${API_V1}/fee`, ...schoolData, feeRoutes);
  // Cash office: the caller's own tenant only (a super admin's ?tenantId= is not used there).
  app.use(`${API_V1}/cash`, ...secured, authorize("CASHIER", "SUPER_CASHIER", "PRINCIPAL", "ADMIN", "SUPER_ADMIN"), cashRoutes);
  app.use(`${API_V1}/result`, ...schoolData, resultRoutes);
  app.use(`${API_V1}/report`, ...schoolData, reportRoutes);
  app.use(`${API_V1}/communication`, ...schoolData, communicationRoutes);
  app.use(`${API_V1}/advertisement`, ...secured, advertisementRoutes);
  app.use(`${API_V1}/upload`, ...secured, authorize(...CORE_ROLES), uploadLimiter, uploadRoutes);
  app.use(`${API_V1}/qa`, ...schoolData, qaRoutes);
  app.use(`${API_V1}/exams`, ...schoolData, examRoutes);
  app.use(`${API_V1}/homework`, ...schoolData, homeworkRoutes);
  app.use(`${API_V1}/timetable`, ...schoolData, timetableRoutes);
  app.use(`${API_V1}/attendance`, ...schoolData, attendanceRoutes);
  app.use(`${API_V1}/marks`, ...schoolData, markRoutes);
  app.use(`${API_V1}/export`, ...schoolData, authorize("ADMIN", "PRINCIPAL", "SUPER_ADMIN"), exportRoutes);
  app.use(`${API_V1}/import`, ...schoolData, authorize("ADMIN", "PRINCIPAL", "SUPER_ADMIN"), writeLimiter, importRoutes);

  app.use(`${API_V1}/live-classes`, ...schoolData, liveClassRoutes); // Phase 2: online classes (premium ONLINE_CLASSES)
  app.use(`${API_V1}/ptm`, ...schoolData, ptmRoutes); // Phase 2: parent-teacher meetings

  app.use(`${API_V1}/library`, ...schoolData, libraryRoutes); // Phase 2: library (P2-B)
  app.use(`${API_V1}/canteen`, ...schoolData, canteenRoutes); // Phase 2: canteen / lunch orders (P2-B)
  app.use(`${API_V1}/transport`, ...schoolData, transportRoutes); // Phase 2: school van GPS tracking (P2-C)
  app.use(`${API_V1}/alumni`, ...schoolData, alumniRoutes); // Phase 2: alumni network (P2-C)
  app.use(`${API_V1}/billing`, ...secured, authorize(...CORE_ROLES), billingRoutes); // wave 4: plans, entitlements, checkout (AI-CORE)
  app.use(`${API_V1}/ai`, ...secured, aiRoutes); // wave 4: teacher AI draft, student AI verify (AI-CORE)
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

  // ── Swagger UI at /api/docs (not in production unless API_DOCS_ENABLED=true) ──
  mountApiDocs(app);

  // ── 404 + errors ──
  app.use(notFoundHandler);
  app.use(globalErrorHandler);

  return app;
}

export const app = createApp();
export default app;
