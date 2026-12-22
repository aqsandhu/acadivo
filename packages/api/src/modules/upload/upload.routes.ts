/**
 * @file src/modules/upload/upload.routes.ts
 * @description File upload endpoints (mounted at /api/v1/upload behind auth + tenant guard).
 *   POST /image     field "file"   → images only (avatars, logos, ad banners, photos)
 *   POST /document  field "file"   → PDF / Office / text
 *   POST /file      field "file"   → any allowed type (homework attachments, chat files)
 *   POST /multiple  field "files"  → up to 5 files
 * Files are stored per school: acadivo/<tenantId>/<kind> (platform staff: acadivo/platform/<kind>).
 *
 * Privacy: every upload is PRIVATE unless the caller asks for a public asset —
 *   `?visibility=public` (or form field `visibility=public`, or `purpose=logo|ad|banner`) —
 * which is only allowed for images and only for SUPER_ADMIN, PRINCIPAL and ADMIN (school logos,
 * ad banners). The `url` in the answer is ready to render: for a private file it is a signed
 * link valid for ~15 minutes (the API re-signs it in every later response that contains it);
 * send it back unchanged when you attach the file to homework, a message, a profile ….
 */

import { Router, Request, Response, RequestHandler } from "express";
import { ApiError } from "../../utils/ApiError";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { createUploader, storeFile, UploadFile, StoredFile, FileVisibility, IMAGE_MIMES, DOCUMENT_MIMES, ALLOWED_MIMES } from "../../utils/upload";
import { fileUrlTtlSeconds } from "../../utils/fileUrl";

const router = Router();

const anyUpload = createUploader(ALLOWED_MIMES);
const imageUpload = createUploader(IMAGE_MIMES, 5 * 1024 * 1024);
const documentUpload = createUploader(DOCUMENT_MIMES);

const PUBLIC_UPLOAD_ROLES = new Set(["SUPER_ADMIN", "PRINCIPAL", "ADMIN"]);
const PUBLIC_PURPOSES = new Set(["logo", "ad", "banner", "advertisement"]);

const folderFor = (req: Request, kind: string) =>
  `acadivo/${req.user?.role === "SUPER_ADMIN" ? "platform" : req.user?.tenantId ?? "shared"}/${kind}`;

/** Decide where a file may live. Public is opt-in, images only, staff only. */
export function requestedVisibility(req: Request, files: UploadFile[]): FileVisibility {
  const pick = (k: string) => {
    const v = (req.query?.[k] ?? (req.body as Record<string, unknown> | undefined)?.[k]) as unknown;
    return typeof v === "string" ? v.trim().toLowerCase() : "";
  };
  const wantsPublic = pick("visibility") === "public" || PUBLIC_PURPOSES.has(pick("purpose"));
  if (!wantsPublic) return "private";
  if (!req.user || !PUBLIC_UPLOAD_ROLES.has(req.user.role)) {
    throw ApiError.forbidden("Only school management may upload public assets (logo, ad banner)", "PUBLIC_UPLOAD_FORBIDDEN");
  }
  if (files.some((f) => !IMAGE_MIMES.includes(f.mimetype))) {
    throw ApiError.badRequest("Only images can be public assets", "PUBLIC_UPLOAD_IMAGES_ONLY");
  }
  return "public";
}

function describe(file: UploadFile, stored: StoredFile) {
  return {
    // Private URLs are signed by the response layer (app.ts → signFileUrlsInJson).
    url: stored.url,
    originalName: file.originalname,
    mimetype: file.mimetype,
    size: file.size,
    provider: stored.provider,
    visibility: stored.visibility,
    ...(stored.visibility === "private" ? { urlExpiresInSeconds: fileUrlTtlSeconds() } : {}),
  };
}

function single(kind: string, allowed: string[], label: string): RequestHandler {
  return asyncHandler(async (req: Request, res: Response) => {
    if (!req.file) throw ApiError.badRequest(`No ${label} provided (multipart field "file")`, "NO_FILE");
    const stored = await storeFile(req.file, folderFor(req, kind), allowed, requestedVisibility(req, [req.file]));
    return ApiResponse.success(res, describe(req.file, stored), "File uploaded", 201);
  });
}

router.post("/image", imageUpload.single("file"), single("images", IMAGE_MIMES, "image"));
router.post("/document", documentUpload.single("file"), single("documents", DOCUMENT_MIMES, "document"));
router.post("/file", anyUpload.single("file"), single("files", ALLOWED_MIMES, "file"));
router.post("/", anyUpload.single("file"), single("files", ALLOWED_MIMES, "file"));

router.post(
  "/multiple",
  anyUpload.array("files", 5),
  asyncHandler(async (req: Request, res: Response) => {
    const files = (req.files as UploadFile[] | undefined) ?? [];
    if (files.length === 0) throw ApiError.badRequest('No files provided (multipart field "files")', "NO_FILES");
    const visibility = requestedVisibility(req, files);
    const stored = await Promise.all(files.map((f) => storeFile(f, folderFor(req, "files"), ALLOWED_MIMES, visibility)));
    return ApiResponse.success(res, files.map((f, i) => describe(f, stored[i])), `${files.length} file(s) uploaded`, 201);
  })
);

export default router;
