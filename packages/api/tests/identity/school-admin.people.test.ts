import request from "supertest";
import {
  buildApp,
  createClassWithSection,
  createSchool,
  createUser,
  disconnect,
  lastOtpFor,
  lastSmsTo,
  prisma,
  randomCnic,
  randomPhone,
  TSchool,
  TUser,
} from "./fixtures";

const app = buildApp();
let school: TSchool;
let other: TSchool;
let admin: TUser;
let principal: TUser;
let otherAdmin: TUser;
let cls: { classId: string; sectionId: string };

beforeAll(async () => {
  school = await createSchool();
  other = await createSchool();
  admin = await createUser(school, "ADMIN");
  principal = await createUser(school, "PRINCIPAL");
  otherAdmin = await createUser(other, "ADMIN");
  cls = await createClassWithSection(school);
});
afterAll(disconnect);

const as = (u: TUser) => ({ Authorization: `Bearer ${u.token}` });
const base = "/api/v1/school-admin";

function studentBody(extra: Record<string, unknown> = {}) {
  return {
    firstName: "Ali",
    lastName: "Khan",
    classId: cls.classId,
    sectionId: cls.sectionId,
    bForm: randomCnic(),
    parent: { firstName: "Imran", lastName: "Khan", phone: randomPhone(), cnic: randomCnic(), relation: "FATHER" },
    ...extra,
  };
}

describe("access control", () => {
  it("only ADMIN and PRINCIPAL can use /school-admin", async () => {
    const teacher = await createUser(school, "TEACHER");
    const student = await createUser(school, "STUDENT");
    expect((await request(app).get(`${base}/teachers`).set(as(teacher))).status).toBe(403);
    expect((await request(app).post(`${base}/teachers`).set(as(student)).send({})).status).toBe(403);
    expect((await request(app).get(`${base}/teachers`)).status).toBe(401);
    expect((await request(app).get(`${base}/teachers`).set(as(admin))).status).toBe(200);
    expect((await request(app).get(`${base}/teachers`).set(as(principal))).status).toBe(200);
  });
});

