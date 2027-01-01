/**
 * Object storage drivers: local disk (default) and S3-compatible (mocked client).
 */
import fs from "fs";
import os from "os";
import path from "path";
import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { LocalStorage, S3Storage, assertSafeKey, getStorage, s3ClientConfig, storageDriver, __setStorage, type ObjectStorage } from "../../src/services/storage";
import { reportStorage } from "../../src/modules/report/report.storage";
import { storeBuffer } from "../../src/utils/upload";

const PDF = Buffer.from("%PDF-1.4\n%test\n");

describe("storage keys", () => {
  it("rejects path traversal and odd keys", () => {
    expect(() => assertSafeKey("tenant/report.pdf")).not.toThrow();
    for (const bad of ["../etc/passwd", "a/../../b", "/abs/path", "a//b", "", "a\\b", "a/.hidden"]) expect(() => assertSafeKey(bad)).toThrow();
  });
});

describe("local driver", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acadivo-storage-"));
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it("puts, gets, deletes and builds public URLs", async () => {
    const s = new LocalStorage("uploads", root, "http://api.test/uploads/");
    await s.put("t1/a.pdf", PDF);
    expect(await s.get("t1/a.pdf")).toEqual(PDF);
    expect(s.url("t1/a.pdf")).toBe("http://api.test/uploads/t1/a.pdf");
    await s.delete("t1/a.pdf");
    expect(await s.get("t1/a.pdf")).toBeNull();
    expect(await s.check()).toEqual({ ok: true });
  });

  it("private areas have no public URL", () => {
    expect(new LocalStorage("reports", root, null).url("x/y.pdf")).toBeNull();
  });

  it("is the default driver, used by report PDFs and uploads", async () => {
    expect(storageDriver()).toBe("local");
    expect(getStorage("reports").driver).toBe("local");
    await reportStorage().save("tenant-x/req-1.pdf", PDF);
    expect(await reportStorage().read("tenant-x/req-1.pdf")).toEqual(PDF);
    expect(await reportStorage().read("tenant-x/missing.pdf")).toBeNull();
    await expect(reportStorage().save("../escape.pdf", PDF)).rejects.toThrow();

    const stored = await storeBuffer(PDF, { filename: "r.pdf", mimetype: "application/pdf", folder: "acadivo/test" });
    expect(stored.provider).toBe("local");
    expect(stored.url).toMatch(/\/uploads\/acadivo\/test\/\d+_[0-9a-f]+\.pdf$/);
    expect(await getStorage("uploads").get(stored.key)).toEqual(PDF);
    await getStorage("uploads").delete(stored.key);
  });
});

