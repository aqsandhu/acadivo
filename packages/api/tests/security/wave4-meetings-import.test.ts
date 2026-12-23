/**
 * Wave 4 security review — online classes / parent-teacher meetings and catalogue import.
 *   - Jitsi rooms are unguessable; the self-hosted Jitsi JWT is HS256, room-bound, short-lived
 *     (W4-6) and only the class's teacher is a moderator; links only inside the join window;
 *   - external meeting / recording links are https only;
 *   - two parents racing for one PTM slot: exactly one booking;
 *   - spreadsheet import refuses zip bombs before they are unpacked into memory (W4-8).
 */
import "../setup/env";
import { deflateRawSync } from "zlib";
import jwt from "jsonwebtoken";
import ExcelJS from "exceljs";
import { app, request } from "../helpers";
import { makeSchool, School, prisma, auth } from "../communication.fixtures";
import { addDays, keyOf, todayDateOnly } from "../../src/modules/academic-common/dates";
import { assertSpreadsheetUnpacksSafely } from "../../src/modules/import/import.service";

const LC = "/api/v1/live-classes";
const PTM = "/api/v1/ptm";
const LIB = "/api/v1/library";

let S: School;
beforeAll(async () => {
  S = await makeSchool();
  await prisma.tenant.update({ where: { id: S.tenantId }, data: { subscriptionPlan: "BASIC", subscriptionExpiry: new Date(Date.now() + 20 * 86400000) } });
}, 60000);
afterAll(async () => {
  await prisma.$disconnect();
});

const create = (body: Record<string, unknown>) =>
  request(app).post(LC).set(auth(S.mathTeacher)).send({ classId: S.class1.id, sectionId: S.sectionA.id, subjectId: S.math.id, title: "Fractions live", ...body });

describe("live classes", () => {
  it("only https meeting / recording links are accepted", async () => {
    const start = new Date(Date.now() + 86400000);
    const end = new Date(start.getTime() + 3600000);
    for (const externalUrl of ["http://zoom.us/j/1", "javascript:alert(1)", "data:text/html,x", "https://user:pw@meet.example.pk/x", "https://meet.example.pk/a b"]) {
      const res = await create({ startAt: start.toISOString(), endAt: end.toISOString(), provider: "EXTERNAL", externalUrl });
      expect([externalUrl, res.status]).toEqual([externalUrl, 400]);
    }
    const ok = await create({ startAt: start.toISOString(), endAt: end.toISOString() });
    expect(ok.status).toBe(201);
    const id = ok.body.data.id;
    expect((await request(app).patch(`${LC}/${id}`).set(auth(S.mathTeacher)).send({ recordingUrl: "javascript:alert(1)" })).status).toBe(400);
    // the room name is never part of the class view; it is 128 random bits
    expect(JSON.stringify(ok.body)).not.toMatch(/roomName"?:\s*"Acadivo/);
    const row = await prisma.liveClass.findUniqueOrThrow({ where: { id } });
    expect(row.roomName).toMatch(/^Acadivo[0-9a-f]{32}$/);
    // outside the join window nobody gets the link
    const early = await request(app).post(`${LC}/${id}/join`).set(auth(S.s1)).send({});
    expect([early.status, early.body.error.code]).toEqual([409, "LIVE_CLASS_NOT_OPEN"]);
    expect(JSON.stringify(early.body)).not.toContain(row.roomName!);
  });

  it("self-hosted Jitsi JWT: HS256, room-bound, short-lived even for a long class; only the teacher moderates — W4-6", async () => {
    const env = { JITSI_DOMAIN: "video.school.example.pk:8443", JITSI_APP_ID: "acadivo", JITSI_APP_SECRET: "a-long-test-secret-for-jitsi-0123456789" };
    Object.assign(process.env, env);
    try {
      const start = new Date(Date.now() + 2 * 60000);
      const end = new Date(start.getTime() + 4 * 3600000); // a 4-hour class
      const lc = await create({ startAt: start.toISOString(), endAt: end.toISOString(), title: "Long revision class" });
      expect(lc.status).toBe(201);
      const id = lc.body.data.id;
      const room = (await prisma.liveClass.findUniqueOrThrow({ where: { id } })).roomName!;
      const now = Math.floor(Date.now() / 1000);

      const t = await request(app).post(`${LC}/${id}/join`).set(auth(S.mathTeacher)).send({});
      expect(t.status).toBe(200);
      const teacherClaims = jwt.verify(t.body.data.jwt, env.JITSI_APP_SECRET, { algorithms: ["HS256"], audience: "jitsi", issuer: "acadivo" }) as Record<string, any>;
      expect(teacherClaims).toMatchObject({ room, sub: "video.school.example.pk", moderator: true, context: { user: { id: S.mathTeacher.id, moderator: true } } });
      expect(teacherClaims.exp - now).toBeLessThanOrEqual(90 * 60 + 5);
      expect(teacherClaims.exp - now).toBeGreaterThan(5 * 60 - 5);
      expect(() => jwt.verify(t.body.data.jwt, "wrong-secret", { algorithms: ["HS256"] })).toThrow();

      const s = await request(app).post(`${LC}/${id}/join`).set(auth(S.s1)).send({});
      expect(s.status).toBe(200);
      const studentClaims = jwt.decode(s.body.data.jwt) as Record<string, any>;
      expect(studentClaims).toMatchObject({ room, moderator: false, context: { user: { id: S.s1.id, moderator: false } } });
      // observers and parents are not moderators either; a parent of another section gets nothing
      const pr = await request(app).post(`${LC}/${id}/join`).set(auth(S.principal)).send({});
      expect((jwt.decode(pr.body.data.jwt) as any).moderator).toBe(false);
      const p1 = await request(app).post(`${LC}/${id}/join`).set(auth(S.parent1)).send({ studentId: S.s1.id });
      expect((jwt.decode(p1.body.data.jwt) as any).moderator).toBe(false);
      expect((await request(app).post(`${LC}/${id}/join`).set(auth(S.parent1)).send({ studentId: S.s4.id })).status).toBe(403);
      expect((await request(app).post(`${LC}/${id}/join`).set(auth(S.parent3)).send({})).status).toBe(403);
      expect((await request(app).post(`${LC}/${id}/join`).set(auth(S.classTeacher)).send({})).status).toBe(403);
    } finally {
      for (const k of Object.keys(env)) delete process.env[k];
    }
  });
});

