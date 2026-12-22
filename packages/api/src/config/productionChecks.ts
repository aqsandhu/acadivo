/**
 * @file src/config/productionChecks.ts
 * @description Refuse to boot with unsafe configuration. `configProblems(env)` is pure (unit
 * tested); env.ts calls it at startup and exits when it finds a problem.
 *
 * Always:      STORAGE_DRIVER=s3 needs S3_BUCKET; TRUST_PROXY must be parseable.
 * Production:  JWT secrets strong (>= 32 chars, not placeholders, all different), ENCRYPTION_KEY
 *              set and strong, WEB_URL / API_URL / CORS origins real https URLs (no "*", no localhost).
 */

export interface CheckedEnv {
  NODE_ENV: string;
  JWT_ACCESS_SECRET: string;
  JWT_REFRESH_SECRET: string;
  JWT_RESET_SECRET: string;
  ENCRYPTION_KEY?: string;
  WEB_URL: string;
  API_URL: string;
  CORS_ORIGINS?: string;
  STORAGE_DRIVER?: string;
  S3_BUCKET?: string;
  TRUST_PROXY?: string;
}

export const MIN_SECRET_LENGTH = 32;

/** Values from .env.example / docs / tutorials that must never reach production. */
const PLACEHOLDER = /change[_-]?me|changeme|your[_-]?secret|placeholder|example|replace[_-]?me|^secret$|^password$|^(test|dev|development)[_-]/i;

function weakSecret(value: string | undefined): string | null {
  if (!value) return "is missing";
  if (value.length < MIN_SECRET_LENGTH) return `is too short (${value.length} chars, need at least ${MIN_SECRET_LENGTH})`;
  if (PLACEHOLDER.test(value)) return "is a placeholder / default value";
  if (new Set(value).size < 8) return "is not random enough";
  return null;
}

const isLocal = (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i.test(url.trim());

/** Express "trust proxy" value from TRUST_PROXY (unset → 1 hop in production, off elsewhere). */
export function trustProxySetting(raw: string | undefined, nodeEnv: string): boolean | number | string {
  const v = (raw ?? "").trim();
  if (!v) return nodeEnv === "production" ? 1 : false;
  if (/^(false|0|no|off)$/i.test(v)) return false;
  // "true" would trust every X-Forwarded-For hop (clients could fake their IP and dodge rate
  // limits), so it means one proxy (nginx / the load balancer).
  if (/^(true|yes|on)$/i.test(v)) return 1;
  if (/^\d+$/.test(v)) return Number(v);
  return v; // e.g. "loopback, uniquelocal" or a CIDR list
}

export function configProblems(env: CheckedEnv): string[] {
  const problems: string[] = [];

  if (env.STORAGE_DRIVER === "s3" && !env.S3_BUCKET) problems.push("STORAGE_DRIVER=s3 needs S3_BUCKET");
  const tp = (env.TRUST_PROXY ?? "").trim();
  if (tp && !/^(true|false|yes|no|on|off|\d+|[\w.:/\s,-]+)$/i.test(tp)) problems.push("TRUST_PROXY must be true/false, a hop count, or a list of trusted proxy addresses");

  if (env.NODE_ENV !== "production") return problems;

  const secrets: Array<[string, string]> = [
    ["JWT_ACCESS_SECRET", env.JWT_ACCESS_SECRET],
    ["JWT_REFRESH_SECRET", env.JWT_REFRESH_SECRET],
    ["JWT_RESET_SECRET", env.JWT_RESET_SECRET],
  ];
  for (const [name, value] of secrets) {
    const why = weakSecret(value);
    if (why) problems.push(`${name} ${why} — generate one with: openssl rand -base64 48`);
  }
  if (new Set(secrets.map(([, v]) => v)).size !== secrets.length) problems.push("JWT_ACCESS_SECRET, JWT_REFRESH_SECRET and JWT_RESET_SECRET must all be different");

  const key = env.ENCRYPTION_KEY;
  if (!key) problems.push("ENCRYPTION_KEY is required in production (CNIC / 2FA secrets are encrypted with it) — openssl rand -hex 32");
  else if (!/^[0-9a-fA-F]{64}$/.test(key) && weakSecret(key)) problems.push(`ENCRYPTION_KEY ${weakSecret(key)} — use 64 hex chars: openssl rand -hex 32`);
  if (key && secrets.some(([, v]) => v === key)) problems.push("ENCRYPTION_KEY must not reuse a JWT secret");

  for (const [name, url] of [["WEB_URL", env.WEB_URL], ["API_URL", env.API_URL]] as const) {
    if (isLocal(url)) problems.push(`${name} points to localhost (${url}); set the public https address`);
    else if (!/^https:\/\//i.test(url)) problems.push(`${name} must use https in production (${url})`);
  }
  const origins = (env.CORS_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean);
  if (origins.includes("*")) problems.push('CORS_ORIGINS="*" is not allowed in production (credentials are sent); list the web origins');
  for (const o of origins.filter((x) => x !== "*")) {
    if (isLocal(o) || !/^https:\/\//i.test(o)) problems.push(`CORS origin ${o} must be a public https origin in production`);
  }
  return problems;
}
