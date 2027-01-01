import { auth, buildApp, createSchool, getPlatform, notificationsOf, prisma, SchoolFixture } from "./platform.fixtures";
import request from "supertest";
import { dashboard as adminDashboard, attendanceReport as officeAttendance, teacherActivityReport as officeActivity } from "../src/modules/school-admin/reports.service";
import { schoolDateKey } from "../src/modules/academic-common/dates";

const app = buildApp();
const P = "/api/v1/principal";
const DAY = 86400000;

/** Attendance dates are UTC midnight of the Pakistan calendar day. */
function dayStart(offsetDays = 0) {
  const pk = new Date(Date.now() + 5 * 3600000);
  return new Date(Date.UTC(pk.getUTCFullYear(), pk.getUTCMonth(), pk.getUTCDate()) + offsetDays * DAY);
}

async function seedActivity(s: SchoolFixture) {
  const t = s.tenantId;
  // Attendance: student0 absent 3 days, student1 present, student2 late today.
  for (let i = 0; i < 3; i++) {
    await prisma.attendance.create({ data: { tenantId: t, studentId: s.students[0].id, classId: s.classA, sectionId: s.sectionA1, date: dayStart(-i), status: "ABSENT", markedBy: s.teacher.id } });
    await prisma.attendance.create({ data: { tenantId: t, studentId: s.students[1].id, classId: s.classA, sectionId: s.sectionA1, date: dayStart(-i), status: "PRESENT", markedBy: s.teacher.id } });
  }
  await prisma.attendance.create({ data: { tenantId: t, studentId: s.students[2].id, classId: s.classB, sectionId: s.sectionB1, date: dayStart(0), status: "LATE", markedBy: s.teacher2.id } });

  // Fees: student0 owes 5000 (overdue), student2 partially paid with 1500 left, student1 paid.
  const fs = await prisma.feeStructure.create({ data: { tenantId: t, name: "Tuition", feeType: "TUITION", amount: 5000, frequency: "MONTHLY", academicYear: "2026-2027" } });
  const rec = async (studentId: string, paid: number, status: "UNPAID" | "PARTIAL" | "PAID", dueOffset: number) => {
    const r = await prisma.feeRecord.create({
      data: { tenantId: t, studentId, feeStructureId: fs.id, amount: 5000, finalAmount: 5000, paidAmount: paid, balance: 5000 - paid, status, dueDate: new Date(Date.now() + dueOffset * DAY), paidDate: paid ? new Date() : null },
    });
    // Money received is counted from the payments themselves (as the fee screens record them).
    if (paid) await prisma.feePayment.create({ data: { tenantId: t, feeRecordId: r.id, studentId, amount: paid, method: "CASH", status: "COMPLETED", paidAt: new Date() } });
    return r;
  };
  await rec(s.students[0].id, 0, "UNPAID", -10);
  await rec(s.students[2].id, 3500, "PARTIAL", -5);
  await rec(s.students[1].id, 5000, "PAID", -5);
  await rec(s.students[1].id, 0, "UNPAID", 20); // not due yet → not a defaulter

  // Results
  const r = (studentId: string, classId: string, sectionId: string, pct: number, status: "PASS" | "FAIL", grade: string) =>
    prisma.result.create({
      data: { tenantId: t, studentId, classId, sectionId, academicYear: "2026-2027", term: "FIRST", totalMarks: 100, obtainedMarks: pct, percentage: pct, grade, status, isPublished: true,
        resultDetails: { create: [{ tenantId: t, subjectId: s.subjectId, totalMarks: 100, obtainedMarks: pct, grade }] } },
    });
  await r(s.students[0].id, s.classA, s.sectionA1, 45, "PASS", "D");
  await r(s.students[1].id, s.classA, s.sectionA1, 91, "PASS", "A+");
  await r(s.students[2].id, s.classB, s.sectionB1, 28, "FAIL", "F");

  // Teacher work
  await prisma.homework.create({ data: { tenantId: t, teacherId: s.teacher2.id, classId: s.classB, sectionId: s.sectionB1, subjectId: s.subjectId, title: "Algebra", description: "Ex 1.1", dueDate: new Date(Date.now() + 2 * DAY) } });
  await prisma.reportRequest.create({ data: { tenantId: t, parentId: s.parents[0].id, studentId: s.students[0].id, teacherId: s.teacher.id, reportType: "PROGRESS", requestedAt: new Date(Date.now() - 3 * DAY) } });
  await prisma.reportRequest.create({ data: { tenantId: t, parentId: s.parents[1].id, studentId: s.students[1].id, teacherId: s.teacher.id, reportType: "ATTENDANCE", status: "COMPLETED", completedAt: new Date() } });
  await prisma.user.update({ where: { id: s.teacher2.id }, data: { lastLoginAt: new Date() } });
}

