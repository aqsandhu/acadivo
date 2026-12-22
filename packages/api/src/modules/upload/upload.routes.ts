/**
 * @file src/modules/upload/upload.routes.ts
 * @description File upload endpoints (mounted at /api/v1/upload behind auth + tenant guard).
 *   POST /image     field "file"   → images only (avatars, logos, ad banners, photos)
 *   POST /document  field "file"   → PDF / Office / text
 *   POST /file      field "file"   → any allowed type (homework attachments, chat files)
 *   POST /multiple  field "files"  → up to 5 files
 * Files are stored per tenant: acadivo/<tenantId>/<kind>.
 */

import { Router, Request, Response, RequestHandler } from "express";
import { ApiError } from "../../utils/ApiError";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { createUploader, storeFile, UploadFile, IMAGE_MIMES, DOCUMENT_MIMES, ALLOWED_MIMES } from "../../utils/upload";

const router = Router();

const anyUpload = createUploader(ALLOWED_MIMES);
const imageUpload = createUploader(IMAGE_MIMES, 5 * 1024 * 1024);
const documentUpload = createUploader(DOCUMENT_MIMES);

const folderFor = (req: Request, kind: string) => `acadivo/${req.user?.tenantId ?? "shared"}/${kind}`;

function describe(file: UploadFile, stored: { url: string; provider: string }) {
  return { url: stored.url, originalName: file.originalname, mimetype: file.mimetype, size: file.size, provider: stored.provider };
}

function single(kind: string, allowed: string[], label: string): RequestHandler {
  return asyncHandler(async (req: Request, res: Response) => {
    if (!req.file) throw ApiError.badRequest(`No ${label} provided (multipart field "file")`, "NO_FILE");
    const stored = await storeFile(req.file, folderFor(req, kind), allowed);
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
    const stored = await Promise.all(files.map((f) => storeFile(f, folderFor(req, "files"))));
    return ApiResponse.success(res, files.map((f, i) => describe(f, stored[i])), `${files.length} file(s) uploaded`, 201);
  })
);

export default router;
