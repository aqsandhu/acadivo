/**
 * School profile (FIX-WEB): logo, address, contact and motto that the principal or administration
 * sets in School settings, printed on fee receipts, result cards and progress-report PDFs.
 */
import request from "supertest";
import { makeSchool, School, auth, prisma } from "./fixtures";
import { getApp } from "../helpers";
import { contactLine, isOwnPublicLogo, loadLogo } from "../../src/modules/academic-common/branding";
import { renderReceiptPdf } from "../../src/modules/academic-common/pdf";

// A real 1x1 PNG so pdfkit can draw it.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const P = "/api/v1/school-admin/profile";

let sc: School;
let other: School;
const app = () => getApp();

beforeAll(async () => {
  sc = await makeSchool();
  other = await makeSchool();
});
afterAll(async () => prisma.$disconnect());

describe("School profile", () => {
  it("principal and administration read and update it; others cannot", async () => {
    const get = await request(app()).get(P).set(auth(sc.principal));
    expect(get.status).toBe(200);
    expect(get.body.data).toMatchObject({ id: sc.tenantId, code: sc.code });
    const put = await request(app())
      .put(P)
      .set(auth(sc.admin))
      .send({ address: "12 Canal Road, Gulberg", phone: "042-35761234", email: "Office@School.PK", website: "school.pk", motto: "Knowledge, character, service" });
    expect(put.status).toBe(200);
    expect(put.body.data).toMatchObject({ address: "12 Canal Road, Gulberg", phone: "042-35761234", email: "office@school.pk", website: "https://school.pk", motto: "Knowledge, character, service" });
    expect((await request(app()).get(P).set(auth(sc.classTeacher))).status).toBe(403);
    expect((await request(app()).put(P).set(auth(sc.parent1)).send({ motto: "x" })).status).toBe(403);
    // Another school's principal changes only their own school.
    await request(app()).put(P).set(auth(other.principal)).send({ motto: "Other motto" }).expect(200);
    expect((await prisma.tenant.findUnique({ where: { id: sc.tenantId } }))?.motto).toBe("Knowledge, character, service");
  });

  it("validates input and clears optional fields", async () => {
    const bad = await request(app()).put(P).set(auth(sc.principal)).send({ email: "not-an-email", phone: "abc" });
    expect(bad.status).toBe(400);
    expect((await request(app()).put(P).set(auth(sc.principal)).send({ name: "Renamed" })).status).toBe(400); // name is the platform's
    const cleared = await request(app()).put(P).set(auth(sc.principal)).send({ website: null, motto: "" });
    expect(cleared.body.data).toMatchObject({ website: null, motto: null });
  });

  it("logo must be a public image uploaded by this school", async () => {
    const up = await request(app()).post("/api/v1/upload/image?purpose=logo").set(auth(sc.principal)).attach("file", PNG, { filename: "logo.png", contentType: "image/png" });
    expect(up.status).toBe(201);
    expect(up.body.data.visibility).toBe("public");
    const url: string = up.body.data.url;
    expect(isOwnPublicLogo(url, sc.tenantId)).toBe(true);
    expect(isOwnPublicLogo(url, other.tenantId)).toBe(false);
    // Someone else's logo or an outside address is refused.
    const foreign = await request(app()).put(P).set(auth(other.principal)).send({ logo: url });
    expect(foreign.status).toBe(400);
    expect(foreign.body.error.code).toBe("LOGO_NOT_UPLOADED");
    expect((await request(app()).put(P).set(auth(sc.principal)).send({ logo: "https://evil.example/logo.png" })).status).toBe(400);
    const ok = await request(app()).put(P).set(auth(sc.principal)).send({ logo: url });
    expect(ok.status).toBe(200);
    expect(ok.body.data.logo).toBe(url);
    // The PDF renderer gets the bytes from storage (no network fetch).
    const bytes = await loadLogo(url);
    expect(bytes?.subarray(0, 4).toString("hex")).toBe("89504e47");
    expect(await loadLogo("https://evil.example/logo.png")).toBeNull();
    // Remove it again.
    const removed = await request(app()).put(P).set(auth(sc.principal)).send({ logo: null });
    expect(removed.body.data.logo).toBeNull();
  });

  it("receipts print the letterhead (logo, contact line) in the app's green", async () => {
    const school = { name: "Model School", city: "Lahore", address: "12 Canal Road", phone: "042-35761234", email: "office@school.pk", website: "https://school.pk", motto: "Knowledge" };
    expect(contactLine(school)).toBe("12 Canal Road, Lahore  ·  042-35761234  ·  office@school.pk  ·  school.pk");
    const pdf = await renderReceiptPdf(
      { school, receiptNumber: "RCP-LHR001-261223-0001", paidAt: new Date(), student: { name: "Sara", uniqueId: "STD-LHR001-0001", className: "Class 5", sectionName: "A" }, feeName: "Tuition", method: "Cash", amount: 2000, feeTotal: 5000, paidToDate: 2000, balance: 3000, status: "PARTIAL" },
      PNG
    );
    const text = pdf.toString("latin1");
    expect(text.startsWith("%PDF")).toBe(true);
    expect(text).toContain("/Subtype /Image");
    expect(text).not.toMatch(/0\.11\d* 0\.30\d* 0\.84\d* rg/); // no old blue (#1d4ed8)
  });
});