describe("principal", () => {
  let s: SchoolFixture;
  let other: SchoolFixture;

  beforeAll(async () => {
    s = await createSchool();
    other = await createSchool();
    await seedActivity(s);
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("is PRINCIPAL-only on every route", async () => {
    for (const u of [s.teacher, s.admin, s.students[0], s.parents[0]]) {
      await request(app).get(`${P}/dashboard`).set(auth(u)).expect(403);
      await request(app).post(`${P}/notifications`).set(auth(u)).send({ title: "x", body: "y", audience: { wholeSchool: true } }).expect(403);
    }
    await request(app).get(`${P}/dashboard`).expect(401);
  });

  describe("dashboard & reports", () => {
    it("dashboard summarises the school", async () => {
      const r = await request(app).get(`${P}/dashboard`).set(auth(s.principal)).expect(200);
      const d = r.body.data;
      expect(d.school.code).toBe(s.code);
      expect(d.counts).toMatchObject({ teachers: 2, students: 3, parents: 3, admins: 1, classes: 2 });
      expect(d.attendanceToday).toMatchObject({ present: 1, absent: 1, late: 1, total: 3, notMarked: 0 });
      expect(d.attendanceToday.rate).toBeCloseTo(66.7, 1);
      expect(d.fees).toMatchObject({ outstanding: 11500, defaulters: 2 });
      expect(d.fees.collectedThisMonth).toBe(8500);
      expect(d.pendingReportRequests).toBe(1);
      expect(d.teachers).toEqual({ active7d: 1, inactive7d: 1 });
    });

    it("attendance report: overall, by class, daily, most absent, not marked today", async () => {
      const r = await request(app).get(`${P}/reports/attendance`).set(auth(s.principal)).expect(200);
      const a = r.body.data;
      expect(a.overall.total).toBe(7);
      expect(a.overall.byStatus).toMatchObject({ ABSENT: 3, PRESENT: 3, LATE: 1 });
      expect(a.byClass[0]).toMatchObject({ className: "Class 9", rate: 50 });
      expect(a.daily.length).toBe(3);
      expect(a.mostAbsent[0]).toMatchObject({ studentId: s.students[0].id, absences: 3, attendanceRate: 0 });
      expect(a.notMarkedToday).toEqual([]);
      const filtered = await request(app).get(`${P}/reports/attendance`).query({ classId: s.classB }).set(auth(s.principal)).expect(200);
      expect(filtered.body.data.overall.total).toBe(1);
      await request(app).get(`${P}/reports/attendance`).query({ from: "2026-12-10", to: "2026-12-01" }).set(auth(s.principal)).expect(400);
      // other school sees nothing of ours
      const o = await request(app).get(`${P}/reports/attendance`).set(auth(other.principal)).expect(200);
      expect(o.body.data.overall.total).toBe(0);
    });

    it("academic performance report", async () => {
      const r = await request(app).get(`${P}/reports/academic`).set(auth(s.principal)).expect(200);
      const a = r.body.data;
      expect(a.academicYear).toBe("2026-2027");
      expect(a.results).toMatchObject({ total: 3, passRate: 66.7, averagePercentage: 54.7 });
      expect(a.results.topStudents[0].studentId).toBe(s.students[1].id);
      expect(a.results.bySubject[0]).toMatchObject({ subjectName: "Mathematics", averagePercentage: 54.7 });
      expect(a.results.byClass.find((c: any) => c.className === "Class 10")).toMatchObject({ passRate: 0 });
      expect(a.results.gradeDistribution).toHaveLength(3);
      await request(app).get(`${P}/reports/academic`).query({ academicYear: "twenty" }).set(auth(s.principal)).expect(400);
    });

    it("the administration's dashboard counts the same late students and amount as the defaulters list", async () => {
      const d = await adminDashboard({ userId: s.admin.id, tenantId: s.tenantId, role: "ADMIN" } as any);
      // 3 students have an unpaid bill, but one of them is not due yet: only 2 are late, with 5000 + 1500.
      expect(d.fees).toMatchObject({ pendingStudents: 3, lateStudents: 2, lateAmount: 6500 });
    });

    it("fee defaulters list with parents, and reminders reach student + parents", async () => {
      const r = await request(app).get(`${P}/fee-defaulters`).set(auth(s.principal)).expect(200);
      expect(r.body.meta).toMatchObject({ total: 2, defaulters: 2, totalOutstanding: 6500 });
      expect(r.body.data[0]).toMatchObject({ studentId: s.students[0].id, outstanding: 5000, unpaidRecords: 1 });
      expect(r.body.data[0].daysOverdue).toBeGreaterThanOrEqual(9);
      expect(r.body.data[0].parents[0].id).toBe(s.parents[0].id);
      const byClass = await request(app).get(`${P}/fee-defaulters`).query({ classId: s.classB }).set(auth(s.principal)).expect(200);
      expect(byClass.body.data.map((x: any) => x.studentId)).toEqual([s.students[2].id]);
      const min = await request(app).get(`${P}/fee-defaulters`).query({ minBalance: 2000 }).set(auth(s.principal)).expect(200);
      expect(min.body.meta.total).toBe(1);

      const rem = await request(app).post(`${P}/fee-defaulters/remind`).set(auth(s.principal)).send({ studentIds: [s.students[0].id] }).expect(200);
      expect(rem.body.data).toEqual({ students: 1, notified: 2 });
      const n = (await notificationsOf(s.parents[0].id)).find((x) => x.type === "FEE_DUE");
      expect(n?.body).toContain("5,000");
      expect((await notificationsOf(s.parents[2].id)).some((x) => x.type === "FEE_DUE")).toBe(false);
      await request(app).post(`${P}/fee-defaulters/remind`).set(auth(other.principal)).send({}).expect(400);
    });

    it("teacher activity and report requests", async () => {
      const ta = await request(app).get(`${P}/teacher-activity`).set(auth(s.principal)).expect(200);
      const t1 = ta.body.data.items.find((t: any) => t.teacherId === s.teacher.id);
      const t2 = ta.body.data.items.find((t: any) => t.teacherId === s.teacher2.id);
      expect(t1).toMatchObject({ attendanceMarked: 6, reportsPending: 1, reportsCompleted: 1, classTeacherOf: "Class 9" });
      expect(t2).toMatchObject({ attendanceMarked: 1, homeworkPosted: 1, inactiveDays: 0 });
      // O31 / O32: the school office reads the same figures, also when a day is chosen as the end ("to" = today counts today).
      for (const query of [{}, { to: schoolDateKey() }]) {
        const mine = (await request(app).get(`${P}/teacher-activity`).query(query).set(auth(s.principal)).expect(200)).body.data.items;
        // What the office's routes answer with; `to` arrives there as the midnight of that date.
        const viewer = { id: s.principal.id, tenantId: s.tenantId, role: "ADMIN" };
        const chosen = "to" in query ? { to: new Date(query.to as string) } : {};
        const office = (await officeActivity(viewer, chosen)).teachers;
        expect(office).toHaveLength(mine.length);
        for (const o of office) {
          const p = mine.find((x: any) => x.teacherId === o.teacherId);
          expect(p).toMatchObject({ attendanceSessionsMarked: o.attendanceSessionsMarked, homeworkPosted: o.homeworkPosted, submissionsGraded: o.submissionsGraded, questionsAnswered: o.questionsAnswered, messagesSent: o.messagesSent, reportsCompleted: o.reportsSent });
        }
        expect(mine.find((t: any) => t.teacherId === s.teacher2.id).homeworkPosted).toBe(1);
        const a = (await request(app).get(`${P}/reports/attendance`).query(query).set(auth(s.principal)).expect(200)).body.data;
        const b = await officeAttendance(viewer, chosen);
        expect([a.overall.total, a.overall.rate, a.daily.length]).toEqual([b.overall.records, b.overall.attendancePercentage, b.trend.length]);
      }

      const rr = await request(app).get(`${P}/report-requests`).query({ status: "PENDING" }).set(auth(s.principal)).expect(200);
      expect(rr.body.data).toHaveLength(1);
      expect(rr.body.data[0]).toMatchObject({ reportType: "PROGRESS", waitingDays: 3 });
      expect(rr.body.data[0].parent.id).toBe(s.parents[0].id);
      expect(rr.body.data[0].student.className).toBe("Class 9");
      expect(rr.body.meta.counts).toEqual({ PENDING: 1, COMPLETED: 1 });
    });
  });

  describe("directory", () => {
    it("lists teachers / students / parents / admins / classes of own school only", async () => {
      const st = await request(app).get(`${P}/students`).query({ classId: s.classA }).set(auth(s.principal)).expect(200);
      expect(st.body.meta.total).toBe(2);
      expect(st.body.data[0].student.class.name).toBe("Class 9");
      const pa = await request(app).get(`${P}/parents`).query({ classId: s.classB }).set(auth(s.principal)).expect(200);
      expect(pa.body.data.map((p: any) => p.id)).toEqual([s.parents[2].id]);
      const te = await request(app).get(`${P}/teachers`).query({ classId: s.classB }).set(auth(s.principal)).expect(200);
      expect(te.body.data.map((t: any) => t.id)).toEqual([s.teacher2.id]);
      const search = await request(app).get(`${P}/teachers`).query({ search: "tahira" }).set(auth(s.principal)).expect(200);
      expect(search.body.data).toHaveLength(1);
      const ad = await request(app).get(`${P}/admins`).set(auth(s.principal)).expect(200);
      expect(ad.body.data[0].id).toBe(s.admin.id);
      const cl = await request(app).get(`${P}/classes`).set(auth(s.principal)).expect(200);
      expect(cl.body.data.map((c: any) => c.name)).toEqual(expect.arrayContaining(["Class 9", "Class 10"]));
      expect(cl.body.data[0].sections[0]._count.students).toBeGreaterThanOrEqual(1);
      const otherList = await request(app).get(`${P}/students`).set(auth(other.principal)).expect(200);
      expect(otherList.body.data.some((x: any) => x.id === s.students[0].id)).toBe(false);
    });

    it("counts only students on the roll, the same number on every screen", async () => {
      const f = await createSchool();
      const { owner } = await getPlatform();
      const totals = async () => {
        const pr = await request(app).get(`${P}/classes`).set(auth(f.principal)).expect(200);
        const list = await request(app).get(`${P}/students`).set(auth(f.principal)).expect(200);
        const school = await request(app).get(`/api/v1/super-admin/schools/${f.tenantId}`).set(auth(owner)).expect(200);
        const schools = await request(app).get("/api/v1/super-admin/schools").query({ search: f.code }).set(auth(owner)).expect(200);
        const sum = (rows: any[], pick: (c: any) => number) => rows.reduce((n, c) => n + pick(c), 0);
        return {
          classes: sum(pr.body.data, (c) => c._count.students),
          sections: sum(pr.body.data, (c) => sum(c.sections, (x) => x._count.students)),
          studentList: list.body.meta.total,
          schoolPage: school.body.data._count.students,
          schoolUsage: school.body.data.limits.usage.students,
          schoolsList: schools.body.data.find((t: any) => t.id === f.tenantId)._count.students,
        };
      };
      const all = (n: number) => ({ classes: n, sections: n, studentList: n, schoolPage: n, schoolUsage: n, schoolsList: n });
      expect(await totals()).toEqual(all(3));
      // One student graduates into the alumni network (the account stays active, the class link stays).
      await prisma.user.update({ where: { id: f.students[0].id }, data: { role: "ALUMNI" } });
      await prisma.student.update({ where: { userId: f.students[0].id }, data: { status: "GRADUATED" } });
      expect(await totals()).toEqual(all(2));
      // Another one's account is switched off: still in the principal's directory (shown as inactive), not counted.
      await prisma.user.update({ where: { id: f.students[2].id }, data: { isActive: false } });
      expect(await totals()).toEqual({ ...all(1), studentList: 2 });
    });
  });

  describe("notifications (individual & collective)", () => {
    it("notifies one person", async () => {
      const r = await request(app)
        .post(`${P}/notifications`)
        .set(auth(s.principal))
        .send({ title: "Please see me", body: "Come to my office after assembly.", audience: { userIds: [s.teacher.id] } })
        .expect(201);
      expect(r.body.data.delivery.recipientCount).toBe(1);
      const n = (await notificationsOf(s.teacher.id))[0];
      expect(n).toMatchObject({ title: "Please see me", senderId: s.principal.id, tenantId: s.tenantId });
      expect(n.data).toMatchObject({ kind: "PRINCIPAL_NOTICE", broadcastId: r.body.data.broadcast.id });
    });

    it("notifies all teachers; a class with parents; a section's students; the whole school", async () => {
      let r = await request(app).post(`${P}/notifications`).set(auth(s.principal)).send({ title: "Staff meeting", body: "Friday 2 pm", audience: { roles: ["TEACHER"] } }).expect(201);
      expect(r.body.data.byRole).toEqual({ TEACHER: 2 });

      r = await request(app).post(`${P}/notifications`).set(auth(s.principal)).send({ title: "Class 9 trip", body: "Trip on Monday", audience: { classIds: [s.classA], includeParents: true } }).expect(201);
      expect(r.body.data.byRole).toEqual({ STUDENT: 2, PARENT: 2 });

      r = await request(app).post(`${P}/notifications`).set(auth(s.principal)).send({ title: "Section", body: "Section news", audience: { sectionIds: [s.sectionB1], roles: ["STUDENT", "TEACHER"] } }).expect(201);
      expect(r.body.data.byRole).toEqual({ STUDENT: 1, TEACHER: 1 });

      const pv = await request(app).post(`${P}/notifications/preview`).set(auth(s.principal)).send({ audience: { wholeSchool: true } }).expect(200);
      expect(pv.body.data.recipients).toBe(9); // everyone except the principal
      r = await request(app).post(`${P}/notifications`).set(auth(s.principal)).send({ title: "Holiday", body: "School closed tomorrow", priority: "HIGH", audience: { wholeSchool: true } }).expect(201);
      expect(r.body.data.delivery.recipientCount).toBe(9);
      expect((await notificationsOf(other.students[0].id)).length).toBe(0);

      const hist = await request(app).get(`${P}/notifications/sent`).set(auth(s.principal)).expect(200);
      expect(hist.body.data[0]).toMatchObject({ title: "Holiday", recipientCount: 9, readCount: 0 });
      await prisma.notification.updateMany({ where: { userId: s.teacher.id, title: "Holiday" }, data: { isRead: true } });
      const hist2 = await request(app).get(`${P}/notifications/sent`).set(auth(s.principal)).expect(200);
      expect(hist2.body.data[0].readCount).toBe(1);
    });

    it("rejects people/classes from another school and empty audiences", async () => {
      let r = await request(app).post(`${P}/notifications`).set(auth(s.principal)).send({ title: "Hello", body: "y", audience: { userIds: [other.teacher.id] } }).expect(404);
      expect(r.body.error.code).toBe("RECIPIENT_NOT_FOUND");
      r = await request(app).post(`${P}/notifications`).set(auth(s.principal)).send({ title: "Hello", body: "y", audience: { classIds: [other.classA] } }).expect(400);
      expect(r.body.error.code).toBe("CLASS_NOT_FOUND");
      await request(app).post(`${P}/notifications`).set(auth(s.principal)).send({ title: "Hello", body: "y", audience: {} }).expect(400);
      await request(app).post(`${P}/notifications`).set(auth(s.principal)).send({ title: "Hello", body: "y", type: "ADVERTISEMENT", audience: { wholeSchool: true } }).expect(400);
    });
  });

  describe("messages", () => {
    it("sends a direct message to a teacher (conversation + realtime + notification)", async () => {
      const r = await request(app).post(`${P}/messages`).set(auth(s.principal)).send({ receiverId: s.teacher2.id, content: "Assalam o Alaikum, please share the Class 10 plan." }).expect(201);
      expect(r.body.data.conversationId).toBeTruthy();
      const msg = await prisma.message.findFirstOrThrow({ where: { id: r.body.data.message.id } });
      expect(msg).toMatchObject({ senderId: s.principal.id, tenantId: s.tenantId, conversationId: r.body.data.conversationId });
      expect((await notificationsOf(s.teacher2.id)).some((n) => n.type === "MESSAGE")).toBe(true);
      const conv = await request(app).get(`${P}/messages`).set(auth(s.principal)).expect(200);
      expect(conv.body.data.length).toBeGreaterThanOrEqual(1);
      await request(app).post(`${P}/messages`).set(auth(s.principal)).send({ receiverId: other.teacher.id, content: "hi" }).expect((res) => expect([403, 404]).toContain(res.status));
      await request(app).post(`${P}/messages`).set(auth(s.principal)).send({ receiverId: s.teacher.id, content: "" }).expect(400);
    });

    it("sends the same message to a group as private chats", async () => {
      const r = await request(app).post(`${P}/messages/bulk`).set(auth(s.principal)).send({ content: "PTM on Saturday 10 am", audience: { classIds: [s.classA], roles: ["PARENT"] } }).expect(201);
      expect(r.body.data).toMatchObject({ recipients: 2, sent: 2, failed: [] });
      const m = await prisma.message.findMany({ where: { senderId: s.principal.id, content: "PTM on Saturday 10 am" } });
      expect(m.map((x) => x.receiverId).sort()).toEqual([s.parents[0].id, s.parents[1].id].sort());
    });
  });

  describe("notices", () => {
    it("posts, pins, edits, lists by category, archives and deletes notices", async () => {
      const c = await request(app)
        .post(`${P}/notices`)
        .set(auth(s.principal))
        .send({ title: "Mid-term exams", content: "Mid-terms start 10 March.", category: "EXAM", isPinned: true, priority: "HIGH" })
        .expect(201);
      const id = c.body.data.id;
      expect(c.body.data).toMatchObject({ category: "EXAM", isPinned: true });
      expect(c.body.data.notifiedCount).toBe(9);
      expect((await notificationsOf(s.parents[0].id)).some((n) => n.title === "Mid-term exams")).toBe(true);

      await request(app).post(`${P}/notices`).set(auth(s.principal)).send({ title: "Class 10 only", content: "Bring calculators.", targetAudience: "CLASS", targetClassId: s.classB, notify: false }).expect(201);
      await request(app).post(`${P}/notices`).set(auth(s.principal)).send({ title: "Bad", content: "No class", targetAudience: "CLASS" }).expect(400);
      await request(app).post(`${P}/notices`).set(auth(s.principal)).send({ title: "Other", content: "x", targetAudience: "CLASS", targetClassId: other.classA }).expect(400);

      let list = await request(app).get(`${P}/notices`).query({ category: "EXAM" }).set(auth(s.principal)).expect(200);
      expect(list.body.data.map((n: any) => n.id)).toEqual([id]);

      const upd = await request(app).patch(`${P}/notices/${id}`).set(auth(s.principal)).send({ category: "EVENT", title: "Mid-term exams (revised)" }).expect(200);
      expect(upd.body.data).toMatchObject({ category: "EVENT", title: "Mid-term exams (revised)" });

      const unpin = await request(app).patch(`${P}/notices/${id}/pin`).set(auth(s.principal)).send({ isPinned: false }).expect(200);
      expect(unpin.body.data).toMatchObject({ isPinned: false, pinnedAt: null });

      await request(app).post(`${P}/notices/${id}/archive`).set(auth(s.principal)).expect(200);
      list = await request(app).get(`${P}/notices`).set(auth(s.principal)).expect(200);
      expect(list.body.data.some((n: any) => n.id === id)).toBe(false);
      const arch = await request(app).get(`${P}/notices`).query({ archived: "true" }).set(auth(s.principal)).expect(200);
      expect(arch.body.data.some((n: any) => n.id === id)).toBe(true);

      await request(app).delete(`${P}/notices/${id}`).set(auth(other.principal)).expect(404);
      await request(app).delete(`${P}/notices/${id}`).set(auth(s.principal)).expect(200);
      await request(app).delete(`${P}/notices/${id}`).set(auth(s.principal)).expect(404);

      const dash = await request(app).get(`${P}/dashboard`).set(auth(s.principal)).expect(200);
      expect(dash.body.data.recentNotices.some((n: any) => n.title === "Class 10 only")).toBe(true);
    });
  });
});
