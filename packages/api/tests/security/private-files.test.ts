/**
 * Uploaded files are private by default: served only through a short-lived signed link (or to a
 * signed-in user of the owning school); the API signs links on the way out and stores them
 * unsigned; only explicit public assets (logo, ad banner) are open. Local and S3 drivers.
 */
import fs from "fs";
import path from "path";
import { app, request, prisma, createUser, loginAs, loginViaApi, Session } from "../helpers";
import { uploadRoot } from "../../src/utils/upload";
import {
  canonicalFileUrl,
  fileUrlTtlSeconds,
  keyFromFileUrl,
  signFileKey,
  signFileUrls,
  signFileUrlsInJson,
  signedFileUrl,
  stripFileSignature,
  verifyFileSignature,
  viewerMayOpen,
} from "../../src/utils/fileUrl";
import { downloadDisposition } from "../../src/modules/upload/file.routes";
import { S3Storage, __setStorage } from "../../src/services/storage";
import { presignS3GetUrl } from "../../src/services/storage/s3Presign";

const API = "/api/v1";
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("fake-png-body")]);
const PDF = Buffer.from("%PDF-1.4\n%secret homework\n");
const pathOf = (url: string) => url.slice(url.indexOf("/uploads/"));
const upload = (s: Session, kind: "image" | "document" | "file", buf: Buffer, name: string, type: string, query = "") =>
  request(app).post(`${API}/upload/${kind}${query}`).set(s.auth).attach("file", buf, { filename: name, contentType: type });