describe("parent-teacher meetings", () => {
  it("meeting links are https only", async () => {
    const date = keyOf(addDays(todayDateOnly(), 3));
    for (const externalUrl of ["http://meet.example.pk/x", "javascript:alert(1)"]) {
      expect((await request(app).post(`${PTM}/slots`).set(auth(S.classTeacher)).send({ date, startTime: "11:00", durationMinutes: 15, mode: "ONLINE", externalUrl })).status).toBe(400);
    }
  });

  it("two parents racing for the same slot: exactly one booking", async () => {
    const date = keyOf(addDays(todayDateOnly(), 2));
    const slots = await request(app).post(`${PTM}/slots`).set(auth(S.classTeacher)).send({ date, startTime: "10:00", durationMinutes: 15, mode: "ONLINE" });
    expect(slots.status).toBe(201);
    const slotId = (Array.isArray(slots.body.data) ? slots.body.data : slots.body.data.items ?? slots.body.data.slots)[0].id;
    const res = await Promise.all([
      request(app).post(`${PTM}/bookings`).set(auth(S.parent1)).send({ slotId, studentId: S.s1.id }),
      request(app).post(`${PTM}/bookings`).set(auth(S.parent2)).send({ slotId, studentId: S.s2.id }),
      request(app).post(`${PTM}/bookings`).set(auth(S.parent1)).send({ slotId, studentId: S.s1.id }),
      request(app).post(`${PTM}/bookings`).set(auth(S.parent2)).send({ slotId, studentId: S.s2.id }),
    ]);
    expect(res.filter((r) => r.status === 201)).toHaveLength(1);
    expect(res.filter((r) => r.status !== 201).every((r) => r.status === 409)).toBe(true);
    expect(await prisma.ptmBooking.count({ where: { slotId, status: "BOOKED" } })).toBe(1);
    // a parent cannot book for another family's child
    expect((await request(app).post(`${PTM}/bookings`).set(auth(S.parent2)).send({ slotId, studentId: S.s1.id })).status).toBe(403);
    // the room is not revealed before the join window, and never to another parent
    const booking = res.find((r) => r.status === 201)!.body.data;
    const room = (await prisma.ptmSlot.findUniqueOrThrow({ where: { id: slotId } })).roomName!;
    expect(room).toMatch(/^AcadivoPTM[0-9a-f]{32}$/);
    const owner = booking.parentId === S.parent1.id ? S.parent1 : S.parent2;
    const other = owner === S.parent1 ? S.parent2 : S.parent1;
    expect((await request(app).post(`${PTM}/bookings/${booking.id}/join`).set(auth(owner)).send({})).status).toBe(409);
    expect((await request(app).post(`${PTM}/bookings/${booking.id}/join`).set(auth(other)).send({})).status).toBe(403);
    const listed = await request(app).get(`${PTM}/bookings/${booking.id}`).set(auth(owner));
    expect(JSON.stringify(listed.body)).not.toContain(room);
  });
});

