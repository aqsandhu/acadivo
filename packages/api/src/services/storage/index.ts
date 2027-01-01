/**
 * @file src/services/storage/index.ts
 * @description Object storage behind one small interface, chosen by STORAGE_DRIVER:
 *
 *   local (default)  files on disk — uploads under UPLOAD_DIR, private files (report PDFs)
 *                    under REPORT_STORAGE_DIR. No account needed.
 *   s3               any S3-compatible service (AWS S3, DigitalOcean Spaces, Cloudflare R2,
 *                    MinIO, Wasabi) through AWS SDK v3. One bucket; areas are key prefixes:
 *                    `<S3_PREFIX>uploads/…` and `<S3_PREFIX>reports/…`.
 *
 * Areas:
 *   uploads  user attachments, avatars, photos … PRIVATE by default: the URL of a key is the
 *            API's own `<API_URL>/uploads/<key>`, which only answers to a short-lived signature
 *            (utils/fileUrl) — on S3 the API then redirects to a presigned GET (60 s), or streams
 *            the object when no static keys are configured. Only keys under `public/` (school
 *            logos, ad banners) are world-readable: S3 objects get the public ACL / CDN URL.
 *            With S3_DELIVERY=proxy nothing is ever fetched from the bucket by a browser: the API
 *            streams every file itself, `public/` keys included (their URL is then
 *            `<API_URL>/uploads/public/…`). That is the mode for a fully PRIVATE bucket without
 *            public ACLs — e.g. Supabase Storage — and it keeps the website's CSP to 'self'.
 *   reports  generated progress-report PDFs (private, only ever read by the API, which checks
 *            ownership before streaming a file).
 */

import fs from "fs/promises";
import { constants as fsConstants } from "fs";
import path from "path";
import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";
import { env } from "../../config/env";
import { presignS3GetUrl } from "./s3Presign";

/** Keys under this prefix in the uploads area are world-readable (logos, ad banners). */
export const PUBLIC_PREFIX = "public/";

export type StorageArea = "uploads" | "reports";
export type StorageDriverName = "local" | "s3";

export interface PutOptions {
  contentType?: string;
  cacheControl?: string;
  contentDisposition?: string;
}

export interface ObjectStorage {
  readonly driver: StorageDriverName;
  readonly area: StorageArea;
  put(key: string, data: Buffer, opts?: PutOptions): Promise<void>;
  /** File contents, or null when there is no such file. */
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
  /**
   * URL to store / hand out for a file: world-readable for `public/` keys, otherwise the API's
   * own signature-checked `/uploads/<key>` route. Null for private areas (reports).
   */
  url(key: string): string | null;
  /** Short-lived direct link to a private object (S3 presigned GET), or null when the API must stream it. */
  signedGetUrl?(key: string, expiresSeconds: number, contentDisposition?: string): string | null;
  /** World-readable address of a `public/` object in the bucket / CDN, or null when the API serves it itself. */
  directPublicUrl?(key: string): string | null;
  /** Cheap connectivity / permission check for the deep health endpoint. */
  check(): Promise<{ ok: boolean; detail?: string }>;
}

