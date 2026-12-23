import request from "supertest";
import { buildApp, createSchool, createUser, disconnect, prisma, randomCnic, randomPhone, TSchool, TUser } from "./fixtures";
import { listVisibleAnnouncements, archiveExpiredAnnouncements } from "../../src/modules/school-admin/school-admin.service";
import { dateFromKey, schoolDateKey } from "../../src/modules/academic-common/dates";

const app = buildApp();
let school: TSchool;
let other: TSchool;
let admin: TUser;
let principal: TUser;
let otherAdmin: TUser;
let classA: { id: string; sections: Array<{ id: string; name: string }> };
let classB: { id: string; sections: Array<{ id: string; name: string }> };
let teacherA: TUser;
let teacherB: TUser;
const studentsA: Array<{ id: string; parentId: string }> = [];
let studentB: { id: string; parentId: string };

const as = (u: TUser) => ({ Authorization: `Bearer ${u.token}` });
const base = "/api/v1/school-admin";

async function addStudent(classId: string, sectionId: string) {
  const res = await request(app).post(`${base}/students`).set(as(admin)).send({
    firstName: "Student",
    classId,
    sectionId,
    parent: { firstName: "Parent", phone: randomPhone(), cnic: randomCnic() },
  });
  expect(res.status).toBe(201);
  return { id: res.body.data.id as string, parentId: res.body.data.parents[0].id as string };
}

beforeAll(async () => {
  school = await createSchool();
  other = await createSchool();
  admin = await createUser(school, "ADMIN");
  principal = await createUser(school, "PRINCIPAL");
  otherAdmin = await createUser(other, "ADMIN");
  classA = (await request(app).post(`${base}/classes`).set(as(admin)).send({ name: "Class 3", grade: "3", academicYear: "2026-27", sections: ["A"] })).body.data;
  classB = (await request(app).post(`${base}/classes`).set(as(admin)).send({ name: "Class 4", grade: "4", academicYear: "2026-27", sections: ["A"] })).body.data;
  teacherA = await createUser(school, "TEACHER");
  teacherB = await createUser(school, "TEACHER");
  const subj = (await request(app).post(`${base}/subjects`).set(as(admin)).send({ name: "English", code: `ENG${Date.now() % 1000}` })).body.data;
  await request(app).post(`${base}/assignments`).set(as(admin)).send({ teacherId: teacherA.id, subjectId: subj.id, classId: classA.id, sectionId: classA.sections[0].id });
  await request(app).post(`${base}/assignments`).set(as(admin)).send({ teacherId: teacherB.id, subjectId: subj.id, classId: classB.id, sectionId: classB.sections[0].id });
  studentsA.push(await addStudent(classA.id, classA.sections[0].id), await addStudent(classA.id, classA.sections[0].id));
  studentB = await addStudent(classB.id, classB.sections[0].id);
  await prisma.notification.deleteMany({ where: { tenantId: school.id } });
});
afterAll(disconnect);

const countFor = (userId: string, where: Record<string, unknown> = {}) => prisma.notification.count({ where: { userId, ...where } });

