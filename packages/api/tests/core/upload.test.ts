import fs from "fs";
import path from "path";
import { app, request, loginAs, Session } from "../helpers";
import { contentMatchesMime, uploadRoot } from "../../src/utils/upload";

const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(64, 1)]);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");

describe("upload", () => {
  let teacher: Session;
  beforeAll(async () => {
    teacher = await loginAs("TEACHER");
  });

  it("requires authentication", async () => {
    const res = await request(app).post("/api/v1/upload/image").attach("file", PNG, { filename: "a.png", contentType: "image/png" });
    expect(res.status).toBe(401);
  });

  it("stores an image locally (no Cloudinary configured) under the tenant folder and serves it", async () => {
    const res = await request(app).post("/api/v1/upload/image").set(teacher.auth).attach("file", PNG, { filename: "photo.png", contentType: "image/png" });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ originalName: "photo.png", mimetype: "image/png", size: PNG.length, provider: "local" });
    const url: string = res.body.data.url;
    expect(url).toContain(`/uploads/acadivo/${teacher.tenant.id}/images/`);

    // Uploads are private: the URL carries a short-lived signature (tests/security/private-files.test.ts).
    expect(res.body.data.visibility).toBe("private");
    const signed = url.split("/uploads/")[1];
    const key = signed.split("?")[0];
    expect(signed).toMatch(/\?exp=\d+&sig=[\w-]+$/);
    expect(fs.existsSync(path.join(uploadRoot(), key))).toBe(true);

    expect((await request(app).get(`/uploads/${key}`)).status).toBe(403);
    const served = await request(app).get(`/uploads/${signed}`);
    expect(served.status).toBe(200);
    expect(served.headers["content-type"]).toBe("image/png");
    expect(served.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("stores documents and serves them as downloads", async () => {
    const res = await request(app).post("/api/v1/upload/document").set(teacher.auth).attach("file", PDF, { filename: "notes.pdf", contentType: "application/pdf" });
    expect(res.status).toBe(201);
    const served = await request(app).get(`/uploads/${res.body.data.url.split("/uploads/")[1]}`);
    expect(served.headers["content-disposition"]).toContain("attachment");
  });

  it("uploads several files at once", async () => {
    const res = await request(app)
      .post("/api/v1/upload/multiple")
      .set(teacher.auth)
      .attach("files", PNG, { filename: "1.png", contentType: "image/png" })
      .attach("files", PDF, { filename: "2.pdf", contentType: "application/pdf" });
    expect(res.status).toBe(201);
    expect(res.body.data.map((f: any) => f.originalName)).toEqual(["1.png", "2.pdf"]);
  });

  it("rejects a missing file, disallowed types and content that does not match its type", async () => {
    const none = await request(app).post("/api/v1/upload/image").set(teacher.auth);
    expect(none.status).toBe(400);
    expect(none.body.error.code).toBe("NO_FILE");

    const exe = await request(app).post("/api/v1/upload/file").set(teacher.auth).attach("file", Buffer.from("MZ\x90\x00binary"), { filename: "virus.exe", contentType: "application/x-msdownload" });
    expect(exe.status).toBe(400);
    expect(exe.body.error.code).toBe("INVALID_FILE_TYPE");

    const pdfAsImage = await request(app).post("/api/v1/upload/image").set(teacher.auth).attach("file", PDF, { filename: "doc.pdf", contentType: "application/pdf" });
    expect(pdfAsImage.status).toBe(400);

    const fake = await request(app).post("/api/v1/upload/image").set(teacher.auth).attach("file", Buffer.from("<script>alert(1)</script>"), { filename: "fake.png", contentType: "image/png" });
    expect(fake.status).toBe(400);
    expect(fake.body.error.code).toBe("FILE_CONTENT_MISMATCH");
  });

  it("rejects files over the size limit with 413", async () => {
    const big = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(5 * 1024 * 1024 + 10)]);
    const res = await request(app).post("/api/v1/upload/image").set(teacher.auth).attach("file", big, { filename: "big.png", contentType: "image/png" });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("UPLOAD_ERROR");
  });

  it("does not serve directory listings or paths outside the upload folder", async () => {
    expect((await request(app).get("/uploads/")).status).toBe(404);
    expect((await request(app).get("/uploads/..%2F..%2Fpackage.json")).status).toBeGreaterThanOrEqual(400);
  });

  it("contentMatchesMime recognises real signatures", () => {
    expect(contentMatchesMime(PNG, "image/png")).toBe(true);
    expect(contentMatchesMime(PNG, "image/jpeg")).toBe(false);
    expect(contentMatchesMime(PDF, "application/pdf")).toBe(true);
    expect(contentMatchesMime(Buffer.from("name,roll\nAli,1"), "text/csv")).toBe(true);
    expect(contentMatchesMime(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).toBe(true);
  });
});
