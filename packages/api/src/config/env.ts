/**
 * @file src/config/env.ts
 * @description Type-safe environment configuration loader using Zod validation.
 * Ensures all required environment variables are present and correctly typed at boot time.
 */

import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import { z } from "zod";
import { configProblems } from "./productionChecks";

// Load env files before validation: packages/api/.env first, then the repo-root .env (never overrides).
// This file runs from src/config (ts-node), dist/config (server build) or dist/src/config (compiled
// scripts, tsconfig.scripts.json): find the API package folder (the one holding prisma/schema.prisma).
const apiDir =
  [path.resolve(__dirname, "../.."), path.resolve(__dirname, "../../..")].find((d) => fs.existsSync(path.join(d, "prisma", "schema.prisma"))) ??
  path.resolve(__dirname, "../..");
dotenv.config({ path: path.join(apiDir, ".env") });
dotenv.config({ path: path.resolve(apiDir, "../../.env") });

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optionalUrl = z.preprocess(emptyToUndefined, z.string().url().optional());
const bool = (def: boolean) =>
  z.preprocess((v) => (v === undefined || v === "" ? def : ["1", "true", "yes", "on"].includes(String(v).toLowerCase())), z.boolean());

// ────────────────────────────────────────────────
// Environment Variable Schema
// ────────────────────────────────────────────────

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(5000),

  // Database
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

  // Redis
  REDIS_URL: z.string().optional(),
  REDIS_HOST: z.string().default("localhost"),
  REDIS_PORT: z.coerce.number().default(6379),
  REDIS_PASSWORD: z.string().optional(),

  // JWT
  JWT_ACCESS_SECRET: z.string().min(1, "JWT_ACCESS_SECRET is required"),
  JWT_REFRESH_SECRET: z.string().min(1, "JWT_REFRESH_SECRET is required"),
  JWT_RESET_SECRET: z.string().min(1, "JWT_RESET_SECRET is required"),
  JWT_ACCESS_EXPIRY: z.string().default("15m"),
  JWT_REFRESH_EXPIRY: z.string().default("7d"),
  JWT_RESET_EXPIRY: z.string().default("1h"),

  // Email / SMTP
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SENDGRID_API_KEY: z.string().optional(),
  FROM_EMAIL: z.string().email().default("noreply@acadivo.com"),
  FROM_NAME: z.string().default("Acadivo"),

  // SMS / Twilio
  TWILIO_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_PHONE_NUMBER: z.string().optional(),

  // Pakistani SMS Gateway
  PAK_SMS_PROVIDER: z.enum(["jazz", "zong", "telenor", "twilio"]).default("twilio"),
  /** Which SMS provider notify()/sendSMS use. "mock" logs to console (default). */
  SMS_PROVIDER: z.enum(["mock", "twilio", "jazz", "zong", "telenor"]).default("mock"),
  /** "mock" logs to console (default); smtp/sendgrid need their credentials. */
  EMAIL_PROVIDER: z.enum(["mock", "smtp", "sendgrid"]).default("mock"),
  /** "auto" = FCM when FIREBASE_* vars exist, otherwise mock. */
  PUSH_PROVIDER: z.enum(["auto", "fcm", "mock"]).default("auto"),
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  JAZZ_API_KEY: z.string().optional(),
  JAZZ_API_SECRET: z.string().optional(),
  JAZZ_API_ENDPOINT: optionalUrl,
  ZONG_API_KEY: z.string().optional(),
  ZONG_API_ENDPOINT: optionalUrl,
  TELENOR_API_KEY: z.string().optional(),
  TELENOR_API_ENDPOINT: optionalUrl,

  // Cloudinary
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),

  // App URLs
  WEB_URL: z.string().url().default("http://localhost:3000"),
  API_URL: z.string().url().default("http://localhost:5000"),

  /** Comma-separated extra CORS origins (WEB_URL is always allowed). "*" allows any origin. */
  CORS_ORIGINS: z.string().optional(),

  // Security
  /** 32-byte key (64 hex chars or base64) for AES-256-GCM field encryption. Required in production. */
  ENCRYPTION_KEY: z.string().optional(),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().default(1000),
  /** Failed credential attempts (login / 2FA / reset) per account + IP per window. */
  RATE_LIMIT_AUTH_MAX: z.coerce.number().default(10),
  /** Failed credential attempts per IP across all accounts per window (carrier CGNAT: keep generous). */
  RATE_LIMIT_AUTH_IP_MAX: z.coerce.number().default(300),
  /** OTP / reset-code requests per IP across all accounts per hour. */
  RATE_LIMIT_OTP_IP_MAX: z.coerce.number().default(100),
  RATE_LIMIT_WRITE_MAX: z.coerce.number().default(300),
  RATE_LIMIT_UPLOAD_MAX: z.coerce.number().default(60),
  /**
   * Reverse proxy in front of the API: unset = 1 hop in production (nginx / load balancer), off in
   * development; "false", a hop count, or trusted addresses ("loopback, 10.0.0.0/8").
   */
  TRUST_PROXY: z.preprocess(emptyToUndefined, z.string().optional()),

  /** The schools' time zone: every "today" (dashboards, attendance, homework, fee due) uses it. */
  SCHOOL_TIMEZONE: z
    .string()
    .default("Asia/Karachi")
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, "SCHOOL_TIMEZONE must be an IANA time zone such as Asia/Karachi"),

  // Background jobs
  CRON_ENABLED: bool(true),
  /** Time zone of cron schedules; defaults to SCHOOL_TIMEZONE. */
  CRON_TIMEZONE: z.preprocess((v) => (typeof v === "string" && !v.trim() ? undefined : v), z.string().optional()), // blank in .env = not set
  /** Directory for daily pg_dump backups. Backups are skipped when unset. */
  BACKUP_DIR: z.string().optional(),
  BACKUP_RETENTION_DAYS: z.coerce.number().default(14),

  // Uploads (local disk fallback when Cloudinary is not configured)
  UPLOAD_DIR: z.string().default("uploads"),

  // Object storage for uploads and report PDFs: local disk (default) or any S3-compatible service
  // (AWS S3, DigitalOcean Spaces, Cloudflare R2, MinIO). See src/services/storage.
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  S3_BUCKET: z.preprocess(emptyToUndefined, z.string().optional()),
  S3_REGION: z.preprocess(emptyToUndefined, z.string().default("us-east-1")),
  /** e.g. https://sgp1.digitaloceanspaces.com (Spaces), empty for AWS. */
  S3_ENDPOINT: optionalUrl,
  /** Explicit keys; leave empty to use the AWS default chain (IAM role, AWS_ACCESS_KEY_ID …). */
  S3_ACCESS_KEY_ID: z.preprocess(emptyToUndefined, z.string().optional()),
  S3_SECRET_ACCESS_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  S3_FORCE_PATH_STYLE: bool(false),
  /** Public base URL (CDN / custom domain) for uploaded files. */
  S3_PUBLIC_URL: optionalUrl,
  /** Key prefix inside the bucket, e.g. "acadivo". */
  S3_PREFIX: z.preprocess(emptyToUndefined, z.string().optional()),
  /** "public-read" for Spaces / ACL-enabled buckets; leave empty when a bucket policy / CDN serves uploads. */
  S3_UPLOAD_ACL: z.preprocess(emptyToUndefined, z.enum(["private", "public-read"]).optional()),
  /**
   * How browsers get files with STORAGE_DRIVER=s3: "redirect" (presigned GET / bucket URL) or
   * "proxy" (the API streams every file: fully private bucket without ACLs, e.g. Supabase Storage).
   */
  S3_DELIVERY: z.preprocess(emptyToUndefined, z.enum(["redirect", "proxy"]).default("redirect")),

  // Logging
  LOG_LEVEL: z.enum(["error", "warn", "info", "http", "verbose", "debug", "silly"]).default("info"),
  LOG_FILE: z.string().default("logs/app.log"),
  LOG_ERROR_FILE: z.string().default("logs/error.log"),
});

// ────────────────────────────────────────────────
// Parse & Validate
// ────────────────────────────────────────────────

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("❌ Invalid environment variables:");
  parsed.error.issues.forEach((issue) => {
    console.error(`  - ${issue.path.join(".")}: ${issue.message}`);
  });
  if (process.env.NODE_ENV === "test") {
    throw new Error("Invalid environment variables: " + JSON.stringify(parsed.error.flatten().fieldErrors));
  }
  process.exit(1);
}

// Refuse to boot with unsafe settings (weak / default secrets in production, missing keys …).
const problems = configProblems(parsed.data);
if (problems.length) {
  console.error(`❌ Unsafe configuration (${parsed.data.NODE_ENV}):`);
  problems.forEach((p) => console.error(`  - ${p}`));
  if (process.env.NODE_ENV === "test") throw new Error("Unsafe configuration: " + problems.join("; "));
  process.exit(1);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === "production";
export const isTest = env.NODE_ENV === "test";
export type Env = z.infer<typeof envSchema>;