describe("noticeboard", () => {
  it("posts a school-wide notice and notifies everyone except the author", async () => {
    const res = await request(app).post(`${base}/announcements`).set(as(admin)).send({
      title: "Winter vacation",
      content: "School will remain closed from 22 Dec to 1 Jan.",
      category: "HOLIDAY",
      priority: "HIGH",
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ category: "HOLIDAY", audience: "ALL", status: "active", isPinned: false });
    expect(res.body.data.notifiedCount).toBeGreaterThanOrEqual(9); // principal, 2 teachers, 3 students, 3 parents
    const annId = res.body.data.id;
    for (const id of [principal.id, teacherA.id, studentsA[0].id, studentsA[0].parentId, studentB.parentId]) {
      expect(await countFor(id, { type: "ANNOUNCEMENT", data: { path: ["announcementId"], equals: annId } })).toBe(1);
    }
    expect(await countFor(admin.id, { data: { path: ["announcementId"], equals: annId } })).toBe(0);
  });

  it("targets audiences and a class: only those people get it and see it", async () => {
    const res = await request(app).post(`${base}/announcements`).set(as(principal)).send({
      title: "Class 3 exam schedule",
      content: "Mid-term exams start Monday.",
      category: "EXAM",
      audience: ["STUDENT", "PARENT"],
      classId: classA.id,
    });
    expect(res.status).toBe(201);
    const annId = res.body.data.id;
    const got = async (id: string) => countFor(id, { data: { path: ["announcementId"], equals: annId } });
    expect(await got(studentsA[0].id)).toBe(1);
    expect(await got(studentsA[1].parentId)).toBe(1);
    expect(await got(studentB.id)).toBe(0);
    expect(await got(studentB.parentId)).toBe(0);
    expect(await got(teacherA.id)).toBe(0);

    const feed = async (userId: string, role: string) =>
      (await listVisibleAnnouncements({ id: userId, role, tenantId: school.id }, { page: 1, limit: 50 })).items.map((a) => a.id);
    expect(await feed(studentsA[0].id, "STUDENT")).toContain(annId);
    expect(await feed(studentsA[0].parentId, "PARENT")).toContain(annId);
    expect(await feed(studentB.id, "STUDENT")).not.toContain(annId);
    expect(await feed(teacherA.id, "TEACHER")).not.toContain(annId);
    expect(await feed(admin.id, "ADMIN")).toContain(annId);
  });

  it("teacher-only notices reach the class's teachers when class-targeted", async () => {
    const res = await request(app).post(`${base}/announcements`).set(as(admin)).send({
      title: "Staff meeting for Class 4 teachers",
      content: "Room 5 at 2pm",
      audience: ["TEACHER"],
      classId: classB.id,
    });
    const annId = res.body.data.id;
    expect(await countFor(teacherB.id, { data: { path: ["announcementId"], equals: annId } })).toBe(1);
    expect(await countFor(teacherA.id, { data: { path: ["announcementId"], equals: annId } })).toBe(0);
  });

  it("pins (pinned first), archives manually and automatically on expiry", async () => {
    const mk = async (title: string, extra: Record<string, unknown> = {}) =>
      (await request(app).post(`${base}/announcements`).set(as(admin)).send({ title, content: "x", notify: false, ...extra })).body.data;
    const old = await mk("Old notice");
    const pinned = await mk("Pinned notice");
    const expiring = await mk("Expiring", { expiresAt: new Date(Date.now() + 60000).toISOString() });

    expect((await request(app).post(`${base}/announcements/${pinned.id}/pin`).set(as(admin))).body.data.isPinned).toBe(true);
    const list = await request(app).get(`${base}/announcements?limit=100`).set(as(admin));
    expect(list.body.data[0].id).toBe(pinned.id);
    expect((await request(app).get(`${base}/announcements?pinned=true`).set(as(admin))).body.data.map((a: { id: string }) => a.id)).toEqual([pinned.id]);
    expect((await request(app).post(`${base}/announcements/${pinned.id}/unpin`).set(as(admin))).body.data.isPinned).toBe(false);

    // Manual archive
    const arch = await request(app).post(`${base}/announcements/${old.id}/archive`).set(as(admin));
    expect(arch.body.data.status).toBe("archived");
    const active = (await request(app).get(`${base}/announcements?limit=100`).set(as(admin))).body.data.map((a: { id: string }) => a.id);
    expect(active).not.toContain(old.id);
    const archived = (await request(app).get(`${base}/announcements?status=archived&limit=100`).set(as(admin))).body.data.map((a: { id: string }) => a.id);
    expect(archived).toContain(old.id);

    // Automatic archive by expiry
    await prisma.announcement.update({ where: { id: expiring.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await archiveExpiredAnnouncements(school.id)).toBeGreaterThanOrEqual(1);
    const row = await prisma.announcement.findUnique({ where: { id: expiring.id } });
    expect(row?.isArchived).toBe(true);
    expect(row?.archivedAt).not.toBeNull();

    // Restore
    const restored = await request(app).post(`${base}/announcements/${expiring.id}/unarchive`).set(as(admin));
    expect(restored.body.data.status).toBe("active");
    expect(restored.body.data.expiresAt).toBeNull();
  });

  it("updates, filters by category, deletes, and is tenant-scoped", async () => {
    const a = (await request(app).post(`${base}/announcements`).set(as(admin)).send({ title: "Sports day", content: "Friday", category: "EVENT", notify: false })).body.data;
    const upd = await request(app).patch(`${base}/announcements/${a.id}`).set(as(admin)).send({ content: "Saturday", audience: ["STUDENT"] });
    expect(upd.body.data).toMatchObject({ content: "Saturday", audience: ["STUDENT"], targetAudience: "STUDENTS" });
    const events = (await request(app).get(`${base}/announcements?category=EVENT`).set(as(admin))).body.data;
    expect(events.every((e: { category: string }) => e.category === "EVENT")).toBe(true);
    expect((await request(app).get(`${base}/announcements/${a.id}`).set(as(otherAdmin))).status).toBe(404);
    expect((await request(app).delete(`${base}/announcements/${a.id}`).set(as(otherAdmin))).status).toBe(404);
    expect((await request(app).delete(`${base}/announcements/${a.id}`).set(as(admin))).status).toBe(200);
    expect((await request(app).get(`${base}/announcements/${a.id}`).set(as(admin))).status).toBe(404);
  });

  it("validates input", async () => {
    const res = await request(app).post(`${base}/announcements`).set(as(admin)).send({ title: "", content: "x", category: "SPORTS" });
    expect(res.status).toBe(400);
    const foreignClass = await prisma.class.create({ data: { tenantId: other.id, name: "X", grade: "1", academicYear: "2026-27" } });
    const res2 = await request(app).post(`${base}/announcements`).set(as(admin)).send({ title: "t", content: "x", classId: foreignClass.id });
    expect(res2.status).toBe(400);
  });
});

describe("notifications", () => {
  const send = (u: TUser, body: Record<string, unknown>) => request(app).post(`${base}/notifications`).set(as(u)).send({ title: "Hello", body: "Test message", ...body });

  it("individually", async () => {
    const res = await send(admin, { target: { type: "USERS", userIds: [teacherA.id, studentsA[0].parentId] } });
    expect(res.status).toBe(201);
    expect(res.body.data.recipientCount).toBe(2);
    expect(await countFor(teacherA.id, { data: { path: ["batchId"], equals: res.body.data.batchId } })).toBe(1);
  });

  it("rejects recipients from another school", async () => {
    const foreign = await createUser(other, "TEACHER");
    const res = await send(admin, { target: { type: "USERS", userIds: [teacherA.id, foreign.id] } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_RECIPIENTS");
    expect(await countFor(foreign.id)).toBe(0);
  });

  it("collectively: by role, by class (students + parents), by section with teachers, whole school", async () => {
    const byRole = await send(principal, { target: { type: "ROLE", roles: ["TEACHER"] } });
    expect(byRole.body.data.recipientCount).toBe(2);

    const byClass = await send(admin, { target: { type: "CLASS", classId: classA.id } });
    expect(byClass.body.data.recipientCount).toBe(4);
    const batch = byClass.body.data.batchId;
    expect(await countFor(studentB.id, { data: { path: ["batchId"], equals: batch } })).toBe(0);
    expect(await countFor(studentsA[1].parentId, { data: { path: ["batchId"], equals: batch } })).toBe(1);

    const bySection = await send(admin, { target: { type: "SECTION", sectionId: classB.sections[0].id, include: ["PARENT", "TEACHER"] } });
    expect(bySection.body.data.recipientCount).toBe(2);

    const school_ = await send(admin, { target: { type: "SCHOOL" }, priority: "URGENT" });
    expect(school_.body.data.recipientCount).toBe(9); // principal + 2 teachers + 3 students + 3 parents (not the sender)
  });

  it("validates targets and lists sent history grouped by send", async () => {
    expect((await send(admin, { target: { type: "CLASS" } })).status).toBe(400);
    expect((await send(admin, { target: { type: "USERS", userIds: [] } })).status).toBe(400);
    const hist = await request(app).get(`${base}/notifications?limit=50`).set(as(admin));
    expect(hist.status).toBe(200);
    const first = hist.body.data[0];
    expect(first).toHaveProperty("batchId");
    expect(first.recipientCount).toBeGreaterThan(0);
    expect(hist.body.meta.total).toBeGreaterThanOrEqual(4);
  });

  it("sends a fee / dues notice to the student's parents", async () => {
    const res = await request(app).post(`${base}/fee-notices`).set(as(admin)).send({ studentId: studentsA[0].id, amount: 4500, dueDate: "2027-01-10" });
    expect(res.status).toBe(201);
    expect(res.body.data.recipientCount).toBe(1);
    expect(res.body.data.message).toContain("Rs. 4,500");
    expect(await countFor(studentsA[0].parentId, { type: "FEE_DUE" })).toBe(1);
    expect(await countFor(studentsA[0].id, { type: "FEE_DUE" })).toBe(0);
    const both = await request(app).post(`${base}/fee-notices`).set(as(admin)).send({ studentId: studentsA[0].id, notifyStudent: true, message: "Please pay the annual fund." });
    expect(both.body.data.recipientCount).toBe(2);
    expect((await request(app).post(`${base}/fee-notices`).set(as(otherAdmin)).send({ studentId: studentsA[0].id })).status).toBe(404);
  });
});

describe("reports & analytics", () => {
  beforeAll(async () => {
    // School calendar day (Pakistan time), stored as a date-only value — not the server's UTC day.
    const today = dateFromKey(schoolDateKey());
    const sec = classA.sections[0].id;
    await prisma.attendance.createMany({
      data: [
        { tenantId: school.id, studentId: studentsA[0].id, classId: classA.id, sectionId: sec, date: today, status: "PRESENT", markedBy: teacherA.id },
        { tenantId: school.id, studentId: studentsA[1].id, classId: classA.id, sectionId: sec, date: today, status: "ABSENT", markedBy: teacherA.id },
      ],
    });
    const subj = await prisma.subject.findFirst({ where: { tenantId: school.id } });
    const hw = await prisma.homework.create({
      data: { tenantId: school.id, teacherId: teacherA.id, classId: classA.id, sectionId: sec, subjectId: subj!.id, title: "Essay", description: "Write", dueDate: new Date() },
    });
    await prisma.homeworkSubmission.create({ data: { tenantId: school.id, homeworkId: hw.id, studentId: studentsA[0].id, status: "SUBMITTED", submittedAt: new Date() } });
    await prisma.mark.createMany({
      data: [
        { tenantId: school.id, studentId: studentsA[0].id, subjectId: subj!.id, classId: classA.id, sectionId: sec, teacherId: teacherA.id, examType: "MIDTERM" as never, totalMarks: 100, obtainedMarks: 80, percentage: 80, grade: "A", academicYear: "2026-27" },
        { tenantId: school.id, studentId: studentsA[1].id, subjectId: subj!.id, classId: classA.id, sectionId: sec, teacherId: teacherA.id, examType: "MIDTERM" as never, totalMarks: 100, obtainedMarks: 30, percentage: 30, grade: "F", academicYear: "2026-27" },
      ],
    });
    await request(app).post("/api/v1/auth/login").send({ identifier: teacherA.uniqueId, password: teacherA.password });
  });

  it("dashboard", async () => {
    const res = await request(app).get(`${base}/dashboard`).set(as(admin));
    expect(res.status).toBe(200);
    expect(res.body.data.counts).toMatchObject({ teachers: 2, students: 3, parents: 3, classes: 2 });
    expect(res.body.data.today).toMatchObject({ attendanceMarked: 2, attendancePercentage: 50, absent: 1 });
    expect(res.body.data.accounts.awaitingPasswordSetup).toBeGreaterThanOrEqual(6);
  });

  it("attendance %", async () => {
    const res = await request(app).get(`${base}/reports/attendance`).set(as(principal));
    expect(res.status).toBe(200);
    expect(res.body.data.overall).toMatchObject({ records: 2, attendancePercentage: 50 });
    expect(res.body.data.bySection[0]).toMatchObject({ sectionId: classA.sections[0].id, absences: 1 });
    expect(res.body.data.trend).toHaveLength(1);
    const other_ = await request(app).get(`${base}/reports/attendance`).set(as(otherAdmin));
    expect(other_.body.data.overall.records).toBe(0);
  });

  it("performance", async () => {
    const res = await request(app).get(`${base}/reports/performance?academicYear=2026-27`).set(as(admin));
    expect(res.status).toBe(200);
    expect(res.body.data.overall).toMatchObject({ marksEntered: 2, averagePercentage: 55, passRate: 50 });
    expect(res.body.data.topStudents[0].studentId).toBe(studentsA[0].id);
    expect(res.body.data.needsAttention[0].studentId).toBe(studentsA[1].id);
  });

  it("engagement", async () => {
    const res = await request(app).get(`${base}/reports/engagement`).set(as(admin));
    expect(res.status).toBe(200);
    expect(res.body.data.homework).toMatchObject({ assigned: 1, expectedSubmissions: 2, submissions: 1, submissionRate: 50 });
    expect(res.body.data.logins.uniqueUsers).toBeGreaterThanOrEqual(1);
    expect(res.body.data.notifications.sent).toBeGreaterThan(0);
  });

  it("teacher activity monitoring", async () => {
    const res = await request(app).get(`${base}/reports/teacher-activity`).set(as(principal));
    expect(res.status).toBe(200);
    const a = res.body.data.teachers.find((t: { teacherId: string }) => t.teacherId === teacherA.id);
    expect(a).toMatchObject({ attendanceSessionsMarked: 1, attendanceRecordsMarked: 2, homeworkPosted: 1, logins: 1, sectionsTaught: 1 });
    expect(a.lastLoginAt).not.toBeNull();
    const b = res.body.data.teachers.find((t: { teacherId: string }) => t.teacherId === teacherB.id);
    expect(b).toMatchObject({ attendanceSessionsMarked: 0, homeworkPosted: 0, lastLoginAt: null });
    expect(res.body.data.summary.inactiveOver7Days).toBe(1);
  });

  it("enrollment", async () => {
    const res = await request(app).get(`${base}/reports/enrollment`).set(as(admin));
    expect(res.body.data.total).toBe(3);
    expect(res.body.data.bySection).toHaveLength(2);
  });
});
