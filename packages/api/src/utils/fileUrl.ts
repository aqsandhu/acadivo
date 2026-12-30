/**
 * @file src/utils/fileUrl.ts
 * @description Private uploads: short-lived signed URLs.
 *
 * Uploaded files are PRIVATE by default. The database keeps the canonical, unsigned URL
 *     <API_URL>/uploads/<key>                      (key = acadivo/<tenantId>/<kind>/<random>.<ext>)
 * which by itself opens nothing. Whenever the API sends such a URL to a client (any JSON response,
 * any realtime event) it is rewritten to
 *     <API_URL>/uploads/<key>?exp=<unix seconds>&sig=<HMAC-SHA256(key, exp)>
 * valid for FILE_URL_TTL_SECONDS (default 15 minutes). The file route (`modules/upload/file.routes`)
 * serves a private key only with a valid, unexpired signature (or to a signed-in user of the
 * owning school). When a client sends a signed URL back (e.g. as a homework attachment) the
 * signature is stripped again before it is stored.
 *
 * Only keys under `public/` (school logos, ad banners — opt-in at upload) are served without a
 * signature.
 */

import crypto from "crypto";
import { env } from "../config/env";

export const PUBLIC_KEY_PREFIX = "public/";
/** Signed URLs are aligned to this grid so the same URL is handed out for a few minutes (browser cache). */
const EXP_GRID_SECONDS = 300;
/** Second path segment of keys that belong to the platform, not to one school. */
const SHARED_OWNERS = new Set(["platform", "shared", "general", "generated"]);

export function fileUrlTtlSeconds(): number {
  const n = Number(process.env.FILE_URL_TTL_SECONDS);
  return Number.isFinite(n) && n >= 30 && n <= 24 * 3600 ? Math.floor(n) : 900;
}

let cachedSecret: Buffer | null = null;
function secret(): Buffer {
  if (!cachedSecret) {
    const explicit = process.env.FILE_URL_SECRET;
    cachedSecret = crypto
      .createHmac("sha256", explicit && explicit.length >= 32 ? explicit : env.JWT_ACCESS_SECRET)
      .update("acadivo-file-url-v1")
      .digest();
  }
  return cachedSecret;
}

/** Tests: forget the derived key after changing the environment. */
export function __resetFileUrlSecret(): void {
  cachedSecret = null;
}

export function uploadsBaseUrl(): string {
  return `${env.API_URL.replace(/\/$/, "")}/uploads/`;
}

/**
 * Former public addresses of this API (FILE_URL_LEGACY_ORIGINS, comma separated origins), e.g. the
 * host's own URL after a custom domain was added. File URLs stored under them are still recognised
 * and are handed out under the current API_URL (signed as usual), so moving to a new domain needs
 * no data migration.
 */
let legacyRaw: string | undefined;
let legacyBases: string[] = [];
function legacyUploadBases(): string[] {
  const raw = process.env.FILE_URL_LEGACY_ORIGINS ?? "";
  if (raw !== legacyRaw) {
    legacyRaw = raw;
    const current = uploadsBaseUrl();
    legacyBases = [];
    for (const item of raw.split(",")) {
      try {
        const u = new URL(item.trim());
        if (u.protocol !== "https:" && u.protocol !== "http:") continue;
        const base = `${u.origin}/uploads/`;
        if (base !== current && !legacyBases.includes(base)) legacyBases.push(base);
      } catch {
        /* not a URL: ignored */
      }
    }
  }
  return legacyBases;
}

/** The base (current or former) that `value` starts with, or null. */
function fileUrlBaseOf(value: string): string | null {
  const current = uploadsBaseUrl();
  if (value.startsWith(current)) return current;
  return legacyUploadBases().find((b) => value.startsWith(b)) ?? null;
}

/** Cheap pre-check: can this text hold one of our file URLs? */
export function mentionsFileUrl(text: string): boolean {
  return text.includes(uploadsBaseUrl()) || legacyUploadBases().some((b) => text.includes(b));
}

export function isPublicKey(key: string): boolean {
  return key.startsWith(PUBLIC_KEY_PREFIX);
}

export function signFileKey(key: string, exp: number): string {
  return crypto.createHmac("sha256", secret()).update(`${key}\n${exp}`).digest("base64url");
}

export function verifyFileSignature(key: string, exp: unknown, sig: unknown, nowMs = Date.now()): "ok" | "expired" | "invalid" {
  if (typeof exp !== "string" || typeof sig !== "string" || !/^\d{9,11}$/.test(exp) || sig.length > 64) return "invalid";
  const expected = Buffer.from(signFileKey(key, Number(exp)));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return "invalid";
  return Number(exp) * 1000 < nowMs ? "expired" : "ok";
}

function encodeKey(key: string): string {
  return key.split("/").map(encodeURIComponent).join("/");
}

/** Canonical (unsigned) URL of a stored key on this API. */
export function canonicalFileUrl(key: string): string {
  return `${uploadsBaseUrl()}${encodeKey(key)}`;
}