/** Keys are relative, slash separated, and never climb out of their area. */
const SAFE_KEY = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*(\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/;
export function assertSafeKey(key: string): void {
  if (!SAFE_KEY.test(key) || key.includes("..") || key.length > 512) throw new Error(`Invalid storage key: ${key}`);
}

// ── Local disk ───────────────────────────────────

export class LocalStorage implements ObjectStorage {
  readonly driver = "local" as const;
  constructor(readonly area: StorageArea, private readonly root: string, private readonly publicBase: string | null) {}

  private file(key: string) {
    assertSafeKey(key);
    return path.join(this.root, key);
  }

  async put(key: string, data: Buffer) {
    const file = this.file(key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, data);
  }

  async get(key: string) {
    try {
      return await fs.readFile(this.file(key));
    } catch (err: any) {
      if (err?.code === "ENOENT") return null;
      throw err;
    }
  }

  async delete(key: string) {
    await fs.rm(this.file(key), { force: true });
  }

  url(key: string) {
    assertSafeKey(key);
    return this.publicBase ? `${this.publicBase.replace(/\/$/, "")}/${key}` : null;
  }

  async check() {
    try {
      await fs.mkdir(this.root, { recursive: true });
      await fs.access(this.root, fsConstants.W_OK);
      return { ok: true };
    } catch (err: any) {
      return { ok: false, detail: `not writable: ${err?.code ?? err?.message}` };
    }
  }
}

// ── S3-compatible ────────────────────────────────

/** The part of S3Client the driver uses (lets tests pass a fake). */
export interface S3Like {
  send(command: unknown): Promise<any>;
}

export interface S3Settings {
  bucket: string;
  prefix?: string;
  /** Base URL for public objects (CDN / custom domain). Falls back to the bucket URL. */
  publicUrl?: string;
  endpoint?: string;
  region: string;
  forcePathStyle?: boolean;
  /** ACL for public uploads ("public-read" on Spaces / buckets that allow ACLs). */
  uploadAcl?: "private" | "public-read";
  /** Static keys, when configured (needed to presign GETs for private files). */
  credentials?: { accessKeyId: string; secretAccessKey: string };
  /** Base URL of this API (private files are addressed through it). Default: env API_URL. */
  apiUrl?: string;
  /**
   * "redirect" (default): browsers fetch objects from the bucket (presigned GET for private files,
   * the bucket / CDN URL for public ones). "proxy": the API streams every file — private bucket,
   * no ACLs, nothing but the API's own origin in the page.
   */
  delivery?: "redirect" | "proxy";
}

/** Path part of an S3 endpoint ("" for a bare host; "/storage/v1/s3" for Supabase Storage). */
function endpointPath(ep: URL): string {
  return ep.pathname.replace(/\/+$/, "");
}

export class S3Storage implements ObjectStorage {
  readonly driver = "s3" as const;
  constructor(readonly area: StorageArea, private readonly client: S3Like, private readonly s: S3Settings) {}

  objectKey(key: string) {
    assertSafeKey(key);
    const prefix = (this.s.prefix ?? "").replace(/^\/+|\/+$/g, "");
    return `${prefix ? `${prefix}/` : ""}${this.area}/${key}`;
  }

  async put(key: string, data: Buffer, opts: PutOptions = {}) {
    const isPublic = this.area === "uploads" && key.startsWith(PUBLIC_PREFIX);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.s.bucket,
        Key: this.objectKey(key),
        Body: data,
        ContentType: opts.contentType ?? "application/octet-stream",
        CacheControl: opts.cacheControl ?? (isPublic ? "public, max-age=604800" : "private, no-store"),
        ContentDisposition: opts.contentDisposition,
        ...(isPublic && this.s.uploadAcl === "public-read" ? { ACL: "public-read" as const } : {}),
      })
    );
  }

  async get(key: string) {
    try {
      const out = await this.client.send(new GetObjectCommand({ Bucket: this.s.bucket, Key: this.objectKey(key) }));
      const body = out?.Body;
      if (!body) return null;
      if (typeof body.transformToByteArray === "function") return Buffer.from(await body.transformToByteArray());
      if (Buffer.isBuffer(body)) return body;
      const chunks: Buffer[] = [];
      for await (const c of body as AsyncIterable<Uint8Array>) chunks.push(Buffer.from(c));
      return Buffer.concat(chunks);
    } catch (err: any) {
      if (err?.name === "NoSuchKey" || err?.Code === "NoSuchKey" || err?.$metadata?.httpStatusCode === 404) return null;
      throw err;
    }
  }

  async delete(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.s.bucket, Key: this.objectKey(key) }));
  }

  private host(): { protocol: "https:" | "http:"; host: string; pathPrefix: string } {
    if (this.s.endpoint) {
      const ep = new URL(this.s.endpoint);
      const protocol = ep.protocol === "http:" ? "http:" : "https:";
      // An endpoint may carry a path (Supabase: https://<ref>.storage.supabase.co/storage/v1/s3).
      const base = endpointPath(ep);
      return this.s.forcePathStyle
        ? { protocol, host: ep.host, pathPrefix: `${base}/${this.s.bucket}` }
        : { protocol, host: `${this.s.bucket}.${ep.host}`, pathPrefix: base };
    }
    return { protocol: "https:", host: `${this.s.bucket}.s3.${this.s.region}.amazonaws.com`, pathPrefix: "" };
  }

  /** Presigned GET for a private object. Needs static keys (S3_ACCESS_KEY_ID / SECRET); otherwise null → the API streams. */
  signedGetUrl(key: string, expiresSeconds: number, contentDisposition?: string): string | null {
    if (this.s.delivery === "proxy") return null;
    const c = this.s.credentials;
    if (!c?.accessKeyId || !c.secretAccessKey) return null;
    const h = this.host();
    return presignS3GetUrl({
      accessKeyId: c.accessKeyId,
      secretAccessKey: c.secretAccessKey,
      region: this.s.region,
      host: h.host,
      protocol: h.protocol,
      path: `${h.pathPrefix}/${this.objectKey(key)}`,
      expiresSeconds,
      contentDisposition,
    });
  }

  /** Bucket / CDN address of a `public/` object; null when the API serves it (S3_DELIVERY=proxy) or the key is private. */
  directPublicUrl(key: string): string | null {
    if (this.area !== "uploads" || !key.startsWith(PUBLIC_PREFIX) || this.s.delivery === "proxy") return null;
    const objectKey = this.objectKey(key);
    if (this.s.publicUrl) return `${this.s.publicUrl.replace(/\/$/, "")}/${objectKey}`;
    if (this.s.endpoint) {
      const ep = new URL(this.s.endpoint);
      const base = endpointPath(ep);
      return this.s.forcePathStyle
        ? `${ep.origin}${base}/${this.s.bucket}/${objectKey}`
        : `${ep.protocol}//${this.s.bucket}.${ep.host}${base}/${objectKey}`;
    }
    return `https://${this.s.bucket}.s3.${this.s.region}.amazonaws.com/${objectKey}`;
  }

  url(key: string) {
    if (this.area !== "uploads") return null;
    // Private by default: the API's signature-checked route is the only address of the file.
    // Public keys: the bucket / CDN address, or (proxy delivery) the API's open /uploads/public/… route.
    return this.directPublicUrl(key) ?? `${(this.s.apiUrl ?? env.API_URL).replace(/\/$/, "")}/uploads/${key}`;
  }

  async check() {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.s.bucket }));
      return { ok: true };
    } catch (err: any) {
      return { ok: false, detail: err?.name ?? "unreachable" };
    }
  }
}

