import { auth, buildApp, createSchool, getPlatform, makeSuperAdmin, prisma } from "./platform.fixtures";
import request from "supertest";

const app = buildApp();
const SA = "/api/v1/super-admin";
const day = (offset: number) => {
  // the school's month (Pakistan), which starts five hours before the UTC month does
  const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date()).split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1 + offset));
};

/** On the 1st of a month only one school day of it has come yet: the second one (absent) does not count. */
const secondDay = day(1).getTime() <= Date.now() + 5 * 3_600_000;

/** Plan section 13: every person's school data is accessible to the super admin (read-only, audited). */
describe("super-admin: a person's school data (USERS_DATA_VIEW)", () => {
  let s: Awaited<ReturnType<typeof createSchool>>;
  let other: Awaited<ReturnType<typeof createSchool>>;
  let viewer: Awaited<ReturnType<typeof makeSuperAdmin>>;

  beforeAll(async () => {
    await getPlatform();
    s = await createSchool();
    other = await createSchool();
    viewer = await makeSuperAdmin(["USERS_DATA_VIEW"]);
    const [pupil] = s.students;
    const base = { tenantId: s.tenantId, studentId: pupil.id, classId: s.classA, sectionId: s.sectionA1 };
    await prisma.attendance.createMany({
      data: [
        { ...base, date: day(0), status: "PRESENT", markedBy: s.teacher.id, periodNumber: 0 },
        { ...base, date: day(1), status: "ABSENT", markedBy: s.teacher.id, periodNumber: 0 },
      ],
    });
    await prisma.result.create({
      data: { ...base, academicYear: "2026-2027", term: "FIRST" as any, totalMarks: 100, obtainedMarks: 81, percentage: 81, grade: "A", status: "PASS" as any, isPublished: false },
    });
    const fee = await prisma.feeStructure.create({ data: { tenantId: s.tenantId, name: "Monthly fee", feeType: "TUITION" as any, amount: 3000, frequency: "MONTHLY" as any, academicYear: "2026-2027" } });
    await prisma.feeRecord.create({
      data: { tenantId: s.tenantId, studentId: pupil.id, feeStructureId: fee.id, amount: 3000, finalAmount: 3000, paidAmount: 1000, balance: 2000, status: "PARTIAL", dueDate: new Date(Date.now() - 5 * 86_400_000), period: "2026-12" },
    });
    // the same pupil id never has rows in the other school; a fee there must not leak in
    const otherFee = await prisma.feeStructure.create({ data: { tenantId: other.tenantId, name: "Other fee", feeType: "TUITION" as any, amount: 9999, frequency: "MONTHLY" as any, academicYear: "2026-2027" } });
    await prisma.feeRecord.create({
      data: { tenantId: other.tenantId, studentId: other.students[0].id, feeStructureId: otherFee.id, amount: 9999, finalAmount: 9999, paidAmount: 0, balance: 9999, status: "UNPAID", dueDate: new Date(Date.now() + 86_400_000) },
    });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const get = (id: string, as = viewer) => request(app).get(`${SA}/users/${id}/data`).set(auth(as));

  it("student: class, parents, attendance this month, latest result, fee status", async () => {
    const r = await get(s.students[0].id).expect(200);
    const d = r.body.data;
    expect(d.user).toMatchObject({ id: s.students[0].id, role: "STUDENT" });
    expect(d.school).toMatchObject({ id: s.tenantId, code: s.code });
    expect(d.student.class.name).toBe("Class 9");
    expect(d.student.parents).toEqual([expect.objectContaining({ id: s.parents[0].id, relation: "FATHER", isPrimary: true })]);
    expect(d.student.attendance.summary).toMatchObject(secondDay ? { present: 1, absent: 1, total: 2, percentage: 50 } : { present: 1, absent: 0, total: 1, percentage: 100 });
    expect(d.student.results).toEqual([expect.objectContaining({ term: "FIRST", percentage: 81, grade: "A", isPublished: false })]);
    expect(d.student.fees.totals).toMatchObject({ billed: 3000, paid: 1000, balance: 2000, overdue: 2000 });
    expect(d.student.fees.records).toEqual([expect.objectContaining({ name: "Monthly fee", balance: 2000, isOverdue: true })]);
    expect([d.teacher, d.parent, d.staff]).toEqual([null, null, null]);
    expect(JSON.stringify(d)).not.toMatch(/passwordHash|twoFactor|cnic/);
  });

  it("teacher: classes and subjects, and the last 30 days of work", async () => {
    await prisma.homework.create({
      data: { tenantId: s.tenantId, teacherId: s.teacher2.id, classId: s.classB, sectionId: s.sectionB1, subjectId: s.subjectId, title: "Sums", description: "Page 4", dueDate: new Date(Date.now() + 86_400_000) },
    });
    const two = (await get(s.teacher2.id).expect(200)).body.data.teacher;
    expect(two.classTeacherOf).toBeNull();
    expect(two.assignments).toEqual([expect.objectContaining({ subject: expect.objectContaining({ name: "Mathematics" }), class: expect.objectContaining({ name: "Class 10" }) })]);
    expect(two.activity).toMatchObject({ homeworkPosted: 1, attendanceSessionsMarked: 0 });
    const one = (await get(s.teacher.id).expect(200)).body.data.teacher;
    expect(one.classTeacherOf.class.name).toBe("Class 9");
    expect(one.activity).toMatchObject({ homeworkPosted: 0, attendanceSessionsMarked: secondDay ? 2 : 1 });
  });

  it("parent: own children with attendance and dues, nothing of other families or schools", async () => {
    const d = (await get(s.parents[0].id).expect(200)).body.data.parent;
    expect(d.children).toHaveLength(1);
    expect(d.children[0]).toMatchObject({ id: s.students[0].id, relation: "FATHER", class: { name: "Class 9" }, attendance: { present: 1, absent: secondDay ? 1 : 0 }, fees: { balance: 2000, overdue: 2000 } });
    expect(d.totals).toEqual({ balance: 2000, overdue: 2000 });
    const clean = (await get(s.parents[1].id).expect(200)).body.data.parent;
    expect(clean.totals).toEqual({ balance: 0, overdue: 0 });
    const elsewhere = (await get(other.parents[0].id).expect(200)).body.data;
    expect(elsewhere.school.id).toBe(other.tenantId);
    expect(elsewhere.parent.totals).toEqual({ balance: 9999, overdue: 0 });
  });

  it("principal and office: their school in numbers and their own latest activity", async () => {
    await prisma.auditLog.create({ data: { tenantId: s.tenantId, userId: s.principal.id, action: "CREATE", entityType: "Announcement", entityId: "a1" } });
    await prisma.auditLog.create({ data: { tenantId: other.tenantId, userId: other.principal.id, action: "CREATE", entityType: "Announcement", entityId: "a2" } });
    const p = (await get(s.principal.id).expect(200)).body.data;
    expect(p.staff.school).toEqual({ students: 3, teachers: 2, parents: 3, classes: 2 });
    expect(p.staff.activity.actions).toBe(1);
    expect(p.staff.activity.recent).toEqual([expect.objectContaining({ action: "CREATE", entityType: "Announcement" })]);
    const a = (await get(s.admin.id).expect(200)).body.data;
    expect(a.staff.activity).toMatchObject({ actions: 0, recent: [] });
    expect(a.student).toBeNull();
  });

  it("records each opening in the audit log, in the person's school", async () => {
    await get(s.students[1].id).expect(200);
    const rows = await prisma.auditLog.findMany({ where: { entityType: "UserData", entityId: s.students[1].id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "READ", userId: viewer.id, tenantId: s.tenantId, severity: "MEDIUM", newValues: { event: "USER_DATA_VIEWED", role: "STUDENT" } });
  });

  it("403 for a sub super admin without the permission and for every school role; 401 without sign-in; 404 for nobody", async () => {
    const id = s.students[0].id;
    const before = await prisma.auditLog.count({ where: { entityType: "UserData", entityId: id } });
    const noPermission = await makeSuperAdmin(["SCHOOLS_MANAGE", "SUBSCRIPTIONS_MANAGE", "ANALYTICS_VIEW", "ANNOUNCEMENTS_SEND", "ADS_MANAGE", "SUPER_ADMINS_MANAGE", "AUDIT_VIEW"]);
    for (const who of [noPermission, s.principal, s.admin, s.teacher, s.students[0], s.parents[0], other.principal]) {
      expect([who.role, (await get(id, who)).status]).toEqual([who.role, 403]);
    }
    await request(app).get(`${SA}/users/${id}/data`).expect(401);
    await get("00000000-0000-4000-8000-000000000000").expect(404);
    await get("not-an-id").expect(400);
    expect(await prisma.auditLog.count({ where: { entityType: "UserData", entityId: id } })).toBe(before);
  });
});
