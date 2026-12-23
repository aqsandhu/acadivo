import request from "supertest";
import { buildApp, createSchool, createUser, disconnect, prisma, randomPhone, randomCnic, TSchool, TUser } from "./fixtures";

const app = buildApp();
let school: TSchool;
let other: TSchool;
let admin: TUser;
let otherAdmin: TUser;

beforeAll(async () => {
  school = await createSchool();
  other = await createSchool();
  admin = await createUser(school, "ADMIN");
  otherAdmin = await createUser(other, "ADMIN");
});
afterAll(disconnect);

const as = (u: TUser) => ({ Authorization: `Bearer ${u.token}` });
const base = "/api/v1/school-admin";

describe("classes and sections", () => {
  it("creates a class with sections, lists and updates it", async () => {
    const res = await request(app).post(`${base}/classes`).set(as(admin)).send({ name: "Class 6", grade: "6", academicYear: "2026-27", sections: ["a", "B", "b"] });
    expect(res.status).toBe(201);
    expect(res.body.data.sections.map((s: { name: string }) => s.name)).toEqual(["A", "B"]);
    const dup = await request(app).post(`${base}/classes`).set(as(admin)).send({ name: "Class 6", grade: "6", academicYear: "2026-27" });
    expect(dup.status).toBe(409);

    const c = res.body.data;
    const addSec = await request(app).post(`${base}/classes/${c.id}/sections`).set(as(admin)).send({ name: "C" });
    expect(addSec.status).toBe(201);
    expect((await request(app).post(`${base}/sections`).set(as(admin)).send({ classId: c.id, name: "c" })).status).toBe(409);

    const list = await request(app).get(`${base}/classes`).set(as(admin));
    expect(list.body.data.find((x: { id: string }) => x.id === c.id).sections).toHaveLength(3);
    const upd = await request(app).patch(`${base}/classes/${c.id}`).set(as(admin)).send({ roomNumber: "R-12" });
    expect(upd.body.data.roomNumber).toBe("R-12");
    const secs = await request(app).get(`${base}/sections?classId=${c.id}`).set(as(admin));
    expect(secs.body.data).toHaveLength(3);
  });

  it("refuses to delete a class or section that has students; deletes empty ones", async () => {
    const c = (await request(app).post(`${base}/classes`).set(as(admin)).send({ name: "Class 7", grade: "7", academicYear: "2026-27", sections: ["A", "B"] })).body.data;
    const [a, b] = c.sections;
    await request(app).post(`${base}/students`).set(as(admin)).send({
      firstName: "Zain", classId: c.id, sectionId: a.id, parent: { firstName: "Asif", phone: randomPhone(), cnic: randomCnic() },
    });
    expect((await request(app).delete(`${base}/sections/${a.id}`).set(as(admin))).status).toBe(409);
    expect((await request(app).delete(`${base}/classes/${c.id}`).set(as(admin))).status).toBe(409);
    expect((await request(app).delete(`${base}/sections/${b.id}`).set(as(admin))).status).toBe(200);
    // A deleted section name can be re-created
    expect((await request(app).post(`${base}/sections`).set(as(admin)).send({ classId: c.id, name: "B" })).status).toBe(201);
    const empty = (await request(app).post(`${base}/classes`).set(as(admin)).send({ name: "Empty", grade: "1", academicYear: "2026-27", sections: ["A"] })).body.data;
    expect((await request(app).delete(`${base}/classes/${empty.id}`).set(as(admin))).status).toBe(200);
    expect((await request(app).get(`${base}/classes/${empty.id}`).set(as(admin))).status).toBe(404);
  });

  it("lists classes in counting order (grade is text: Class 5 before Class 10)", async () => {
    const own = await createSchool();
    const a = await createUser(own, "ADMIN");
    for (const [name, grade] of [["Class 10", "10"], ["Class 9", "9"], ["Class 5", "5"]])
      await request(app).post(`${base}/classes`).set(as(a)).send({ name, grade, academicYear: "2026-27", sections: ["B", "A"] });
    const list = await request(app).get(`${base}/classes`).set(as(a));
    expect(list.body.data.map((c: { name: string }) => c.name)).toEqual(["Class 5", "Class 9", "Class 10"]);
    const secs = await request(app).get(`${base}/sections`).set(as(a));
    expect(secs.body.data.map((s: { class: { name: string }; name: string }) => `${s.class.name}${s.name}`)).toEqual(["Class 5A", "Class 5B", "Class 9A", "Class 9B", "Class 10A", "Class 10B"]);
  });

  it("is tenant-scoped", async () => {
    const c = (await request(app).post(`${base}/classes`).set(as(admin)).send({ name: "Class 8", grade: "8", academicYear: "2026-27", sections: ["A"] })).body.data;
    expect((await request(app).get(`${base}/classes/${c.id}`).set(as(otherAdmin))).status).toBe(404);
    expect((await request(app).put(`${base}/classes/${c.id}`).set(as(otherAdmin)).send({ name: "X" })).status).toBe(404);
    expect((await request(app).delete(`${base}/sections/${c.sections[0].id}`).set(as(otherAdmin))).status).toBe(404);
    expect((await request(app).post(`${base}/sections`).set(as(otherAdmin)).send({ classId: c.id, name: "Z" })).status).toBe(404);
  });
});