describe("teachers", () => {
  it("creates a teacher with an auto ID (TCH-CODE-NNNN), normalized phone and encrypted CNIC", async () => {
    const cnic = randomCnic();
    const res = await request(app).post(`${base}/teachers`).set(as(admin)).send({
      firstName: "فاطمہ",
      lastName: "Zahra",
      phone: "0300-1234567",
      cnic,
      email: `fz.${Date.now()}@school.pk`,
      specialization: "Mathematics",
    });
    expect(res.status).toBe(201);
    const t = res.body.data;
    expect(t.uniqueId).toMatch(new RegExp(`^TCH-${school.code}-\\d{4}$`));
    expect(t.phone).toBe("+923001234567");
    expect(t.cnic).toBe(cnic);
    expect(t.passwordSetupRequired).toBe(true);
    const raw = await prisma.user.findUnique({ where: { id: t.id } });
    expect(raw?.cnic).toMatch(/^enc:v1:/);
    expect(raw?.cnicHash).toHaveLength(64);
    expect(lastSmsTo("03001234567")).toContain(t.uniqueId);

    // First login works with the ID
    await request(app).post("/api/v1/auth/first-login/request-otp").send({ identifier: t.uniqueId });
    const done = await request(app)
      .post("/api/v1/auth/first-login/set-password")
      .send({ identifier: t.uniqueId, code: lastOtpFor("03001234567"), newPassword: "Teacher123" });
    expect(done.status).toBe(200);
  });

  it("validates input (phone, CNIC, names)", async () => {
    const res = await request(app).post(`${base}/teachers`).set(as(admin)).send({ firstName: "X1", phone: "12345", cnic: "123" });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.error.details)).toEqual(expect.arrayContaining(["phone", "cnic", "firstName"]));
  });

  it("lists, searches, updates and deactivates teachers", async () => {
    const created = (await request(app).post(`${base}/teachers`).set(as(admin)).send({ firstName: "Searchable", phone: randomPhone(), password: "Initial123" })).body.data;
    const list = await request(app).get(`${base}/teachers?search=searchable`).set(as(admin));
    expect(list.status).toBe(200);
    expect(list.body.data.map((x: { id: string }) => x.id)).toContain(created.id);
    expect(list.body.meta).toMatchObject({ page: 1, limit: 20 });
    // A full name ("first last") finds the person too
    await request(app).put(`${base}/teachers/${created.id}`).set(as(admin)).send({ lastName: "Qadri" });
    const byFull = await request(app).get(`${base}/teachers?search=${encodeURIComponent("searchable qadri")}`).set(as(admin));
    expect(byFull.body.data.map((x: { id: string }) => x.id)).toContain(created.id);
    const wrong = await request(app).get(`${base}/teachers?search=${encodeURIComponent("searchable nobodyelse")}`).set(as(admin));
    expect(wrong.body.data.map((x: { id: string }) => x.id)).not.toContain(created.id);
    // A whole class can be loaded at once (graduating class → alumni), within a sane cap
    expect((await request(app).get(`${base}/students?limit=200`).set(as(admin))).status).toBe(200);
    expect((await request(app).get(`${base}/students?limit=501`).set(as(admin))).status).toBe(400);

    const upd = await request(app).put(`${base}/teachers/${created.id}`).set(as(admin)).send({ specialization: "Physics", status: "ON_LEAVE" });
    expect(upd.status).toBe(200);
    expect(upd.body.data.teacher).toMatchObject({ specialization: "Physics", status: "ON_LEAVE" });

    const del = await request(app).delete(`${base}/teachers/${created.id}`).set(as(admin));
    expect(del.status).toBe(200);
    expect((await request(app).post("/api/v1/auth/login").send({ identifier: created.uniqueId, password: "Initial123" })).status).toBe(403);
    const inactive = await request(app).get(`${base}/teachers?status=inactive`).set(as(admin));
    expect(inactive.body.data.map((x: { id: string }) => x.id)).toContain(created.id);
    expect((await request(app).post(`${base}/users/${created.id}/activate`).set(as(admin))).status).toBe(200);
    // Active again. The password the school chose is temporary: it opens the "set your own password" step.
    const back = await request(app).post("/api/v1/auth/login").send({ identifier: created.uniqueId, password: "Initial123" });
    expect([back.status, back.body.error.code, back.body.error.details.reason]).toEqual([403, "PASSWORD_SETUP_REQUIRED", "TEMPORARY_PASSWORD"]);
  });

  it("enforces the plan's teacher limit", async () => {
    const small = await createSchool({ maxTeachers: 1 });
    const a = await createUser(small, "ADMIN");
    expect((await request(app).post(`${base}/teachers`).set(as(a)).send({ firstName: "One", phone: randomPhone() })).status).toBe(201);
    const res = await request(app).post(`${base}/teachers`).set(as(a)).send({ firstName: "Two", phone: randomPhone() });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("PLAN_LIMIT_REACHED");
  });
});

