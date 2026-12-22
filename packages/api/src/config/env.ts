/**
 * @file src/config/env.ts
 * @description Type-safe environment configuration loader using Zod validation.
 * Ensures all required environment variables are present and correctly typed at boot time.
 */

import path from "path";
import dotenv from "dotenv";
import { z } from "zod";

// Load env files before validation: packages/api/.env first, then the repo-root .env (never overrides).
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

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
  RATE_LIMIT_AUTH_MAX: z.coerce.number().default(30),
  RATE_LIMIT_WRITE_MAX: z.coerce.number().default(300),
  RATE_LIMIT_UPLOAD_MAX: z.coerce.number().default(60),
  TRUST_PROXY: bool(false),

  // Background jobs
  CRON_ENABLED: bool(true),
  CRON_TIMEZONE: z.string().default("Asia/Karachi"),
  /** Directory for daily pg_dump backups. Backups are skipped when unset. */
  BACKUP_DIR: z.string().optional(),
  BACKUP_RETENTION_DAYS: z.coerce.number().default(14),

  // Uploads (local disk fallback when Cloudinary is not configured)
  UPLOAD_DIR: z.string().default("uploads"),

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

export const env = parsed.data;
export const isProd = env.NODE_ENV === "production";
export const isTest = env.NODE_ENV === "test";
export type Env = z.infer<typeof envSchema>;