describe("private by default (local storage)", () => {
  let teacher: Session;
  let colleague: Session;
  let outsider: Session;
  beforeAll(async () => {
    teacher = await loginAs("TEACHER");
    colleague = await loginAs("STUDENT", { tenant: teacher.tenant });
    outsider = await loginAs("TEACHER"); // another school
  });

  it("an upload answers with a signed link; the bare URL, a forged, a foreign and an expired signature are refused", async () => {
    const res = await upload(teacher, "document", PDF, "homework.pdf", "application/pdf");
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ visibility: "private", provider: "local", urlExpiresInSeconds: fileUrlTtlSeconds() });
    const url: string = res.body.data.url;
    const key = keyFromFileUrl(url)!;
    expect(key).toMatch(new RegExp(`^acadivo/${teacher.tenant.id}/documents/\\d+_[a-f0-9]{32}\\.pdf$`));
    const u = new URL(url);
    const exp = Number(u.searchParams.get("exp"));
    const ttl = exp - Math.floor(Date.now() / 1000);
    expect(ttl).toBeGreaterThanOrEqual(fileUrlTtlSeconds() - 1);
    expect(ttl).toBeLessThanOrEqual(fileUrlTtlSeconds() + 300);

    const ok = await request(app).get(pathOf(url));
    expect(ok.status).toBe(200);
    expect(ok.headers["x-content-type-options"]).toBe("nosniff");
    expect(ok.headers["content-disposition"]).toMatch(/^attachment/);
    expect(ok.headers["cache-control"]).toMatch(/^private, max-age=\d+$/);
    expect(Buffer.from(ok.body).toString() || ok.text).toContain("secret homework");

    const bare = await request(app).get(`/uploads/${key}`);
    expect([bare.status, bare.body.error.code]).toEqual([403, "FILE_LINK_INVALID"]);
    expect(bare.headers["cache-control"]).toBe("no-store");
    expect(JSON.stringify(bare.body)).not.toContain("secret homework");

    const sig = u.searchParams.get("sig")!;
    const flipped = sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A");
    expect((await request(app).get(`/uploads/${key}?exp=${exp}&sig=${flipped}`)).status).toBe(403);
    expect((await request(app).get(`/uploads/${key}?exp=${exp + 3600}&sig=${sig}`)).status).toBe(403); // cannot extend the lifetime
    expect((await request(app).get(`/uploads/${key}?exp=${exp}`)).status).toBe(403);
    // a valid signature for ANOTHER file does not open this one
    const other = await upload(teacher, "image", PNG, "x.png", "image/png");
    const otherUrl = new URL(other.body.data.url);
    expect((await request(app).get(`/uploads/${key}?exp=${otherUrl.searchParams.get("exp")}&sig=${otherUrl.searchParams.get("sig")}`)).status).toBe(403);
    // a correctly signed but expired link
    const past = Math.floor(Date.now() / 1000) - 5;
    const expired = await request(app).get(`/uploads/${key}?exp=${past}&sig=${signFileKey(key, past)}`);
    expect([expired.status, expired.body.error.code]).toEqual([403, "FILE_LINK_EXPIRED"]);
    expect(verifyFileSignature(key, String(past), signFileKey(key, past))).toBe("expired");
    expect(verifyFileSignature(key, String(exp), sig)).toBe("ok");
  });

  it("is saved under the name its owner gave it, never with another file type (C6)", async () => {
    const res = await upload(teacher, "document", PDF, "homework.pdf", "application/pdf");
    const link = pathOf(res.body.data.url);
    const named = await request(app).get(`${link}&name=${encodeURIComponent("ریاضی sheet.pdf")}`);
    expect(named.status).toBe(200);
    expect(named.headers["content-disposition"]).toBe(`attachment; filename="_____ sheet.pdf"; filename*=UTF-8''${encodeURIComponent("ریاضی sheet.pdf")}`);
    expect(downloadDisposition("a/b.pdf", "../..\\virus.exe")).toMatch(/filename="[^"/\\]*virus\.exe\.pdf"/);
    expect(downloadDisposition("a/b.pdf", 'x"\r\nSet-Cookie: a')).not.toMatch(/[\r\n]|x"S/);
    expect(downloadDisposition("a/b.pdf", undefined)).toBe("attachment");
    expect(downloadDisposition("a/b.png", "photo.png")).toMatch(/^inline; filename="photo\.png"/);
  });

  it("with a bearer token: a user of the owning school may open it, another school may not, a bad token is a 401", async () => {
    const res = await upload(teacher, "image", PNG, "class-photo.png", "image/png");
    const key = keyFromFileUrl(res.body.data.url)!;
    const mine = await request(app).get(`/uploads/${key}`).set(colleague.auth);
    expect(mine.status).toBe(200);
    expect(mine.headers["content-type"]).toBe("image/png");
    expect(mine.headers["cache-control"]).toBe("private, no-store");
    const theirs = await request(app).get(`/uploads/${key}`).set(outsider.auth);
    expect([theirs.status, theirs.body.error.code]).toEqual([403, "FILE_FORBIDDEN"]);
    expect((await request(app).get(`/uploads/${key}`).set("Authorization", "Bearer not-a-token")).status).toBe(401);
    const sa = await loginAs("SUPER_ADMIN");
    expect((await request(app).get(`/uploads/${key}`).set(sa.auth)).status).toBe(200);
  });

  it("the database keeps the unsigned address; every response re-signs it — only for viewers of the owning school", async () => {
    const res = await upload(teacher, "image", PNG, "me.png", "image/png");
    const signed: string = res.body.data.url;
    const canonical = stripFileSignature(signed);
    expect(canonical).not.toContain("?");

    // the client sends the signed link back as its avatar → stored without the signature
    const put = await request(app).patch(`${API}/auth/me`).set(teacher.auth).send({ avatar: signed });
    expect(put.status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: teacher.user.id } })).avatar).toBe(canonical);
    // … and comes back signed, in the same request and in later ones
    expect(put.body.data.avatar).toMatch(/\?exp=\d+&sig=[\w-]+$/);
    const me = await request(app).get(`${API}/auth/me`).set(teacher.auth);
    expect(stripFileSignature(me.body.data.avatar)).toBe(canonical);
    expect((await request(app).get(pathOf(me.body.data.avatar))).status).toBe(200);
    // the login response is signed too (the caller is not authenticated yet when it is built)
    const login = await loginViaApi(teacher.user.uniqueId);
    expect(login.res.body.data.user.avatar).toMatch(/\?exp=\d+&sig=/);
    expect((await request(app).get(pathOf(login.res.body.data.user.avatar))).status).toBe(200);

    // somebody in ANOTHER school plants this school's file address in their own profile:
    // it is stored, but the API never signs it for them
    const plant = await request(app).patch(`${API}/auth/me`).set(outsider.auth).send({ avatar: canonical });
    expect(plant.status).toBe(200);
    expect(plant.body.data.avatar).toBe(canonical);
    expect((await request(app).get(pathOf(plant.body.data.avatar))).status).toBe(403);
    // a signature from a foreign API or a query-string trick does not survive storage
    await request(app).patch(`${API}/auth/me`).set(outsider.auth).send({ avatar: `${canonical}?exp=9999999999&sig=AAAA&x=1#frag` });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: outsider.user.id } })).avatar).toBe(canonical);
  });

  it("signing rules: tenant match, platform content, public assets, links inside longer text are left alone", () => {
    const key = "acadivo/school-a/files/1_abc.pdf";
    const url = canonicalFileUrl(key);
    expect(viewerMayOpen(key, { tenantId: "school-a", role: "PARENT" })).toBe(true);
    expect(viewerMayOpen(key, { tenantId: "school-b", role: "PRINCIPAL" })).toBe(false);
    expect(viewerMayOpen(key, { tenantId: "sys", role: "SUPER_ADMIN" })).toBe(true);
    expect(viewerMayOpen(key, null)).toBe(false);
    expect(viewerMayOpen("acadivo/platform/images/ad.png", { tenantId: "school-b", role: "STUDENT" })).toBe(true);
    expect(viewerMayOpen("public/acadivo/school-a/images/logo.png", null)).toBe(true);

    const doc = { a: url, nested: [{ file: url, other: "https://example.com/uploads/x.png" }], text: `see ${url} please`, pub: canonicalFileUrl("public/acadivo/school-a/images/logo.png") };
    const mine = JSON.parse(signFileUrlsInJson(JSON.stringify(doc), { tenantId: "school-a", role: "TEACHER" }));
    expect(mine.a).toMatch(/\?exp=\d+&sig=/);
    expect(mine.nested[0].file).toBe(mine.a);
    expect(mine.nested[0].other).toBe("https://example.com/uploads/x.png");
    expect(mine.text).toBe(doc.text);
    expect(mine.pub).toBe(doc.pub);
    const theirs = JSON.parse(signFileUrlsInJson(JSON.stringify(doc), { tenantId: "school-b", role: "TEACHER" }));
    expect(theirs.a).toBe(url);
    // a stale signature is never passed through: it is replaced by a fresh one (or dropped)
    const stale = `${url}?exp=1&sig=zzz`;
    expect(JSON.parse(signFileUrlsInJson(JSON.stringify({ stale }), { tenantId: "school-b" })).stale).toBe(url);
    expect(JSON.parse(signFileUrlsInJson(JSON.stringify({ stale }), { tenantId: "school-a" })).stale).toBe(signedFileUrl(key));
    // realtime / push payloads (recipients already chosen by the server)
    const pushed = signFileUrls({ message: { attachments: [url] }, imageUrl: url, n: 1 }, "internal");
    expect(pushed.message.attachments[0]).toMatch(/\?exp=\d+&sig=/);
    expect(pushed.imageUrl).toMatch(/\?exp=\d+&sig=/);
    expect(signFileUrls({ nothing: "here" }, "internal")).toEqual({ nothing: "here" });
  });

  it("after a move to a new address (FILE_URL_LEGACY_ORIGINS) files stored under the old one are handed out under the new one, signed as usual", () => {
    const key = "acadivo/school-a/files/1_abc.pdf";
    const old = "https://acadivo-old.onrender.com";
    const oldUrl = `${old}/uploads/${key}`;
    const oldPublic = `${old}/uploads/public/acadivo/school-a/images/logo.png`;
    const viewer = { tenantId: "school-a", role: "TEACHER" };
    // unknown origin: not ours, left alone
    expect(keyFromFileUrl(oldUrl)).toBeNull();
    expect(JSON.parse(signFileUrlsInJson(JSON.stringify({ a: oldUrl }), viewer)).a).toBe(oldUrl);
    process.env.FILE_URL_LEGACY_ORIGINS = ` ${old}/ , not a url, ftp://files.example.pk`;
    try {
      expect(keyFromFileUrl(oldUrl)).toBe(key);
      expect(keyFromFileUrl(`${oldUrl}?exp=1&sig=zzz`)).toBe(key);
      expect(keyFromFileUrl("ftp://files.example.pk/uploads/x.png")).toBeNull();
      const out = JSON.parse(signFileUrlsInJson(JSON.stringify({ a: oldUrl, pub: oldPublic, text: `see ${oldUrl}`, now: canonicalFileUrl(key) }), viewer));
      expect(out.a).toBe(signedFileUrl(key)); // current address + fresh signature
      expect(out.a.startsWith(`${process.env.API_URL}/uploads/`)).toBe(true);
      expect(out.pub).toBe(canonicalFileUrl("public/acadivo/school-a/images/logo.png"));
      expect(out.text).toBe(`see ${oldUrl}`);
      expect(out.now).toBe(out.a);
      // another school still gets nothing it can open — and no signature
      expect(JSON.parse(signFileUrlsInJson(JSON.stringify({ a: oldUrl }), { tenantId: "school-b", role: "TEACHER" })).a).toBe(canonicalFileUrl(key));
      // realtime payloads and what clients send back
      expect(signFileUrls({ imageUrl: oldUrl }, "internal").imageUrl).toBe(signedFileUrl(key));
      expect(signFileUrls(oldPublic, "internal")).toBe(canonicalFileUrl("public/acadivo/school-a/images/logo.png"));
      expect(stripFileSignature(`${oldUrl}?exp=1&sig=zzz`)).toBe(canonicalFileUrl(key));
    } finally {
      delete process.env.FILE_URL_LEGACY_ORIGINS;
    }
    expect(keyFromFileUrl(oldUrl)).toBeNull();
  });

  it("public assets are opt-in, images only, management only", async () => {
    const principal = await loginAs("PRINCIPAL", { tenant: teacher.tenant });
    const logo = await upload(principal, "image", PNG, "logo.png", "image/png", "?visibility=public");
    expect(logo.status).toBe(201);
    expect(logo.body.data.visibility).toBe("public");
    expect(logo.body.data.url).toContain(`/uploads/public/acadivo/${teacher.tenant.id}/images/`);
    expect(logo.body.data.url).not.toContain("?");
    const served = await request(app).get(pathOf(logo.body.data.url));
    expect(served.status).toBe(200);
    expect(served.headers["cache-control"]).toMatch(/^public/);
    expect(fs.existsSync(path.join(uploadRoot(), keyFromFileUrl(logo.body.data.url)!))).toBe(true);
    // form field works too (purpose=logo)
    const viaField = await request(app).post(`${API}/upload/image`).set(principal.auth).field("purpose", "logo").attach("file", PNG, { filename: "l.png", contentType: "image/png" });
    expect(viaField.body.data.visibility).toBe("public");

    const byTeacher = await upload(teacher, "image", PNG, "logo.png", "image/png", "?visibility=public");
    expect([byTeacher.status, byTeacher.body.error.code]).toEqual([403, "PUBLIC_UPLOAD_FORBIDDEN"]);
    const pdf = await upload(principal, "file", PDF, "prospectus.pdf", "application/pdf", "?visibility=public");
    expect([pdf.status, pdf.body.error.code]).toEqual([400, "PUBLIC_UPLOAD_IMAGES_ONLY"]);

    // platform staff upload into the shared platform folder: every school may be handed a link
    const sa = await loginAs("SUPER_ADMIN");
    const ad = await upload(sa, "image", PNG, "ad.png", "image/png");
    const adKey = keyFromFileUrl(ad.body.data.url)!;
    expect(adKey).toMatch(/^acadivo\/platform\/images\//);
    expect(viewerMayOpen(adKey, { tenantId: teacher.tenant.id, role: "PARENT" })).toBe(true);
  });

  it("path tricks never leave the upload folder and never skip the signature check", async () => {
    for (const p of ["/uploads/../package.json", "/uploads/..%2f..%2fpackage.json", "/uploads/public/..%2f..%2f.env", "/uploads/public/../acadivo", "/uploads/.env", "/uploads/public/", "/uploads/public%2f..%2f..%2fpackage.json", "/uploads/%00"]) {
      const res = await request(app).get(p);
      expect([p, [400, 403, 404].includes(res.status)]).toEqual([p, true]);
      expect(res.text).not.toMatch(/DATABASE_URL|"dependencies"/);
    }
    expect((await request(app).post("/uploads/public/x.png")).status).toBe(404);
  });
});