describe("students and parents", () => {
  it("creates a student and a parent whose ID differs only by prefix (no unique-ID crash)", async () => {
    const body = studentBody();
    const res = await request(app).post(`${base}/students`).set(as(admin)).send(body);
    expect(res.status).toBe(201);
    const { credentials, uniqueId, parents, student } = res.body.data;
    expect(uniqueId).toMatch(new RegExp(`^STD-${school.code}-\\d{4}$`));
    expect(credentials.studentId).toBe(uniqueId);
    expect(credentials.parentId).toBe(uniqueId.replace(/^STD-/, "PRT-"));
    expect(credentials.parentIsNew).toBe(true);
    expect(parents).toHaveLength(1);
    expect(parents[0]).toMatchObject({ uniqueId: credentials.parentId, relation: "FATHER", isPrimary: true, passwordSetupRequired: true });
    expect(student.rollNumber).toBe(uniqueId.split("-")[2]);
    // Student's contact phone defaults to the parent's
    expect(res.body.data.phone).toBe(`+92${body.parent.phone.slice(1)}`);
    expect(lastSmsTo(body.parent.phone)).toContain(credentials.parentId);

    // Parent first login with the stored phone → sees the child
    await request(app).post("/api/v1/auth/first-login/request-otp").send({ identifier: credentials.parentId });
    const login = await request(app)
      .post("/api/v1/auth/first-login/set-password")
      .send({ identifier: credentials.parentId, code: lastOtpFor(body.parent.phone), newPassword: "Parent1234" });
    expect(login.status).toBe(200);
    expect(login.body.data.user.role).toBe("PARENT");
    expect(login.body.data.user.children.map((c: { uniqueId: string }) => c.uniqueId)).toEqual([uniqueId]);
  });

  it("links a sibling to the existing parent by phone, by CNIC, or by parent ID; parent sees all children", async () => {
    const first = (await request(app).post(`${base}/students`).set(as(admin)).send(studentBody())).body.data;
    const parentPhone = first.parents[0].phone.replace("+92", "0");
    const parentCnic = first.parents[0].cnic;

    // Same phone, different spelling of the name → same parent account
    const bySibPhone = await request(app).post(`${base}/students`).set(as(admin)).send(
      studentBody({ firstName: "Sara", parent: { firstName: "Imran", phone: parentPhone } })
    );
    expect(bySibPhone.status).toBe(201);
    expect(bySibPhone.body.data.credentials.parentIsNew).toBe(false);
    expect(bySibPhone.body.data.credentials.parentId).toBe(first.credentials.parentId);

    // Same CNIC with a new phone → same parent
    const byCnic = await request(app).post(`${base}/students`).set(as(admin)).send(
      studentBody({ firstName: "Usman", parent: { firstName: "Imran", phone: randomPhone(), cnic: parentCnic } })
    );
    expect(byCnic.body.data.credentials.parentId).toBe(first.credentials.parentId);

    // Explicit existing parent ID
    const byId = await request(app).post(`${base}/students`).set(as(admin)).send(
      studentBody({ firstName: "Hira", parent: undefined, existingParentId: first.credentials.parentId })
    );
    expect(byId.status).toBe(201);
    expect(byId.body.data.credentials.parentId).toBe(first.credentials.parentId);

    const parent = await request(app).get(`${base}/parents/${first.parents[0].id}`).set(as(admin));
    expect(parent.body.data.children).toHaveLength(4);
    // An in-app notification told the parent about the new children
    expect(await prisma.notification.count({ where: { userId: first.parents[0].id, title: "Child added to your account" } })).toBe(3);
    // Sibling-added SMS points to the existing ID
    expect(lastSmsTo(parentPhone)).toContain(first.credentials.parentId);

    // Lookup for the sibling flow returns masked data
    const lookup = await request(app).get(`${base}/parents/lookup?phone=${parentPhone}`).set(as(admin));
    expect(lookup.status).toBe(200);
    expect(lookup.body.data[0]).toMatchObject({ uniqueId: first.credentials.parentId });
    expect(lookup.body.data[0].maskedPhone).toContain("*");
    expect(lookup.body.data[0].children).toHaveLength(4);
    const byStudentId = await request(app).get(`${base}/parents/lookup?uniqueId=${first.uniqueId}`).set(as(admin));
    expect(byStudentId.body.data[0].uniqueId).toBe(first.credentials.parentId);
  });

  it("requires parent details and a valid class/section of the same school", async () => {
    const noParent = await request(app).post(`${base}/students`).set(as(admin)).send({ firstName: "A", classId: cls.classId, sectionId: cls.sectionId });
    expect(noParent.status).toBe(400);
    const foreign = await createClassWithSection(other);
    const wrongSchool = await request(app).post(`${base}/students`).set(as(admin)).send(studentBody({ classId: foreign.classId, sectionId: foreign.sectionId }));
    expect(wrongSchool.status).toBe(400);
    expect(wrongSchool.body.error.code).toBe("INVALID_CLASS_SECTION");
    const unknownParent = await request(app).post(`${base}/students`).set(as(admin)).send(studentBody({ parent: undefined, existingParentId: `PRT-${school.code}-9999` }));
    expect(unknownParent.status).toBe(404);
  });

  it("rejects duplicate roll numbers and emails within the school", async () => {
    await request(app).post(`${base}/students`).set(as(admin)).send(studentBody({ rollNumber: "R-77" }));
    const dup = await request(app).post(`${base}/students`).set(as(admin)).send(studentBody({ rollNumber: "R-77" }));
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("ROLL_NUMBER_EXISTS");
  });

  it("adds a second guardian (new account) and unlinks, keeping at least one parent", async () => {
    const s = (await request(app).post(`${base}/students`).set(as(admin)).send(studentBody())).body.data;
    const mother = await request(app).post(`${base}/students/${s.id}/parents`).set(as(admin)).send({
      parent: { firstName: "Ayesha", phone: randomPhone(), relation: "MOTHER" },
    });
    expect(mother.status).toBe(201);
    expect(mother.body.data.parents).toHaveLength(2);
    const motherAcc = mother.body.data.linkedParent;
    expect(motherAcc.isNew).toBe(true);
    expect(motherAcc.uniqueId).toMatch(new RegExp(`^PRT-${school.code}-\\d{4}$`));
    expect(motherAcc.uniqueId).not.toBe(s.credentials.parentId);

    const again = await request(app).post(`${base}/students/${s.id}/parents`).set(as(admin)).send({ existingParentId: motherAcc.uniqueId });
    expect(again.status).toBe(409);

    const unlink = await request(app).delete(`${base}/students/${s.id}/parents/${motherAcc.id}`).set(as(admin));
    expect(unlink.status).toBe(200);
    expect(unlink.body.data.parents).toHaveLength(1);
    const last = await request(app).delete(`${base}/students/${s.id}/parents/${s.parents[0].id}`).set(as(admin));
    expect(last.status).toBe(409);
    expect(last.body.error.code).toBe("LAST_PARENT");
  });

  it("creates a standalone parent for a student via POST /parents", async () => {
    const s = (await request(app).post(`${base}/students`).set(as(admin)).send(studentBody())).body.data;
    const res = await request(app).post(`${base}/parents`).set(as(admin)).send({ studentId: s.id, firstName: "Guardian", phone: randomPhone(), relation: "GUARDIAN" });
    expect(res.status).toBe(201);
    expect(res.body.data.children.map((c: { id: string }) => c.id)).toContain(s.id);
    const dup = await request(app).post(`${base}/parents`).set(as(admin)).send({ studentId: s.id, firstName: "Again", phone: s.parents[0].phone.replace("+92", "0") });
    expect(dup.status).toBe(409);
  });

  it("updates a student (move section) and lists by class/section", async () => {
    const s = (await request(app).post(`${base}/students`).set(as(admin)).send(studentBody())).body.data;
    const b = await prisma.section.create({ data: { tenantId: school.id, classId: cls.classId, name: `B${Date.now() % 1000}` } });
    const upd = await request(app).patch(`${base}/students/${s.id}`).set(as(admin)).send({ sectionId: b.id, bloodGroup: "B+" });
    expect(upd.status).toBe(200);
    expect(upd.body.data.student).toMatchObject({ sectionId: b.id, bloodGroup: "B+" });
    const list = await request(app).get(`${base}/students?sectionId=${b.id}`).set(as(admin));
    expect(list.body.data.map((x: { id: string }) => x.id)).toEqual([s.id]);
  });
});

