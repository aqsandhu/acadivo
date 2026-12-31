import { buildApp, makeSchool, seedAcademics, School, auth, prisma, notificationsFor } from "./communication.fixtures";
import request from "supertest";

const app = buildApp();
let sc: School;
let other: School;
let seed: Awaited<ReturnType<typeof seedAcademics>>;

beforeAll(async () => {
  sc = await makeSchool();
  other = await makeSchool();
  seed = await seedAcademics(sc);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("Parent — multiple children", () => {
  it("child switcher lists every linked child", async () => {
    const res = await request(app).get("/api/v1/parent/children").set(auth(sc.parent1));
    expect(res.status).toBe(200);
    expect(res.body.data.map((c: any) => c.id).sort()).toEqual([sc.s1.id, sc.s4.id].sort());
    const s1 = res.body.data.find((c: any) => c.id === sc.s1.id);
    expect(s1).toMatchObject({ relation: "FATHER", isPrimary: true, class: { id: sc.class1.id }, section: { name: "A" } });
  });

  it("dashboard has per-child stats and totals", async () => {
    const res = await request(app).get("/api/v1/parent/dashboard").set(auth(sc.parent1));
    const d = res.body.data;
    expect(d.totals).toMatchObject({ children: 2, feesOutstanding: 8500 });
    const s1 = d.children.find((c: any) => c.id === sc.s1.id);
    expect(s1.stats.homework).toMatchObject({ pending: 1, submitted: 1 });
    expect(s1.stats.latestResult.id).toBe(seed.published.id);
    const s4 = d.children.find((c: any) => c.id === sc.s4.id);
    expect(s4.stats.fees.overdueCount).toBe(1);
  });

  it("only parents can use /parent", async () => {
    expect((await request(app).get("/api/v1/parent/children").set(auth(sc.s1))).status).toBe(403);
  });

  it("V19: a child moved to the alumni network is marked as graduated for the parent", async () => {
    const school = await makeSchool();
    const before = await request(app).get("/api/v1/parent/children").set(auth(school.parent1));
    expect(before.body.data.every((c: any) => c.leftSchool === null)).toBe(true);
    await prisma.user.update({ where: { id: school.s1.id }, data: { role: "ALUMNI" } });
    await prisma.student.update({ where: { userId: school.s1.id }, data: { status: "GRADUATED" } });
    const after = await request(app).get("/api/v1/parent/dashboard").set(auth(school.parent1));
    expect(after.status).toBe(200);
    expect(after.body.data.children.find((c: any) => c.id === school.s1.id).leftSchool).toBe("GRADUATED");
    expect(after.body.data.children.filter((c: any) => c.id !== school.s1.id).every((c: any) => c.leftSchool === null)).toBe(true);
  });
});

describe("Parent — child views with ownership checks", () => {
  const base = (id: string) => `/api/v1/parent/children/${id}`;

  it("own child's profile, attendance, homework, results, marks, fees, timetable", async () => {
    const p = await request(app).get(base(sc.s1.id)).set(auth(sc.parent1));
    expect(p.status).toBe(200);
    expect(p.body.data).toMatchObject({ id: sc.s1.id, stats: { fees: { outstanding: 2500 } } });

    const att = await request(app).get(`${base(sc.s1.id)}/attendance`).set(auth(sc.parent1));
    expect(att.body.data.summary.total).toBeGreaterThan(0);

    const hw = await request(app).get(`${base(sc.s1.id)}/homework?status=submitted`).set(auth(sc.parent1));
    expect(hw.body.data.map((h: any) => h.id)).toEqual([seed.hwDone.id]);

    const results = await request(app).get(`${base(sc.s1.id)}/results`).set(auth(sc.parent1));
    expect(results.body.data.map((r: any) => r.id)).toEqual([seed.published.id]);
    const detail = await request(app).get(`${base(sc.s1.id)}/results/${seed.published.id}`).set(auth(sc.parent1));
    expect(detail.body.data.resultDetails).toHaveLength(2);

    const marks = await request(app).get(`${base(sc.s1.id)}/marks`).set(auth(sc.parent1));
    expect(marks.body.meta.total).toBe(2);

    const fees = await request(app).get(`${base(sc.s4.id)}/fees`).set(auth(sc.parent1));
    expect(fees.body.data.summary).toMatchObject({ outstanding: 6000, overdueCount: 1 });

    const tt = await request(app).get(`${base(sc.s1.id)}/timetable`).set(auth(sc.parent1));
    expect(tt.body.data.days[0].periods).toHaveLength(2);
  });

  it("cannot read another family's child (or another school's)", async () => {
    for (const path of ["", "/attendance", "/homework", "/results", "/marks", "/fees", "/timetable", "/teachers", "/reports"]) {
      expect((await request(app).get(`${base(sc.s2.id)}${path}`).set(auth(sc.parent1))).status).toBe(403);
    }
    expect((await request(app).get(base(other.s1.id)).set(auth(sc.parent1))).status).toBe(403);
    // result id of a sibling's classmate through own child's path
    expect((await request(app).get(`${base(sc.s1.id)}/results/${seed.s2Result.id}`).set(auth(sc.parent1))).status).toBe(404);
    expect((await request(app).get(base("not-a-uuid")).set(auth(sc.parent1))).status).toBe(400);
  });

  it("teachers of a child, then one-tap report request", async () => {
    const t = await request(app).get(`${base(sc.s4.id)}/teachers`).set(auth(sc.parent1));
    expect(t.body.data.map((x: any) => x.id)).toEqual([sc.mathTeacher.id]);

    const r = await request(app).post(`${base(sc.s4.id)}/report-requests`).set(auth(sc.parent1)).send({ teacherId: sc.mathTeacher.id });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ studentId: sc.s4.id, reportType: "PROGRESS", status: "PENDING" });
    expect((await notificationsFor(sc.mathTeacher.id)).some((n) => (n.data as any)?.reportRequestId === r.body.data.id)).toBe(true);

    const wrong = await request(app).post(`${base(sc.s4.id)}/report-requests`).set(auth(sc.parent1)).send({ teacherId: sc.classTeacher.id });
    expect(wrong.status).toBe(403);
    const reports = await request(app).get(`${base(sc.s4.id)}/reports`).set(auth(sc.parent1));
    expect(reports.body.data.map((x: any) => x.id)).toEqual([r.body.data.id]);
  });
});