describe("S3 driver", () => {
  function fakeS3() {
    const objects = new Map<string, Buffer>();
    const calls: Array<{ name: string; input: Record<string, unknown> }> = [];
    return {
      objects,
      calls,
      async send(command: { constructor: { name: string }; input: Record<string, unknown> }) {
        calls.push({ name: command.constructor.name, input: command.input });
        const key = String(command.input.Key);
        if (command.constructor.name === "PutObjectCommand") objects.set(key, command.input.Body as Buffer);
        if (command.constructor.name === "GetObjectCommand") {
          const body = objects.get(key);
          if (!body) throw Object.assign(new Error("NoSuchKey"), { name: "NoSuchKey" });
          return { Body: body };
        }
        return {};
      },
    };
  }
  const settings = { bucket: "acadivo-files", region: "ap-south-1", prefix: "prod", uploadAcl: "public-read" as const };
  afterEach(() => __setStorage("uploads", null));

  it("private objects: no public ACL; the API link redirects to a 60-second presigned GET", async () => {
    const s3 = fakeS3();
    __setStorage("uploads", new S3Storage("uploads", s3, { ...settings, credentials: { accessKeyId: "AKIAEXAMPLE", secretAccessKey: "secretsecret" } }));
    const teacher = await loginAs("TEACHER");
    const res = await upload(teacher, "document", PDF, "marks.pdf", "application/pdf");
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ provider: "s3", visibility: "private" });
    const put = s3.calls.find((c) => c.name === "PutObjectCommand")!;
    expect(put.input.ACL).toBeUndefined();
    expect(put.input.CacheControl).toBe("private, no-store");
    expect(String(put.input.Key)).toMatch(new RegExp(`^prod/uploads/acadivo/${teacher.tenant.id}/documents/`));
    // the address handed out is the API's, never the bucket's
    expect(res.body.data.url.startsWith(`${process.env.API_URL}/uploads/acadivo/`)).toBe(true);
    expect((await request(app).get(`/uploads/${keyFromFileUrl(res.body.data.url)}`)).status).toBe(403);

    const hop = await request(app).get(pathOf(res.body.data.url)).redirects(0);
    expect(hop.status).toBe(302);
    expect(hop.headers["cache-control"]).toBe("private, no-store");
    const target = new URL(hop.headers.location);
    expect(target.host).toBe("acadivo-files.s3.ap-south-1.amazonaws.com");
    expect(target.pathname).toBe(`/${put.input.Key}`);
    expect(target.searchParams.get("X-Amz-Expires")).toBe("60");
    expect(target.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(target.searchParams.get("X-Amz-Signature")).toMatch(/^[a-f0-9]{64}$/);
    expect(hop.headers.location).not.toContain("secretsecret");
  });

  it("without static keys (IAM role) the API streams the private object itself", async () => {
    const s3 = fakeS3();
    __setStorage("uploads", new S3Storage("uploads", s3, settings));
    const teacher = await loginAs("TEACHER");
    const res = await upload(teacher, "document", PDF, "marks.pdf", "application/pdf");
    const got = await request(app).get(pathOf(res.body.data.url)).redirects(0);
    expect(got.status).toBe(200);
    expect(got.headers["content-type"]).toBe("application/pdf");
    expect(got.headers["content-disposition"]).toMatch(/^attachment/);
    expect(Buffer.from(got.body).toString()).toContain("secret homework");
    expect((await request(app).get(`/uploads/${keyFromFileUrl(res.body.data.url)}`)).status).toBe(403);
  });

  it("S3_DELIVERY=proxy (private bucket, e.g. Supabase Storage): the API streams private AND public files; no redirect, no bucket address anywhere", async () => {
    const s3 = fakeS3();
    __setStorage("uploads", new S3Storage("uploads", s3, { bucket: "acadivo-files", region: "ap-southeast-1", prefix: "prod", endpoint: "https://abcdefgh.storage.supabase.co/storage/v1/s3", forcePathStyle: true, delivery: "proxy", credentials: { accessKeyId: "AKIAEXAMPLE", secretAccessKey: "secretsecret" } }));
    const principal = await loginAs("PRINCIPAL");

    const doc = await upload(principal, "document", PDF, "marks.pdf", "application/pdf");
    expect(doc.status).toBe(201);
    expect(doc.body.data.url.startsWith(`${process.env.API_URL}/uploads/acadivo/`)).toBe(true);
    const got = await request(app).get(pathOf(doc.body.data.url)).redirects(0);
    expect(got.status).toBe(200); // streamed, although static keys exist
    expect(got.headers["content-type"]).toBe("application/pdf");
    expect(Buffer.from(got.body).toString()).toContain("secret homework");
    expect((await request(app).get(`/uploads/${keyFromFileUrl(doc.body.data.url)}`)).status).toBe(403); // still private

    const logo = await upload(principal, "image", PNG, "logo.png", "image/png", "?visibility=public");
    expect(logo.status).toBe(201);
    const put = s3.calls.filter((c) => c.name === "PutObjectCommand").pop()!;
    expect(put.input.ACL).toBeUndefined();
    expect(String(put.input.Key)).toContain("/uploads/public/acadivo/");
    expect(logo.body.data.url).toMatch(new RegExp(`^${process.env.API_URL}/uploads/public/acadivo/[^?]+\\.png$`)); // the API's address, unsigned
    const open = await request(app).get(pathOf(logo.body.data.url)).redirects(0);
    expect(open.status).toBe(200);
    expect(open.headers["content-type"]).toBe("image/png");
    expect(open.headers["cache-control"]).toBe("public, max-age=604800");
    expect(Buffer.compare(open.body, PNG)).toBe(0);
    expect(JSON.stringify([doc.body, logo.body])).not.toContain("supabase");
  });

  it("public assets get the public ACL and the bucket / CDN address", async () => {
    const s3 = fakeS3();
    __setStorage("uploads", new S3Storage("uploads", s3, { ...settings, publicUrl: "https://cdn.acadivo.pk" }));
    const principal = await loginAs("PRINCIPAL");
    const res = await upload(principal, "image", PNG, "logo.png", "image/png", "?visibility=public");
    expect(res.status).toBe(201);
    const put = s3.calls.find((c) => c.name === "PutObjectCommand")!;
    expect(put.input.ACL).toBe("public-read");
    expect(res.body.data.url).toBe(`https://cdn.acadivo.pk/${put.input.Key}`);
    expect(String(put.input.Key)).toContain("/uploads/public/acadivo/");
  });

  it("the presigner matches AWS's published Signature V4 example", () => {
    const url = presignS3GetUrl({
      accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      region: "us-east-1",
      host: "examplebucket.s3.amazonaws.com",
      path: "/test.txt",
      expiresSeconds: 86400,
      now: new Date("2013-05-24T00:00:00Z"),
    });
    expect(url).toBe(
      "https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"
    );
  });
});