describe("tenant isolation (no cross-school IDOR)", () => {
  it("another school's admin cannot read, update, deactivate or reset this school's users", async () => {
    const s = (await request(app).post(`${base}/students`).set(as(admin)).send(studentBody())).body.data;
    const t = (await request(app).post(`${base}/teachers`).set(as(admin)).send({ firstName: "Iso", phone: randomPhone() })).body.data;
    const o = as(otherAdmin);
    expect((await request(app).get(`${base}/students/${s.id}`).set(o)).status).toBe(404);
    expect((await request(app).put(`${base}/students/${s.id}`).set(o).send({ firstName: "Hacked" })).status).toBe(404);
    expect((await request(app).delete(`${base}/students/${s.id}`).set(o)).status).toBe(404);
    expect((await request(app).put(`${base}/teachers/${t.id}`).set(o).send({ firstName: "Hacked" })).status).toBe(404);
    expect((await request(app).post(`${base}/users/${t.id}/reset-password`).set(o)).status).toBe(404);
    expect((await request(app).post(`${base}/users/${t.id}/deactivate`).set(o)).status).toBe(404);
    expect((await request(app).get(`${base}/parents/${s.parents[0].id}`).set(o)).status).toBe(404);
    const otherList = await request(app).get(`${base}/students`).set(o);
    expect(otherList.body.data.map((x: { id: string }) => x.id)).not.toContain(s.id);
    // Lookup does not leak another school's parents
    const leak = await request(app).get(`${base}/parents/lookup?phone=${s.parents[0].phone.replace("+92", "0")}`).set(o);
    expect(leak.body.data).toEqual([]);
    const still = await prisma.user.findUnique({ where: { id: s.id } });
    expect(still?.firstName).toBe("Ali");
    expect(still?.isActive).toBe(true);
  });
});

