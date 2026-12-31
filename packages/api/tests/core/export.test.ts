import ExcelJS from "exceljs";
import { app, request, prisma, loginAs, createUser, createClassWithSection, Session } from "../helpers";
import { toCSV, toXLSX, neutraliseFormula } from "../../src/utils/export";

/** First sheet of an .xlsx buffer → objects keyed by the header row. */
async function readXlsx(buf: Buffer): Promise<{ name: string; rows: Record<string, unknown>[]; formulas: number }> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buf as unknown as ArrayBuffer);
  const sheet = book.worksheets[0];
  const header = (sheet.getRow(1).values as unknown[]).slice(1).map(String);
  const rows: Record<string, unknown>[] = [];
  let formulas = 0;
  sheet.eachRow((row, n) => {
    row.eachCell((c) => {
      if (c.type === ExcelJS.ValueType.Formula) formulas++;
    });
    if (n > 1) rows.push(Object.fromEntries(header.map((h, i) => [h, row.getCell(i + 1).value])));
  });
  return { name: sheet.name, rows, formulas };
}

describe("export", () => {
  let admin: Session;
  let otherAdmin: Session;
  let studentId: string;
  let classId: string;

  beforeAll(async () => {
    admin = await loginAs("ADMIN");
    otherAdmin = await loginAs("ADMIN");
    const tenant = admin.tenant;
    const cls = await createClassWithSection(tenant.id, { className: "Class 7", sectionName: "A" });
    classId = cls.class.id;
    const teacher = await createUser("TEACHER", { tenant, firstName: "Ayesha", lastName: "Khan" });
    const student = await createUser("STUDENT", { tenant, firstName: "=HYPERLINK(1)", lastName: "Raza, Jr", classId: cls.class.id, sectionId: cls.section.id, rollNumber: "701" });
    studentId = student.id;
    await createUser("PARENT", { tenant, firstName: "Imran", lastName: "Raza", childId: student.id });
    // a student of another school must never appear
    await createUser("STUDENT", { tenant: otherAdmin.tenant, firstName: "Foreign", lastName: "Student" });

    await prisma.attendance.createMany({
      data: [
        { tenantId: tenant.id, studentId, classId, sectionId: cls.section.id, date: new Date(Date.now() - 86400000), status: "PRESENT", markedBy: teacher.id },
        { tenantId: tenant.id, studentId, classId, sectionId: cls.section.id, date: new Date(Date.now() - 2 * 86400000), status: "ABSENT", markedBy: teacher.id },
      ],
    });
    const fee = await prisma.feeStructure.create({ data: { tenantId: tenant.id, name: "Tuition", feeType: "TUITION", amount: 5000, frequency: "MONTHLY", academicYear: "2026-2027", classId } });
    await prisma.feeRecord.create({ data: { tenantId: tenant.id, studentId, feeStructureId: fee.id, amount: 5000, finalAmount: 5000, paidAmount: 2000, balance: 3000, status: "PARTIAL", dueDate: new Date() } });
    await prisma.result.create({ data: { tenantId: tenant.id, studentId, classId, sectionId: cls.section.id, academicYear: "2026-2027", term: "FIRST", totalMarks: 500, obtainedMarks: 410, percentage: 82, grade: "A", rank: 1, status: "PASS", isPublished: true } });
  });

  it("is limited to administration roles", async () => {
    expect((await request(app).get("/api/v1/export/students")).status).toBe(401);
    for (const role of ["TEACHER", "STUDENT", "PARENT"] as const) {
      const s = await loginAs(role);
      expect((await request(app).get("/api/v1/export/students").set(s.auth)).status).toBe(403);
    }
    const principal = await loginAs("PRINCIPAL", { tenant: admin.tenant });
    expect((await request(app).get("/api/v1/export/students").set(principal.auth)).status).toBe(200);
  });

  it("exports students as CSV (BOM, quoting, formula-safe) scoped to my school", async () => {
    const res = await request(app).get("/api/v1/export/students").set(admin.auth);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toMatch(/attachment; filename="students_\d{4}-\d{2}-\d{2}\.csv"/);
    const text: string = res.text;
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const lines = text.slice(1).split("\r\n");
    expect(lines[0]).toContain("Student ID,Roll No,Name,Class,Section");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("701");
    expect(lines[1]).toContain(`"'=HYPERLINK(1) Raza, Jr"`); // quoted + neutralised
    expect(lines[1]).toContain("Imran Raza");
    expect(lines[1]).toMatch(/PRT-[A-Z0-9]+-\d{4}/);
    expect(text).not.toContain("Foreign");
  });

  it("exports as JSON rows and as a real XLSX workbook", async () => {
    const json = await request(app).get("/api/v1/export/teachers?format=json").set(admin.auth);
    expect(json.status).toBe(200);
    expect(json.body.data).toHaveLength(1);
    expect(json.body.data[0]).toMatchObject({ name: "Ayesha Khan", active: "Yes" });

    const xlsx = await request(app).get("/api/v1/export/parents?format=xlsx").set(admin.auth).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers["content-type"]).toContain("spreadsheetml");
    const { rows } = await readXlsx(xlsx.body as Buffer);
    expect(rows).toHaveLength(1);
    expect(rows[0]["Name"]).toBe("Imran Raza");
    expect(rows[0]["Children"]).toContain("Class 7");
  });

  it("exports attendance with filters, fee records and results", async () => {
    const att = await request(app).get("/api/v1/export/attendance?format=json&status=absent").set(admin.auth);
    expect(att.body.data).toHaveLength(1);
    expect(att.body.data[0]).toMatchObject({ status: "ABSENT", rollNumber: "701", class: "Class 7" });

    const fee = await request(app).get(`/api/v1/export/fee?format=json&classId=${classId}`).set(admin.auth);
    expect(fee.body.data[0]).toMatchObject({ fee: "Tuition", amount: 5000, paid: 2000, balance: 3000, status: "Partly paid" });

    const results = await request(app).get("/api/v1/export/results?format=json&term=first").set(admin.auth);
    expect(results.body.data[0]).toMatchObject({ obtained: 410, percentage: 82, grade: "A", rank: 1, published: "Yes" });
  });

  it("another school's admin gets none of my rows, and cannot name my tenant", async () => {
    const res = await request(app).get("/api/v1/export/attendance?format=json").set(otherAdmin.auth);
    expect(res.body.data).toHaveLength(0);
    const cross = await request(app).get(`/api/v1/export/students?tenantId=${admin.tenant.id}`).set(otherAdmin.auth);
    expect(cross.status).toBe(403);
    expect(cross.body.error.code).toBe("TENANT_MISMATCH");
  });

  it("a super admin exports a named school", async () => {
    const sa = await loginAs("SUPER_ADMIN");
    const res = await request(app).get(`/api/v1/export/students?format=json&tenantId=${admin.tenant.id}`).set(sa.auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it("validates query parameters and records an audit entry", async () => {
    const bad = await request(app).get("/api/v1/export/attendance?from=yesterday&classId=abc").set(admin.auth);
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.error.details)).toEqual(expect.arrayContaining(["from", "classId"]));

    await new Promise((r) => setTimeout(r, 100));
    const audit = await prisma.auditLog.findFirst({ where: { tenantId: admin.tenant.id, action: "EXPORT", entityType: "Student", userId: admin.user.id } });
    expect(audit).not.toBeNull();
  });

  it("CSV helpers escape correctly", () => {
    expect(neutraliseFormula("=1+1")).toBe("'=1+1");
    expect(neutraliseFormula("Ali")).toBe("Ali");
    expect(neutraliseFormula("+923001234567")).toBe("+923001234567");
    expect(neutraliseFormula("+SUM(A1)")).toBe("'+SUM(A1)");
    expect(toCSV([{ key: "a", header: "A" }, { key: "b", header: "B" }], [{ a: 'say "hi"', b: null }, { a: "x\ny", b: 3 }])).toBe('A,B\r\n"say ""hi""",\r\n"x\ny",3');
  });

  it("XLSX writer: typed cells, Urdu text, no formulas, formula-looking text neutralised, safe sheet name", async () => {
    const cols = [
      { key: "name", header: "Name" },
      { key: "fee", header: "Fee" },
      { key: "paid", header: "Paid" },
      { key: "date", header: "Date" },
      { key: "note", header: "Note" },
    ];
    const buf = await toXLSX(
      cols,
      [
        { name: "علی رضا", fee: 1500, paid: true, date: new Date("2026-03-15T10:00:00Z"), note: "=HYPERLINK(\"http://evil\")" },
        { name: "Sana", fee: { toNumber: () => 99.5 }, paid: false, date: null, note: "@SUM(A1)" },
      ],
      "Fee/Records: 2026 [Term 1] and a very long name"
    );
    expect(buf.subarray(0, 2).toString()).toBe("PK");
    const { name, rows, formulas } = await readXlsx(buf);
    expect(name).toBe("Fee Records  2026  Term 1  and");
    expect(formulas).toBe(0);
    expect(rows).toEqual([
      { Name: "علی رضا", Fee: 1500, Paid: true, Date: "2026-03-15", Note: "'=HYPERLINK(\"http://evil\")" },
      { Name: "Sana", Fee: 99.5, Paid: false, Date: null, Note: "'@SUM(A1)" },
    ]);
  });
});
