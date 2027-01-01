import request from "supertest";
import * as sms from "../../src/services/providers/sms.provider";
import * as importService from "../../src/modules/import/import.service";
import { createCashier } from "../../src/modules/cash/cashiers.service";
import { createDriver } from "../../src/modules/transport/transport.service";
import { buildApp, createClassWithSection, createSchool, createUser, disconnect, lastSmsTo, prisma, randomCnic, randomPhone, TSchool, TUser } from "./fixtures";

const app = buildApp();
let school: TSchool;
let admin: TUser;
let principal: TUser;
let cls: { classId: string; sectionId: string };
const base = "/api/v1/school-admin";
const as = (u: TUser) => ({ Authorization: `Bearer ${u.token}` });

beforeAll(async () => {
  school = await createSchool();
  admin = await createUser(school, "ADMIN");
  principal = await createUser(school, "PRINCIPAL");
  cls = await createClassWithSection(school);
});
afterAll(disconnect);

/** The password opens the account, and the person must choose their own. */
async function opens(identifier: string, password: string) {
  const r = await request(app).post("/api/v1/auth/login").send({ identifier, password });
  // Accepted, and sent on to "choose your own password" (a wrong password answers 401).
  expect({ status: r.status, code: r.body.error?.code }).toEqual({ status: 403, code: "PASSWORD_SETUP_REQUIRED" });
  const row = await prisma.user.findUniqueOrThrow({ where: { uniqueId: identifier }, select: { mustChangePassword: true, passwordSetupRequired: true } });
  expect(row).toEqual({ mustChangePassword: true, passwordSetupRequired: false });
}
const TEMP = /^[A-Z][a-z]{5}\d{4}$/;

describe("a server that cannot send SMS (L3 / L4 / M8)", () => {
  let spy: jest.SpyInstance;
  beforeEach(() => void (spy = jest.spyOn(sms, "smsDeliveryAvailable").mockReturnValue(false)));
  afterEach(() => spy.mockRestore());

  it("says so in /auth/me, so the forms do not promise a code", async () => {
    expect((await request(app).get("/api/v1/auth/me").set(as(admin))).body.data.smsAvailable).toBe(false);
    spy.mockReturnValue(true);
    expect((await request(app).get("/api/v1/auth/me").set(as(admin))).body.data.smsAvailable).toBe(true);
  });

  it("a teacher, an office account, a cashier and a driver get a temporary password that works", async () => {
    const t = (await request(app).post(`${base}/teachers`).set(as(admin)).send({ firstName: "Nida", phone: randomPhone() })).body.data;
    const s = (await request(app).post(`${base}/staff`).set(as(principal)).send({ firstName: "Office", phone: randomPhone() })).body.data;
    const office = { userId: principal.id, tenantId: school.id, role: "PRINCIPAL" } as never;
    const c = await createCashier(office, { firstName: "Cash", phone: randomPhone() });
    const d = await createDriver(office, { firstName: "Van", phone: randomPhone() });
    for (const x of [t, s, c, d]) {
      expect(x.temporaryPassword).toMatch(TEMP);
      await opens(x.uniqueId, x.temporaryPassword!);
    }
    // Shown once: reading the teacher again does not bring it back.
    expect((await request(app).get(`${base}/teachers/${t.id}`).set(as(admin))).body.data.temporaryPassword).toBeUndefined();
    const text = lastSmsTo(t.phone) ?? "";
    expect(text).not.toMatch(/code we text you/);
  });

  it("a student and the new parent each get one; an existing parent keeps their password", async () => {
    const parent = { firstName: "Imran", phone: randomPhone() };
    const body = { firstName: "Ali", ...cls, parent };
    const first = (await request(app).post(`${base}/students`).set(as(admin)).send(body)).body.data.credentials;
    await opens(first.studentId, first.studentPassword);
    await opens(first.parentId, first.parentPassword);
    const second = (await request(app).post(`${base}/students`).set(as(admin)).send({ ...body, firstName: "Sara" })).body.data.credentials;
    expect(second).toMatchObject({ parentIsNew: false, parentPassword: null });
    expect(second.studentPassword).toMatch(TEMP);
  });

  it("a parent added alone gets one, unless the office typed a password", async () => {
    const st = await request(app).post(`${base}/students`).set(as(admin)).send({ firstName: "Omar", ...cls, parent: { firstName: "Baba", phone: randomPhone() } });
    const studentId = st.body.data.id;
    const a = (await request(app).post(`${base}/parents`).set(as(admin)).send({ firstName: "Ammi", phone: randomPhone(), studentId, relation: "MOTHER" })).body.data;
    await opens(a.uniqueId, a.temporaryPassword);
    const b = (await request(app).post(`${base}/parents`).set(as(admin)).send({ firstName: "Chacha", phone: randomPhone(), studentId, relation: "GUARDIAN", password: "Chacha#2027" })).body.data;
    expect(b.temporaryPassword).toBeNull();
    await opens(b.uniqueId, "Chacha#2027");
  });

  it("a file: every new person has an own password in the result", async () => {
    const c = await prisma.class.findUniqueOrThrow({ where: { id: cls.classId }, include: { sections: true } });
    const row = { firstName: "File", className: c.name, sectionName: c.sections[0].name, guardianName: "File Father", guardianPhone: randomPhone().replace("+92", "0") };
    const r = await importService.importStudents(school.id, [row, { ...row, firstName: "Second" }]);
    expect(r.imported).toBe(2);
    expect(r.created[0].temporaryPassword).toMatch(TEMP);
    expect(r.created[0].parentPassword).toMatch(TEMP);
    expect(r.created[1].temporaryPassword).not.toBe(r.created[0].temporaryPassword);
    expect(r.created[1].parentPassword).toBeUndefined(); // same father, already there
    await opens(r.created[0].uniqueId, r.created[0].temporaryPassword!);
    const t = await importService.importTeachers(school.id, [{ firstName: "T", phone: randomPhone().replace("+92", "0") }]);
    await opens(t.created[0].uniqueId, t.created[0].temporaryPassword!);
  });
});