// ── Factory (from env) ───────────────────────────

export function s3SettingsFromEnv(): S3Settings {
  return {
    bucket: env.S3_BUCKET ?? "",
    prefix: env.S3_PREFIX,
    publicUrl: env.S3_PUBLIC_URL,
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    uploadAcl: env.S3_UPLOAD_ACL,
    credentials:
      env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY } : undefined,
    delivery: env.S3_DELIVERY,
  };
}

let sharedClient: S3Client | null = null;
function s3Client(): S3Client {
  if (!sharedClient) {
    sharedClient = new S3Client(s3ClientConfig());
  }
  return sharedClient;
}

/**
 * Client settings (exported for tests). Checksums: since early 2025 the AWS SDK adds a CRC32
 * checksum (and, for streams, an aws-chunked trailer) to every upload by default. Several
 * S3-compatible services reject or mis-handle that (Supabase Storage, older MinIO / Spaces / R2).
 * "WHEN_REQUIRED" restores the classic behaviour — a checksum only where the S3 API demands one —
 * which AWS S3 itself accepts as before; SigV4 over TLS still protects the transfer.
 */
export function s3ClientConfig(): S3ClientConfig {
  const cfg: S3ClientConfig = {
    region: env.S3_REGION,
    ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT } : {}),
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  };
  // Explicit keys when given; otherwise the SDK's default chain (IAM role, AWS_* env, profile).
  if (env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY) {
    cfg.credentials = { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY };
  }
  return cfg;
}

export function localRoot(area: StorageArea): string {
  return area === "uploads"
    ? path.resolve(process.cwd(), env.UPLOAD_DIR)
    : path.resolve(process.env.REPORT_STORAGE_DIR || path.join(process.cwd(), "storage", "reports"));
}

const instances = new Map<StorageArea, ObjectStorage>();

/** The configured storage for an area (cached). */
export function getStorage(area: StorageArea): ObjectStorage {
  let s = instances.get(area);
  if (!s) {
    s =
      env.STORAGE_DRIVER === "s3"
        ? new S3Storage(area, s3Client(), s3SettingsFromEnv())
        : new LocalStorage(area, localRoot(area), area === "uploads" ? `${env.API_URL.replace(/\/$/, "")}/uploads` : null);
    instances.set(area, s);
  }
  return s;
}

export function storageDriver(): StorageDriverName {
  return env.STORAGE_DRIVER;
}

/** Tests: replace or forget the cached storage of an area. */
export function __setStorage(area: StorageArea, storage: ObjectStorage | null): void {
  if (storage) instances.set(area, storage);
  else instances.delete(area);
}