/** Signed URL for a private key. */
export function signedFileUrl(key: string, nowMs = Date.now()): string {
  const exp = Math.ceil((Math.floor(nowMs / 1000) + fileUrlTtlSeconds()) / EXP_GRID_SECONDS) * EXP_GRID_SECONDS;
  return `${canonicalFileUrl(key)}?exp=${exp}&sig=${signFileKey(key, exp)}`;
}

/** The storage key if `value` is a URL of a file stored by this API (signed or not), else null. */
export function keyFromFileUrl(value: string): string | null {
  const base = fileUrlBaseOf(value);
  if (base === null) return null;
  const rest = value.slice(base.length).split(/[?#]/)[0];
  if (!rest) return null;
  try {
    return rest.split("/").map(decodeURIComponent).join("/");
  } catch {
    return null;
  }
}

/** Remove `exp` / `sig` from one of our file URLs (what gets stored). Other values pass through. */
export function stripFileSignature(value: string): string {
  const key = keyFromFileUrl(value);
  return key === null ? value : canonicalFileUrl(key);
}

/** Who a response is for. `"internal"` = recipients were already chosen by the server (realtime). */
export type FileViewer = { tenantId?: string | null; role?: string | null } | "internal" | null | undefined;

let platformTenantId: string | null | undefined;
/** Lets the signer treat the platform (SYSTEM) school's files as shared content. Set at boot / lazily. */
export function setPlatformTenantId(id: string | null): void {
  platformTenantId = id;
}
export function knownPlatformTenantId(): string | null | undefined {
  return platformTenantId;
}

/** Tenant-level rule: may this viewer be handed a link to this key? */
export function viewerMayOpen(key: string, viewer: FileViewer): boolean {
  if (isPublicKey(key)) return true;
  if (!viewer) return false;
  if (viewer === "internal" || viewer.role === "SUPER_ADMIN") return true;
  const parts = key.split("/");
  if (parts[0] !== "acadivo" || parts.length < 3) return true; // legacy un-namespaced files
  const owner = parts[1];
  if (SHARED_OWNERS.has(owner)) return true;
  if (platformTenantId && owner === platformTenantId) return true;
  return !!viewer.tenantId && owner === viewer.tenantId;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
let valueRe: RegExp | null = null;
let valueReBase = "";
function fileValueRegex(): RegExp {
  const bases = [uploadsBaseUrl(), ...legacyUploadBases()];
  const cacheKey = bases.join("|");
  if (!valueRe || valueReBase !== cacheKey) {
    valueReBase = cacheKey;
    // A whole JSON string value that is one of our file URLs (never a URL inside longer text).
    valueRe = new RegExp(`"(?:${bases.map(escapeRe).join("|")})[^"\\\\\\s]+"`, "g");
  }
  return valueRe;
}

/**
 * Rewrite every private file URL inside a JSON document to a signed one (when the viewer may open
 * it). Works on the serialised text so it is independent of the shape of the payload.
 */
export function signFileUrlsInJson(json: string, viewer: FileViewer, nowMs = Date.now()): string {
  if (!mentionsFileUrl(json)) return json;
  const current = uploadsBaseUrl();
  return json.replace(fileValueRegex(), (quoted) => {
    const key = keyFromFileUrl(quoted.slice(1, -1));
    if (key === null) return quoted;
    // Public assets need no signature; one stored under a former address moves to the current one.
    if (isPublicKey(key)) return quoted.startsWith(current, 1) ? quoted : `"${canonicalFileUrl(key)}"`;
    if (!viewerMayOpen(key, viewer)) return `"${canonicalFileUrl(key)}"`;
    return `"${signedFileUrl(key, nowMs)}"`;
  });
}

/** Same for an in-memory payload (realtime events, push data). Returns the payload untouched when it holds no file URL. */
export function signFileUrls<T>(payload: T, viewer: FileViewer, nowMs = Date.now()): T {
  if (payload === null || payload === undefined) return payload;
  if (typeof payload === "string") {
    const key = keyFromFileUrl(payload);
    if (key === null) return payload;
    if (isPublicKey(key)) return (payload.startsWith(uploadsBaseUrl()) ? payload : canonicalFileUrl(key)) as unknown as T;
    if (!viewerMayOpen(key, viewer)) return payload;
    return signedFileUrl(key, nowMs) as unknown as T;
  }
  if (typeof payload !== "object") return payload;
  let json: string;
  try {
    json = JSON.stringify(payload);
  } catch {
    return payload;
  }
  if (!json || !mentionsFileUrl(json)) return payload;
  return JSON.parse(signFileUrlsInJson(json, viewer, nowMs)) as T;
}

/** Strip signatures from every file URL in a parsed request body (in place). */
export function stripFileSignaturesDeep(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return value.includes("/uploads/") ? stripFileSignature(value) : value;
  if (!value || typeof value !== "object" || depth > 12) return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = stripFileSignaturesDeep(value[i], depth + 1);
    return value;
  }
  const o = value as Record<string, unknown>;
  for (const k of Object.keys(o)) o[k] = stripFileSignaturesDeep(o[k], depth + 1);
  return value;
}