describe("with SMS nothing changes", () => {
  it("no temporary password, the text names the button as the site does", async () => {
    const phone = randomPhone();
    const t = (await request(app).post(`${base}/teachers`).set(as(admin)).send({ firstName: "Nida", phone })).body.data;
    expect(t).toMatchObject({ temporaryPassword: null, passwordSetupRequired: true });
    expect(lastSmsTo(t.phone)).toContain('"First time here?"');
  });
});

describe("before saving a person: warnings, never a refusal (O6 / O12 / O13)", () => {
  const check = (body: Record<string, unknown>, u = admin) => request(app).post(`${base}/people-check`).set(as(u)).send(body);

  it("a second teacher with the same phone, a second student with the same B-Form", async () => {
    const phone = randomPhone();
    const t = (await request(app).post(`${base}/teachers`).set(as(admin)).send({ firstName: "Hina", lastName: "Shah", phone })).body.data;
    const w = (await check({ kind: "TEACHER", phone })).body.data.warnings;
    expect(w).toEqual([{ code: "SAME_PHONE", person: { id: t.id, uniqueId: t.uniqueId, fullName: "Hina Shah", isActive: true } }]);
    expect((await check({ kind: "TEACHER", phone, exceptId: t.id })).body.data.warnings).toEqual([]);
    const bForm = randomCnic();
    await request(app).post(`${base}/students`).set(as(admin)).send({ firstName: "Zoya", bForm, ...cls, parent: { firstName: "P", phone: randomPhone() } });
    expect((await check({ kind: "STUDENT", bForm })).body.data.warnings[0]).toMatchObject({ code: "SAME_BFORM", person: { fullName: "Zoya" } });
    // Another school's people are never named.
    const other = await createSchool();
    const otherAdmin = await createUser(other, "ADMIN");
    expect((await check({ kind: "STUDENT", bForm }, otherAdmin)).body.data.warnings).toEqual([]);
    // A warning only: the second one can still be saved.
    expect((await request(app).post(`${base}/teachers`).set(as(admin)).send({ firstName: "Twin", phone })).status).toBe(201);
  });

  it("a full section: when adding and when moving in, not for someone who already sits there", async () => {
    const small = (await request(app).post(`${base}/classes`).set(as(admin)).send({ name: `Small ${Date.now()}`, academicYear: "2026-27", capacity: 1, sections: ["A", "B"] })).body.data;
    const [a, b] = small.sections;
    const add = (sectionId: string) => request(app).post(`${base}/students`).set(as(admin)).send({ firstName: "Seat", classId: small.id, sectionId, parent: { firstName: "P", phone: randomPhone() } });
    expect((await check({ kind: "STUDENT", sectionId: a.id })).body.data.warnings).toEqual([]);
    const sitting = (await add(a.id)).body.data;
    expect((await check({ kind: "STUDENT", sectionId: a.id })).body.data.warnings).toEqual([{ code: "SECTION_FULL", className: small.name, sectionName: "A", count: 1, capacity: 1 }]);
    expect((await check({ kind: "STUDENT", sectionId: a.id, exceptId: sitting.id })).body.data.warnings).toEqual([]);
    expect((await check({ kind: "STUDENT", sectionId: b.id })).body.data.warnings).toEqual([]);
    expect((await add(a.id)).status).toBe(201);
    // Two children in a class made for two: section B has a free seat, the class has none.
    expect((await check({ kind: "STUDENT", sectionId: b.id })).body.data.warnings[0]).toMatchObject({ code: "CLASS_FULL", sectionName: null, count: 2, capacity: 2 });
  });
});