/** Minimal ZIP writer (stored central directory, deflated entries) for crafting test archives. */
function zip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const comp = deflateRawSync(e.data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(e.data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(e.data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, comp);
    centrals.push(ch, name);
    offset += lh.length + name.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

describe("catalogue import (CSV / XLSX)", () => {
  it("a zip bomb disguised as .xlsx is refused before it is unpacked — W4-8", async () => {
    const bomb = zip([
      { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
      { name: "xl/worksheets/sheet1.xml", data: Buffer.alloc(64 * 1024 * 1024, 0x20) },
    ]);
    expect(bomb.length).toBeLessThan(1024 * 1024);
    expect(() => assertSpreadsheetUnpacksSafely(bomb)).toThrow(/too large/i);
    const res = await request(app).post(`${LIB}/import`).set(auth(S.admin)).attach("file", bomb, { filename: "books.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    expect([res.status, res.body.error?.code]).toEqual([400, "IMPORT_TOO_LARGE"]);
    // a lying central directory (claims tiny sizes) does not help either
    const liar = Buffer.from(bomb);
    const cdStart = liar.readUInt32LE(liar.length - 22 + 16);
    let p = cdStart;
    for (let i = 0; i < 2; i++) {
      liar.writeUInt32LE(10, p + 24);
      p += 46 + liar.readUInt16LE(p + 28);
    }
    expect(() => assertSpreadsheetUnpacksSafely(liar)).toThrow(/too large/i);
  });

  it("a normal spreadsheet still imports; a CSV with more than 1,000 rows is refused; teachers without the duty cannot import", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Books");
    ws.addRow(["Title", "Author", "Copies", "Cover"]);
    ws.addRow(["Safe Book", "Writer", 1, ""]);
    ws.addRow(["=HYPERLINK(\"http://evil\")", "Mallory", 1, "javascript:alert(1)"]);
    const xlsx = Buffer.from(await wb.xlsx.writeBuffer());
    expect(() => assertSpreadsheetUnpacksSafely(xlsx)).not.toThrow();
    const ok = await request(app).post(`${LIB}/import`).set(auth(S.admin)).attach("file", xlsx, { filename: "books.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    expect(ok.status).toBe(200);
    expect(ok.body.data.booksCreated).toBeGreaterThanOrEqual(1);
    expect(ok.body.data.errors.some((e: { message: string }) => /http\(s\)/.test(e.message))).toBe(true);
    expect(await prisma.libraryBook.count({ where: { tenantId: S.tenantId, coverImageUrl: { startsWith: "javascript" } } })).toBe(0);

    const big = ["Title", ...Array.from({ length: 1001 }, (_v, i) => `Book ${i}`)].join("\n");
    const tooMany = await request(app).post(`${LIB}/import`).set(auth(S.admin)).attach("file", Buffer.from(big), { filename: "books.csv", contentType: "text/csv" });
    expect([tooMany.status, tooMany.body.error?.code]).toEqual([400, "IMPORT_TOO_LARGE"]);
    const teacher = await request(app).post(`${LIB}/import`).set(auth(S.otherTeacher)).attach("file", Buffer.from("Title\nX"), { filename: "b.csv", contentType: "text/csv" });
    expect(teacher.status).toBe(403);
  });
});