describe("subjects and teacher assignment", () => {
  it("CRUDs subjects with unique codes", async () => {
    const res = await request(app).post(`${base}/subjects`).set(as(admin)).send({ name: "Urdu", code: "urd" });
    expect(res.status).toBe(201);
    expect(res.body.data.code).toBe("URD");
    expect((await request(app).post(`${base}/subjects`).set(as(admin)).send({ name: "Urdu 2", code: "URD" })).status).toBe(409);
    expect((await request(app).patch(`${base}/subjects/${res.body.data.id}`).set(as(admin)).send({ creditHours: 4 })).body.data.creditHours).toBe(4);
    expect((await request(app).get(`${base}/subjects?search=urd`).set(as(admin))).body.data).toHaveLength(1);
    expect((await request(app).delete(`${base}/subjects/${res.body.data.id}`).set(as(admin))).status).toBe(200);
    expect((await request(app).get(`${base}/subjects?search=urd`).set(as(admin))).body.data).toHaveLength(0);
  });

  it("assigns subject teachers (one per subject per section) and class teachers", async () => {
    const c = (await request(app).post(`${base}/classes`).set(as(admin)).send({ name: "Class 9", grade: "9", academicYear: "2026-27", sections: ["A", "B"] })).body.data;
    const subj = (await request(app).post(`${base}/subjects`).set(as(admin)).send({ name: "Physics", code: `PHY${Date.now() % 1000}` })).body.data;
    const t1 = await createUser(school, "TEACHER");
    const t2 = await createUser(school, "TEACHER");
    const body = { teacherId: t1.id, subjectId: subj.id, classId: c.id, sectionId: c.sections[0].id };
    const a1 = await request(app).post(`${base}/assignments`).set(as(admin)).send(body);
    expect(a1.status).toBe(201);
    expect(a1.body.data.academicYear).toBe("2026-27");
    // Re-assigning to another teacher replaces the first
    const a2 = await request(app).post(`${base}/assign-subject`).set(as(admin)).send({ ...body, teacherId: t2.id });
    expect(a2.status).toBe(201);
    const list = await request(app).get(`${base}/assignments?sectionId=${c.sections[0].id}`).set(as(admin));
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].teacher.userId).toBe(t2.id);
    expect((await request(app).delete(`${base}/assignments/${list.body.data[0].id}`).set(as(admin))).status).toBe(200);
    expect((await request(app).get(`${base}/assignments?sectionId=${c.sections[0].id}`).set(as(admin))).body.data).toHaveLength(0);

    // Class teachers: one per section
    const ct = await request(app).put(`${base}/sections/${c.sections[0].id}/class-teacher`).set(as(admin)).send({ teacherId: t1.id });
    expect(ct.status).toBe(200);
    expect(ct.body.data.sections[0].classTeacher.id).toBe(t1.id);
    const ct2 = await request(app).put(`${base}/sections/${c.sections[1].id}/class-teacher`).set(as(admin)).send({ teacherId: t2.id });
    expect(ct2.body.data.sections[1].classTeacher.id).toBe(t2.id);
    const teacher1 = await prisma.teacher.findUnique({ where: { userId: t1.id } });
    expect(teacher1).toMatchObject({ isClassTeacher: true, assignedSectionId: c.sections[0].id });
    const cleared = await request(app).put(`${base}/sections/${c.sections[0].id}/class-teacher`).set(as(admin)).send({ teacherId: null });
    expect(cleared.body.data.sections[0].classTeacher).toBeNull();
  });

  it("rejects assignments with another school's teacher or subject", async () => {
    const c = (await request(app).post(`${base}/classes`).set(as(admin)).send({ name: "Class 10", grade: "10", academicYear: "2026-27", sections: ["A"] })).body.data;
    const subj = (await request(app).post(`${base}/subjects`).set(as(admin)).send({ name: "Chemistry", code: `CHM${Date.now() % 1000}` })).body.data;
    const foreignTeacher = await createUser(other, "TEACHER");
    const res = await request(app).post(`${base}/assignments`).set(as(admin)).send({ teacherId: foreignTeacher.id, subjectId: subj.id, classId: c.id, sectionId: c.sections[0].id });
    expect(res.status).toBe(404);
    const ct = await request(app).put(`${base}/sections/${c.sections[0].id}/class-teacher`).set(as(admin)).send({ teacherId: foreignTeacher.id });
    expect(ct.status).toBe(404);
  });
});

describe("settings", () => {
  it("stores per-school settings", async () => {
    expect((await request(app).put(`${base}/settings`).set(as(admin)).send({ settings: { attendanceCutoff: "09:00", lateFee: 100 } })).status).toBe(200);
    const res = await request(app).put(`${base}/settings`).set(as(admin)).send({ key: "smsEnabled", value: true, category: "COMMUNICATION" });
    expect(res.body.data.smsEnabled).toMatchObject({ value: "true", category: "COMMUNICATION" });
    const got = await request(app).get(`${base}/settings`).set(as(admin));
    expect(got.body.data.lateFee.value).toBe("100");
    expect((await request(app).get(`${base}/settings`).set(as(otherAdmin))).body.data.lateFee).toBeUndefined();
  });
});
