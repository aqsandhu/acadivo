import { buildApp, makeSchool, seedAcademics, School, auth, prisma } from "./communication.fixtures";
import request from "supertest";

const app = buildApp();
let sc: School;
let seed: Awaited<ReturnType<typeof seedAcademics>>;

beforeAll(async () => {
  sc = await makeSchool();
  seed = await seedAcademics(sc);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("Student dashboard — always the logged-in student", () => {
  it("returns s1's own data", async () => {
    const res = await request(app).get("/api/v1/student/dashboard").set(auth(sc.s1));
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.profile.id).toBe(sc.s1.id);
    expect(d.profile.class.id).toBe(sc.class1.id);
    expect(d.profile.parents[0].id).toBe(sc.parent1.id);
    expect(d.today.classes.map((c: any) => c.periodNumber)).toEqual([1, 2]);
    expect(d.attendance.total).toBeGreaterThan(0);
    expect(d.homework).toMatchObject({ pending: 1, submitted: 1 });
    expect(d.homework.upcoming[0].id).toBe(seed.hwOpen.id);
    expect(d.latestResult.id).toBe(seed.published.id);
    expect(d.fees.outstanding).toBe(2500);
    expect(d.unread).toMatchObject({ notifications: expect.any(Number), messages: 0 });
  });

  it("another student's dashboard shows THEIR data (not the school's first student)", async () => {
    const res = await request(app).get("/api/v1/student/dashboard").set(auth(sc.s2));
    expect(res.body.data.profile.id).toBe(sc.s2.id);
    expect(res.body.data.latestResult.id).toBe(seed.s2Result.id);
    expect(res.body.data.fees.outstanding).toBe(0);
    expect(res.body.data.homework).toMatchObject({ pending: 1, submitted: 0, overdue: 1 });
  });

  it("only students can use /student", async () => {
    expect((await request(app).get("/api/v1/student/dashboard").set(auth(sc.parent1))).status).toBe(403);
    expect((await request(app).get("/api/v1/student/dashboard").set(auth(sc.mathTeacher))).status).toBe(403);
  });
});

describe("Student profile", () => {
  it("reads and updates own contact details with validation", async () => {
    const res = await request(app).put("/api/v1/student/profile").set(auth(sc.s1)).send({ phone: "03211234567", city: "Lahore" });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ phone: "03211234567", city: "Lahore" });
    expect((await request(app).put("/api/v1/student/profile").set(auth(sc.s1)).send({ phone: "12345" })).status).toBe(400);
    expect((await request(app).put("/api/v1/student/profile").set(auth(sc.s1)).send({ role: "ADMIN" })).status).toBe(400);
    expect((await request(app).put("/api/v1/student/profile").set(auth(sc.s1)).send({})).status).toBe(400);
  });
});

describe("Student academic views", () => {
  it("timetable for own class/section", async () => {
    const res = await request(app).get("/api/v1/student/timetable").set(auth(sc.s1));
    expect(res.body.data.days).toHaveLength(1);
    expect(res.body.data.days[0].periods.map((p: any) => p.subject.name)).toEqual(["Mathematics", "English"]);
    expect(res.body.data.days[0].periods[0].teacher.id).toBe(sc.mathTeacher.id);
    const s3 = await request(app).get("/api/v1/student/timetable").set(auth(sc.s3));
    expect(s3.body.data.days).toHaveLength(0);
  });

  it("attendance with summary, month filter and validation", async () => {
    const res = await request(app).get("/api/v1/student/attendance").set(auth(sc.s1));
    expect(res.status).toBe(200);
    expect(res.body.data.summary.total).toBe(res.body.data.records.length);
    expect((await request(app).get("/api/v1/student/attendance?month=2020-01").set(auth(sc.s1))).body.data.records).toHaveLength(0);
    expect((await request(app).get("/api/v1/student/attendance?month=jan").set(auth(sc.s1))).status).toBe(400);
  });

  it("homework with status filters", async () => {
    const all = await request(app).get("/api/v1/student/homework").set(auth(sc.s1));
    expect(all.body.data).toHaveLength(2);
    const pending = await request(app).get("/api/v1/student/homework?status=pending").set(auth(sc.s1));
    expect(pending.body.data.map((h: any) => h.id)).toEqual([seed.hwOpen.id]);
    expect(pending.body.data[0].state).toBe("PENDING");
    const submitted = await request(app).get("/api/v1/student/homework?status=submitted").set(auth(sc.s1));
    expect(submitted.body.data.map((h: any) => h.id)).toEqual([seed.hwDone.id]);
    expect(submitted.body.data[0].submission.status).toBe("SUBMITTED");
    const overdueForS2 = await request(app).get("/api/v1/student/homework?status=overdue").set(auth(sc.s2));
    expect(overdueForS2.body.data.map((h: any) => h.id)).toEqual([seed.hwDone.id]);
    expect((await request(app).get("/api/v1/student/homework?status=late").set(auth(sc.s1))).status).toBe(400);
  });

  it("results: only published, only own", async () => {
    const res = await request(app).get("/api/v1/student/results").set(auth(sc.s1));
    expect(res.body.data.map((r: any) => r.id)).toEqual([seed.published.id]);
    const detail = await request(app).get(`/api/v1/student/results/${seed.published.id}`).set(auth(sc.s1));
    expect(detail.body.data.resultDetails).toHaveLength(2);
    expect((await request(app).get(`/api/v1/student/results/${seed.unpublished.id}`).set(auth(sc.s1))).status).toBe(404);
    expect((await request(app).get(`/api/v1/student/results/${seed.s2Result.id}`).set(auth(sc.s1))).status).toBe(404);
  });

  it("marks with subject filter", async () => {
    const res = await request(app).get(`/api/v1/student/marks?subjectId=${sc.math.id}`).set(auth(sc.s1));
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ obtainedMarks: 18, totalMarks: 20 });
  });

  it("fees with payment records", async () => {
    const res = await request(app).get("/api/v1/student/fees").set(auth(sc.s1));
    expect(res.body.data.records).toHaveLength(2);
    expect(res.body.data.summary).toMatchObject({ outstanding: 2500, totalPaid: 7000, overdueCount: 0 });
    expect(res.body.data.summary.nextDue.amount).toBe(2500);
    expect(res.body.data.payments.map((p: any) => p.paymentMethod)).toContain("JAZZCASH");
  });

  it("my teachers", async () => {
    const res = await request(app).get("/api/v1/student/teachers").set(auth(sc.s1));
    expect(res.body.data.map((t: any) => t.id).sort()).toEqual([sc.classTeacher.id, sc.mathTeacher.id].sort());
  });
});
