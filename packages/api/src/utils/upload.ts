/**
 * @file src/utils/upload.ts
 * @description File uploads: multer (memory) + a storage provider.
 *   - STORAGE_DRIVER=s3: any S3-compatible bucket (AWS S3, DigitalOcean Spaces …), "uploads/" prefix.
 *   - Local disk otherwise (UPLOAD_DIR) so development, tests and small deployments work without
 *     any external account.
 *   - Cloudinary (when CLOUDINARY_* is set and the driver is not s3) only ever receives PUBLIC
 *     files: it has no private delivery in this setup.
 * Files are PRIVATE by default (homework, chat attachments, photos, documents): their URL is the
 * API's `/uploads/<key>` route, which needs a short-lived signature (utils/fileUrl). Only an
 * explicit `visibility: "public"` upload (school logo, ad banner) gets a world-readable URL.
 * Files are validated by MIME type AND by their leading bytes (a renamed .exe is rejected).
 */

import path from "path";
import crypto from "crypto";
import multer from "multer";
import { v2 as cloudinary } from "cloudinary";
import { env } from "../config/env";
import { ApiError } from "./ApiError";
import { getStorage, PUBLIC_PREFIX } from "../services/storage";

export type UploadFile = Express.Multer.File;

export const IMAGE_MIMES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
export const DOCUMENT_MIMES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
  "text/csv",
];
export const ALLOWED_MIMES = [...IMAGE_MIMES, ...DOCUMENT_MIMES];
export const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
export const MAX_FILES = 5;

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "text/plain": "txt",
  "text/csv": "csv",
};

/** Check that the file's first bytes match what its MIME type claims. */
export function contentMatchesMime(buffer: Buffer, mime: string): boolean {
  const hex = buffer.subarray(0, 12).toString("hex");
  switch (mime) {
    case "image/jpeg":
      return hex.startsWith("ffd8ff");
    case "image/png":
      return hex.startsWith("89504e470d0a1a0a");
    case "image/gif":
      return hex.startsWith("474946383761") || hex.startsWith("474946383961");
    case "image/webp":
      return hex.startsWith("52494646") && buffer.subarray(8, 12).toString("ascii") === "WEBP";
    case "application/pdf":
      return hex.startsWith("25504446");
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
    case "application/vnd.openxmlformats-officedocument.presentationml.presentation":
      return hex.startsWith("504b0304") || hex.startsWith("504b0506");
    case "application/msword":
    case "application/vnd.ms-excel":
    case "application/vnd.ms-powerpoint":
      return hex.startsWith("d0cf11e0a1b11ae1");
    case "text/plain":
    case "text/csv":
      return !buffer.subarray(0, 512).includes(0);
    default:
      return false;
  }
}

export function createUploader(allowed: string[] = ALLOWED_MIMES, maxSize = MAX_FILE_SIZE) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxSize, files: MAX_FILES },
    fileFilter: (_req, file, cb) => {
      if (allowed.includes(file.mimetype)) cb(null, true);
      else cb(new ApiError("File type not allowed", 400, true, "INVALID_FILE_TYPE", { allowed }));
    },
  });
}

/** Default uploader: images + documents, 10 MB, 5 files. */
export const upload = createUploader();

/** Throws 400 when a received file is empty or its content does not match its type. */
export function assertValidFile(file: UploadFile, allowed: string[] = ALLOWED_MIMES): void {
  if (!file.buffer || file.size === 0) throw ApiError.badRequest("Uploaded file is empty", "EMPTY_FILE");
  if (!allowed.includes(file.mimetype)) throw new ApiError("File type not allowed", 400, true, "INVALID_FILE_TYPE", { allowed });
  if (!contentMatchesMime(file.buffer, file.mimetype)) {
    throw ApiError.badRequest("File content does not match its type", "FILE_CONTENT_MISMATCH");
  }
}

// ── Storage providers ────────────────────────────
export interface StoredFile {
  /** Canonical URL to store. Private files: unsigned — the API signs it whenever it is sent to a client. */
  url: string;
  key: string;
  provider: "cloudinary" | "local" | "s3";
  visibility: FileVisibility;
}

export type FileVisibility = "private" | "public";

export function cloudinaryConfigured(): boolean {
  return Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET) && env.NODE_ENV !== "test";
}

if (cloudinaryConfigured()) {
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

/** Absolute directory of locally stored uploads. */
export function uploadRoot(): string {
  return path.resolve(process.cwd(), env.UPLOAD_DIR);
}

const safeSegment = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60) || "general";

/** Local disk or S3-compatible bucket, through the shared storage service ("uploads" area). */
async function storeObject(file: UploadFile, folder: string, visibility: FileVisibility): Promise<StoredFile> {
  const ext = EXT_BY_MIME[file.mimetype] || "bin";
  const dir = folder.split("/").map(safeSegment).join("/");
  // 128 random bits; the timestamp only keeps listings ordered.
  const name = `${Date.now()}_${crypto.randomBytes(16).toString("hex")}.${ext}`;
  const key = `${visibility === "public" ? PUBLIC_PREFIX : ""}${dir}/${name}`;
  const store = getStorage("uploads");
  try {
    await store.put(key, file.buffer, {
      contentType: file.mimetype,
      // Only images render inline; documents always download (same rule as the /uploads route).
      contentDisposition: file.mimetype.startsWith("image/") ? undefined : "attachment",
    });
  } catch {
    throw new ApiError("File storage failed", 502, true, "STORAGE_ERROR");
  }
  return { url: store.url(key)!, key, provider: store.driver, visibility };
}

function storeCloudinary(file: UploadFile, folder: string): Promise<StoredFile> {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: file.mimetype.startsWith("image/") ? "image" : "raw",
        public_id: `${Date.now()}_${crypto.randomBytes(6).toString("hex")}`,
      },
      (error, result) => {
        if (error || !result) reject(new ApiError("File storage failed", 502, true, "STORAGE_ERROR"));
        else resolve({ url: result.secure_url, key: result.public_id, provider: "cloudinary", visibility: "public" });
      }
    );
    stream.end(file.buffer);
  });
}

/** Validate and store one file (private unless `visibility` says otherwise); returns its canonical URL. */
export async function storeFile(
  file: UploadFile,
  folder = "acadivo/general",
  allowed: string[] = ALLOWED_MIMES,
  visibility: FileVisibility = "private"
): Promise<StoredFile> {
  assertValidFile(file, allowed);
  if (visibility === "public" && env.STORAGE_DRIVER !== "s3" && cloudinaryConfigured()) return storeCloudinary(file, folder);
  return storeObject(file, folder, visibility);
}

/** Store a generated buffer (e.g. a PDF report) and return its URL. */
export async function storeBuffer(buffer: Buffer, opts: { filename: string; mimetype: string; folder?: string }): Promise<StoredFile> {
  const file = { buffer, size: buffer.length, mimetype: opts.mimetype, originalname: opts.filename } as UploadFile;
  return storeFile(file, opts.folder ?? "acadivo/generated");
}

// ── Legacy names (kept for existing callers) ─────
export async function uploadToCloudinary(file: UploadFile, folder = "acadivo/general"): Promise<string> {
  return (await storeFile(file, folder)).url;
}

export async function uploadMultipleToCloudinary(files: UploadFile[], folder = "acadivo/general"): Promise<string[]> {
  return Promise.all(files.map((f) => uploadToCloudinary(f, folder)));
}