describe("S3-compatible driver (mocked client)", () => {
  function fakeClient(objects = new Map<string, Buffer>()) {
    const calls: any[] = [];
    const client = {
      calls,
      objects,
      send: jest.fn(async (cmd: any) => {
        calls.push(cmd);
        const input = cmd.input;
        if (cmd instanceof PutObjectCommand) {
          objects.set(input.Key, input.Body as Buffer);
          return {};
        }
        if (cmd instanceof GetObjectCommand) {
          const body = objects.get(input.Key);
          if (!body) throw Object.assign(new Error("The specified key does not exist."), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } });
          return { Body: { transformToByteArray: async () => new Uint8Array(body) } };
        }
        if (cmd instanceof DeleteObjectCommand) {
          objects.delete(input.Key);
          return {};
        }
        if (cmd instanceof HeadBucketCommand) {
          if (input.Bucket !== "acadivo-files") throw Object.assign(new Error("nope"), { name: "NotFound" });
          return {};
        }
        throw new Error(`unexpected command ${cmd.constructor.name}`);
      }),
    };
    return client;
  }

  const settings = { bucket: "acadivo-files", region: "sgp1", endpoint: "https://sgp1.digitaloceanspaces.com", prefix: "prod" };

  it("stores private reports under <prefix>/reports/ with private caching and reads them back", async () => {
    const c = fakeClient();
    const s = new S3Storage("reports", c, settings);
    await s.put("t1/r1.pdf", PDF, { contentType: "application/pdf" });
    const put = c.calls[0];
    expect(put).toBeInstanceOf(PutObjectCommand);
    expect(put.input).toMatchObject({ Bucket: "acadivo-files", Key: "prod/reports/t1/r1.pdf", ContentType: "application/pdf", CacheControl: "private, no-store" });
    expect(put.input.ACL).toBeUndefined();
    expect(await s.get("t1/r1.pdf")).toEqual(PDF);
    expect(await s.get("t1/none.pdf")).toBeNull(); // NoSuchKey → null
    expect(s.url("t1/r1.pdf")).toBeNull(); // never public
    await s.delete("t1/r1.pdf");
    expect(c.objects.size).toBe(0);
  });

  it("public assets (keys under public/): optional public-read ACL and URLs for Spaces, CDN and AWS", async () => {
    const c = fakeClient();
    const spaces = new S3Storage("uploads", c, { ...settings, uploadAcl: "public-read" });
    await spaces.put("public/logos/a.png", PDF, { contentType: "image/png" });
    expect(c.calls[0].input).toMatchObject({ Key: "prod/uploads/public/logos/a.png", ACL: "public-read", CacheControl: "public, max-age=604800" });
    expect(spaces.url("public/logos/a.png")).toBe("https://acadivo-files.sgp1.digitaloceanspaces.com/prod/uploads/public/logos/a.png");
    expect(new S3Storage("uploads", c, { ...settings, forcePathStyle: true }).url("public/x.png")).toBe("https://sgp1.digitaloceanspaces.com/acadivo-files/prod/uploads/public/x.png");
    expect(new S3Storage("uploads", c, { ...settings, publicUrl: "https://cdn.acadivo.pk/" }).url("public/x.png")).toBe("https://cdn.acadivo.pk/prod/uploads/public/x.png");
    expect(new S3Storage("uploads", c, { bucket: "b", region: "ap-south-1" }).url("public/x.png")).toBe("https://b.s3.ap-south-1.amazonaws.com/uploads/public/x.png");
  });

  it("everything else in uploads is private: no ACL, no-store, addressed through the API, presigned GET for delivery", async () => {
    const c = fakeClient();
    const s = new S3Storage("uploads", c, { ...settings, uploadAcl: "public-read", apiUrl: "https://api.acadivo.pk/", credentials: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret" } });
    await s.put("acadivo/t1/files/a.pdf", PDF, { contentType: "application/pdf" });
    expect(c.calls[0].input).toMatchObject({ Key: "prod/uploads/acadivo/t1/files/a.pdf", CacheControl: "private, no-store" });
    expect(c.calls[0].input.ACL).toBeUndefined();
    expect(s.url("acadivo/t1/files/a.pdf")).toBe("https://api.acadivo.pk/uploads/acadivo/t1/files/a.pdf");
    const link = new URL(s.signedGetUrl("acadivo/t1/files/a.pdf", 60)!);
    expect(link.origin + link.pathname).toBe("https://acadivo-files.sgp1.digitaloceanspaces.com/prod/uploads/acadivo/t1/files/a.pdf");
    expect(link.searchParams.get("X-Amz-Expires")).toBe("60");
    expect(link.searchParams.get("X-Amz-Signature")).toMatch(/^[a-f0-9]{64}$/);
    // C6: the bucket answers with the file's own name
    const named = new URL(s.signedGetUrl("acadivo/t1/files/a.pdf", 60, 'inline; filename="sheet.pdf"')!);
    expect(named.searchParams.get("response-content-disposition")).toBe('inline; filename="sheet.pdf"');
    // without static keys (IAM role) there is nothing to presign with → the API streams the object instead
    expect(new S3Storage("uploads", c, settings).signedGetUrl("acadivo/t1/files/a.pdf", 60)).toBeNull();
  });

  it("an endpoint with a path (Supabase Storage: …/storage/v1/s3) keeps the path in public and presigned URLs", () => {
    const c = fakeClient();
    const supabase = { bucket: "acadivo", region: "ap-southeast-1", endpoint: "https://abcdefgh.storage.supabase.co/storage/v1/s3", forcePathStyle: true, prefix: "acadivo", apiUrl: "https://acadivo.onrender.com", credentials: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret" } };
    const s = new S3Storage("uploads", c, supabase);
    expect(s.url("public/logos/a.png")).toBe("https://abcdefgh.storage.supabase.co/storage/v1/s3/acadivo/acadivo/uploads/public/logos/a.png");
    const link = new URL(s.signedGetUrl("acadivo/t1/files/a.pdf", 60)!);
    expect(link.origin + link.pathname).toBe("https://abcdefgh.storage.supabase.co/storage/v1/s3/acadivo/acadivo/uploads/acadivo/t1/files/a.pdf");
    // virtual-host style keeps it too; a trailing slash on the endpoint changes nothing
    expect(new S3Storage("uploads", c, { ...supabase, forcePathStyle: false, endpoint: "https://s3.example.pk/base/" }).url("public/x.png")).toBe("https://acadivo.s3.example.pk/base/acadivo/uploads/public/x.png");
  });

  it("S3_DELIVERY=proxy (private bucket, no ACLs): every address is the API's own, nothing is presigned, no ACL is sent", async () => {
    const c = fakeClient();
    const s = new S3Storage("uploads", c, { ...settings, delivery: "proxy", uploadAcl: undefined, forcePathStyle: true, apiUrl: "https://acadivo.onrender.com/", credentials: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret" } });
    await s.put("public/logos/a.png", PDF, { contentType: "image/png" });
    expect(c.calls[0].input.ACL).toBeUndefined();
    expect(s.url("public/logos/a.png")).toBe("https://acadivo.onrender.com/uploads/public/logos/a.png");
    expect(s.directPublicUrl("public/logos/a.png")).toBeNull();
    expect(s.url("acadivo/t1/files/a.pdf")).toBe("https://acadivo.onrender.com/uploads/acadivo/t1/files/a.pdf");
    expect(s.signedGetUrl("acadivo/t1/files/a.pdf", 60)).toBeNull();
    expect(await s.get("public/logos/a.png")).toEqual(PDF); // the API reads it from the bucket to stream it
    expect(new S3Storage("reports", c, { ...settings, delivery: "proxy" }).url("t1/r.pdf")).toBeNull();
  });

  it("client settings: checksums only where S3 requires them (S3-compatible services reject the SDK's new default CRC32 trailers)", () => {
    const cfg = s3ClientConfig();
    expect(cfg.requestChecksumCalculation).toBe("WHEN_REQUIRED");
    expect(cfg.responseChecksumValidation).toBe("WHEN_REQUIRED");
  });

  it("a real SDK client with these settings signs a plain PutObject: no checksum header, no aws-chunked trailer, path-style URL under the endpoint path", async () => {
    // Build the request the SDK would send to Supabase Storage, and stop it before the network.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { S3Client } = require("@aws-sdk/client-s3") as typeof import("@aws-sdk/client-s3");
    let sent: { method: string; hostname: string; path: string; headers: Record<string, string> } | null = null;
    const client = new S3Client({
      ...s3ClientConfig(),
      region: "ap-southeast-1",
      endpoint: "https://abcdefgh.storage.supabase.co/storage/v1/s3",
      forcePathStyle: true,
      credentials: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret" },
      requestHandler: {
        handle: async (req: any) => {
          sent = { method: req.method, hostname: req.hostname, path: req.path, headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), String(v)])) };
          throw Object.assign(new Error("stopped before the network"), { name: "StoppedForTest" });
        },
      } as any,
      maxAttempts: 1,
    });
    const s = new S3Storage("uploads", client, { bucket: "acadivo", region: "ap-southeast-1", prefix: "acadivo", forcePathStyle: true, delivery: "proxy" });
    await expect(s.put("acadivo/t1/files/a.pdf", PDF, { contentType: "application/pdf" })).rejects.toThrow("stopped before the network");
    expect(sent).not.toBeNull();
    const r = sent!;
    expect(r.method).toBe("PUT");
    expect(r.hostname).toBe("abcdefgh.storage.supabase.co");
    expect(r.path).toBe("/storage/v1/s3/acadivo/acadivo/uploads/acadivo/t1/files/a.pdf");
    expect(Object.keys(r.headers).filter((h) => h.startsWith("x-amz-checksum") || h === "x-amz-trailer" || h === "x-amz-sdk-checksum-algorithm" || h === "x-amz-acl")).toEqual([]);
    expect(r.headers["content-encoding"]).toBeUndefined(); // not aws-chunked
    expect(r.headers["x-amz-content-sha256"]).toMatch(/^[a-f0-9]{64}$/); // a plain signed payload
    expect(r.headers["content-length"]).toBe(String(PDF.length));
    expect(r.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/ap-southeast-1\/s3\/aws4_request/);
  });

  it("rejects unsafe keys before calling S3, and other errors propagate", async () => {
    const c = fakeClient();
    const s = new S3Storage("reports", c, settings);
    await expect(s.put("../x.pdf", PDF)).rejects.toThrow("Invalid storage key");
    expect(c.send).not.toHaveBeenCalled();
    const broken = { send: jest.fn(async () => { throw Object.assign(new Error("denied"), { name: "AccessDenied", $metadata: { httpStatusCode: 403 } }); }) };
    await expect(new S3Storage("reports", broken, settings).get("a.pdf")).rejects.toThrow("denied");
  });

  it("health check reports bucket reachability", async () => {
    expect(await new S3Storage("uploads", fakeClient(), settings).check()).toEqual({ ok: true });
    expect(await new S3Storage("uploads", fakeClient(), { ...settings, bucket: "missing" }).check()).toEqual({ ok: false, detail: "NotFound" });
  });

  it("report storage and uploads go through whichever driver is configured", async () => {
    const c = fakeClient();
    const s3Reports: ObjectStorage = new S3Storage("reports", c, settings);
    __setStorage("reports", s3Reports);
    try {
      await reportStorage().save("t9/r9.pdf", PDF);
      expect(c.objects.has("prod/reports/t9/r9.pdf")).toBe(true);
      expect(await reportStorage().read("t9/r9.pdf")).toEqual(PDF);
    } finally {
      __setStorage("reports", null);
    }
  });
});
