import { buildApp, makeSchool, School, auth, prisma, notificationsFor } from "./fixtures";
import request from "supertest";

const app = buildApp();
let sc: School;
let other: School;
let mondayP1: string;

const entry = (sc: School, over: Record<string, unknown> = {}) => ({
  classId: sc.class1.id,
  sectionId: sc.sectionA.id,
  subjectId: sc.math.id,
  teacherId: sc.mathTeacher.id,
  dayOfWeek: 1,
  periodNumber: 1,
  startTime: "08:00",
  endTime: "08:40",
  roomNumber: "R-101",
  ...over,
});

beforeAll(async () => {
  sc = await makeSchool();
  other = await makeSchool();
});
afterAll(async () => prisma.$disconnect());

describe("Timetable — create with clash detection", () => {
  it("admin adds a period; teacher, students and parents are notified", async () => {
    const res = await request(app).post("/api/v1/timetable").set(auth(sc.admin)).send(entry(sc));
    expect(res.status).toBe(201);
    expect(res.body.data.schedule.dayName).toBe("Monday");
    expect(res.body.data.warnings).toEqual([]);
    mondayP1 = res.body.data.schedule.id;
    for (const u of [sc.mathTeacher, sc.s1, sc.s2, sc.parent1]) {
      const n = await notificationsFor(u.id);
      expect(n.some((x) => x.type === "TIMETABLE_CHANGE")).toBe(true);
    }
    expect((await notificationsFor(sc.s3.id)).some((x) => x.type === "TIMETABLE_CHANGE")).toBe(false);
  });

  it("detects section slot, teacher and room double-booking", async () => {
    const slot = await request(app).post("/api/v1/timetable").set(auth(sc.admin)).send(entry(sc, { subjectId: sc.english.id, teacherId: sc.classTeacher.id, roomNumber: "R-200" }));
    expect(slot.status).toBe(409);
    expect(slot.body.error.code).toBe("TIMETABLE_CLASH");
    expect(JSON.stringify(slot.body.error.details)).toContain("SECTION_SLOT");

    const teacher = await request(app)
      .post("/api/v1/timetable")
      .set(auth(sc.principal))
      .send(entry(sc, { sectionId: sc.sectionB.id, startTime: "08:20", endTime: "09:00", periodNumber: 2, roomNumber: "R-300" }));
    expect(teacher.status).toBe(409);
    expect(JSON.stringify(teacher.body.error.details)).toContain("TEACHER_BUSY");

    const room = await request(app)
      .post("/api/v1/timetable")
      .set(auth(sc.principal))
      .send(entry(sc, { sectionId: sc.sectionB.id, teacherId: sc.otherTeacher.id, roomNumber: " r-101 " }));
    expect(room.status).toBe(409);
    expect(JSON.stringify(room.body.error.details)).toContain("ROOM_BUSY");

    // an Urdu reader gets the clash line in Urdu; the type in front of it stays for the clients
    const roomUr = await request(app)
      .post("/api/v1/timetable")
      .set(auth(sc.principal))
      .set("Accept-Language", "ur")
      .send(entry(sc, { sectionId: sc.sectionB.id, teacherId: sc.otherTeacher.id, roomNumber: " r-101 " }));
    expect(roomUr.status).toBe(409);
    expect(roomUr.body.message).toBe("ٹائم ٹیبل میں ٹکراؤ ملا۔");
    const urLine = (Object.values(roomUr.body.error.details)[0] as string[])[0];
    expect(urLine).toMatch(/^ROOM_BUSY: کمرہ .*پیر.*مصروف ہے۔$/);
    expect(urLine).not.toMatch(/is booked for/);
    const dryUr = await request(app).post("/api/v1/timetable/check-clashes").set(auth(sc.admin)).set("Accept-Language", "ur").send(entry(sc, { startTime: "08:30", endTime: "09:10", periodNumber: 2 }));
    expect(dryUr.body.data.ok).toBe(false);
    expect(dryUr.body.data.clashes[0].message).toMatch(/[\u0600-\u06FF]/);
    expect(dryUr.body.data.clashes[0].message).not.toMatch(/already/);

    // back-to-back periods do not clash; different room ok; warning: teacher not assigned to subject
    const ok = await request(app)
      .post("/api/v1/timetable")
      .set(auth(sc.principal))
      .send(entry(sc, { sectionId: sc.sectionB.id, teacherId: sc.otherTeacher.id, roomNumber: "R-102", periodNumber: 1 }));
    expect(ok.status).toBe(201);
    expect(ok.body.data.warnings.length).toBe(1);

    const dry = await request(app).post("/api/v1/timetable/check-clashes").set(auth(sc.admin)).send(entry(sc, { startTime: "08:30", endTime: "09:10", periodNumber: 2 }));
    expect(dry.status).toBe(200);
    expect(dry.body.data.ok).toBe(false);
  });

  it("validates input and permissions", async () => {
    expect((await request(app).post("/api/v1/timetable").set(auth(sc.admin)).send(entry(sc, { startTime: "09:00", endTime: "08:00" }))).status).toBe(400);
    expect((await request(app).post("/api/v1/timetable").set(auth(sc.admin)).send(entry(sc, { dayOfWeek: 9 }))).status).toBe(400);
    expect((await request(app).post("/api/v1/timetable").set(auth(sc.mathTeacher)).send(entry(sc, { periodNumber: 5 }))).status).toBe(403);
    expect((await request(app).post("/api/v1/timetable").set(auth(other.admin)).send(entry(sc, { periodNumber: 5 }))).status).toBe(404);
  });

  it("bulk append is all-or-nothing and checks clashes inside the request", async () => {
    const clash = await request(app)
      .post("/api/v1/timetable/bulk")
      .set(auth(sc.admin))
      .send({
        entries: [
          entry(sc, { dayOfWeek: 2, periodNumber: 1, roomNumber: null }),
          entry(sc, { dayOfWeek: 2, periodNumber: 2, startTime: "08:30", endTime: "09:10", roomNumber: null }),
        ],
      });
    expect(clash.status).toBe(409);
    expect(await prisma.classSchedule.count({ where: { tenantId: sc.tenantId, dayOfWeek: 2 } })).toBe(0);

    const ok = await request(app)
      .post("/api/v1/timetable/bulk")
      .set(auth(sc.admin))
      .send({
        entries: [
          entry(sc, { dayOfWeek: 2, periodNumber: 1, roomNumber: null }),
          entry(sc, { dayOfWeek: 2, periodNumber: 2, startTime: "08:40", endTime: "09:20", subjectId: sc.english.id, teacherId: sc.classTeacher.id, roomNumber: null }),
        ],
      });
    expect(ok.status).toBe(201);
    expect(ok.body.data.created).toBe(2);
  });

  it("bulk replace swaps a section's whole timetable", async () => {
    const res = await request(app)
      .post("/api/v1/timetable/bulk")
      .set(auth(sc.admin))
      .send({
        mode: "replace",
        entries: [
          entry(sc, { dayOfWeek: 1, periodNumber: 1 }),
          entry(sc, { dayOfWeek: 3, periodNumber: 1, subjectId: sc.english.id, teacherId: sc.classTeacher.id, roomNumber: null }),
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body.data.replaced).toBe(3);
    expect(await prisma.classSchedule.count({ where: { tenantId: sc.tenantId, sectionId: sc.sectionA.id } })).toBe(2);
    mondayP1 = res.body.data.entries.find((e: any) => e.dayOfWeek === 1).id;
  });
});

describe("Timetable — views", () => {
  it("teacher sees only own schedule (not every schedule)", async () => {
    const res = await request(app).get("/api/v1/timetable").set(auth(sc.mathTeacher));
    expect(res.status).toBe(200);
    expect(res.body.data.scope).toBe("teacher");
    expect(res.body.data.entries.every((e: any) => e.teacherId === sc.mathTeacher.id)).toBe(true);
    const me = await request(app).get("/api/v1/timetable/me").set(auth(sc.otherTeacher));
    expect(me.body.data.entries.every((e: any) => e.teacherId === sc.otherTeacher.id)).toBe(true);
    expect(me.body.data.weeklyPeriods).toBe(1);
    const spy = await request(app).get(`/api/v1/timetable/teacher/${sc.mathTeacher.id}`).set(auth(sc.otherTeacher));
    expect(spy.status).toBe(403);
    const spy2 = await request(app).get(`/api/v1/timetable?teacherId=${sc.mathTeacher.id}`).set(auth(sc.otherTeacher));
    expect(spy2.status).toBe(403);
  });

  it("student sees own class timetable grouped by day; parent sees child's", async () => {
    const res = await request(app).get("/api/v1/timetable/me").set(auth(sc.s1));
    expect(res.status).toBe(200);
    expect(res.body.data.entries).toHaveLength(2);
    expect(res.body.data.days.map((d: any) => d.dayName)).toEqual(["Monday", "Wednesday"]);
    const p = await request(app).get(`/api/v1/timetable/student/${sc.s1.id}`).set(auth(sc.parent1));
    expect(p.status).toBe(200);
    expect(p.body.data.entries).toHaveLength(2);
    const denied = await request(app).get(`/api/v1/timetable/student/${sc.s3.id}`).set(auth(sc.parent1));
    expect(denied.status).toBe(403);
    const s3 = await request(app).get("/api/v1/timetable").set(auth(sc.s3));
    expect(s3.body.data.entries.every((e: any) => e.sectionId === sc.sectionB.id)).toBe(true);
  });

  it("admin filters whole-school timetable and audits clashes", async () => {
    const res = await request(app).get(`/api/v1/timetable?sectionId=${sc.sectionB.id}`).set(auth(sc.principal));
    expect(res.status).toBe(200);
    expect(res.body.data.scope).toBe("school");
    expect(res.body.data.entries.length).toBe(1);
    const audit = await request(app).get("/api/v1/timetable/conflicts").set(auth(sc.admin));
    expect(audit.status).toBe(200);
    expect(audit.body.data.total).toBe(0);
  });
});

describe("Timetable — update & delete notify affected people", () => {
  it("moving a period to another teacher notifies old and new teacher", async () => {
    // Everybody has read the earlier notices (an unread one of the last half hour would be refreshed instead: O2).
    await prisma.notification.updateMany({ where: { tenantId: sc.tenantId, type: "TIMETABLE_CHANGE" }, data: { isRead: true } });
    const before = (await notificationsFor(sc.classTeacher.id)).length;
    const res = await request(app).put(`/api/v1/timetable/${mondayP1}`).set(auth(sc.admin)).send({ teacherId: sc.classTeacher.id, startTime: "10:00", endTime: "10:40", periodNumber: 4 });
    expect(res.status).toBe(200);
    expect(res.body.data.schedule.teacher.id).toBe(sc.classTeacher.id);
    expect((await notificationsFor(sc.classTeacher.id)).length).toBe(before + 1);
    const mt = await notificationsFor(sc.mathTeacher.id);
    expect(mt[0].body).toContain("now on Monday period 4");

    const clash = await request(app).put(`/api/v1/timetable/${mondayP1}`).set(auth(sc.admin)).send({ dayOfWeek: 3, periodNumber: 1, startTime: "08:00", endTime: "08:40" });
    expect(clash.status).toBe(409);

    const del = await request(app).delete(`/api/v1/timetable/${mondayP1}`).set(auth(sc.admin));
    expect(del.status).toBe(200);
    expect((await request(app).delete(`/api/v1/timetable/${mondayP1}`).set(auth(sc.admin))).status).toBe(404);
    // slot is free again
    const again = await request(app).post("/api/v1/timetable").set(auth(sc.admin)).send(entry(sc, { periodNumber: 4, startTime: "10:00", endTime: "10:40" }));
    expect(again.status).toBe(201);
  });
});

describe("Timetable — many changes in one sitting are one notice per person and class (O2)", () => {
  it("refreshes the unread notice of the last 30 minutes instead of adding one per period", async () => {
    const school = await makeSchool();
    const count = async (userId: string) => (await notificationsFor(userId)).filter((n) => n.type === "TIMETABLE_CHANGE");
    const add = (period: number, start: string, end: string) =>
      request(app).post("/api/v1/timetable").set(auth(school.admin)).send({ ...entry(school), periodNumber: period, startTime: start, endTime: end });

    expect((await add(1, "08:00", "08:40")).status).toBe(201);
    expect((await add(2, "08:40", "09:20")).status).toBe(201);
    expect((await add(3, "09:20", "10:00")).status).toBe(201);
    for (const u of [school.mathTeacher, school.s1, school.parent1]) {
      const list = await count(u.id);
      expect(list).toHaveLength(1);
      expect(list[0].body).toContain("3 changes");
      expect((list[0].data as any).changes).toBe(3);
      expect((list[0].data as any).templateKey).toBe("timetable.changedSeveral");
    }

    // Once read (or older than half an hour), the next change is a new notice again.
    await prisma.notification.updateMany({ where: { userId: school.s1.id }, data: { isRead: true } });
    await prisma.notification.updateMany({ where: { userId: school.parent1.id }, data: { createdAt: new Date(Date.now() - 31 * 60 * 1000) } });
    expect((await add(4, "10:00", "10:40")).status).toBe(201);
    expect(await count(school.s1.id)).toHaveLength(2);
    expect(await count(school.parent1.id)).toHaveLength(2);
    const teacher = await count(school.mathTeacher.id);
    expect(teacher).toHaveLength(1);
    expect(teacher[0].body).toContain("4 changes");
  });
});