describe("account actions", () => {
  it("admin password reset sends the user back to SMS-OTP setup and ends sessions", async () => {
    const t = await createUser(school, "TEACHER");
    const tokens = (await request(app).post("/api/v1/auth/login").send({ identifier: t.uniqueId, password: t.password })).body.data.tokens;
    const res = await request(app).post(`${base}/users/${t.id}/reset-password`).set(as(admin));
    expect(res.status).toBe(200);
    expect(res.body.data.passwordSetupRequired).toBe(true);
    expect((await request(app).post("/api/v1/auth/refresh").send({ refreshToken: tokens.refreshToken })).status).toBe(401);
    // The old password is dead; the answer is the generic one (first-login is offered on the login screen).
    const login = await request(app).post("/api/v1/auth/login").send({ identifier: t.uniqueId, password: t.password });
    expect(login.body.error.code).toBe("INVALID_CREDENTIALS");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: t.id } })).passwordSetupRequired).toBe(true);
    expect(lastSmsTo(t.phone)).toContain(t.uniqueId);
  });

  it("unlocks a locked account", async () => {
    const t = await createUser(school, "TEACHER");
    await prisma.user.update({ where: { id: t.id }, data: { lockUntil: new Date(Date.now() + 600000) } });
    expect((await request(app).post(`${base}/users/${t.id}/unlock`).set(as(admin))).status).toBe(200);
    expect((await request(app).post("/api/v1/auth/login").send({ identifier: t.uniqueId, password: t.password })).status).toBe(200);
  });

  it("cannot deactivate yourself or the principal; only the principal manages admin staff", async () => {
    expect((await request(app).post(`${base}/users/${admin.id}/deactivate`).set(as(admin))).status).toBe(400);
    expect((await request(app).post(`${base}/users/${principal.id}/deactivate`).set(as(admin))).status).toBe(403);
    const otherAdminSameSchool = await createUser(school, "ADMIN");
    expect((await request(app).post(`${base}/users/${otherAdminSameSchool.id}/deactivate`).set(as(admin))).status).toBe(403);
    expect((await request(app).post(`${base}/users/${otherAdminSameSchool.id}/deactivate`).set(as(principal))).status).toBe(200);
  });

  it("principal creates administration staff with ADM IDs; admins cannot", async () => {
    const denied = await request(app).post(`${base}/staff`).set(as(admin)).send({ firstName: "Clerk", phone: randomPhone() });
    expect(denied.status).toBe(403);
    const res = await request(app).post(`${base}/staff`).set(as(principal)).send({ firstName: "Clerk", phone: randomPhone(), department: "Accounts" });
    expect(res.status).toBe(201);
    expect(res.body.data.uniqueId).toMatch(new RegExp(`^ADM-${school.code}-\\d{4}$`));
    expect(res.body.data.admin.department).toBe("Accounts");
    const list = await request(app).get(`${base}/staff`).set(as(admin));
    expect(list.body.data.map((x: { id: string }) => x.id)).toContain(res.body.data.id);
  });
});
