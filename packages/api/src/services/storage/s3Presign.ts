/**
 * @file src/services/storage/s3Presign.ts
 * @description AWS Signature Version 4 query-string presigning for S3 GET (the same thing
 * `@aws-sdk/s3-request-presigner` produces), implemented with node:crypto so the API needs no
 * extra dependency. Used to hand a client a short-lived link to a PRIVATE object.
 */

import crypto from "crypto";

export interface PresignInput {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  region: string;
  /** e.g. "bucket.s3.us-east-1.amazonaws.com" or "sgp1.digitaloceanspaces.com". */
  host: string;
  protocol?: "https:" | "http:";
  /** Absolute path, unencoded: "/key" (virtual host) or "/bucket/key" (path style). */
  path: string;
  expiresSeconds: number;
  /** Answered by the bucket as the file's Content-Disposition (its download name). */
  contentDisposition?: string;
  now?: Date;
}

const hmac = (key: crypto.BinaryLike, data: string) => crypto.createHmac("sha256", key).update(data).digest();
const sha256Hex = (data: string) => crypto.createHash("sha256").update(data).digest("hex");
/** RFC 3986 encoding as SigV4 requires it. */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function presignS3GetUrl(i: PresignInput): string {
  const now = i.now ?? new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const date = amzDate.slice(0, 8);
  const scope = `${date}/${i.region}/s3/aws4_request`;
  const canonicalUri = i.path.split("/").map(enc).join("/");
  const expires = Math.max(1, Math.min(604800, Math.floor(i.expiresSeconds)));

  const query: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${i.accessKeyId}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expires),
    "X-Amz-SignedHeaders": "host",
  };
  if (i.sessionToken) query["X-Amz-Security-Token"] = i.sessionToken;
  if (i.contentDisposition) query["response-content-disposition"] = i.contentDisposition;
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${enc(k)}=${enc(query[k])}`)
    .join("&");

  const canonicalRequest = ["GET", canonicalUri, canonicalQuery, `host:${i.host}`, "", "host", "UNSIGNED-PAYLOAD"].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${i.secretAccessKey}`, date), i.region), "s3"), "aws4_request");
  const signature = crypto.createHmac("sha256", signingKey).update(stringToSign).digest("hex");

  return `${i.protocol ?? "https:"}//${i.host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}
