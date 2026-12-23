import ExcelJS from "exceljs";
import { app, request, prisma, loginAs, createClassWithSection, Session } from "../helpers";
import { parseCSV, parseDate, parseSpreadsheet, parseImportInput, templateCSV } from "../../src/modules/import/import.service";

/** Build a real .xlsx file in memory (first sheet = rows). */
async function xlsxFile(rows: unknown[][], sheetName = "Sheet1"): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(sheetName);
  for (const r of rows) sheet.addRow(r);
  return Buffer.from((await book.xlsx.writeBuffer()) as ArrayBuffer);
}

describe("import", () => {
  let admin: Session;
  let code: string;

  beforeAll(async () => {
    admin = await loginAs("ADMIN");
    code = admin.tenant.code;
    await createClassWithSection(admin.tenant.id, { className: "Class 5", grade: "5", sectionName: "A" });
  });

  const studentsCsv = [
    "First Name,Last Name,Roll No,Class,Section,Gender,DOB,Guardian Name,Guardian Phone,Guardian Relation,City",
    "Ali,Raza,101,Class 5,A,Male,15/03/2014,Imran Raza,0300-1234567,Father,Lahore",
    "Sana,Raza,102,Class 5,A,F,2015-06-01,Imran Raza,03001234567,Father,Lahore", // sibling → same parent
    "Hamza,Khan,103,Class 5,A,M,2014-01-20,Tariq Khan,03211234567,Father,Lahore",
    ",Nobody,104,Class 5,A,M,,X,03451234567,Father,Lahore", // missing first name
    "Bilal,Butt,105,Class 9,A,M,,Asif Butt,03011234567,Father,Lahore", // unknown class
    "Zain,Malik,101,Class 5,A,M,,Javed Malik,03021234567,Father,Lahore", // duplicate roll in file
    "Omar,Sheikh,106,Class 5,A,M,31/02/2014,Adil Sheikh,12345,Father,Lahore", // bad date + bad phone
  ].join("\n");

  it("is limited to administration roles", async () => {
    expect((await request(app).post("/api/v1/import/students").send({ csv: studentsCsv })).status).toBe(401);
    const teacher = await loginAs("TEACHER", { tenant: admin.tenant });
    expect((await request(app).post("/api/v1/import/students").set(teacher.auth).send({ csv: studentsCsv })).status).toBe(403);
  });

  it("imports students with correct IDs, creates PRT parents and links siblings to one parent", async () => {
    const res = await request(app).post("/api/v1/import/students").set(admin.auth).send({ csv: studentsCsv });
    expect(res.status).toBe(201);
    const r = res.body.data;
    expect(r).toMatchObject({ totalRows: 7, imported: 3, failed: 4 });

    const created = r.created as Array<{ row: number; uniqueId: string; parentId: string }>;
    for (const c of created) expect(c.uniqueId).toMatch(new RegExp(`^STD-${code}-\\d{4}$`));
    const [ali, sana, hamza] = created;
    // Parent ID = child's ID with PRT instead of STD
    expect(ali.parentId).toBe(ali.uniqueId.replace("STD", "PRT"));
    expect(hamza.parentId).toBe(hamza.uniqueId.replace("STD", "PRT"));
    // Sibling (same guardian phone) → the existing parent, no second account
    expect(sana.parentId).toBe(ali.parentId);
    expect(r.warnings).toEqual([expect.objectContaining({ row: 3, message: expect.stringContaining(ali.parentId) })]);
    expect(await prisma.user.count({ where: { tenantId: admin.tenant.id, role: "PARENT" } })).toBe(2);

    const parent = await prisma.user.findUniqueOrThrow({ where: { uniqueId: ali.parentId }, include: { parent: { include: { children: true } } } });
    expect(parent.phone).toBe("+923001234567");
    expect(parent.parent!.children).toHaveLength(2);
    expect(parent.passwordSetupRequired).toBe(true);

    const student = await prisma.user.findUniqueOrThrow({ where: { uniqueId: ali.uniqueId }, include: { student: true } });
    expect(student).toMatchObject({ firstName: "Ali", lastName: "Raza", gender: "MALE", city: "Lahore", passwordSetupRequired: true });
    expect(student.dateOfBirth!.toISOString().slice(0, 10)).toBe("2014-03-15");
    expect(student.student!.rollNumber).toBe("101");

    const errors = r.errors as Array<{ row: number; field: string; message: string }>;
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ row: 5, field: "firstName" }),
        expect.objectContaining({ row: 6, field: "className" }),
        expect.objectContaining({ row: 7, field: "rollNumber" }),
        expect.objectContaining({ row: 8, field: "dateOfBirth" }),
        expect.objectContaining({ row: 8, field: "guardianPhone" }),
      ])
    );
  });

  it("an empty roll number is allowed and becomes the student's ID number (as on the Add student form)", async () => {
    const csv = "firstName,lastName,className,sectionName,guardianName,guardianPhone\nRida,Noroll,Class 5,A,Aamir Noroll,03451239876";
    const res = await request(app).post("/api/v1/import/students").set(admin.auth).send({ csv });
    expect(res.status).toBe(201);
    const c = res.body.data.created[0];
    const st = await prisma.student.findFirstOrThrow({ where: { user: { uniqueId: c.uniqueId } } });
    expect(st.rollNumber).toBe(c.uniqueId.split("-")[2]);
  });

  it("re-importing the same file creates nothing new (roll numbers already exist)", async () => {
    const before = await prisma.user.count({ where: { tenantId: admin.tenant.id } });
    const res = await request(app).post("/api/v1/import/students").set(admin.auth).send({ csv: studentsCsv });
    expect(res.status).toBe(200);
    expect(res.body.data.imported).toBe(0);
    expect(res.body.data.errors).toEqual(expect.arrayContaining([expect.objectContaining({ row: 2, field: "rollNumber", message: expect.stringContaining("already exists") })]));
    expect(await prisma.user.count({ where: { tenantId: admin.tenant.id } })).toBe(before);
  });

  it("imports teachers from an uploaded XLSX file with a default password", async () => {
    const file = await xlsxFile(
      [
        ["firstName", "lastName", "phone", "email", "gender", "qualifications", "specialization", "experience"],
        ["Ayesha", "Khan", "03211112222", "ayesha@example.test", "FEMALE", "M.Sc", "Mathematics", 6],
        ["Kashif", "Ali", "bad-phone", "", "MALE", "", "Physics", "3"],
      ],
      "Teachers"
    );

    const res = await request(app)
      .post("/api/v1/import/teachers")
      .set(admin.auth)
      .field("defaultPassword", "Welcome@2026")
      .attach("file", file, { filename: "teachers.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ totalRows: 2, imported: 1, failed: 1 });
    expect(res.body.data.created[0].uniqueId).toMatch(new RegExp(`^TCH-${code}-\\d{4}$`));

    const teacher = await prisma.user.findUniqueOrThrow({ where: { uniqueId: res.body.data.created[0].uniqueId }, include: { teacher: true } });
    expect(teacher).toMatchObject({ role: "TEACHER", email: "ayesha@example.test", phone: "+923211112222", passwordSetupRequired: false });
    expect(teacher.teacher).toMatchObject({ specialization: "Mathematics", experience: 6 });
  });

  it("imports an additional parent for an existing student", async () => {
    const student = await prisma.user.findFirstOrThrow({ where: { tenantId: admin.tenant.id, role: "STUDENT", firstName: "Hamza" } });
    const csv = `firstName,lastName,phone,relation,studentId\nNadia,Khan,03331234567,MOTHER,${student.uniqueId}\nGhost,Parent,03341234567,MOTHER,STD-${code}-9999`;
    const res = await request(app).post("/api/v1/import/parents").set(admin.auth).send({ csv });
    expect(res.body.data).toMatchObject({ imported: 1, failed: 1 });
    const links = await prisma.studentParent.findMany({ where: { studentId: student.id } });
    expect(links).toHaveLength(2);
    expect(links.filter((l) => l.isPrimary)).toHaveLength(1);
    expect(links.find((l) => !l.isPrimary)!.relation).toBe("MOTHER");
  });

  it("enforces the plan's student limit", async () => {
    const small = await loginAs("ADMIN");
    await prisma.tenant.update({ where: { id: small.tenant.id }, data: { maxStudents: 1 } });
    await createClassWithSection(small.tenant.id, { className: "Class 1", grade: "1" });
    const csv = "firstName,rollNumber,className,sectionName,guardianPhone\nA,1,Class 1,A,03001110001\nB,2,Class 1,A,03001110002";
    const res = await request(app).post("/api/v1/import/students").set(small.auth).send({ csv });
    expect(res.body.data).toMatchObject({ imported: 1, failed: 1 });
    expect(res.body.data.errors[0].message).toContain("limit");
  });

  it("rejects empty input and wrong file types", async () => {
    const empty = await request(app).post("/api/v1/import/students").set(admin.auth).send({});
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe("IMPORT_NO_DATA");
    const headerOnly = await request(app).post("/api/v1/import/students").set(admin.auth).send({ csv: "firstName,rollNumber" });
    expect(headerOnly.body.error.code).toBe("IMPORT_EMPTY");
    const image = await request(app).post("/api/v1/import/students").set(admin.auth).attach("file", Buffer.from("x"), { filename: "a.png", contentType: "image/png" });
    expect(image.status).toBe(400);
  });

  it("serves CSV templates", async () => {
    const list = await request(app).get("/api/v1/import/templates").set(admin.auth);
    expect(list.body.data.map((t: any) => t.entity)).toEqual(["students", "teachers", "parents"]);
    const tpl = await request(app).get("/api/v1/import/template/students").set(admin.auth);
    expect(tpl.status).toBe(200);
    expect(tpl.text).toContain("firstName,lastName,rollNumber");
    expect((await request(app).get("/api/v1/import/template/unknown").set(admin.auth)).status).toBe(404);
    // the template itself parses
    expect(parseCSV(templateCSV("students"))[0]).toMatchObject({ firstName: "Ali", guardianPhone: "03001234567" });
  });

  it("parsers handle quotes, newlines inside fields and date formats", () => {
    const rows = parseCSV('Name,Address\r\n"Khan, Ali","House 1\nStreet 2"\r\n\r\n');
    expect(rows).toEqual([{ firstName: "Khan, Ali", address: "House 1\nStreet 2" }]);
    expect((parseDate("2014-03-15") as Date).toISOString().slice(0, 10)).toBe("2014-03-15");
    expect((parseDate("15-03-2014") as Date).toISOString().slice(0, 10)).toBe("2014-03-15");
    expect(parseDate("31/02/2014")).toBe("invalid");
    expect(parseDate("")).toBeNull();
  });

  it("CSV parser: BOM, CRLF, escaped quotes, ragged rows, blank lines; malformed CSV is a 400", () => {
    const rows = parseCSV('\uFEFFFirst Name,Phone,City\r\n"Ali ""Ace""",03001234567\r\n\r\nSana,03111234567,Lahore,extra\r\n');
    expect(rows).toEqual([
      { firstName: 'Ali "Ace"', phone: "03001234567", city: "" },
      { firstName: "Sana", phone: "03111234567", city: "Lahore" },
    ]);
    expect(() => parseCSV('a,b\n"open,1')).toThrow(expect.objectContaining({ statusCode: 400, code: "IMPORT_BAD_FILE" }));
  });

  it("XLSX reader: numbers, dates, formulas, rich text, leading blank row and Urdu text", async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Students");
    sheet.addRow([]);
    sheet.addRow(["First Name", "Roll No", "DOB", "Fee", "Address"]);
    sheet.addRow(["علی", 7, new Date(Date.UTC(2014, 2, 15)), { formula: "1000+500", result: 1500 }, { richText: [{ text: "House 1, " }, { text: "Lahore", font: { bold: true } }] }]);
    sheet.addRow([]);
    const buf = Buffer.from((await book.xlsx.writeBuffer()) as ArrayBuffer);
    const rows = await parseSpreadsheet(buf);
    expect(rows).toEqual([{ firstName: "علی", rollNumber: "7", dateOfBirth: "2014-03-15", Fee: "1500", address: "House 1, Lahore" }]);
  });

  it("detects the file type from its bytes: CSV labelled as Excel works, .xls and broken .xlsx are refused", async () => {
    const csvAsExcel = await parseImportInput({ file: { buffer: Buffer.from("firstName,phone\nAli,03001234567"), originalname: "list.csv", mimetype: "application/vnd.ms-excel" } });
    expect(csvAsExcel).toEqual([{ firstName: "Ali", phone: "03001234567" }]);
    const xlsx = await parseImportInput({ file: { buffer: await xlsxFile([["firstName"], ["Sana"]]), originalname: "upload", mimetype: "application/octet-stream" } });
    expect(xlsx).toEqual([{ firstName: "Sana" }]);
    const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(64)]);
    await expect(parseImportInput({ file: { buffer: ole, originalname: "old.xls", mimetype: "application/vnd.ms-excel" } })).rejects.toMatchObject({ statusCode: 400, code: "IMPORT_BAD_FILE" });
    const broken = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("not really a zip")]);
    await expect(parseImportInput({ file: { buffer: broken, originalname: "x.xlsx", mimetype: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" } })).rejects.toMatchObject({ statusCode: 400, code: "IMPORT_BAD_FILE" });

    const res = await request(app).post("/api/v1/import/students").set(admin.auth).attach("file", ole, { filename: "old.xls", contentType: "application/vnd.ms-excel" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("IMPORT_BAD_FILE");
  });
});
