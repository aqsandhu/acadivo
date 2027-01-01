/**
 * @file src/modules/upload/file.routes.ts
 * @description Serving uploaded files (mounted at /uploads) + the two middlewares that keep file
 * links private end to end.
 *
 *   GET /uploads/public/…                    world-readable assets (school logos, ad banners)
 *   GET /uploads/<key>?exp=…&sig=…           private file, short-lived signed link (utils/fileUrl)
 *   GET /uploads/<key>  + Authorization      private file for a signed-in user of the school that
 *                                            owns it (or platform staff) — for clients that can
 *                                            attach a bearer token to file requests (mobile)
 *   anything else                            403 FILE_LINK_INVALID / FILE_LINK_EXPIRED
 *
 * `signFileUrlsInResponses` rewrites every private file URL in every JSON response to a signed
 * one; `stripFileSignatures` removes signatures from URLs clients send back, so the database
 * only ever holds the canonical, unsigned address.
 */

import path from "path";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { prisma } from "../../lib/prisma";
import { authMiddleware } from "../../middleware/auth";
import { assertSafeKey, getStorage } from "../../services/storage";
import { logger } from "../../utils/logger";
import { uploadRoot } from "../../utils/upload";
import {
  FileViewer,
  isPublicKey,
  knownPlatformTenantId,
  setPlatformTenantId,
  signFileUrlsInJson,
  stripFileSignaturesDeep,
  mentionsFileUrl,
  verifyFileSignature,
  viewerMayOpen,
} from "../../utils/fileUrl";

const MIME_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain; charset=utf-8",
  csv: "text/csv; charset=utf-8",
};
const INLINE = /\.(jpe?g|png|gif|webp)$/i;
/** Lifetime of the S3 presigned GET the API redirects to (the API link itself is the 15-minute one). */
const S3_REDIRECT_SECONDS = 60;

/**
 * "attachment" with the file's own name. Files are stored under a long random name; the page asks for
 * the name the person gave it (?name=dummy-sheet.pdf). Only a label: no path, no control characters,
 * and always the ending of the stored file, so "homework.exe" cannot be asked for.
 */
export function downloadDisposition(key: string, asked: unknown): string {
  const kind = INLINE.test(key) ? "inline" : "attachment";
  const ext = path.extname(key).toLowerCase();
  // eslint-disable-next-line no-control-regex
  let name = typeof asked === "string" ? asked.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").replace(/[\\/:*?"<>|]+/g, "_").trim().slice(0, 150) : "";
  if (!name || /^\.+$/.test(name)) return kind;
  if (ext && path.extname(name).toLowerCase() !== ext) name += ext;
  const plain = name.replace(/[^\x20-\x7e]/g, "_").replace(/%/g, "_");
  const full = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="${plain}"; filename*=UTF-8''${full}`;
}

function deny(res: Response, status: number, code: string, message: string): void {
  res.status(status).set("Cache-Control", "no-store").json({ success: false, message, error: { code } });
}

let platformLookup: Promise<void> | null = null;
/** Learn the platform (SYSTEM) school's id once, so its files count as shared content. */
export function ensurePlatformTenantKnown(): void {
  if (knownPlatformTenantId() !== undefined || platformLookup) return;
  platformLookup = prisma.tenant
    .findFirst({ where: { code: "SYSTEM" }, select: { id: true } })
    .then((t) => setPlatformTenantId(t?.id ?? null))
    .catch(() => {
      platformLookup = null; // try again on a later request
    });
}

function runAuth(req: Request, res: Response): Promise<void> {
  return new Promise((resolve, reject) => {
    void authMiddleware(req, res, (err?: unknown) => (err ? reject(err) : resolve()));
  });
}

export const serveUpload: RequestHandler = async (req: Request, res: Response, next: NextFunction) => {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  let key: string;
  try {
    key = req.path.replace(/^\/+/, "").split("/").map(decodeURIComponent).join("/");
    assertSafeKey(key);
  } catch {
    return deny(res, 404, "NOT_FOUND", "File not found");
  }

  const isPublic = isPublicKey(key);
  let cacheControl = "public, max-age=604800";
  try {
    if (!isPublic) {
      const state = verifyFileSignature(key, req.query.exp, req.query.sig);
      if (state === "ok") {
        const left = Math.max(0, Number(req.query.exp) - Math.floor(Date.now() / 1000));
        cacheControl = `private, max-age=${left}`;
      } else if (req.headers.authorization) {
        await runAuth(req, res); // throws 401 for a bad / revoked / expired token
        ensurePlatformTenantKnown();
        if (!viewerMayOpen(key, req.user as FileViewer)) return deny(res, 403, "FILE_FORBIDDEN", "You may not open this file");
        cacheControl = "private, no-store";
      } else {
        return state === "expired"
          ? deny(res, 403, "FILE_LINK_EXPIRED", "This file link has expired. Reload the page to get a fresh one.")
          : deny(res, 403, "FILE_LINK_INVALID", "This file is private");
      }
    }

    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", cacheControl);
    // Only images render inline; documents always download.
    const disposition = downloadDisposition(key, req.query.name);
    if (disposition !== "inline") res.setHeader("Content-Disposition", disposition);

    const store = getStorage("uploads");
    if (store.driver === "s3") {
      // Public assets: the bucket / CDN address when there is one. With S3_DELIVERY=proxy (private
      // bucket) both answers are null and the API streams the file itself.
      // From the bucket a PDF opens in the tab as before; with a name it is then also saved under that name.
      const fromBucket = !disposition.includes("filename") ? undefined : /\.pdf$/i.test(key) ? disposition.replace(/^attachment/, "inline") : disposition;
      const direct = isPublic ? (store.directPublicUrl ? store.directPublicUrl(key) : store.url(key)) : store.signedGetUrl?.(key, S3_REDIRECT_SECONDS, fromBucket) ?? null;
      if (direct) {
        res.removeHeader("Content-Disposition");
        res.setHeader("Cache-Control", isPublic ? "public, max-age=3600" : "private, no-store");
        return res.redirect(302, direct);
      }
      const data = await store.get(key);
      if (!data) return deny(res, 404, "NOT_FOUND", "File not found");
      res.type(MIME_BY_EXT[path.extname(key).slice(1).toLowerCase()] ?? "application/octet-stream");
      return void res.send(data);
    }

    res.sendFile(key, { root: uploadRoot(), dotfiles: "deny", cacheControl: false, lastModified: true }, (err) => {
      if (!err) return;
      if (res.headersSent) return;
      res.removeHeader("Content-Disposition");
      deny(res, 404, "NOT_FOUND", "File not found");
    });
  } catch (err) {
    next(err);
  }
};

/** Sign private file URLs in every JSON response. Mount before any route. */
export function signFileUrlsInResponses(req: Request, res: Response, next: NextFunction): void {
  const send = res.send.bind(res);
  const json = res.json.bind(res);
  res.json = function signedJson(body?: unknown): Response {
    let text: string | undefined;
    try {
      text = JSON.stringify(body);
    } catch (err) {
      logger.error(`[files] response could not be serialised: ${(err as Error).message}`);
      return json(body);
    }
    if (typeof text !== "string" || !mentionsFileUrl(text)) return json(body);
    ensurePlatformTenantKnown();
    // Who is this response for? The signed-in caller, or (login / set-password) the user it logs in.
    const viewer: FileViewer = (req.user as FileViewer) ?? (res.locals.fileViewer as FileViewer) ?? null;
    if (!res.get("Content-Type")) res.set("Content-Type", "application/json; charset=utf-8");
    return send(signFileUrlsInJson(text, viewer));
  } as Response["json"];
  next();
}

/** Store canonical URLs only: drop `exp` / `sig` from file links in request bodies. */
export function stripFileSignatures(req: Request, _res: Response, next: NextFunction): void {
  if (req.body && typeof req.body === "object") stripFileSignaturesDeep(req.body);
  next();
}
